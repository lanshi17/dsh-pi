/**
 * The two-press confirmation that guards `Ctrl+C` on an idle, empty prompt.
 *
 * Leaving costs two taps: the first arms, the second leaves. The wait between
 * them is deliberately unbounded — the confirming tap may come a minute later —
 * and the arming is dropped by the next real keystroke instead of by a timer, so
 * the reminder in the prompt never claims a press would leave when it would not.
 *
 * What must never count is one keystroke. A held key is the hard case: the
 * terminal reports it as a burst whose first repeat arrives only after the
 * keyboard's repeat delay (250–660ms on common desktops), which is slower than
 * any hand taps, and a terminal speaking the Kitty keyboard protocol reports the
 * key-up of the very press that armed the exit. Both used to read as a second
 * press, so holding `Ctrl+C` left the session. Two rules close that hole:
 *
 * 1. Event types win. A terminal that reports event types says outright whether
 *    a byte is a `press`, a `repeat` or a `release`; repeats and releases never
 *    arm and never confirm.
 * 2. A confirmation is only taken once the tap has stayed quiet. The second
 *    press starts a short settle window ({@link EXIT_CONFIRM_SETTLE_MS}) and any
 *    further press inside it cancels the exit, which is what a held key does:
 *    it keeps interrupting. A tap is one press and then silence.
 *
 * @module dsh-pi/terminal/chat/exit-confirm
 */

import { isKeyRelease, isKeyRepeat } from '@earendil-works/pi-tui'

