/**
 * Extended slow-backoff recovery for transient TLS/socket/stream drops.
 *
 * DSH's `dsh-llm-retry` runs 5 fast retries across ~15 seconds, which often
 * finishes inside a single proxy failover, TLS handshake reset storm
 * (`ECONNRESET`), or brief upstream hiccup while pooled keep-alive sockets are
 * still draining. When `dsh-llm-retry` exhausts its normal budget and calls
 * `next()`, this configurable downstream hook adds a bounded slow-backoff
 * recovery window (exceeding Node/undici's 4s keepAliveTimeout so fresh TCP/TLS
 * connections are negotiated on every attempt).
 *
 * Applies uniformly across interactive TUI, headless, RPC, SDK, and ACP.
 *
 * @module dsh-pi/transport-recovery
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, RequestErrorAction } from '@deepseek-ai/dsh-agent'
import type { ResolvedConfig } from './config.js'
import type { LoggerLike } from './contracts.js'

const RECOVERABLE_CODES = new Set(['TRANSPORT', 'TIMEOUT', 'STREAM_CLOSED'])
const MAX_RECOVERY_DELAY_MS = 60_000
const JITTER_RATIO = 0.1

/** Deterministic hooks for tests. */
export interface TransportRecoveryInternals {
  readonly random?: () => number
  readonly sleep?: (delayMs: number, signal: AbortSignal) => Promise<boolean>
}

interface RecoveryStepState {
  turn: number
  step: number
  attempts: number
}

function cancellableSleep(delayMs: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(true)
    }, delayMs)
    timer.unref()
    function onAbort(): void {
      clearTimeout(timer)
      resolve(false)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Compute one bounded, jittered integer-millisecond recovery delay. */
export function recoveryDelayMs(baseDelayMs: number, attempt: number, random: () => number = Math.random): number {
  const linear = Math.min(baseDelayMs * Math.max(1, attempt), MAX_RECOVERY_DELAY_MS)
  const jitter = 1 - JITTER_RATIO + 2 * JITTER_RATIO * random()
  return Math.max(1, Math.min(Math.round(linear * jitter), MAX_RECOVERY_DELAY_MS))
}

/**
 * Install the downstream `agent/request-error` recovery listener.
 *
 * @param ctx - plugin context owning the listener and active waits.
 * @param config - live resolved plugin config (`transportRecoveryRetries`, `transportRecoveryDelayMs`).
 * @param logger - optional diagnostic logger.
 * @param internals - optional test overrides for randomness and timer waits.
 */
export function registerTransportRecovery(
  ctx: Context,
  config: ResolvedConfig,
  logger: LoggerLike,
  internals: TransportRecoveryInternals = {},
): void {
  const random = internals.random ?? Math.random
  const sleep = internals.sleep ?? cancellableSleep
  const sessions = new WeakMap<object, RecoveryStepState>()
  const lifetime = new AbortController()
  let effectInstalled = false
  const ensureLifetimeEffect = (): void => {
    if (effectInstalled) return
    effectInstalled = true
    ctx.effect(() => () => {
      lifetime.abort(new Error('dsh-pi transport recovery disposed'))
    }, 'dsh-pi transport recovery')
  }

  ctx.on('agent/request-error', async (payload, next): Promise<RequestErrorAction> => {
    const downstream = await next()
    if (downstream?.kind === 'retry') return downstream
    if (payload.signal.aborted || lifetime.signal.aborted) return downstream
    if (payload.retryPolicy?.mode === 'always') return downstream

    const maxAttempts = config.transportRecoveryRetries
    if (maxAttempts <= 0) return downstream
    if (!RECOVERABLE_CODES.has(payload.failure.code)) return downstream

    const key: object = (payload.agent as Agent).session ?? payload.agent
    const prior = sessions.get(key)
    const sameStep = prior !== undefined && prior.turn === payload.turn && prior.step === payload.step
    const attempt = sameStep ? prior.attempts + 1 : 1
    if (attempt > maxAttempts) return downstream

    ensureLifetimeEffect()
    sessions.set(key, { turn: payload.turn, step: payload.step, attempts: attempt })
    const delayMs = recoveryDelayMs(config.transportRecoveryDelayMs, attempt, random)
    const message = payload.failure.message
    logger.warn?.(
      `dsh-pi: transport recovery (${attempt}/${maxAttempts}) in ${delayMs}ms after ${payload.failure.code}: ${message}`,
    )
    ctx.emit('dsh-pi/transport-recovery', {
      agent: payload.agent,
      attempt,
      maxAttempts,
      delayMs,
      message,
    })

    const fused = AbortSignal.any([payload.signal, lifetime.signal])
    const completed = await sleep(delayMs, fused)
    if (!completed || fused.aborted) return undefined
    return { kind: 'retry' }
  })
}
