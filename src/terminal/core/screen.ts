/**
 * Fullscreen owns the alternate screen. Mouse reporting is opt-in and only
 * applies in fullscreen. Release acquired modes before returning to the shell.
 *
 * In both modes {@link stripScrollbackClear} protects saved rows on redraw.
 *
 * @module dsh-pi/terminal/screen
 */

import { ProcessTerminal, writeTerminalSequence, type Terminal } from '#omp-tui'
import { RemoteClipboard } from './remote-clipboard.ts'
import type { PastePayload } from '../../shared/text/attachment-uri.js'

/** Enter the alternate buffer, saving the normal screen and cursor position. */
export const ENTER_ALT_SCREEN = '\x1b[?1049h'
/** Restore the normal screen and cursor position. */
export const EXIT_ALT_SCREEN = '\x1b[?1049l'
/** Clear visible cells and home the cursor without erasing saved scrollback. */
const CLEAR_SCREEN = '\x1b[2J\x1b[H'
/** Reset attributes so a transcript line's colors cannot leak into the shell. */
const RESET_ATTRIBUTES = '\x1b[0m'
const ENTER_POINTER = '\x1b[?1006h\x1b[?1002h'
const EXIT_POINTER = '\x1b[?1002l\x1b[?1006l'
/** The renderer's erase-saved-lines sequence. */
const CLEAR_SCROLLBACK = '\x1b[3J'
/**
 * Signals that end a session from outside. A handler may not survive a signal
 * longer than this controller: Node emits no `exit` event when the default
 * action kills the process, so the restore has to happen here.
 */
const TERMINATION_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
type TerminationSignal = (typeof TERMINATION_SIGNALS)[number]
/** Shell convention for "the process died of signal N". */
const SIGNAL_EXIT_CODE: Record<TerminationSignal, number> = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 }
/** Error codes thrown by TTY teardown when the controlling terminal detached or hung up. */
const DETACHED_TTY_CODES = new Set(['EIO', 'EBADF', 'ENOTTY', 'EPIPE', 'ERR_TTY_INIT_FAILED'])

/** Whether an error indicates the controlling TTY is already detached or closed. */
export function isDetachedTtyError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const code = (error as { readonly code?: unknown }).code
  return typeof code === 'string' && DETACHED_TTY_CODES.has(code)
}

/** Terminal surface the controller writes through. */
export type ScreenTerminal = Pick<Terminal, 'write'>

/** Screen behaviour resolved from the terminal config. */
export interface ScreenOptions {
  /** Take the alternate buffer for the lifetime of the channel. */
  readonly fullscreen: boolean
  /** Write the transcript into the scrollback when the UI exits. */
  readonly exitTranscript: boolean
  /** Capture wheel and drag events instead of using terminal selection. */
  readonly mouseTracking?: boolean
}

/** Screen lifecycle owned by one mounted terminal channel. */
export interface ScreenController {
  /** Whether this channel takes the alternate buffer by configuration. */
  readonly fullscreen: boolean
  /** Whether the channel owns the window right now. */
  isActive(): boolean
  /**
   * Take the window: switch to the alternate buffer and clear it. Idempotent,
   * so a restart path can call it unconditionally.
   */
  enter(): void
  /** Reassert input modes when a new client takes over an existing PTY. */
  refreshPointer(): void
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
 * `\x1b[3J` erases the primary buffer's saved lines. After startup a redraw
 * (including a resize) must never discard the current conversation.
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
  // OMP closes its output pump at stop(). The host still owns restoration,
  // transcript replay and the resume hint between stop() and the next start().
  private stopped = false
  private clipboard?: RemoteClipboard
  onRemotePaste?: (payload: PastePayload) => boolean
  onRemoteFailure?: () => void

