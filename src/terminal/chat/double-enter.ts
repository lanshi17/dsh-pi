/**
 * Double-Enter gesture: two Enter taps close together interrupt a running turn
 * and flush the pending message queue.
 *
 * A held Enter repeats quickly once the keyboard's delay passes, so the second
 * press only starts a short quiet window before the action fires. Further
 * presses inside that window (or typed Kitty protocol repeats) turn the gesture
 * into a burst, which needs a full gap before another double tap can arm.
 *
 * @module dsh-pi/terminal/chat/double-enter
 */

import { Key, matchesKey, parseKittySequence } from '#omp-tui'
import { isTerminalReport } from './exit-confirm.ts'

/** Default maximum gap between the two Enter presses. */
export const DEFAULT_DOUBLE_ENTER_MS = 350

/**
 * Quiet window after the second Enter before the action fires, so a held key's
 * autorepeat cancels the gesture before it interrupts the turn.
 */
export const DOUBLE_ENTER_SETTLE_MS = 120

/** Timer seam for tests; the default uses an unref'd Node timer. */
export interface DoubleEnterTimers {
  schedule(fn: () => void, ms: number): unknown
  cancel(handle: unknown): void
}

export interface DoubleEnterOptions {
  /** Maximum gap between taps in milliseconds; values <= 0 disable the gesture. */
  readonly windowMs?: number
  /** Quiet period after the second tap before firing. */
  readonly settleMs?: number
  readonly clock?: () => number
  readonly timers?: DoubleEnterTimers
}

const DEFAULT_TIMERS: DoubleEnterTimers = {
  schedule(fn, ms) {
    const timer = setTimeout(fn, ms)
    timer.unref()
    return timer
  },
  cancel(handle) {
    clearTimeout(handle as NodeJS.Timeout)
  },
}

/** What one input chunk means to the double-Enter gesture. */
export type DoubleEnterInput =
  | { readonly kind: 'enter'; readonly event: 'press' | 'repeat' | 'release' }
  | { readonly kind: 'other' }
  | { readonly kind: 'terminal-report' }

/**
 * Classify one input chunk as a plain Enter event, another keystroke, or a
 * terminal reply that is not a keystroke at all.
 */
export function classifyDoubleEnterInput(data: string): DoubleEnterInput {
  const kitty = parseKittySequence(data)
  if (kitty !== null) {
    const codepoint = kitty.codepoint
    const modifiers = (kitty.modifier ?? 0) & ~(64 + 128)
    if (modifiers === 0 && (codepoint === 13 || codepoint === 57414)) {
      if (kitty.eventType === 2) return { kind: 'enter', event: 'repeat' }
      if (kitty.eventType === 3) return { kind: 'enter', event: 'release' }
      return { kind: 'enter', event: 'press' }
    }
  }
  if (matchesKey(data, Key.enter)) return { kind: 'enter', event: 'press' }
  if (isTerminalReport(data)) return { kind: 'terminal-report' }
  return { kind: 'other' }
}

/**
 * Resolves after two real Enter taps and a quiet settle window.
 *
 * Call {@link handle} for every input chunk while the editor owns it.
 * `handle` returns `true` when the chunk was consumed as part of the gesture.
 */
export class DoubleEnter {
  private readonly windowMs: number
  private readonly settleMs: number
  private readonly clock: () => number
  private readonly timers: DoubleEnterTimers
  private lastPressAt: number | undefined
  private pending: unknown
  private pendingActive = false
  private burst = false

  constructor(
    private readonly onDouble: () => void,
    options: DoubleEnterOptions = {},
  ) {
    this.windowMs = options.windowMs ?? DEFAULT_DOUBLE_ENTER_MS
    this.settleMs = options.settleMs ?? DOUBLE_ENTER_SETTLE_MS
    this.clock = options.clock ?? Date.now
    this.timers = options.timers ?? DEFAULT_TIMERS
  }

  /** Cancel any armed or settling gesture. */
  reset(): void {
    this.clearPending()
    this.lastPressAt = undefined
    this.burst = false
  }

  /** Release a pending timer; the owner calls this on teardown. */
  dispose(): void {
    this.reset()
  }

  /**
   * Observe one input chunk.
   * @returns whether the caller should consume the chunk.
   */
  handle(data: string): boolean {
    if (this.windowMs <= 0) return false
    const input = classifyDoubleEnterInput(data)
    if (input.kind === 'terminal-report') return false
    if (input.kind === 'other') {
      this.reset()
      return false
    }
    if (input.event === 'release') return false
    const time = this.clock()
    if (input.event === 'repeat') {
      this.clearPending()
      this.lastPressAt = time
      this.burst = true
      return false
    }
    if (this.pendingActive) {
      // A third press before the quiet window closes is a held key or a rapid
      // burst, never a second tap.
      this.clearPending()
      this.lastPressAt = time
      this.burst = true
      return true
    }
    if (this.burst) {
      if (this.lastPressAt !== undefined && time - this.lastPressAt > this.windowMs) {
        this.burst = false
        this.lastPressAt = time
        return false
      }
      this.lastPressAt = time
      return true
    }
    if (this.lastPressAt !== undefined && time - this.lastPressAt <= this.windowMs) {
      this.lastPressAt = time
      this.pendingActive = true
      this.pending = this.timers.schedule(() => {
        this.pendingActive = false
        this.pending = undefined
        this.lastPressAt = undefined
        this.burst = false
        this.onDouble()
      }, Math.min(this.settleMs, this.windowMs))
      return true
    }
    this.lastPressAt = time
    return false
  }

  private clearPending(): void {
    if (!this.pendingActive) return
    this.timers.cancel(this.pending)
    this.pending = undefined
    this.pendingActive = false
  }
}
