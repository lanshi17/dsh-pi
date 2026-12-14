/**
 * Screen ownership for the interactive terminal: a full-screen window.
 *
 * The renderer already draws a full-height layout — transcript viewport, editor,
 * todo strip and footer are budgeted to the terminal's rows — so fullscreen mode
 * completes that layout at the terminal's own level: the process takes DEC mode
 * 1049 (the alternate buffer) for its lifetime, the way every full-screen
 * terminal program does. The shell's scrollback is untouched while the session
 * runs and is restored byte-for-byte on exit; the conversation itself is written
 * into that scrollback afterwards, so the session outlives the process.
 *
 * The wheel needs mouse reporting, and a terminal hands reporting out only as a
 * whole: button-event tracking (DEC 1002 — wheel, press/release and drags with
 * a button held) with SGR coordinates (DEC 1006). Hover motion (DEC 1003) is
 * deliberately *not* requested, so only gestures with a button down are ever
 * application events. Reporting swallows the terminal's native selection, so the
 * app paints and copies its own (see `chat/mouse-selection.ts`); the terminal's
 * own selection stays reachable through its reporting override — Shift+drag
 * (Option in Terminal.app and iTerm2 by default) — the convention every
 * full-screen terminal application relies on. `mouseWheel: false` reports nothing at all and the
 * terminal keeps the wheel; DEC 1007 (alternate scroll) is then turned off for
 * the session so a wheel notch cannot arrive as an arrow key and move through
 * command history instead.
 *
 * Inline mode (`fullscreen: false`) writes nothing here: frames land in the
 * scrollback the shell already owns.
 *
 * The renderer emits `\x1b[3J` (clear scrollback) on some full redraws. Inside
 * the alternate buffer that sequence is at best meaningless and at worst erases
 * the shell history this channel is about to restore, so
 * {@link stripScrollbackClear} drops it.
 *
 * @module dsh-pi/terminal/screen
 */

import { ProcessTerminal, type Terminal } from '@earendil-works/pi-tui'
import { RemoteClipboard } from './chat/remote-clipboard.ts'
import { clipboardIsLocal, type PastePayload } from './chat/paste-attachments.ts'

/** Enter the alternate buffer, saving the normal screen and cursor position. */
export const ENTER_ALT_SCREEN = '\x1b[?1049h'
/** Restore the normal screen and cursor position. */
export const EXIT_ALT_SCREEN = '\x1b[?1049l'
/** Clear the alternate buffer and home the cursor so the first frame starts at row 1. */
export const HOME_ALT_SCREEN = '\x1b[2J\x1b[H'
/**
 * Report wheel, button and drag events, with SGR cell coordinates. Button-event
 * tracking (DEC 1002) captures the wheel and left-button drags the in-app
 * selection engine reads; hover motion (DEC 1003) is never requested. Any
 * reporting swallows the terminal's native selection, which Shift+drag (Option
 * in Terminal.app and iTerm2) still reaches through the reporting override.
 */
export const ENTER_MOUSE_REPORTING = '\x1b[?1002h\x1b[?1006h'
/** Stop mouse reporting so the restored shell gets its own selection and wheel back. */
export const EXIT_MOUSE_REPORTING = '\x1b[?1006l\x1b[?1002l'
/**
 * Alternate scroll: the terminal turns wheel notches into arrow keys while the
 * alternate buffer is active. Only written when the channel does not report the
 * wheel, where those arrows would otherwise walk command history.
 */
export const DISABLE_ALTERNATE_SCROLL = '\x1b[?1007l'
/** Hand the terminal's default wheel behaviour back (DEC 1007 is on by default). */
export const RESTORE_ALTERNATE_SCROLL = '\x1b[?1007h'
/** Reset attributes so a transcript line's colors cannot leak into the shell. */
const RESET_ATTRIBUTES = '\x1b[0m'
/** The renderer's "clear the scrollback" write; meaningless outside the alternate buffer. */
const CLEAR_SCROLLBACK = '\x1b[3J'
/**
 * How often the opt-in wheel channel re-asserts mouse reporting.
 *
 * The mode is written once, at entry, and nothing tells this process when the
 * client terminal loses it: a persistent session multiplexer (shpool, tmux,
 * `screen`) restores its terminal around the client, so a detach/reattach — or a
 * session started before anyone attached — leaves the pane reporting no mouse
 * events while the app still believes it owns the wheel. Re-asserting the mode is
 * idempotent for a terminal that already has it, and it is the only signal that
 * cannot be missed: the app gets no event when the client comes back.
 */