  override start(onInput: (data: string) => void, onResize: () => void, onDisconnect?: () => void): void {
    // Re-starting without an intervening stop must not leak the prior clipboard or exit listener.
    this.stopClipboard()
    const clipboard = new RemoteClipboard(data => this.write(data), onInput, payload => {
      if (this.onRemotePaste?.(payload)) return
      // Dialogs still receive ordinary text through their bracketed paste path.
      if (payload.kind === 'text') onInput(`\x1b[200~${payload.text}\x1b[201~`)
    }, () => this.onRemoteFailure?.())
    this.clipboard = clipboard
    this.stopped = false
    super.start(data => clipboard.handleInput(data), onResize, onDisconnect)
    process.on('exit', this.stopClipboard)
    clipboard.start()
  }

  readRemotePaste(): void {
    this.clipboard?.readClipboard()
  }

  private readonly stopClipboard = (): void => {
    process.off('exit', this.stopClipboard)
    try {
      this.clipboard?.stop()
    } catch (error: unknown) {
      if (!isDetachedTtyError(error)) throw error
    } finally {
      this.clipboard = undefined
    }
  }

  override stop(): void {
    this.stopClipboard()
    try {
      super.stop()
      this.stopped = true
    } catch (error: unknown) {
      // A backgrounded process group or detached PTY refuses `tcsetattr` with
      // `setRawMode EIO` (or `EBADF`/`ENOTTY`). Teardown must stay best-effort.
      if (!isDetachedTtyError(error)) throw error
      try {
        process.stdin.pause()
      } catch {
        // Ignore secondary teardown failures once the TTY is gone.
      }
    }
  }

  /** Only the initial inline mount may bypass the renderer's scrollback guard. */
  clearStartupScreen(): void {
    super.write(CLEAR_SCREEN + CLEAR_SCROLLBACK)
  }

  override write(data: string): void {
    const safe = stripScrollbackClear(data)
    if (this.stopped) {
      if (process.stdout.isTTY) writeTerminalSequence(safe)
    } else super.write(safe)
  }
}

/**
 * Build the screen controller for one terminal channel.
 *
 * @param terminal - terminal write boundary (production: `ProcessTerminal`).
 * @param options - resolved fullscreen and exit-transcript settings.
 * @returns the controller. Inline mode clears the screen and saved lines once at startup.
 */
export function createScreenController(terminal: ScreenTerminal, options: ScreenOptions): ScreenController {
  let active = false
  let inlineStarted = false
  let handlersInstalled = false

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
    if (options.mouseTracking) process.on('SIGWINCH', refreshPointer)
    for (const [signal, handler] of signalRestores) process.on(signal, handler)
  }

  const removeRestoreHandlers = (): void => {
    if (!handlersInstalled) return
    handlersInstalled = false
    process.removeListener('exit', restoreOnExit)
    if (options.mouseTracking) process.removeListener('SIGWINCH', refreshPointer)
    for (const [signal, handler] of signalRestores) process.removeListener(signal, handler)
  }

  const safeWrite = (data: string): void => {
    try {
      terminal.write(data)
    } catch (error: unknown) {
      if (!isDetachedTtyError(error)) throw error
    }
  }

  // shpool signals a redraw on reattach, even when the final size matches.
  // Replaying DECSET 1049 here would clear the user's alternate screen.
  function refreshPointer(): void {
    if (active && options.mouseTracking) safeWrite(ENTER_POINTER)
  }

  const restore = (): boolean => {
    if (!active) return false
    active = false
    removeRestoreHandlers()
    safeWrite(`${options.mouseTracking ? EXIT_POINTER : ''}${RESET_ATTRIBUTES}${EXIT_ALT_SCREEN}`)
    return true
  }

  return {
    fullscreen: options.fullscreen,
    isActive: () => active,
    refreshPointer,
    enter(): void {
      if (!options.fullscreen) {
        if (inlineStarted) return
        if (terminal instanceof ScrollbackSafeTerminal) terminal.clearStartupScreen()
        else terminal.write(CLEAR_SCREEN + CLEAR_SCROLLBACK)
        inlineStarted = true
        return
      }
      if (active) return
      active = true
      terminal.write(`${ENTER_ALT_SCREEN}${CLEAR_SCREEN}${options.mouseTracking ? ENTER_POINTER : ''}`)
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
      safeWrite(`${lines.join('\n')}\n`)
    },
  }
}
