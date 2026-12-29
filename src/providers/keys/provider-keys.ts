/**
 * Multiple API keys for one provider route.
 *
 * DSH's credential seam stores one secret per reference. A provider profile
 * keeps naming its primary reference (`OPENAI_API_KEY`); additional keys live
 * in deterministic sibling references (`OPENAI_API_KEY_2`, `_3`, …). Request
 * attempts carry the selected key through an AsyncLocalStorage so the pi-ai
 * adapter, the DeepSeek Responses/Anthropic adapters and the credential
 * provider all see the same key without mutating settings.
 *
 * @module dsh-pi/provider-keys
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  credentialRef,
  normalizeApiKey,
  type CredentialRef,
} from '@deepseek-ai/dsh-credentials'
import { getService } from '../../shared/contracts/services.js'
import { MAX_PROVIDER_KEYS } from '../../shared/contracts/provider-options.js'

export {
  attemptKeyFor,
  currentProviderKeyAttempt,
  runWithProviderKeyAttempt,
  type ProviderKeyAttempt,
} from '../../shared/providers/provider-key-attempt.js'

/** One configured key slot, without exposing the secret unless asked. */
export interface ProviderKeySlot {
  /** 1-based key number; key 1 is the profile's primary `apiKeyEnv`. */
  readonly index: number
  /** Credential reference holding this key. */
  readonly ref: string
  /** Source layer, when the credential service reports one. */
  readonly source?: string
  /** Masked prefix preview, never the full secret. */
  readonly preview?: string
  /** The resolved secret, present only on value-bearing lookups. */
  readonly value?: string
}

interface CredentialStoreLike {
  resolve(ref: CredentialRef): Promise<{ readonly value: string; readonly source?: string } | undefined>
  describe(ref: CredentialRef): Promise<{ readonly configured?: boolean; readonly source?: string }>
  set(ref: CredentialRef, value: string): Promise<void>
  unset(ref: CredentialRef): Promise<void>
}

/** Key slot index → credential reference. */
export function providerKeyRef(baseRef: string, index: number): string {
  return index <= 1 ? baseRef : `${baseRef}_${index}`
}

/** Parse a sibling key reference back to its base and number. */
export function parseProviderKeyRef(ref: string): { readonly baseRef: string; readonly index: number } | undefined {
  const match = /^(.+)_([2-9]|[1-9][0-9]+)$/u.exec(ref)
  if (match === null) return undefined
  const index = Number(match[2])
  if (!Number.isSafeInteger(index) || index < 2 || index > MAX_PROVIDER_KEYS) return undefined
  return { baseRef: match[1]!, index }
}

function credentialStore(ctx: Context): CredentialStoreLike | undefined {
  return getService<CredentialStoreLike>(ctx, 'credentials')
}

function envValue(ref: string): string | undefined {
  const value = process.env[ref]
  return value !== undefined && value.trim() !== '' ? value.trim() : undefined
}

const KEY_MASK = '••••••••'

/** Masked prefix preview of one API key: keep three characters at most, hide the rest. */
export function maskProviderKeyPrefix(value: string): string {
  const key = value.trim()
  if (key === '') return ''
  const characters = [...key]
  if (characters.length < 12) return KEY_MASK
  return `${characters.slice(0, 3).join('')}${KEY_MASK}`
}

function safeRef(ref: string): CredentialRef | undefined {
  try {
    return credentialRef(ref)
  } catch {
    return undefined
  }
}

/** List configured key slots in key order; values stay absent. */
export async function describeProviderKeySlots(ctx: Context, baseRef: string): Promise<ProviderKeySlot[]> {
  if (baseRef.trim() === '') return []
  const store = credentialStore(ctx)
  const slots: ProviderKeySlot[] = []
  for (let index = 1; index <= MAX_PROVIDER_KEYS; index += 1) {
    const ref = providerKeyRef(baseRef, index)
    const branded = safeRef(ref)
    if (branded === undefined) break
    if (store !== undefined) {
      try {
        const info = await store.describe(branded)
        if (info.configured) {
          let preview: string | undefined
          try {
            const resolved = await store.resolve(branded)
            if (resolved?.value !== undefined) preview = maskProviderKeyPrefix(resolved.value)
          } catch {
            // A preview is best effort; an unreadable value leaves the slot unlabelled.
          }
          slots.push({
            index,
            ref,
            ...info.source === undefined ? {} : { source: info.source },
            ...preview === undefined ? {} : { preview },
          })
        }
      } catch {
        // An unreadable store is reported by the write path; listing treats it as empty.
      }
      continue
    }
    const value = envValue(ref)
    if (value !== undefined) slots.push({ index, ref, source: 'env', preview: maskProviderKeyPrefix(value) })
  }
  return slots
}

