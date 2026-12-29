/**
 * API-key rotation for model calls.
 *
 * A key-scoped provider failure — authentication (`AUTH` / `INVALID_CREDENTIAL`,
 * HTTP 401/403), exhausted quota (`QUOTA` / `ACCOUNT_QUOTA`, HTTP 402, quota
 * wording), rate limiting (`RATE_LIMIT`, HTTP 429), or an upstream server
 * failure (`SERVER`, HTTP 5xx) — rotates to the provider's next configured key
 * before any agent-level retry policy sees the failure. It wraps the host's
 * stream entry point so every key attempt composes a fresh `llm/stream`
 * waterfall (a Cordis listener may only call `next()` once), re-reads the
 * effective route after routing listeners run, and retries only before the
 * failed attempt emitted substantive output. Each attempt carries its selected
 * key through AsyncLocalStorage so the pi-ai adapter, the direct DeepSeek
 * adapters and the credential provider agree on the same key.
 *
 * @module dsh-pi/provider-key-rotation
 */

import { symbols, type Context } from '@deepseek-ai/cordis'
import { isQuotaExceededError, type GenerateOptions, type LlmFailure, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { LoggerLike } from '../../shared/contracts/contracts.js'
import { getService, whenService } from '../../shared/contracts/services.js'
import { readProviderProfiles } from '../../shared/providers/provider-profiles.js'
import { providerCatalogEntry } from '../../shared/providers/provider-catalog.js'
import {
  currentProviderKeyAttempt,
  runWithProviderKeyAttempt,
  type ProviderKeyAttempt,
} from '../../shared/providers/provider-key-attempt.js'
import {
  resolveProviderKeySlots,
  type ProviderKeySlot,
} from './provider-keys.js'
import { isRecord } from '../../shared/contracts/guards.js'

/** Provider routes and keys selected by successive auth failures. */
export class ProviderKeyRotator {
  private readonly active = new Map<string, number>()

  /** Active key position (0-based) for one route's current key count. */
  slotIndex(baseRef: string, count: number): number {
    if (count <= 0) return 0
    const current = this.active.get(baseRef) ?? 0
    return ((current % count) + count) % count
  }

  /** Record the key position that served a request. */
  setActive(baseRef: string, position: number): void {
    this.active.set(baseRef, position)
  }

  /** Next key position not yet tried in this request, if any. */
  nextIndex(baseRef: string, count: number, tried: ReadonlySet<number>): number | undefined {
    const start = this.slotIndex(baseRef, count)
    for (let step = 0; step < count; step += 1) {
      const position = (start + step) % count
      if (!tried.has(position)) return position
    }
    return undefined
  }

  /** Forget learned failures, e.g. after a credential was updated. */
  reset(baseRef?: string): void {
    if (baseRef === undefined) this.active.clear()
    else this.active.delete(baseRef)
  }
}

const AUTH_CODES = new Set(['AUTH', 'INVALID_CREDENTIAL', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID'])
const KEY_ROTATION_CODES: Readonly<Record<string, true>> = {
  QUOTA: true,
  ACCOUNT_QUOTA: true,
  RATE_LIMIT: true,
  SERVER: true,
}

/** Whether a provider failure means the key itself was rejected. */
export function isProviderKeyAuthFailure(failure: Pick<LlmFailure, 'code' | 'message' | 'status'>): boolean {
  return AUTH_CODES.has(failure.code)
    || failure.code === 'HTTP_401'
    || failure.code === 'HTTP_403'
    || failure.status === 401
    || failure.status === 403
}

/** Whether a provider failure should try the provider's next configured key. */
export function isProviderKeyRotationFailure(
  failure: Pick<LlmFailure, 'code' | 'message' | 'status'>,
): boolean {
  if (isProviderKeyAuthFailure(failure)) return true
  if (KEY_ROTATION_CODES[failure.code] === true || isQuotaExceededError(failure.message)) return true
  const match = /^HTTP_(\d{3})$/u.exec(failure.code)
  const status = failure.status ?? (match === null ? undefined : Number(match[1]))
  return status === 402 || status === 429 || (status !== undefined && status >= 500 && status <= 599)
}

function rotationFailureOfChunk(chunk: StreamChunk): LlmFailure | undefined {
  if (chunk.type !== 'finish' || chunk.reason.kind !== 'error') return undefined
  return isProviderKeyRotationFailure(chunk.reason.failure) ? chunk.reason.failure : undefined
}

function rotationErrorFailure(error: unknown): LlmFailure | undefined {
  if (!isRecord(error)) return undefined
  const failure = error['failure']
  if (isRecord(failure) && typeof failure['code'] === 'string' && typeof failure['message'] === 'string') {
    const status = typeof failure['status'] === 'number' ? failure['status'] : undefined
    const candidate: LlmFailure = {
      code: failure['code'],
      message: failure['message'],
      ...status === undefined ? {} : { status },
    }
    return isProviderKeyRotationFailure(candidate) ? candidate : undefined
  }
  const code = error['code']
  const status = error['status']
  if (typeof code === 'string' && typeof error['message'] === 'string') {
    const candidate: LlmFailure = {
      code,
      message: error['message'],
      ...typeof status === 'number' ? { status } : {},
    }
    if (isProviderKeyRotationFailure(candidate)) return candidate
  }
  return undefined
}

function applyAttemptKey(headers: Headers, api: string, baseURL: string, key: string): void {
  if (api === 'anthropic-messages') {
    let official = false
    try {
      official = new URL(baseURL).hostname.toLowerCase() === 'api.anthropic.com'
    } catch {
      // A malformed base URL fails earlier in the adapter.
    }
    if (official) {
      headers.set('x-api-key', key)
    } else {
      headers.set('authorization', `Bearer ${key}`)
    }
    return
  }
  if (api === 'google-generative-ai' || api === 'google-vertex') {
    headers.set('x-goog-api-key', key)
    return
  }
  headers.set('authorization', `Bearer ${key}`)
}

function routeProfile(ctx: Context, provider: string): Record<string, unknown> | undefined {
  const profile = readProviderProfiles(ctx).get(provider)
  return profile !== undefined ? profile : providerCatalogEntry(provider)
}

function routeBaseRef(ctx: Context, provider: string): string | undefined {
  const profile = routeProfile(ctx, provider)
  return typeof profile?.['apiKeyEnv'] === 'string' && profile['apiKeyEnv'] !== ''
    ? profile['apiKeyEnv']
    : undefined
}

function profileApi(provider: string, profile: Record<string, unknown> | undefined): string {
  if (typeof profile?.['api'] === 'string' && profile['api'] !== '') return profile['api']
  return providerCatalogEntry(provider)?.['api'] === undefined
    ? ''
    : String(providerCatalogEntry(provider)!['api'])
}

function profileBaseURL(provider: string, profile: Record<string, unknown> | undefined, fallback: string): string {
  if (typeof profile?.['baseURL'] === 'string' && profile['baseURL'] !== '') return profile['baseURL']
  const catalog = providerCatalogEntry(provider)?.['baseUrl']
  return typeof catalog === 'string' && catalog !== '' ? catalog : fallback
}

const MAX_KEY_ROTATION_ATTEMPTS = 64

function triedSlots(map: Map<string, Set<number>>, baseRef: string): Set<number> {
  let tried = map.get(baseRef)
  if (tried === undefined) {
    tried = new Set()
    map.set(baseRef, tried)
  }
  return tried
}

/**
 * Choose the next key for the route that actually served the failed attempt.
 *
 * A `llm/stream` routing listener may rewrite `options.provider` while the
 * request is being composed or consumed. The failed request then resolved the
 * replacement route's active credential from the store, not the original
 * route's attempt, so mark that new route's active slot as tried before
 * advancing it. Returns whether another key attempt should be made.
 */
async function planKeyRetry(
  ctx: Context,
  rotator: ProviderKeyRotator,
  logger: LoggerLike | undefined,
  provider: string,
  attempt: ProviderKeyAttempt | undefined,
  position: number | undefined,
  triedByBaseRef: Map<string, Set<number>>,
): Promise<boolean> {
  const baseRef = routeBaseRef(ctx, provider)
  if (baseRef === undefined) return false
  let slots: ProviderKeySlot[]
  try {
    slots = await resolveProviderKeySlots(ctx, baseRef)
  } catch {
    return false
  }
  if (slots.length <= 1) return false
  const tried = triedSlots(triedByBaseRef, baseRef)
  let failedPosition: number
  if (attempt !== undefined && attempt.baseRef === baseRef && position !== undefined) {
    failedPosition = position
  } else {
    // The route changed after the attempt was selected (or the old route had
    // only one slot), so this route used its active store key on the wire.
    failedPosition = rotator.slotIndex(baseRef, slots.length)
    tried.add(failedPosition)
  }
  const nextPosition = rotator.nextIndex(baseRef, slots.length, tried)
  if (nextPosition === undefined) return false
  rotator.setActive(baseRef, nextPosition)
  const failedSlot = slots[failedPosition] ?? slots[position ?? 0]
  const nextSlot = slots[nextPosition]!
  logger?.warn?.(
    `dsh-pi: ${baseRef} key #${String(failedSlot?.index ?? attempt?.index ?? 0)} failed; rotating to key #${String(nextSlot.index)}`,
  )
  return true
}

/**
 * Retry one stream call with each configured key of the route that actually
 * handles it. `open` must start a fresh downstream waterfall chain, because
 * Cordis allows `next()` once per listener invocation.
 */
async function* rotateProviderKeys(
  ctx: Context,
  rotator: ProviderKeyRotator,
  logger: LoggerLike | undefined,
  options: GenerateOptions,
  open: () => AsyncIterable<StreamChunk>,
): AsyncGenerator<StreamChunk> {
  const triedByBaseRef = new Map<string, Set<number>>()
  for (let round = 0; round < MAX_KEY_ROTATION_ATTEMPTS; round += 1) {
    const iterable = open()
    // Routing listeners run while the waterfall chain is composed, so read the
    // route after `open()` rather than before it.
    const baseRef = routeBaseRef(ctx, options.provider)
    let slots: ProviderKeySlot[] = []
    if (baseRef !== undefined) {
      try {
        slots = await resolveProviderKeySlots(ctx, baseRef)
      } catch {
        slots = []
      }
    }
    const tried = baseRef === undefined ? undefined : triedSlots(triedByBaseRef, baseRef)
    const position = baseRef === undefined || slots.length <= 1 || tried === undefined
      ? undefined
      : rotator.nextIndex(baseRef, slots.length, tried)
    let attempt: ProviderKeyAttempt | undefined
    if (baseRef !== undefined && position !== undefined && slots[position] !== undefined) {
      tried!.add(position)
      const slot = slots[position]!
      attempt = { baseRef, index: slot.index, key: slot.value! }
    }
    const run = <T>(operation: () => T): T =>
      attempt === undefined ? operation() : runWithProviderKeyAttempt(attempt, operation)
    const iterator = run(() => iterable[Symbol.asyncIterator]())
    const closeIterator = async (): Promise<void> => {
      try {
        await run(() => iterator.return?.(undefined) ?? Promise.resolve(undefined))
      } catch {
        // The failed stream is already closing; its cleanup failure cannot change the next key attempt.
      }
    }
    let committed = false
    let retried = false
    let thrown: unknown
    try {
      for (;;) {
        const step = await run(() => iterator.next())
        if (step.done) break
        const chunk = step.value
        if (!committed) {
          const failure = rotationFailureOfChunk(chunk)
          if (failure !== undefined) {
            const retry = round + 1 < MAX_KEY_ROTATION_ATTEMPTS
              && options.signal?.aborted !== true
              && await planKeyRetry(ctx, rotator, logger, options.provider, attempt, position, triedByBaseRef)
            if (retry) {
              await closeIterator()
              retried = true
              break
            }
            await closeIterator()
            yield chunk
            return
          }
          if (chunk.type !== 'finish') committed = true
        }
        yield chunk
      }
    } catch (error) {
      thrown = error
    }
    if (retried) continue
    if (thrown !== undefined) {
      if (options.signal?.aborted !== true
        && rotationErrorFailure(thrown) !== undefined
        && round + 1 < MAX_KEY_ROTATION_ATTEMPTS
        && await planKeyRetry(ctx, rotator, logger, options.provider, attempt, position, triedByBaseRef)) {
        continue
      }
      throw thrown
    }
    // A failed pre-output auth attempt already rotated to the next key above;
    // the loop exits without reaching this point when there was no retry.
    if (attempt !== undefined && baseRef !== undefined && position !== undefined) {
      const effectiveBaseRef = routeBaseRef(ctx, options.provider)
      if (effectiveBaseRef === attempt.baseRef) rotator.setActive(baseRef, position)
    }
    return
  }
}

interface LlmRuntimeLike {
  streamWithRegistration?: (options: GenerateOptions, prepared: unknown) => AsyncIterable<StreamChunk>
  [symbols.original]?: LlmRuntimeLike
}

function installLlmStreamRetry(
  ctx: Context,
  rotator: ProviderKeyRotator,
  logger: LoggerLike | undefined,
): (() => void) | undefined {
  const service = getService<LlmRuntimeLike>(ctx, 'llm')
  const raw = service?.[symbols.original] ?? service
  const original = raw?.streamWithRegistration
  if (raw === undefined || typeof original !== 'function') return undefined
  const previous = Object.getOwnPropertyDescriptor(raw, 'streamWithRegistration')
  const wrapper = (options: GenerateOptions, prepared: unknown): AsyncIterable<StreamChunk> =>
    rotateProviderKeys(ctx, rotator, logger, options, () => original.call(raw, options, prepared))
  raw.streamWithRegistration = wrapper
  const restore = (): void => {
    if (raw.streamWithRegistration !== wrapper) return
    if (previous === undefined) delete raw.streamWithRegistration
    else Object.defineProperty(raw, 'streamWithRegistration', previous)
  }
  ctx.effect(() => restore, 'dsh-pi provider key rotation')
  return restore
}

/** Install api-key rotation on the host row. */
export function registerProviderKeyRotation(ctx: Context, logger?: LoggerLike): void {
  const rotator = new ProviderKeyRotator()

  ctx.on('credentials/reference-updated', () => {
    rotator.reset()
  })

  // pi-ai applies configured headers over its own auth header on every
  // protocol. The attempt key replaces the auth value for providers with more
  // than one configured key.
  ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
    const prepared = next()
    const attempt = currentProviderKeyAttempt()
    if (attempt === undefined) return prepared
    const profile = routeProfile(ctx, request.provider)
    if (typeof profile?.['apiKeyEnv'] !== 'string' || profile['apiKeyEnv'] !== attempt.baseRef) return prepared
    applyAttemptKey(
      prepared,
      profileApi(request.provider, profile),
      request.baseURL || profileBaseURL(request.provider, profile, request.baseURL),
      attempt.key,
    )
    return prepared
  }, { prepend: true })

  const fallback = ctx.on('llm/stream', (options, next) =>
    rotateProviderKeys(ctx, rotator, logger, options, () => next()), { prepend: true })
  const disposeFallback = (): void => {
    fallback?.()
  }
  if (installLlmStreamRetry(ctx, rotator, logger) !== undefined) {
    disposeFallback()
    return
  }
  // The llm service may mount after this host row. Prefer the stream retry
  // wrapper as soon as it appears, because Cordis only allows a waterfall
  // listener to call `next()` once.
  whenService(ctx, 'llm', () => {
    if (installLlmStreamRetry(ctx, rotator, logger) !== undefined) disposeFallback()
  })
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Header preparation hook installed by `dsh-llm-pi-ai`; this listener
     * replaces the authentication header with the attempt's API-key slot.
     * @mode waterfall
     */
    'llm-pi-ai/request-headers'(
      request: { readonly provider: string; readonly model: string; readonly baseURL: string },
      headers: Headers,
      next: () => Headers,
    ): Headers
  }
}
