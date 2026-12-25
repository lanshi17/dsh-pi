/**
 * Extended slow-backoff recovery for transient TLS/socket/stream drops and
 * upstream API queue/overload responses.
 *
 * DSH's `dsh-llm-retry` runs 5 fast retries across ~15 seconds, which often
 * finishes inside a single proxy failover, TLS handshake reset storm
 * (`ECONNRESET`), or brief upstream hiccup while pooled keep-alive sockets are
 * still draining. When `dsh-llm-retry` exhausts its normal budget and calls
 * `next()`, this configurable downstream hook adds a bounded slow-backoff
 * recovery window (exceeding Node/undici's 4s keepAliveTimeout so fresh TCP/TLS
 * connections are negotiated on every attempt).
 *
 * The same hook waits out upstream queue/overload responses (`RATE_LIMIT`,
 * `SERVER`, including HTTP 429/503 and provider `overloaded_error`): it honors
 * the provider's `Retry-After` (which DSH's normal retry policy declines when
 * it exceeds its local delay ceiling), otherwise backs off exponentially with
 * jitter. Every wait is bounded by config and cancelled by the turn signal.
 *
 * Applies uniformly across interactive TUI, headless, RPC, SDK, and ACP.
 *
 * @module dsh-pi/transport-recovery
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, RequestFinishAction } from '@deepseek-ai/dsh-agent'
import type { ResolvedConfig } from '../shared/config/config.js'
import type { LoggerLike } from '../shared/contracts/contracts.js'

const TRANSPORT_RECOVERY_CODES = new Set(['TRANSPORT', 'TIMEOUT', 'STREAM_CLOSED'])
const QUEUE_WAIT_CODES = new Set(['RATE_LIMIT', 'SERVER'])
const MAX_TRANSPORT_RECOVERY_DELAY_MS = 60_000
const DEFAULT_QUEUE_WAIT_MAX_DELAY_MS = 300_000
const JITTER_RATIO = 0.1
type RecoveryKind = 'transport' | 'queue'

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

type SessionRecoveryState = Partial<Record<RecoveryKind, RecoveryStepState>>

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
  const linear = Math.min(baseDelayMs * Math.max(1, attempt), MAX_TRANSPORT_RECOVERY_DELAY_MS)
  const jitter = 1 - JITTER_RATIO + 2 * JITTER_RATIO * random()
  return Math.max(1, Math.min(Math.round(linear * jitter), MAX_TRANSPORT_RECOVERY_DELAY_MS))
}

/** Compute one bounded queue wait; a provider Retry-After wins over local backoff. */
export function queueWaitDelayMs(
  baseDelayMs: number,
  attempt: number,
  providerRetryAfterMs: number | undefined,
  random: () => number = Math.random,
  maxDelayMs = DEFAULT_QUEUE_WAIT_MAX_DELAY_MS,
): number {
  if (providerRetryAfterMs !== undefined && Number.isFinite(providerRetryAfterMs) && providerRetryAfterMs > 0) {
    return Math.max(1, Math.min(Math.round(providerRetryAfterMs), maxDelayMs))
  }
  const exponent = Math.min(Math.max(0, attempt - 1), 20)
  const exponential = Math.min(baseDelayMs * 2 ** exponent, maxDelayMs)
  const jitter = 1 - JITTER_RATIO + 2 * JITTER_RATIO * random()
  return Math.max(1, Math.min(Math.round(exponential * jitter), maxDelayMs))
}

/**
 * Install the downstream `agent/request-finish` recovery listener.
 *
 * @param ctx - plugin context owning the listener and active waits.
 * @param config - live resolved plugin config (`transportRecoveryRetries`,
 *   `transportRecoveryDelayMs`, `queueWaitRetries`, `queueWaitDelayMs`, `queueWaitMaxDelayMs`).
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
  const sessions = new WeakMap<object, SessionRecoveryState>()
  const lifetime = new AbortController()
  let effectInstalled = false
  const ensureLifetimeEffect = (): void => {
    if (effectInstalled) return
    effectInstalled = true
    ctx.effect(() => () => {
      lifetime.abort(new Error('dsh-pi transport recovery disposed'))
    }, 'dsh-pi transport recovery')
  }

  ctx.on('agent/request-finish', async (payload, next): Promise<RequestFinishAction> => {
    const downstream = await next()
    if (downstream?.kind === 'retry') return downstream
    if (payload.signal.aborted || lifetime.signal.aborted) return downstream
    if (payload.retryPolicy?.mode === 'always') return downstream

    if (payload.reason.kind !== 'error' && payload.reason.kind !== 'aborted') return downstream
    const failure = payload.reason.failure
    const kind: RecoveryKind | undefined = TRANSPORT_RECOVERY_CODES.has(failure.code)
      ? 'transport'
      : QUEUE_WAIT_CODES.has(failure.code) ? 'queue' : undefined
    if (kind === undefined) return downstream

    const maxAttempts = kind === 'queue' ? config.queueWaitRetries : config.transportRecoveryRetries
    if (maxAttempts <= 0) return downstream

    const key: object = (payload.agent as Agent).session ?? payload.agent
    const state = sessions.get(key) ?? {}
    const prior = state[kind]
    const sameStep = prior !== undefined && prior.turn === payload.turn && prior.step === payload.step
    const attempt = sameStep ? prior.attempts + 1 : 1
    if (attempt > maxAttempts) return downstream

    ensureLifetimeEffect()
    sessions.set(key, { ...state, [kind]: { turn: payload.turn, step: payload.step, attempts: attempt } })
    const delayMs = kind === 'queue'
      ? queueWaitDelayMs(config.queueWaitDelayMs, attempt, failure.providerRetryAfterMs, random, config.queueWaitMaxDelayMs)
      : recoveryDelayMs(config.transportRecoveryDelayMs, attempt, random)
    const message = failure.message
    const label = kind === 'queue' ? 'upstream queue wait' : 'transport recovery'
    logger.warn?.(
      `dsh-pi: ${label} (${attempt}/${maxAttempts}) in ${delayMs}ms after ${failure.code}: ${message}`,
    )
    ctx.emit('dsh-pi/transport-recovery', {
      agent: payload.agent,
      kind,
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