/** Resolve configured key values in key order; secrets stay in memory. */
export async function resolveProviderKeySlots(ctx: Context, baseRef: string): Promise<ProviderKeySlot[]> {
  if (baseRef.trim() === '') return []
  const store = credentialStore(ctx)
  const slots: ProviderKeySlot[] = []
  for (let index = 1; index <= MAX_PROVIDER_KEYS; index += 1) {
    const ref = providerKeyRef(baseRef, index)
    const branded = safeRef(ref)
    if (branded === undefined) break
    if (store !== undefined) {
      try {
        const resolved = await store.resolve(branded)
        const value = resolved?.value.trim()
        if (value !== undefined && value !== '') {
          slots.push({
            index,
            ref,
            value,
            preview: maskProviderKeyPrefix(value),
            ...resolved?.source === undefined ? {} : { source: resolved.source },
          })
        }
      } catch {
        // Resolution failures are left to the request attempt to classify.
      }
      continue
    }
    const value = envValue(ref)
    if (value !== undefined) slots.push({ index, ref, value, source: 'env', preview: maskProviderKeyPrefix(value) })
  }
  return slots
}

/** Store one key at the next free slot and return its slot. */
export async function addProviderKey(ctx: Context, baseRef: string, rawKey: string): Promise<ProviderKeySlot> {
  const store = credentialStore(ctx)
  if (store === undefined) throw new Error('The credential service is not mounted.')
  if (baseRef.trim() === '') throw new Error('Provider route names no credential reference.')
  const checked = normalizeApiKey(rawKey)
  if (!checked.ok) {
    throw new Error(checked.reason === 'empty'
      ? 'The API key is empty.'
      : 'The API key contains characters no HTTP header can carry.')
  }
  const existing = await describeProviderKeySlots(ctx, baseRef)
  const used = new Set(existing.map(slot => slot.index))
  let index = 1
  while (index <= MAX_PROVIDER_KEYS && used.has(index)) index += 1
  if (index > MAX_PROVIDER_KEYS) throw new Error(`At most ${String(MAX_PROVIDER_KEYS)} API keys are supported per provider.`)
  const ref = providerKeyRef(baseRef, index)
  await store.set(credentialRef(ref), checked.value)
  return { index, ref, source: 'file', preview: maskProviderKeyPrefix(checked.value) }
}

/** Store one key at one explicit slot, replacing its previous value. */
export async function setProviderKey(ctx: Context, baseRef: string, index: number, rawKey: string): Promise<void> {
  const store = credentialStore(ctx)
  if (store === undefined) throw new Error('The credential service is not mounted.')
  if (!Number.isSafeInteger(index) || index < 1 || index > MAX_PROVIDER_KEYS) {
    throw new Error(`Key number must be between 1 and ${String(MAX_PROVIDER_KEYS)}.`)
  }
  const checked = normalizeApiKey(rawKey)
  if (!checked.ok) throw new Error('The API key is empty or contains forbidden characters.')
  await store.set(credentialRef(providerKeyRef(baseRef, index)), checked.value)
}

/**
 * Remove one stored key slot. Only that reference is unset: other slots stay
 * in place, so an environment-backed key is never copied into the store and
 * the next key add fills the free slot.
 */
export async function removeProviderKey(ctx: Context, baseRef: string, index: number): Promise<void> {
  const store = credentialStore(ctx)
  if (store === undefined) throw new Error('The credential service is not mounted.')
  if (!Number.isSafeInteger(index) || index < 1 || index > MAX_PROVIDER_KEYS) {
    throw new Error(`Key number must be between 1 and ${String(MAX_PROVIDER_KEYS)}.`)
  }
  await store.unset(credentialRef(providerKeyRef(baseRef, index)))
}

/** Replace the full ordered key list, unsetting trailing slots. */
export async function replaceProviderKeys(ctx: Context, baseRef: string, keys: readonly string[]): Promise<void> {
  const store = credentialStore(ctx)
  if (store === undefined) throw new Error('The credential service is not mounted.')
  if (keys.length > MAX_PROVIDER_KEYS) {
    throw new Error(`At most ${String(MAX_PROVIDER_KEYS)} API keys are supported per provider.`)
  }
  const normalized = keys.map(key => {
    const checked = normalizeApiKey(key)
    if (!checked.ok) throw new Error('The API key is empty or contains forbidden characters.')
    return checked.value
  })
  for (let position = 1; position <= MAX_PROVIDER_KEYS; position += 1) {
    const ref = credentialRef(providerKeyRef(baseRef, position))
    const value = normalized[position - 1]
    if (value === undefined) await store.unset(ref)
    else await store.set(ref, value)
  }
}
