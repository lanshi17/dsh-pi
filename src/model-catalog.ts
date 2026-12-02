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
import type { LlmConfigurableProvider, LlmModelInfo } from '@deepseek-ai/dsh-llm'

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
