import { readFileSync } from 'node:fs'
import { findPackageFile } from './package-files.js'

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
