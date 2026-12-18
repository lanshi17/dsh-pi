/**
 * Blocking-question deadline observer for the interactive question queue.
 *
 * DSH 0.3.0-rc.4 lets a blocking question carry a Host-enforced deadline.
 * Clients observe the remaining time through `watchTimeout` and can disable
 * expiry through `holdTimeout` while keeping the question answerable. The
 * observer keeps the countdown in sync with the Host without owning the timer:
 * expiry, cancellation and settlement still belong to DSH.
 *
 * @module dsh-pi/terminal/chat/question-timeout
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { QuestionTimeoutEvent, QuestionTimeoutId } from '@deepseek-ai/dsh-user-questions'

/** Minimal `ctx.userQuestions` surface needed to observe a blocking deadline. */
export interface QuestionTimeoutService {
  watchTimeout(agent: Agent, id: QuestionTimeoutId, signal: AbortSignal): AsyncIterable<QuestionTimeoutEvent>
  holdTimeout(agent: Agent, id: QuestionTimeoutId): boolean
}

/** Presentational view of one blocking deadline consumed by the question dialog. */
export interface QuestionCountdown {
  /**
   * Remaining time before the Host auto-rejects the question.
   * @returns milliseconds, or `undefined` while held, expired, or unavailable.
   */
  remainingMs(): number | undefined
  /** Permanently disable the Host deadline; repeated calls are no-ops. */
  hold(): void
  /** Stop observing and release the local interval. */
  dispose(): void
}

/** Options for observing one Host question deadline. */
export interface QuestionTimeoutOptions {
  /** Live `ctx.userQuestions` service; older hosts may omit the timeout methods. */
  readonly service: Partial<QuestionTimeoutService> | undefined
  /** Agent that owns the pending question. */
  readonly agent: Agent
  /** Host-issued deadline identity. */
  readonly id: QuestionTimeoutId
  /** Invoked when the displayed whole-second countdown changes or expiry is held. */
  readonly onChange: () => void
  /** Clock override for tests; `Date.now` by default. */
  readonly now?: () => number
  /** Local redraw interval; one second by default to match the Host countdown. */
  readonly tickMs?: number
}

/**
 * Observe a blocking question deadline without taking ownership of it.
 * @param options - service, request identity, agent and redraw callback.
 * @returns a disposable countdown that can hold the Host deadline.
 */
export function watchQuestionTimeout(options: QuestionTimeoutOptions): QuestionCountdown {
  const { service, agent, id, onChange } = options
  const now = options.now ?? Date.now
  const tickMs = options.tickMs ?? 1000
  const controller = new AbortController()
  let disposed = false
  let held = false
  let deadline: number | undefined
  let remaining: number | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  const stopTimer = (): void => {
    if (timer === undefined) return
    clearInterval(timer)
    timer = undefined
  }

  const notify = (): void => {
    if (disposed) return
    try {
      onChange()
    } catch {
      // Presentation callbacks are contained; the Host deadline still owns expiry.
    }
  }

  const tick = (): void => {
    if (disposed || held || deadline === undefined) return
    const next = Math.max(0, deadline - now())
    const previous = remaining
    remaining = next
    if (next === 0) stopTimer()
    const wasSeconds = previous === undefined ? undefined : Math.ceil(previous / 1000)
    if (wasSeconds !== Math.ceil(next / 1000)) notify()
  }

  const startTimer = (): void => {
    if (timer !== undefined || disposed || held || deadline === undefined) return
    timer = setInterval(tick, tickMs)
    // The terminal loop owns process lifetime; a stray test watcher must not.
    const handle = timer as { unref?: () => void }
    handle.unref?.()
  }

  const markHeld = (): void => {
    if (held) return
    held = true
    deadline = undefined
    remaining = undefined
    stopTimer()
    notify()
  }

  const watch = async (): Promise<void> => {
    if (service === undefined || typeof service.watchTimeout !== 'function') return
    try {
      for await (const event of service.watchTimeout(agent, id, controller.signal)) {
        if (disposed) return
        if ('held' in event) {
          markHeld()
          return
        }
        const initial = Number.isFinite(event.remainingMs) ? Math.max(0, event.remainingMs) : 0
        deadline = now() + initial
        remaining = deadline - now()
        notify()
        startTimer()
      }
      if (!disposed && !held) {
        deadline = undefined
        remaining = undefined
        stopTimer()
        notify()
      }
    } catch {
      if (disposed || controller.signal.aborted) return
      // A failed stream never pauses the Host deadline. Retain the last known
      // countdown and hold action when an initial frame already arrived.
    }
  }

  void watch()

  return {
    remainingMs(): number | undefined {
      return disposed || held ? undefined : remaining
    },
    hold(): void {
      if (disposed || held || service === undefined || typeof service.holdTimeout !== 'function') return
      let accepted = false
      try {
        accepted = service.holdTimeout(agent, id) === true
      } catch {
        return
      }
      if (!accepted) return
      markHeld()
      controller.abort()
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      deadline = undefined
      remaining = undefined
      stopTimer()
      controller.abort()
    },
  }
}
