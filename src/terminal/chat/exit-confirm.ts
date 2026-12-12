/**
 * The two-press confirmation that guards `Ctrl+C` on an idle, empty prompt.
 *
 * Leaving costs two presses: the first arms, the second leaves. The wait
 * between them is deliberately unbounded — the confirming press may come a
 * minute later — and the arming is dropped by the next real keystroke instead
 * of by a timer, so the reminder in the prompt never claims a press would leave
 * when it would not. The only presses not counted are the bytes of one
 * keystroke: a chord the terminal delivers several times in one chunk, or a
 * burst that repeats faster than a hand can press.
 *
 * @module dsh-pi/terminal/chat/exit-confirm
 */

import { isMouseReport } from './mouse.ts'

/**
 * Presses closer together than this are one keystroke, not a confirmation.
 * Terminal repeats arrive every 20–50ms; a hand presses at 150ms or slower, so
 * a real second press always confirms, and a burst that keeps repeating never
 * does.
 */
export const EXIT_CONFIRM_REPEAT_MS = 120

/** One or more interrupt bytes delivered as a single input chunk. */
const CTRL_C_BURST = /^\x03+$/u

/**
 * Whether one chunk carries nothing but interrupt bytes.
 *
 * A terminal may repeat a held key, or hand both halves of one double-tap over
 * together, so a chunk can hold several `\x03` bytes. `matchesKey` compares the
 * whole chunk, so without this check such a chunk reads as "some other key".
 *
 * @param chunk - one decoded input chunk.
 * @returns `true` for `\x03`, `\x03\x03`, … and nothing else.
 */
export function isInterruptBurst(chunk: string): boolean {
  return CTRL_C_BURST.test(chunk)
}

/**
 * Whether one chunk is a reply the terminal wrote on its own: cursor-position
 * and cell-size reports, attribute and mode queries, keyboard-flag answers and
 * pointer reports. They travel the input path like typing, but no key the user
 * pressed produced them, so they must not drop a pending exit.
 *
 * @param chunk - one decoded input chunk.
 * @returns `true` when the chunk is a terminal reply rather than input.
 */
export function isTerminalReport(chunk: string): boolean {
  return isMouseReport(chunk)
    || /^\x1b\[[0-9;]*t$/u.test(chunk)
    || /^\x1b\[[0-9]+;[0-9]+R$/u.test(chunk)
    || /^\x1b\[[<>?][0-9;]*[a-zA-Z]$/u.test(chunk)
}

/** What one `Ctrl+C` press means. */
export type ExitPress =
  /** Not armed before: the press armed the exit and must be announced. */
  | 'arm'
  /** Armed, and separated from the previous press: leave. */
  | 'exit'
  /** Armed, but part of a repeat burst: swallow it and keep waiting. */
  | 'repeat'

/** Two-press `Ctrl+C` exit state, with the clock injected so it stays testable. */
export class ExitConfirm {
  private armed = false
  /** When the last press was handled; only repeats consult it. */
  private lastPressAt: number | undefined

  /**
   * @param clock - monotonic millisecond source, `Date.now` by default.
   * @param repeatMs - the burst threshold, `EXIT_CONFIRM_REPEAT_MS` by default.
   */
  constructor(
    private readonly clock: () => number = Date.now,
    private readonly repeatMs: number = EXIT_CONFIRM_REPEAT_MS,
  ) {}

  /** Whether the pending press would leave now. */
  get isArmed(): boolean {
    return this.armed
  }

  /**
   * Record one `Ctrl+C` press.
   *
   * @returns `'arm'` for the first press, `'exit'` for a confirming press, or
   *   `'repeat'` for a byte that belongs to the burst of the previous one.
   */
  press(): ExitPress {
    const at = this.clock()
    const previous = this.lastPressAt
    this.lastPressAt = at
    if (!this.armed) {
      this.armed = true
      return 'arm'
    }
    // Two bytes of one keystroke, or a burst faster than a hand can press:
    // swallow it. Stamping the arrival keeps the threshold sliding, so a chunk
    // boundary cannot turn one chord into a confirmation.
    if (previous !== undefined && at - previous < this.repeatMs) return 'repeat'
    this.armed = false
    return 'exit'
  }

  /**
   * Drop a pending exit because the user did something else.
   *
   * @returns `true` when an armed exit was dropped, `false` when there was none
   *   (the caller then skips the repaint of the reminder row).
   */
  disarm(): boolean {
    this.lastPressAt = undefined
    if (!this.armed) return false
    this.armed = false
    return true
  }
}
