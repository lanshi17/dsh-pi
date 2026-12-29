import { readFileSync } from 'node:fs'
import { findPackageFile } from '../config/package-files.js'
import { isRecord } from '../contracts/guards.js'

export interface ProtocolModel {
  id: string
  vision: boolean
  documents: boolean
  toolSearch: boolean
  webSearch: string
  systemPromptUpdate?: 'in-history'
  toolUpdate?: 'addition-only' | 'in-history'
}

export interface ProtocolDefaults {
  contextWindow: number
  reasoningEfforts: Record<string, string>
  models: ProtocolModel[]
}

const path = findPackageFile('providers.json')
if (!path) throw new Error('dsh-pi: packaged providers.json is missing')
export const providerCatalog: readonly (Record<string, unknown> & {
  responses?: ProtocolDefaults
  anthropic?: ProtocolDefaults
})[] = JSON.parse(readFileSync(path, 'utf8'))
if (!Array.isArray(providerCatalog)) throw new Error('dsh-pi: providers.json must be an array')

/** A judge route a provider preset serves over TypeSafe System One. */
export interface ProviderJudge {
  /** Provider route id the user configures. */
  readonly provider: string
  /** System One base URL; `/v1/systemone` is appended by the judge transport. */
  readonly baseUrl: string
  /** Judge model id. */
  readonly model: string
  /** Credential reference the route uses. */
  readonly apiKeyEnv: string
  /** Lower values are preferred when several routes are configured. */
  readonly priority: number
}

function loadProviderJudges(): readonly ProviderJudge[] {
  const judges: { readonly judge: ProviderJudge; readonly index: number }[] = []
  for (const [index, row] of providerCatalog.entries()) {
    const id = row['id']
    const apiKeyEnv = row['apiKeyEnv']
    const raw = row['judge']
    if (typeof id !== 'string' || id === '' || typeof apiKeyEnv !== 'string' || apiKeyEnv === '' || !isRecord(raw)) continue
    const baseUrl = raw['baseUrl']
    const model = raw['model']
    const keyEnv = raw['apiKeyEnv'] ?? apiKeyEnv
    const priority = raw['priority']
    if (typeof baseUrl !== 'string' || baseUrl === '' || typeof model !== 'string' || model === ''
      || typeof keyEnv !== 'string' || keyEnv === '') continue
    judges.push({
      judge: {
        provider: id,
        baseUrl: baseUrl.replace(/\/+$/u, ''),
        model,
        apiKeyEnv: keyEnv,
        priority: typeof priority === 'number' && Number.isFinite(priority) ? priority : Number.MAX_SAFE_INTEGER,
      },
      index,
    })
  }
  return Object.freeze(judges
    .sort((left, right) => left.judge.priority - right.judge.priority || left.index - right.index)
    .map(entry => entry.judge))
}

/** Provider presets that expose a judge model, in preference order. */
export const PROVIDER_JUDGES: readonly ProviderJudge[] = loadProviderJudges()

const endpoints = (protocol: 'responses' | 'anthropic') => providerCatalog.filter(row => row?.[protocol])
const normalizedEndpoint = (baseURL: string): string => baseURL.replace(/(?:\/v1)?\/?$/u, '')

/** Enable provider-specific extensions only for their declared protocol and exact deployment. */
export function responsesDefaults(api: unknown, baseURL: unknown): ProtocolDefaults | undefined {
  if (api !== 'openai-responses' || typeof baseURL !== 'string') return undefined
  const base = normalizedEndpoint(baseURL)
  return endpoints('responses').find(row => row.api === api && row.baseUrl === base)?.responses
}

/** DeepSeek capabilities for profiles speaking Anthropic Messages at the declared deployment. */
export function anthropicDefaults(api: unknown, baseURL: unknown): ProtocolDefaults | undefined {
  if (api !== 'anthropic-messages' || typeof baseURL !== 'string') return undefined
  const base = normalizedEndpoint(baseURL)
  return endpoints('anthropic').find(row => row.api === api && row.baseUrl === base)?.anthropic
}

/** Packaged model defaults for whichever intercepted protocol one profile speaks. */
export function providerDefaults(api: unknown, baseURL: unknown): ProtocolDefaults | undefined {
  return responsesDefaults(api, baseURL) ?? anthropicDefaults(api, baseURL)
}

/** Packaged catalog row for one built-in provider route. */
export function providerCatalogEntry(id: string): Record<string, unknown> | undefined {
  return providerCatalog.find(row => row['id'] === id)
}
