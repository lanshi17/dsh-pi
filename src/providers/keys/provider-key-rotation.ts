/**
 * API-key failover for model calls.
 *
 * An authentication failure (`AUTH` / `INVALID_CREDENTIAL`, HTTP 401/403)
 * rotates to the provider's next configured key before any agent-level retry
 * policy sees the failure. The wrapper sits outermost on the `llm/stream`
 * waterfall and retries only before the failed attempt emitted substantive
 * output. Each attempt carries its selected key through AsyncLocalStorage so
 * the pi-ai adapter, the direct DeepSeek adapters and the credential provider
 * agree on the same key.
 *
 * @module dsh-pi/provider-key-rotation
 */

import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, LlmFailure, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { LoggerLike } from '../../shared/contracts/contracts.js'
import { readProviderProfiles } from '../../shared/providers/provider-profiles.js'
import { providerCatalogEntry } from '../../shared/providers/provider-catalog.js'
import {
  currentProviderKeyAttempt,
  runWithProviderKeyAttempt,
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

/** Whether a provider failure means the key itself was rejected. */
export function isProviderKeyAuthFailure(failure: Pick<LlmFailure, 'code' | 'message' | 'status'>): boolean {
  return AUTH_CODES.has(failure.code)
    || failure.code === 'HTTP_401'
    || failure.code === 'HTTP_403'
    || failure.status === 401
    || failure.status === 403
}

function authFailureOfChunk(chunk: StreamChunk): LlmFailure | undefined {
  if (chunk.type !== 'finish' || chunk.reason.kind !== 'error') return undefined
  return isProviderKeyAuthFailure(chunk.reason.failure) ? chunk.reason.failure : undefined
}

function authErrorFailure(error: unknown): LlmFailure | undefined {
  if (!isRecord(error)) return undefined
  const failure = error['failure']
  if (isRecord(failure) && typeof failure['code'] === 'string' && typeof failure['message'] === 'string') {
    const status = typeof failure['status'] === 'number' ? failure['status'] : undefined
    const candidate: LlmFailure = {
      code: failure['code'],
      message: failure['message'],
      ...status === undefined ? {} : { status },
    }
    return isProviderKeyAuthFailure(candidate) ? candidate : undefined
  }
  const code = error['code']
  const status = error['status']
  if (typeof code === 'string' && typeof error['message'] === 'string') {
    const candidate: LlmFailure = {
      code,
      message: error['message'],
      ...typeof status === 'number' ? { status } : {},
    }
    if (isProviderKeyAuthFailure(candidate)) return candidate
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

  ctx.on('llm/stream', async function* (options, next) {
    const profile = routeProfile(ctx, options.provider)
    const baseRef = typeof profile?.['apiKeyEnv'] === 'string' && profile['apiKeyEnv'] !== ''
      ? profile['apiKeyEnv'] : undefined
    if (baseRef === undefined) {
      yield* next()
      return
    }
    let slots: ProviderKeySlot[]
    try {
      slots = await resolveProviderKeySlots(ctx, baseRef)
    } catch {
      yield* next()
      return
    }
    if (slots.length <= 1) {
      yield* next()
      return
    }
    const tried = new Set<number>()
    let position = rotator.slotIndex(baseRef, slots.length)
    for (let round = 0; round < slots.length; round += 1) {
      const slot = slots[position]!
      tried.add(position)
      const attempt = { baseRef, index: slot.index, key: slot.value! }
      let committed = false
      let authFailure: StreamChunk | undefined
      let thrown: unknown
      const iterator = runWithProviderKeyAttempt(attempt, () => next()[Symbol.asyncIterator]())
      try {
        for (;;) {
          const step = await runWithProviderKeyAttempt(attempt, () => iterator.next())
          if (step.done) break
          const chunk = step.value
          if (!committed) {
            const failure = authFailureOfChunk(chunk)
            if (failure !== undefined) {
              authFailure = chunk
              try {
                await runWithProviderKeyAttempt(
                  attempt,
                  () => iterator.return?.(undefined) ?? Promise.resolve(undefined),
                )
              } catch {
                // The failed stream is already closing; its cleanup failure cannot change the next key attempt.
              }
              break
            }
            if (chunk.type !== 'finish') committed = true
          }
          yield chunk
        }
      } catch (error) {
        thrown = error
      }
      if (authFailure !== undefined) {
        const nextPosition = rotator.nextIndex(baseRef, slots.length, tried)
        if (nextPosition === undefined || options.signal?.aborted === true) {
          yield authFailure
          return
        }
        rotator.setActive(baseRef, nextPosition)
        logger?.warn?.(
          `dsh-pi: ${baseRef} key #${String(slot.index)} was rejected; rotating to key #${String(slots[nextPosition]!.index)}`,
        )
        position = nextPosition
        continue
      }
      if (thrown !== undefined) {
        if (options.signal?.aborted !== true && authErrorFailure(thrown) !== undefined) {
          const nextPosition = rotator.nextIndex(baseRef, slots.length, tried)
          if (nextPosition !== undefined) {
            rotator.setActive(baseRef, nextPosition)
            logger?.warn?.(
              `dsh-pi: ${baseRef} key #${String(slot.index)} was rejected; rotating to key #${String(slots[nextPosition]!.index)}`,
            )
            position = nextPosition
            continue
          }
        }
        throw thrown
      }
      rotator.setActive(baseRef, position)
      return
    }
  }, { prepend: true })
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