export const MOUSE_REPORTING_REASSERT_MS = 2_000

/**
 * Signals that end a session from outside. A handler may not survive a signal
 * longer than this controller: Node emits no `exit` event when the default
 * action kills the process, so the restore has to happen here.
 */
const TERMINATION_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
type TerminationSignal = (typeof TERMINATION_SIGNALS)[number]
/** Shell convention for "the process died of signal N". */
const SIGNAL_EXIT_CODE: Record<TerminationSignal, number> = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 }

/** Terminal surface the controller writes through. */
export type ScreenTerminal = Pick<Terminal, 'write'>

/** Screen behaviour resolved from the terminal config. */
export interface ScreenOptions {
  /** Take the alternate buffer for the lifetime of the channel. */
  readonly fullscreen: boolean
  /** Write the transcript into the scrollback when the UI exits. */
  readonly exitTranscript: boolean
  /**
   * Report the wheel so it scrolls the transcript viewport. Defaults to on; off
   * leaves the wheel to the terminal (see {@link DISABLE_ALTERNATE_SCROLL}).
   */
  readonly mouseWheel?: boolean
}

/** Screen lifecycle owned by one mounted terminal channel. */
export interface ScreenController {
  /** Whether this channel takes the alternate buffer by configuration. */
  readonly fullscreen: boolean
  /** Whether the channel owns the window right now. */
  isActive(): boolean
  /**
   * Take the window: switch to the alternate buffer, clear it and — when the
   * channel reports the wheel — enable mouse reporting. Idempotent, so a restart
   * path can call it unconditionally.
   */
  enter(): void
  /**
   * Give the window back and restore the normal screen. Idempotent.
   * @param transcript - rendered transcript rows to write into the restored
   *   screen's scrollback; omitted (or when `exitTranscript` is off) leaves the
   *   normal screen exactly as it was, which is what a dispose/reload, an editor
   *   suspend or a resume handoff wants.
   */
  leave(transcript?: readonly string[]): void
}

/** Drop trailing blank rows so a replay does not pad the shell with empty lines. */
function trimmedTranscript(lines: readonly string[]): readonly string[] {
  let end = lines.length
  while (end > 0 && lines[end - 1]?.trim() === '') end -= 1
  return lines.slice(0, end)
}

/**
 * Drop the renderer's scrollback clear from one write.
 *
 * `\x1b[3J` names the primary buffer's saved lines; the channel restores them on
 * exit, so a full redraw (a resize does one) must not erase them.
 * @param data - one terminal write.
 * @returns the same write with every scrollback clear removed.
 */
export function stripScrollbackClear(data: string): string {
  return data.includes(CLEAR_SCROLLBACK) ? data.replaceAll(CLEAR_SCROLLBACK, '') : data
}

/**
 * The process terminal, with the renderer's scrollback clear removed.
 *
 * A subclass rather than a wrapper object: pi-tui stores the terminal and calls
 * its methods on it, and every `Terminal` member here has to keep behaving
 * exactly like `ProcessTerminal`'s own (raw mode, resize, drain).
 */
export class ScrollbackSafeTerminal extends ProcessTerminal {
  private clipboard?: RemoteClipboard
  onRemotePaste?: (payload: PastePayload) => boolean
  onRemoteFailure?: () => void

  override start(onInput: (data: string) => void, onResize: () => void): void {
    if (clipboardIsLocal()) return super.start(onInput, onResize)
    const clipboard = new RemoteClipboard(data => this.write(data), onInput, payload => {
      if (this.onRemotePaste?.(payload)) return
      // Dialogs still receive ordinary text through their bracketed paste path.
      if (payload.kind === 'text') onInput(`\x1b[200~${payload.text}\x1b[201~`)
    }, () => this.onRemoteFailure?.())
    this.clipboard = clipboard
    super.start(data => clipboard.handleInput(data), onResize)
    process.on('exit', this.stopClipboard)
    clipboard.start()
  }

