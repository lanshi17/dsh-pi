/**
 * Pre-registered provider routes: the built-in gateways, plans and
 * aggregators most users add by hand, with their endpoint, protocol and
 * credential variable filled in.
 *
 * The catalog is data (`providers.json` at the package root), not code: every
 * field stays editable; the presets do not install routes or fetch models
 * until the user takes an action in the form.
 *
 * @module dsh-pi/terminal/chat/provider-presets
 */

import { providerCatalog, providerDefaults } from '../../shared/providers/provider-catalog.js'
import { rankSearch } from './search-rank.ts'

/** Grouping of a built-in provider, matching the catalog's onboarding sections. */
export type ProviderCategory =
  | 'major-api'
  | 'subscription-oauth'
  | 'coding-plan'
  | 'git-hosting'
  | 'hosted-inference'
  | 'judge'
  | 'gateway'
  | 'cloud'
  | 'local'

/** One pre-registered route. */
export interface ProviderPreset {
  /** Route name written into `llm-pi-ai.providers`. */
  readonly id: string
  /** Human label shown in the picker. */
  readonly label: string
  /** Onboarding section this provider belongs to. */
  readonly category?: ProviderCategory
  /** Shared vendor/plan family label; entries with the same group nest in the picker tree. */
  readonly group?: string
  /** Base URL the adapter appends the protocol path to. */
  readonly baseUrl: string
  /** API protocol selected in the route form. */
  readonly api: string
  /** Credential reference resolved in the launching environment, or empty for keyless/OAuth-only routes. */
  readonly apiKeyEnv: string
  /** Preferred model id when the gateway advertises several, or its identity when discovery is unavailable. */
  readonly defaultModel?: string
  /** Extra search terms beyond the id and label. */
  readonly keywords: readonly string[]
}

/** The installed-provider metadata DSH publishes for one configurable route. */
export interface ProviderDirectoryEntry {
  readonly provider: string
  readonly displayName: string
  readonly declared?: boolean
  readonly defaultBaseURL?: string
  readonly nativeAuth?: { readonly env?: readonly string[] }
}

const CATEGORIES: readonly string[] = [
  'major-api', 'subscription-oauth', 'coding-plan', 'git-hosting',
  'hosted-inference', 'judge', 'gateway', 'cloud', 'local',
]

function loadPresets(): readonly ProviderPreset[] {
  const presets: ProviderPreset[] = []
  for (const entry of providerCatalog) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const { id, label, category, group, baseUrl, api, apiKeyEnv, defaultModel, keywords } = record
    if (typeof id !== 'string' || typeof label !== 'string' || typeof baseUrl !== 'string'
      || typeof api !== 'string' || typeof apiKeyEnv !== 'string' || !Array.isArray(keywords)
      || !keywords.every(keyword => typeof keyword === 'string')) continue
    if (defaultModel !== undefined && (typeof defaultModel !== 'string' || defaultModel === '')) continue
    if (category !== undefined && (typeof category !== 'string' || !CATEGORIES.includes(category))) continue
    if (group !== undefined && (typeof group !== 'string' || group === '')) continue
    presets.push({
      id,
      label,
      ...category === undefined ? {} : { category: category as ProviderCategory },
      ...group === undefined ? {} : { group },
      baseUrl,
      api,
      apiKeyEnv,
      ...defaultModel === undefined ? {} : { defaultModel },
      keywords: Object.freeze([...keywords]),
    })
  }
  return Object.freeze(presets)
}

/** The routes dsh-pi ships as one-click presets. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = loadPresets()

/**
 * Merge the packaged presets with the installed provider directory DSH
 * reports at runtime. Installed catalog routes win on endpoint and credential
 * name so a `pi-ai` upgrade reaches the picker without repacking
 * `providers.json`; the packaged label stays because DSH reports catalog
 * entries by id, while routes the package never listed are appended.
 * @param presets - packaged preset catalog.
 * @param directory - configurable providers reported by the LLM service.
 * @returns presets in packaged order, followed by installed routes the package did not list.
 */
export function mergeProviderDirectory(
  presets: readonly ProviderPreset[],
  directory: readonly ProviderDirectoryEntry[],
): readonly ProviderPreset[] {
  const installed = new Map(directory
    .filter(entry => entry.declared !== true)
    .map(entry => [entry.provider, entry]))
  const merged: ProviderPreset[] = []
  const seen = new Set<string>()
  for (const preset of presets) {
    seen.add(preset.id)
    const entry = installed.get(preset.id)
    if (entry === undefined) {
      merged.push(preset)
      continue
    }
    const baseUrl = providerDefaults(preset.api, preset.baseUrl) ? preset.baseUrl : entry.defaultBaseURL ?? preset.baseUrl
    const apiKeyEnv = entry.nativeAuth?.env?.[0] ?? preset.apiKeyEnv
    merged.push({
      ...preset,
      baseUrl,
      apiKeyEnv,
    })
  }
  for (const entry of installed.values()) {
    if (seen.has(entry.provider)) continue
    merged.push(Object.freeze({
      id: entry.provider,
      label: entry.displayName || entry.provider,
      baseUrl: entry.defaultBaseURL ?? '',
      api: '',
      apiKeyEnv: entry.nativeAuth?.env?.[0] ?? '',
      keywords: Object.freeze([]),
    }))
  }
  return Object.freeze(merged)
}

/**
 * Choose the model a preset onboarding should use: its packaged default when
 * the gateway or catalog advertises it, otherwise the first advertised model,
 * otherwise the packaged default when discovery returned nothing.
 * @param preset - chosen provider preset.
 * @param advertised - model ids the catalog or endpoint returned, in order.
 * @returns the selected model id, or `undefined` when nothing names one.
 */
export function selectPresetModel(
  preset: Pick<ProviderPreset, 'defaultModel'>,
  advertised: readonly string[],
): string | undefined {
  if (preset.defaultModel !== undefined && advertised.includes(preset.defaultModel)) return preset.defaultModel
  if (advertised.length > 0) return advertised[0]
  return preset.defaultModel
}

/** Searchable fields of a provider preset, from most to least authoritative. */
function presetSearchFields(preset: ProviderPreset) {
  const endpoint = preset.baseUrl.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, '')
  return [
    { text: preset.id, penalty: 0 },
    { text: preset.label, penalty: 10 },
    { text: preset.keywords.join(' '), penalty: 30 },
    { text: preset.group ?? '', penalty: 40 },
    { text: preset.defaultModel ?? '', penalty: 60 },
    { text: endpoint, penalty: 90 },
    { text: preset.apiKeyEnv, penalty: 110 },
    { text: preset.category ?? '', penalty: 130 },
  ]
}

/**
 * Search the catalog with fuzzy token matching across the id, label, aliases,
 * vendor group, default model, endpoint, credential variable and category.
 * Exact and prefix field matches rank ahead of loose fuzzy hits; equal-quality
 * matches keep catalog order.
 * @param query - whatever the user typed.
 * @param presets - catalog to search; defaults to the shipped list.
 * @returns matching presets, best first.
 */
export function searchProviderPresets(
  query: string,
  presets: readonly ProviderPreset[] = PROVIDER_PRESETS,
): readonly ProviderPreset[] {
  if (query.trim() === '') return presets
  return rankSearch(presets, query, presetSearchFields)
}
