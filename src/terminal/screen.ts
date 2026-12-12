/**
 * Screen ownership for the interactive terminal: a pseudo-fullscreen.
 *
 * The renderer already draws a full-height layout — transcript viewport, editor,
 * todo strip and footer are budgeted to the terminal's rows — so the only thing
 * this channel adds is a clean window: the visible screen is cleared and the
 * first frame starts at row one. It deliberately does *not* take DEC 1049 (the
 * alternate buffer). Owning that buffer hides the shell's scrollback and, to
 * keep the wheel useful inside it, forces the app to take the mouse away from
 * the terminal. Every VTE build (GNOME Terminal, Terminator, Tilix) ignores the
 * OSC 52 clipboard sequence, so with the mouse taken there is no route left into
 * the desktop clipboard at all. Leaving both to the terminal — its selection,
 * its wheel, its scrollback — is what makes copying work there.
 *
 * Inline mode (`fullscreen: false`) skips the clear; frames land in the
 * scrollback the shell already owns.
 *
 * The renderer emits `\x1b[3J` (clear scrollback) on some full redraws, a
 * sequence that only makes sense inside the alternate buffer, where no
 * scrollback exists. {@link preserveScrollback} drops it, so a resize cannot
 * erase the shell history this channel now shares.
 *
 * @module dsh-pi/terminal/screen
 */

import { ProcessTerminal, type Terminal } from '@earendil-works/pi-tui'

/** Clear the visible screen and home the cursor; the scrollback above it stays. */
export const CLEAR_SCREEN = '\x1b[2J\x1b[H'
/**
 * Report wheel, button and drag events. Only requested by the opt-in in-app
 * selection (`mouseSelection: true`): a terminal that reports the mouse no
 * longer selects text itself, which is the trade the default avoids.
 * Button-event tracking captures the wheel and left-button drags; SGR encoding
 * carries their cell coordinates.
 */
export const ENTER_MOUSE_REPORTING = '\x1b[?1002h\x1b[?1006h'
/** Stop mouse reporting so the terminal gets its own selection and wheel back. */
export const EXIT_MOUSE_REPORTING = '\x1b[?1006l\x1b[?1002l'
/** Reset attributes so a transcript line's colors cannot leak into the shell. */
const RESET_ATTRIBUTES = '\x1b[0m'
/** The renderer's "clear the scrollback" write; meaningless outside the alternate buffer. */
const CLEAR_SCROLLBACK = '\x1b[3J'
/**
 * How often an opt-in mouse channel re-asserts mouse reporting.
 *
 * The modes are written once, at entry, and nothing tells this process when the
 * client terminal loses them: a persistent session multiplexer (shpool, tmux,
 * `screen`) restores its terminal around the client, so a detach/reattach — or a
 * session started before anyone attached — leaves the pane reporting no mouse
 * events while the app still believes it owns the drag. Re-asserting the mode is
 * idempotent for a terminal that already has it, and it is the only signal that
 * cannot be missed: the app gets no event when the client comes back.
 */
export const MOUSE_REPORTING_REASSERT_MS = 2_000

/** Terminal surface the controller writes through. */
export type ScreenTerminal = Pick<Terminal, 'write'>

/** Screen behaviour resolved from the terminal config. */
export interface ScreenOptions {
  /** Clear the screen at entry so the UI starts on a clean window. */
  readonly fullscreen: boolean
  /** Write the transcript into the scrollback when the UI exits. */
  readonly exitTranscript: boolean
  /**
   * Own the mouse for in-app drag selection. Off by default: the terminal's own
   * selection is the only clipboard route that reaches a VTE desktop.
   */
  readonly mouseSelection?: boolean
}

/** Screen lifecycle owned by one mounted terminal channel. */
export interface ScreenController {
  /** Whether this channel clears the screen by configuration. */
  readonly fullscreen: boolean
  /** Whether the channel owns the window right now. */
  isActive(): boolean
  /**
   * Take the window: clear the visible screen (and enable mouse reporting when
   * the channel was configured to own the mouse). Idempotent, so a restart path
   * can call it unconditionally.
   */
  enter(): void
  /**
   * Give the window back. Idempotent.
   * @param transcript - rendered transcript rows to write into the scrollback;
   *   omitted (or when `exitTranscript` is off) leaves the screen as it is,
   *   which is what a dispose/reload, an editor suspend or a resume handoff
   *   wants.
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
 * `\x1b[3J` belongs to the alternate buffer; without it, a full redraw (a resize
 * does one) would erase the shell history sitting above the UI.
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
  override write(data: string): void {
    super.write(stripScrollbackClear(data))
  }
}

/**
 * Build the screen controller for one terminal channel.
 *
 * @param terminal - terminal write boundary (production: `ProcessTerminal`).
 * @param options - resolved fullscreen, exit-transcript and mouse settings.
 * @returns the controller; all writes are no-ops in inline mode.
 */
export function createScreenController(terminal: ScreenTerminal, options: ScreenOptions): ScreenController {
  let active = false
  let restoreOnExitInstalled = false
  let reassertTimer: NodeJS.Timeout | undefined
  const ownsMouse = options.mouseSelection === true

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

  const restore = (): boolean => {
    if (!active) return false
    active = false
    stopReasserting()
    if (restoreOnExitInstalled) {
      process.removeListener('exit', restoreOnExit)
      restoreOnExitInstalled = false
    }
    terminal.write(`${EXIT_MOUSE_REPORTING}${RESET_ATTRIBUTES}`)
    return true
  }

  /**
   * Last-resort restore for a process that exits without unmounting the UI: a
   * signal the host handles by exiting leaves mouse reporting and colors on for
   * the next shell prompt. `exit` handlers may write to stdout synchronously,
   * which is the only place this can run.
   */
  function restoreOnExit(): void {
    restore()
  }

  return {
    fullscreen: options.fullscreen,
    isActive: () => active,
    enter(): void {
      if (!options.fullscreen || active) return
      active = true
      terminal.write(ownsMouse ? `${CLEAR_SCREEN}${ENTER_MOUSE_REPORTING}` : CLEAR_SCREEN)
      if (ownsMouse) startReasserting()
      // Only the process terminal can outlive this channel; a fake or piped
      // terminal must not gain a process listener.
      if (!restoreOnExitInstalled && process.stdout.isTTY === true) {
        restoreOnExitInstalled = true
        process.on('exit', restoreOnExit)
      }
    },
    leave(transcript?: readonly string[]): void {
      if (!restore()) return
      const lines = options.exitTranscript && transcript !== undefined
        ? trimmedTranscript(transcript).map(line => `${line}${RESET_ATTRIBUTES}`)
        : []
      if (lines.length === 0) {
        // Nothing to replay: hand the shell a fresh line below the frame.
        terminal.write('\r\n')
        return
      }
      // Clear the live frame first so the conversation is written once, as
      // ordinary lines the terminal can scroll back through.
      terminal.write(`${CLEAR_SCREEN}${lines.join('\n')}\n`)
    },
  }
}
