/**
 * Model catalogs for selectors: the live adapter listing plus the models a
 * stored provider profile declares.
 *
 * An adapter's `listModels()` is advisory and may legitimately come back
 * empty — `llm-pi-ai` answers `[]` for a route whose credential does not
 * resolve, and a dead endpoint or a rejected catalog costs the whole
 * provider. The declared models are still configured, and a selector that
 * hides them makes a configured provider look absent.
 *
 * This module reads those declarations from the settings surface the adapter
 * itself registers (`listConfigurableProviders`) and merges them over the
 * live catalog, without inventing routes: it only adds models to providers
 * the LLM service already has registered.
 *
 * @module dsh-pi/model-catalog
 */

import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { LlmConfigurableProvider, LlmDiscoveredModel, LlmModelInfo } from '@deepseek-ai/dsh-llm'
import { PI_AI_NAMESPACE } from '../../shared/config/provider-namespaces.js'
import { normalizeModelModalities, type ModelModality } from '../../shared/providers/model-modalities.js'
import { attemptKeyFor } from '../../shared/providers/provider-key-attempt.js'
import { getService } from '../../shared/contracts/services.js'
import { isRecord } from '../../shared/contracts/guards.js'
import {
  readProviderProfiles,
  settingsValueAt,
} from '../../shared/providers/provider-profiles.js'
export { readProviderProfiles }

/** One model a stored provider profile declares. */
export interface DeclaredModel {
  /** Exact model id a request selects. */
  readonly id: string
  /** Display name from the profile, when it sets one. */
  readonly name?: string
  /** Context window from the profile, when it sets one. */
  readonly contextWindow?: number
  /** Maximum output tokens from the profile, when it sets one. */
  readonly maxTokens?: number
  /** Request input modalities the profile declares; absent leaves adapter inheritance in force. */
  readonly inputModalities?: readonly ModelModality[]
}

/** One model entry as the `llm-pi-ai` profile stores it. */
interface StoredModel {
  readonly id: string
  readonly name?: string
  readonly contextWindow?: number
  readonly maxTokens?: number
  readonly input?: readonly ModelModality[]
}

/** The slice of the LLM service this module reads. */
interface LlmLike {
  listConfigurableProviders(): readonly LlmConfigurableProvider[]
}

/** The slice of the settings service this module reads. */
interface SettingsLike {
  describe(options?: { readonly redactSecrets?: boolean }): readonly { readonly ns: string; readonly value: unknown }[]
}

/** Parse the `models` array of one provider profile into stored entries. */
function storedModelsOf(profile: unknown): StoredModel[] {
  if (!isRecord(profile)) return []
  const raw = profile['models']
  if (!Array.isArray(raw)) return []
  const models: StoredModel[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const id = entry['id']
    if (typeof id !== 'string' || id === '' || seen.has(id)) continue
    seen.add(id)
    const name = entry['name']
    const contextWindow = entry['contextWindow']
    const maxTokens = entry['maxTokens']
    const input = normalizeModelModalities(entry['input'])
    models.push({
      id,
      ...typeof name === 'string' && name !== '' ? { name } : {},
      ...typeof contextWindow === 'number' && Number.isFinite(contextWindow) && contextWindow > 0 ? { contextWindow } : {},
      ...typeof maxTokens === 'number' && Number.isFinite(maxTokens) && maxTokens > 0 ? { maxTokens } : {},
      ...input === undefined ? {} : { input },
    })
  }
  return models
}

/** Project stored profile entries into the LLM catalog vocabulary. */
function declaredModelsOf(profile: unknown): DeclaredModel[] {
  return storedModelsOf(profile).map(model => ({
    id: model.id,
    ...model.name === undefined ? {} : { name: model.name },
    ...model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow },
    ...model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens },
    ...model.input === undefined ? {} : { inputModalities: model.input },
  }))
}

/** Read every model the stored provider profiles declare, keyed by route; a profile that declares no `models` (an installed pi-ai catalog route that inherits its list) contributes nothing here; its adapter is still the only source; a missing settings service, an unreadable namespace or a malformed profile degrades to an empty map: selectors keep whatever the adapters advertise; ctx is host context carrying the LLM and settings services; returns declared models per provider route. */
export function readDeclaredProviderModels(ctx: Context): Map<string, DeclaredModel[]> {
  const llm = getService<LlmLike>(ctx, 'llm')
  const settings = getService<SettingsLike>(ctx, 'settings')
  const result = new Map<string, DeclaredModel[]>()
  if (llm === undefined || settings === undefined) return result
  let descriptors: readonly { readonly ns: string; readonly value: unknown }[]
  try {
    descriptors = settings.describe({ redactSecrets: true })
  } catch {
    return result
  }
  const byNamespace = new Map<string, unknown>()
  for (const descriptor of descriptors) byNamespace.set(String(descriptor.ns), descriptor.value)
  let providers: readonly LlmConfigurableProvider[]
  try {
    providers = llm.listConfigurableProviders()
  } catch {
    return result
  }
  for (const provider of providers) {
    const root = byNamespace.get(provider.settingsNs)
    if (root === undefined) continue
    const models = declaredModelsOf(settingsValueAt(root, provider.settingsPath))
    if (models.length > 0) result.set(provider.provider, models)
  }
  return result
}