  readRemoteImage(): void {
    this.clipboard?.readImage()
  }

  private readonly stopClipboard = (): void => {
    process.off('exit', this.stopClipboard)
    this.clipboard?.stop()
    this.clipboard = undefined
  }

  override stop(): void {
    this.stopClipboard()
    super.stop()
  }

  override write(data: string): void {
    super.write(stripScrollbackClear(data))
  }
}

/**
 * Build the screen controller for one terminal channel.
 *
 * @param terminal - terminal write boundary (production: `ProcessTerminal`).
 * @param options - resolved fullscreen, exit-transcript and wheel settings.
 * @returns the controller; all writes are no-ops in inline mode.
 */
export function createScreenController(terminal: ScreenTerminal, options: ScreenOptions): ScreenController {
  let active = false
  let handlersInstalled = false
  let reassertTimer: NodeJS.Timeout | undefined
  const ownsWheel = options.mouseWheel !== false

  const stopReasserting = (): void => {
    if (reassertTimer === undefined) return
    clearInterval(reassertTimer)
    reassertTimer = undefined
  }

  const startReasserting = (): void => {
    if (reassertTimer !== undefined) return
    reassertTimer = setInterval(() => { terminal.write(ENTER_MOUSE_REPORTING) }, MOUSE_REPORTING_REASSERT_MS)
    // A timer must never be the reason the process stays alive.
    reassertTimer.unref?.()
  }

  /**
   * Last-resort restore for a process that ends without unmounting the UI: a
   * crash, a `process.exit` from a signal handler, or a host that calls `exit`
   * directly. `exit` handlers may write to stdout synchronously, which is the
   * only place this can run.
   */
  function restoreOnExit(): void {
    restore()
  }

  /**
   * A signal the default action would turn into a kill, which fires no `exit`
   * event: restore first, unless another handler owns the shutdown (a host that
   * cancels a turn on SIGINT and keeps running must not lose its screen).
   */
  const signalRestores = new Map<TerminationSignal, () => void>()
  for (const signal of TERMINATION_SIGNALS) {
    signalRestores.set(signal, () => {
      if (process.listenerCount(signal) > 1) return
      restore()
      process.exit(SIGNAL_EXIT_CODE[signal])
    })
  }

  const installRestoreHandlers = (): void => {
    if (handlersInstalled) return
    handlersInstalled = true
    process.on('exit', restoreOnExit)
    for (const [signal, handler] of signalRestores) process.on(signal, handler)
  }

  const removeRestoreHandlers = (): void => {
    if (!handlersInstalled) return
    handlersInstalled = false
    process.removeListener('exit', restoreOnExit)
    for (const [signal, handler] of signalRestores) process.removeListener(signal, handler)
  }

  const restore = (): boolean => {
    if (!active) return false
    active = false
    stopReasserting()
    removeRestoreHandlers()
    terminal.write(`${EXIT_MOUSE_REPORTING}${RESET_ATTRIBUTES}${ownsWheel ? '' : RESTORE_ALTERNATE_SCROLL}${EXIT_ALT_SCREEN}`)
    return true
  }

  return {
    fullscreen: options.fullscreen,
    isActive: () => active,
    enter(): void {
      if (!options.fullscreen || active) return
      active = true
      terminal.write(`${ENTER_ALT_SCREEN}${HOME_ALT_SCREEN}${ownsWheel ? ENTER_MOUSE_REPORTING : DISABLE_ALTERNATE_SCROLL}`)
      if (ownsWheel) startReasserting()
      // Only the process terminal can outlive this channel; a fake or piped
      // terminal must not gain process listeners.
      if (process.stdout.isTTY === true) installRestoreHandlers()
    },
    leave(transcript?: readonly string[]): void {
      if (!restore()) return
      // Replay after the restore so the rows land in the normal screen's
      // scrollback, above the shell prompt that regains control.
      if (!options.exitTranscript || transcript === undefined) return
      const lines = trimmedTranscript(transcript).map(line => `${line}${RESET_ATTRIBUTES}`)
      if (lines.length === 0) return
      terminal.write(`${lines.join('\n')}\n`)
    },
  }
}
