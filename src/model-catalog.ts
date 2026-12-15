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
import { PI_AI_NAMESPACE } from './provider-namespaces.js'

/** One model a stored provider profile declares. */
export interface DeclaredModel {
  /** Exact model id a request selects. */
  readonly id: string
  /** Display name from the profile, when it sets one. */
  readonly name?: string
  /** Context window from the profile, when it sets one. */
  readonly contextWindow?: number
}

/** The slice of the LLM service this module reads. */
interface LlmLike {
  listConfigurableProviders(): readonly LlmConfigurableProvider[]
}

/** The slice of the settings service this module reads. */
interface SettingsLike {
  describe(options?: { readonly redactSecrets?: boolean }): readonly { readonly ns: string; readonly value: unknown }[]
}

/** Read an optional host service without requiring it in `inject`. */
function optional<T>(ctx: Context, name: string): T | undefined {
  try {
    return (ctx.get as unknown as (key: string, strict: false) => unknown)(name, false) as T | undefined
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Walk one namespace's live value along a provider's settings path. */
function valueAt(root: unknown, path: readonly string[]): unknown {
  let current = root
  for (const key of path) {
    if (!isRecord(current)) return undefined
    current = current[key]
  }
  return current
}

/** Parse the `models` array of one provider profile. */
function declaredModelsOf(profile: unknown): DeclaredModel[] {
  if (!isRecord(profile)) return []
  const raw = profile['models']
  if (!Array.isArray(raw)) return []
  const models: DeclaredModel[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const id = entry['id']
    if (typeof id !== 'string' || id === '' || seen.has(id)) continue
    seen.add(id)
    const name = entry['name']
    const contextWindow = entry['contextWindow']
    models.push({
      id,
      ...typeof name === 'string' && name !== '' ? { name } : {},
      ...typeof contextWindow === 'number' && Number.isFinite(contextWindow) && contextWindow > 0 ? { contextWindow } : {},
    })
  }
  return models
}

/**
 * Read every model the stored provider profiles declare, keyed by route.
 *
 * A profile that declares no `models` (an installed pi-ai catalog route that
 * inherits its list) contributes nothing here; its adapter is still the only
 * source. A missing settings service, an unreadable namespace or a malformed
 * profile degrades to an empty map: selectors keep whatever the adapters
 * advertise.
 * @param ctx - host context carrying the LLM and settings services.
 * @returns declared models per provider route.
 */
export function readDeclaredProviderModels(ctx: Context): Map<string, DeclaredModel[]> {
  const llm = optional<LlmLike>(ctx, 'llm')
  const settings = optional<SettingsLike>(ctx, 'settings')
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
    const models = declaredModelsOf(valueAt(root, provider.settingsPath))
    if (models.length > 0) result.set(provider.provider, models)
  }
  return result
}

/** Effective configured pi-ai profiles, including entries without a live adapter. */
export function readProviderProfiles(ctx: Context): Map<string, Record<string, unknown>> {
  const root = optional<SettingsLike>(ctx, 'settings')?.describe({ redactSecrets: true })
    .find(entry => entry.ns === PI_AI_NAMESPACE)?.value
  const providers = valueAt(root, ['providers'])
  const result = new Map<string, Record<string, unknown>>()
  if (isRecord(providers)) {
    for (const [name, profile] of Object.entries(providers)) {
      if (isRecord(profile)) result.set(name, profile)
    }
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
  const profile = valueAt(root, provider.settingsPath)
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
function undeclaredModels(advertised: readonly LlmDiscoveredModel[], declared: readonly DeclaredModel[]): DeclaredModel[] {
  const known = new Set(declared.map(model => model.id))
  return advertised.filter(model => !known.has(model.id)).map(({ id, name, contextWindow, maxTokens }) => ({
    id,
    ...(name !== undefined && { name }),
    ...(contextWindow !== undefined && { contextWindow }),
    ...(maxTokens !== undefined && { maxTokens }),
  }))
}

/**
 * Refresh configured pi-ai routes on explicit /model, never during completion.
 * @returns the routes whose gateway could not be read.
 */
export async function refreshProviderModels(ctx: Context): Promise<string[]> {
  const settings = optional<SettingsLike & {
    mutate(ns: string, ops: readonly ModelSetOperation[]): Promise<void>
  }>(ctx, 'settings')
  if (settings === undefined) return []
  const root = settings.describe({ redactSecrets: true }).find(entry => entry.ns === PI_AI_NAMESPACE)?.value
  const refreshed = await Promise.all(ctx.llm.listConfigurableProviders().map(provider => refreshRoute(ctx, provider, root)))
  const operations = refreshed.flatMap(entry => entry.operation === undefined ? [] : [entry.operation])
  if (operations.length > 0) await settings.mutate(PI_AI_NAMESPACE, operations)
  return refreshed.flatMap(entry => entry.failure === undefined ? [] : [entry.failure])
}

/**
 * Merge declared models into one provider's live catalog.
 *
 * The live entry wins on an id collision: it carries the adapter's own name
 * and any metadata the profile does not restate.
 * @param provider - route the models belong to.
 * @param advertised - what the adapter currently lists.
 * @param declared - what the stored profile declares, when anything.
 * @returns the live models followed by the declared ones the live list lacks.
 */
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
    models.push({ provider, id: model.id, name: model.name ?? model.id })
  }
  return models
}