/** SGR and legacy X10 pointer reports forwarded by some multiplexers. */
const SGR_MOUSE_REPORT = /^\x1b\[<(\d+);\d+;\d+([Mm])$/u
const X10_MOUSE_REPORT = /^\x1b\[M[\s\S]{3}$/u

/** Only vertical wheel presses are distinguishable. Arrow keys belong to the editor. */
export function wheelDirection(chunk: string): -1 | 0 | 1 {
  const sgr = SGR_MOUSE_REPORT.exec(chunk)
  const button = sgr?.[2] === 'M' ? Number(sgr[1]) : X10_MOUSE_REPORT.test(chunk) ? chunk.charCodeAt(3) - 32 : 0
  // Ignore Shift, Meta and Ctrl modifier bits, but preserve motion and horizontal wheels.
  const action = button & ~28
  return action === 64 ? -1 : action === 65 ? 1 : 0
}

/**
 * Presses closer together than this are one keystroke, not a confirmation.
 * A hand taps at 150ms or slower, so a real second press clears it, while the
 * repeats of a held key (20–100ms apart once repeating starts) never do.
 */
export const EXIT_CONFIRM_REPEAT_MS = 120

/**
 * How long a confirming press must stay quiet before the session leaves.
 * A tap ends when the key goes up; a held key does not. This window is longer
 * than any repeat interval a keyboard sends and short enough that a deliberate
 * second press still feels immediate.
 */
export const EXIT_CONFIRM_SETTLE_MS = 200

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
  return SGR_MOUSE_REPORT.test(chunk) || X10_MOUSE_REPORT.test(chunk)
    || /^\x1b\[[0-9;]*t$/u.test(chunk)
    || /^\x1b\[[0-9]+;[0-9]+R$/u.test(chunk)
    || /^\x1b\[[<>?][0-9;]*[a-zA-Z]$/u.test(chunk)
}

/** What one `Ctrl+C` key event is, as far as the terminal reports it. */
export type CtrlCEvent =
  /** The key went down: a tap, or the start of a hold. */
  | 'press'
  /** The terminal said this byte is the autorepeat of a key still held. */
  | 'repeat'
  /** The key went up. Only terminals reporting event types send this. */
  | 'release'

/**
 * Classify one chunk that is a `Ctrl+C`.
 *
 * Terminals speaking the Kitty keyboard protocol report the event type on the
 * sequence itself (`\x1b[99;5:2u` for a repeat, `:3u` for the release). Legacy
 * terminals send bare `\x03`, where all that distinguishes a hold is how many
 * bytes arrive together: several interrupt bytes in one chunk are one held
 * keystroke, never several taps.
 *
 * @param chunk - one decoded input chunk carrying `Ctrl+C`.
 * @returns the event it reports, `'press'` when it reports nothing.
 */
export function interruptEvent(chunk: string): CtrlCEvent {
  if (isKeyRelease(chunk)) return 'release'
  if (isKeyRepeat(chunk)) return 'repeat'
  // Legacy terminals send bare interrupt bytes with no event type, so all that
  // separates a hold from a tap is how many bytes arrived together.
  if (chunk.length > 1 && isInterruptBurst(chunk)) return 'repeat'
  return 'press'
}

/** What one `Ctrl+C` press means. */
export type ExitPress =
  /** Not armed before: the press armed the exit and must be announced. */
  | 'arm'
  /** A repeat or a release, or nothing armed: swallow it and change nothing. */
  | 'ignored'
  /** Part of a hold, or of the burst that carried the press: keep waiting. */
  | 'repeat'
  /** A real second press: wait out the settle window, then `settle()`. */
  | 'confirm'

/** Two-press `Ctrl+C` exit state, with the clock injected so it stays testable. */
export class ExitConfirm {
  private armed = false
  /** When the current confirmation started, while it may still be a hold. */
  private pendingAt: number | undefined
  /** When the last key-down was handled; only the leading gap consults it. */
  private lastPressAt: number | undefined
  /** A press before this instant cannot confirm: a hold just ended here. */
  private quietUntil = 0
  /**
   * Whether this terminal has reported a key-up. Then a fresh press is always a
   * new keystroke, however fast it follows the previous one, and the leading-gap
   * guess is not needed.
   */
  private reportsReleases = false

  /**
   * @param clock - monotonic millisecond source, `Date.now` by default.
   * @param repeatMs - the burst threshold, `EXIT_CONFIRM_REPEAT_MS` by default.
   * @param settleMs - the quiet window a confirmation must survive,
   *   `EXIT_CONFIRM_SETTLE_MS` by default.
   */
  constructor(
    private readonly clock: () => number = Date.now,
    private readonly repeatMs: number = EXIT_CONFIRM_REPEAT_MS,
    private readonly settleMs: number = EXIT_CONFIRM_SETTLE_MS,
  ) {}

  /** Whether the pending press would leave now. */
  get isArmed(): boolean {
    return this.armed
  }

  /**
   * Record one `Ctrl+C` event.
   *
   * @param event - what the terminal reported; `'press'` when it reports nothing.
   * @returns `'arm'` for the first press, `'confirm'` for a press that starts a
   *   confirmation, `'repeat'` for a byte of a hold or burst, and `'ignored'` for
   *   a release or a repeat with nothing armed.
   */
  press(event: CtrlCEvent = 'press'): ExitPress {
    // A release is the key going up, which is what makes a tap a tap: it can
    // neither arm nor confirm, and it must not drop a waiting confirmation —
    // the tap that confirms ends with exactly this event. Seeing one also tells
    // us the terminal reports event types, so presses it sends are real taps.
    if (event === 'release') {
      this.reportsReleases = true
      return 'ignored'
    }
    const at = this.clock()
    if (event === 'repeat') {
      // The terminal says the key is still down. Give up a confirmation that
      // was only waiting for silence, and keep the arming: this is one hold.
      if (this.pendingAt !== undefined) {
        this.pendingAt = undefined
        this.quietUntil = at + this.settleMs
        return 'repeat'
      }
      this.lastPressAt = at
      return this.armed ? 'repeat' : 'ignored'
    }
    const previous = this.lastPressAt
    this.lastPressAt = at
    if (!this.armed) {
      this.armed = true
      return 'arm'
    }
    if (this.pendingAt !== undefined) {
      // Another press inside the settle window: this was a held key, not a tap.
      this.pendingAt = undefined
      this.quietUntil = at + this.settleMs
      return 'repeat'
    }
    // Bytes closer together than a hand can tap belong to one keystroke: the
    // first repeat of a legacy hold arrives after the repeat delay, but the rest
    // follow at the repeat interval, and this is what swallows them. Terminals
    // reporting key-ups need none of it: a press is a press.
    if (!this.reportsReleases && previous !== undefined && at - previous < this.repeatMs) return 'repeat'
    if (at < this.quietUntil) return 'repeat'
    this.pendingAt = at
    return 'confirm'
  }

  /**
   * Take the confirmation, once its settle window has passed in silence.
   *
   * @returns `true` when the exit is now due, `false` when a later press or a
   *   disarm called it off.
   */
  settle(): boolean {
    if (this.pendingAt === undefined) return false
    this.pendingAt = undefined
    this.armed = false
    this.lastPressAt = undefined
    this.quietUntil = 0
    return true
  }

  /**
   * Drop a pending exit because the user did something else.
   *
   * @returns `true` when an armed exit was dropped, `false` when there was none
   *   (the caller then skips the repaint of the reminder row).
   */
  disarm(): boolean {
    this.lastPressAt = undefined
    this.pendingAt = undefined
    this.quietUntil = 0
    if (!this.armed) return false
    this.armed = false
    return true
  }
}
