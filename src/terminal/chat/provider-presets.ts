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

import { readFileSync } from 'node:fs'
import { findPackageFile } from '../../package-files.js'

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
  /** Base URL the adapter appends the protocol path to. */
  readonly baseUrl: string
  /** API protocol selected in the route form. */
  readonly api: string
  /** Credential reference resolved in the launching environment, or empty for keyless/OAuth-only routes. */
  readonly apiKeyEnv: string
  /** Extra search terms beyond the id and label. */
  readonly keywords: readonly string[]
}

const CATEGORIES: readonly string[] = [
  'major-api', 'subscription-oauth', 'coding-plan', 'git-hosting',
  'hosted-inference', 'judge', 'gateway', 'cloud', 'local',
]

function loadPresets(): readonly ProviderPreset[] {
  const path = findPackageFile('providers.json')
  if (path === undefined) throw new Error('dsh-pi: packaged providers.json is missing')
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(raw)) throw new Error('dsh-pi: providers.json must be an array')
  const presets: ProviderPreset[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const { id, label, category, baseUrl, api, apiKeyEnv, keywords } = record
    if (typeof id !== 'string' || typeof label !== 'string' || typeof baseUrl !== 'string'
      || typeof api !== 'string' || typeof apiKeyEnv !== 'string' || !Array.isArray(keywords)
      || !keywords.every(keyword => typeof keyword === 'string')) continue
    if (category !== undefined && (typeof category !== 'string' || !CATEGORIES.includes(category))) continue
    presets.push({
      id,
      label,
      ...category === undefined ? {} : { category: category as ProviderCategory },
      baseUrl,
      api,
      apiKeyEnv,
      keywords: Object.freeze([...keywords]),
    })
  }
  return Object.freeze(presets)
}

/** The routes dsh-pi ships as one-click presets. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = loadPresets()

/**
 * Filter the catalog for one query: case-insensitive substring over the id,
 * label, endpoint, credential variable and keywords, in catalog order.
 * @param query - whatever the user typed.
 * @param presets - catalog to search; defaults to the shipped list.
 * @returns matching presets.
 */
export function searchProviderPresets(
  query: string,
  presets: readonly ProviderPreset[] = PROVIDER_PRESETS,
): readonly ProviderPreset[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return presets
  return presets.filter(preset => [preset.id, preset.label, preset.baseUrl, preset.apiKeyEnv, ...preset.keywords]
    .some(field => field.toLowerCase().includes(needle)))
}
