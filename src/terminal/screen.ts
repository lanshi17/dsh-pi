/**
 * Alternate-screen ownership for the interactive terminal.
 *
 * The front door already draws a full-height layout: the transcript viewport is
 * budgeted to the terminal's rows and the editor, todo strip and footer are
 * pinned below it. Fullscreen mode completes that layout at the terminal's own
 * level, the way oh-my-pi's `fullscreen` screen mode does: the process switches
 * to DEC mode 1049 for its lifetime, so the shell's scrollback stays untouched
 * while the session runs, and the transcript is written back to the normal
 * screen on exit so the conversation outlives the process.
 *
 * Inline mode (`fullscreen: false`) writes nothing here; the renderer's own
 * output stays in the terminal's scrollback, where the terminal itself owns the
 * wheel, so mouse reporting is only enabled together with the alternate screen.
 *
 * @module dsh-pi/terminal/screen
 */

import type { Terminal } from '@earendil-works/pi-tui'

/** Enter the alternate buffer, saving the normal screen and cursor position. */
export const ENTER_ALT_SCREEN = '\x1b[?1049h'
/** Restore the normal screen and cursor position. */
export const EXIT_ALT_SCREEN = '\x1b[?1049l'
/** Clear the alternate buffer and home the cursor so the first frame starts at row 1. */
export const HOME_ALT_SCREEN = '\x1b[2J\x1b[H'
/**
 * Report wheel, button and drag events while the alternate screen is owned.
 * The alternate buffer has no scrollback of its own, so the transcript only
 * scrolls if the wheel reaches the application. Button-event tracking (1002)
 * adds drag motion, so fullscreen can implement selection itself. SGR encoding
 * (1006) is what modern terminals send; 1000 is the button-reporting mode.
 */
export const ENTER_MOUSE_REPORTING = '\x1b[?1000h\x1b[?1002h\x1b[?1006h'
/** Stop mouse reporting so the restored shell gets its own selection and wheel back. */
export const EXIT_MOUSE_REPORTING = '\x1b[?1006l\x1b[?1002l\x1b[?1000l'
/** Reset attributes so a transcript line's colors cannot leak into the shell. */
const RESET_ATTRIBUTES = '\x1b[0m'

/** Terminal surface the controller writes through. */
export type ScreenTerminal = Pick<Terminal, 'write'>

/** Fullscreen behaviour resolved from the terminal config. */
export interface ScreenOptions {
  /** Own the alternate screen while the UI runs. */
  readonly fullscreen: boolean
  /** Write the transcript to the normal screen when the UI exits. */
  readonly exitTranscript: boolean
}

/** Alternate-screen lifecycle owned by one mounted terminal channel. */
export interface ScreenController {
  /** Whether this channel owns the alternate screen by configuration. */
  readonly fullscreen: boolean
  /** Whether the alternate screen is entered right now. */
  isActive(): boolean
  /**
   * Enter the alternate screen. Idempotent: repeated calls after the first do
   * nothing, so a restart path can call it unconditionally.
   */
  enter(): void
  /**
   * Leave the alternate screen and restore the normal one. Idempotent.
   * @param transcript - rendered transcript rows to replay into the normal
   *   screen's scrollback; omitted (or when `exitTranscript` is off) leaves the
   *   normal screen exactly as it was, which is what a dispose/reload or a
   *   resume handoff wants.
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
 * Build the alternate-screen controller for one terminal channel.
 *
 * @param terminal - terminal write boundary (production: `ProcessTerminal`).
 * @param options - resolved fullscreen and exit-transcript settings.
 * @returns the controller; all writes are no-ops in inline mode.
 */
export function createScreenController(terminal: ScreenTerminal, options: ScreenOptions): ScreenController {
  let active = false
  let restoreOnExitInstalled = false

  const restore = (): boolean => {
    if (!active) return false
    active = false
    if (restoreOnExitInstalled) {
      process.removeListener('exit', restoreOnExit)
      restoreOnExitInstalled = false
    }
    terminal.write(`${EXIT_MOUSE_REPORTING}${EXIT_ALT_SCREEN}`)
    return true
  }

  /**
   * Last-resort restore for a process that exits without unmounting the UI: a
   * signal the host handles by exiting leaves the terminal in the alternate
   * buffer, where the next shell prompt would be lost. `exit` handlers may write
   * to stdout synchronously, which is the only place this can run.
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
      terminal.write(`${ENTER_ALT_SCREEN}${HOME_ALT_SCREEN}${ENTER_MOUSE_REPORTING}`)
      // Only the process terminal can outlive this channel; a fake or piped
      // terminal must not gain a process listener.
      if (!restoreOnExitInstalled && process.stdout.isTTY === true) {
        restoreOnExitInstalled = true
        process.on('exit', restoreOnExit)
      }
    },
    leave(transcript?: readonly string[]): void {
      if (!restore()) return
      // Replay after the restore so the rows land in the normal screen's
      // scrollback, above the shell prompt that regains control.
      if (!options.exitTranscript || transcript === undefined) return
      const lines = trimmedTranscript(transcript)
      if (lines.length === 0) return
      terminal.write(`${lines.map(line => `${line}${RESET_ATTRIBUTES}`).join('\n')}\n`)
    },
  }
}