/**
 * The key for one credential reference: the DSH credential store first, then
 * the launching environment, which is where a hand-exported key lives.
 * @param ctx - context carrying the optional credentials service.
 * @param apiKeyEnv - credential reference the route stores.
 * @returns the key, or `undefined` when nothing holds one.
 */
export async function resolveRouteKey(ctx: Context, apiKeyEnv: string): Promise<string | undefined> {
  const attempt = attemptKeyFor(apiKeyEnv)
  if (attempt !== undefined) return attempt
  return (await ctx.get('credentials', false)?.resolve(credentialRef(apiKeyEnv)))?.value ?? process.env[apiKeyEnv]
}

/** One settings mutation a route refresh asks for. */
interface ModelSetOperation {
  readonly op: 'set'
  readonly path: string[]
  readonly value: unknown
}

/** What one route's discovery produced: a mutation, a failure, or neither. */
interface RouteRefresh {
  readonly operation?: ModelSetOperation
  /** Route name, when the gateway could not be read. */
  readonly failure?: string
}

/**
 * Discover one configured route's models and express the new ones as a
 * settings mutation. Routes that are not pi-ai, have no key or are unchanged
 * produce nothing.
 */
async function refreshRoute(ctx: Context, provider: LlmConfigurableProvider, root: unknown): Promise<RouteRefresh> {
  if (provider.settingsNs !== PI_AI_NAMESPACE) return {}
  const profile = settingsValueAt(root, provider.settingsPath)
  if (!isRecord(profile)) return {}
  const { baseURL, api, apiKeyEnv } = profile
  if (typeof baseURL !== 'string' || typeof api !== 'string' || typeof apiKeyEnv !== 'string' || !apiKeyEnv) return {}
  const apiKey = await resolveRouteKey(ctx, apiKeyEnv)
  if (!apiKey) return {}
  try {
    const discovered = await ctx.llm.discoverModels(PI_AI_NAMESPACE, { baseURL, api, apiKey }, AbortSignal.timeout(5_000))
    const added = undeclaredModels(discovered, declaredModelsOf(profile))
    if (added.length === 0) return {}
    const existing = Array.isArray(profile.models) ? profile.models : []
    return { operation: { op: 'set', path: [...provider.settingsPath, 'models'], value: [...existing, ...added] } }
  } catch {
    return { failure: provider.provider }
  }
}

/**
 * The advertised models one profile does not declare yet, reduced to the
 * metadata a settings entry keeps.
 * @param advertised - what the gateway currently lists.
 * @param declared - what the profile already declares.
 * @returns the new models in advertised order.
 */
function undeclaredModels(advertised: readonly LlmDiscoveredModel[], declared: readonly DeclaredModel[]): StoredModel[] {
  const known = new Set(declared.map(model => model.id))
  return advertised.filter(model => !known.has(model.id)).map(({ id, name, contextWindow, maxTokens, inputModalities }) => {
    const input = normalizeModelModalities(inputModalities)
    return {
      id,
      ...(name !== undefined && { name }),
      ...(contextWindow !== undefined && { contextWindow }),
      ...(maxTokens !== undefined && { maxTokens }),
      ...(input !== undefined && { input }),
    }
  })
}

/**
 * Refresh configured pi-ai routes on explicit /model, never during completion.
 * @returns the routes whose gateway could not be read.
 */
export async function refreshProviderModels(ctx: Context): Promise<string[]> {
  const settings = getService<SettingsLike & {
    mutate(ns: string, ops: readonly ModelSetOperation[]): Promise<void>
  }>(ctx, 'settings')
  if (settings === undefined) return []
  const root = settings.describe({ redactSecrets: true }).find(entry => entry.ns === PI_AI_NAMESPACE)?.value
  const refreshed = await Promise.all(ctx.llm.listConfigurableProviders().map(provider => refreshRoute(ctx, provider, root)))
  const operations = refreshed.flatMap(entry => entry.operation === undefined ? [] : [entry.operation])
  if (operations.length > 0) await settings.mutate(PI_AI_NAMESPACE, operations)
  return refreshed.flatMap(entry => entry.failure === undefined ? [] : [entry.failure])
}

/** Merge declared models into one provider's live catalog; the live entry wins on an id collision: it carries the adapter's own name and any metadata the profile does not restate; provider is route the models belong to; advertised is what the adapter currently lists; declared is what the stored profile declares, when anything; returns the live models followed by the declared ones the live list lacks. */
export function mergeDeclaredModels(
  provider: string,
  advertised: readonly LlmModelInfo[],
  declared: readonly DeclaredModel[] | undefined,
): LlmModelInfo[] {
  const models: LlmModelInfo[] = [...advertised]
  if (declared === undefined) return models
  const seen = new Set(models.map(model => model.id))
  for (const model of declared) {
    if (seen.has(model.id)) continue
    seen.add(model.id)
    models.push({
      provider,
      id: model.id,
      name: model.name ?? model.id,
      ...model.inputModalities === undefined ? {} : { inputModalities: [...model.inputModalities] },
    })
  }
  return models
}
