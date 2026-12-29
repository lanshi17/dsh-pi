/**
 * Custom provider injection from `~/.dsh-pi/agent/models.yml`.
 *
 * The TUI configures built-in providers by API key only. Custom endpoints,
 * protocols and model lists live in a YAML file shaped like OMP's
 * `models.yml` (`providers.<id>.baseUrl/apiKey/api/models`), translated into
 * DSH's `llm-pi-ai` provider profile fields. The YAML is local user config,
 * not packaged data; invalid files fail loudly so a typo cannot silently drop
 * a route.
 *
 * @module dsh-pi/provider-config-file
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseDocument } from 'yaml'
import { isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import { providerCatalog } from '../providers/provider-catalog.js'
import { validProviderUrl } from '../providers/provider-add.js'
import { isRecord } from '../contracts/guards.js'
import { homeDirectory } from '../text/utils.js'

const CATALOG_IDS = new Set(providerCatalog
  .map(entry => entry['id'])
  .filter((id): id is string => typeof id === 'string' && id !== ''))

/** Known `llm-pi-ai` wire-compatibility switches accepted from the file. */
const COMPAT_KEYS: Readonly<Record<string, true>> = {
  supportsStore: true,
  supportsDeveloperRole: true,
  supportsReasoningEffort: true,
  supportsUsageInStreaming: true,
  supportsFinishReason: true,
  maxTokensField: true,
  requiresToolResultName: true,
  requiresAssistantAfterToolResult: true,
  requiresNonNullAssistantContent: true,
  requiresToolsWithToolHistory: true,
  requiresThinkingAsText: true,
  requiresReasoningContentOnAssistantMessages: true,
  thinkingFormat: true,
  chatTemplateKwargs: true,
  chatTemplateArgs: true,
  supportsThinkingTokenBudget: true,
  thinkingTokenBudgetField: true,
  vllmPriority: true,
  supportsMaxOutputTokens: true,
  supportsStrictMode: true,
  cacheControlFormat: true,
  promptCacheKeyMode: true,
  supportsLongCacheRetention: true,
  supportsEagerToolInputStreaming: true,
  supportsCacheControlOnTools: true,
  supportsTemperature: true,
  forceAdaptiveThinking: true,
  allowEmptySignature: true,
  supportsStrictTools: true,
  supportsMessageThreads: true,
  supportsMidConvoSystemMessages: true,
  supportsMidConvoToolChanges: true,
}

/** Resolved provider profiles plus the file they came from. */
export interface ProviderConfigFile {
  /** Existing models.yml or models.yaml path, when one is present. */
  readonly path?: string
  /** DSH `llm-pi-ai` provider profiles keyed by route name. */
  readonly providers: Readonly<Record<string, Record<string, unknown>>>
}

/** The user config directory for this install (`~/.dsh-pi/agent` inside the launcher home). */
export function providerConfigDir(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'agent')
}

function parseYaml(text: string, source: string): unknown {
  const parsed = parseDocument(text, { prettyErrors: false })
  if (parsed.errors.length > 0) {
    throw new Error(`Invalid provider config file ${source}: ${parsed.errors[0]!.message}`)
  }
  return parsed.contents === null ? {} : parsed.toJS()
}

function filterCompat(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  const compat: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (COMPAT_KEYS[key] === true) compat[key] = entry
  }
  return Object.keys(compat).length === 0 ? undefined : compat
}

function mapModel(raw: unknown, route: string): Record<string, unknown> {
  if (typeof raw === 'string') {
    if (raw.trim() === '') throw new Error(`Provider "${route}": model ids cannot be empty.`)
    return { id: raw.trim() }
  }
  if (!isRecord(raw)) throw new Error(`Provider "${route}": every model must be a string or an object with "id".`)
  const id = raw['id']
  if (typeof id !== 'string' || id.trim() === '') throw new Error(`Provider "${route}": a model is missing its "id".`)
  const model: Record<string, unknown> = { id: id.trim() }
  if (typeof raw['name'] === 'string' && raw['name'] !== '') model['name'] = raw['name']
  for (const field of ['contextWindow', 'maxTokens'] as const) {
    const value = raw[field]
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`Provider "${route}", model "${id}": "${field}" must be a positive integer.`)
    }
    model[field] = value
  }
  if (Array.isArray(raw['input'])) {
    const input = raw['input'].filter((entry): entry is string => entry === 'text' || entry === 'image')
    if (input.length > 0) model['input'] = input
  }
  const compat = filterCompat(raw['compat'])
  if (compat !== undefined) model['compat'] = compat
  return model
}

function mapApiKey(route: string, raw: Record<string, unknown>): string | undefined {
  const env = raw['apiKeyEnv']
  if (env !== undefined) {
    if (typeof env !== 'string' || !isCredentialRefName(env)) {
      throw new Error(`Provider "${route}": "apiKeyEnv" must be an upper-case credential reference name.`)
    }
    return env
  }
  const key = raw['apiKey']
  if (key === undefined) return undefined
  if (typeof key !== 'string' || key.trim() === '') {
    throw new Error(`Provider "${route}": "apiKey" must be a credential reference name.`)
  }
  if (key.startsWith('!')) {
    throw new Error(`Provider "${route}": command-resolved apiKey values are not supported; use a credential reference name.`)
  }
  if (!isCredentialRefName(key)) {
    throw new Error(`Provider "${route}": "apiKey" must be an environment variable or credential reference name (for example MY_PROVIDER_API_KEY); inline keys are not stored in models.yml.`)
  }
  return key
}

function mapProvider(route: string, raw: unknown): Record<string, unknown> {
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(route)) {
    throw new Error(`Provider "${route}": route names are lower-case letters, digits and dashes.`)
  }
  if (!isRecord(raw)) throw new Error(`Provider "${route}": expected an object.`)
  const baseURL = raw['baseURL'] ?? raw['baseUrl']
  if (baseURL !== undefined && (typeof baseURL !== 'string' || !validProviderUrl(baseURL))) {
    throw new Error(`Provider "${route}": "baseUrl" must be an http(s) URL without credentials, query or fragment.`)
  }
  const rawModels = raw['models']
  if (rawModels !== undefined && !Array.isArray(rawModels)) {
    throw new Error(`Provider "${route}": "models" must be a list.`)
  }
  const models = Array.isArray(rawModels) ? rawModels.map(entry => mapModel(entry, route)) : undefined
  const api = raw['api'] ?? (models?.find(entry => typeof entry['api'] === 'string')?.['api'])
  if (api !== undefined && (typeof api !== 'string' || api.trim() === '')) {
    throw new Error(`Provider "${route}": "api" must be a non-empty protocol name.`)
  }
  const builtIn = CATALOG_IDS.has(route)
  if (!builtIn) {
    if (typeof baseURL !== 'string') throw new Error(`Provider "${route}": "baseUrl" is required for a custom provider.`)
    if (models === undefined || models.length === 0) {
      throw new Error(`Provider "${route}": "models" must list at least one model for a custom provider.`)
    }
    if (typeof api !== 'string') throw new Error(`Provider "${route}": "api" is required for a custom provider.`)
  }
  const compatibility = filterCompat(raw['compat'])
  const profile: Record<string, unknown> = {}
  if (typeof raw['displayName'] === 'string' && raw['displayName'].trim() !== '') profile['displayName'] = raw['displayName'].trim()
  if (typeof api === 'string') profile['api'] = api.trim()
  if (typeof baseURL === 'string') profile['baseURL'] = baseURL
  const apiKeyEnv = mapApiKey(route, raw)
  if (apiKeyEnv !== undefined) profile['apiKeyEnv'] = apiKeyEnv
  if (models !== undefined) profile['models'] = models
  if (compatibility !== undefined) profile['compat'] = compatibility
  for (const field of ['defaultContextWindow', 'defaultMaxTokens'] as const) {
    const value = raw[field]
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`Provider "${route}": "${field}" must be a positive integer.`)
    }
    profile[field] = value
  }
  if (Array.isArray(raw['defaultInput'])) {
    const input = raw['defaultInput'].filter((entry): entry is string => entry === 'text' || entry === 'image')
    if (input.length > 0) profile['defaultInput'] = input
  }
  if (typeof raw['reasoning'] === 'string' && raw['reasoning'] !== '') profile['reasoning'] = raw['reasoning']
  if (isRecord(raw['modelOverrides'])) profile['modelOverrides'] = raw['modelOverrides']
  if (isRecord(raw['retryPolicy'])) profile['retryPolicy'] = raw['retryPolicy']
  return profile
}

/** Parse one models.yml document into DSH provider profiles. */
export function parseProviderConfigFile(text: string, source = 'models.yml'): Readonly<Record<string, Record<string, unknown>>> {
  const root = parseYaml(text, source)
  if (!isRecord(root)) throw new Error(`Provider config file ${source} must be a mapping with a "providers" key.`)
  const providers = root['providers']
  if (providers === undefined) return {}
  if (!isRecord(providers)) throw new Error(`Provider config file ${source}: "providers" must be a mapping.`)
  const mapped: Record<string, Record<string, unknown>> = {}
  for (const [route, raw] of Object.entries(providers)) mapped[route] = mapProvider(route, raw)
  return mapped
}

function configHomes(): string[] {
  const host = process.env.DSH_PI_HOST_HOME?.trim()
  const homes = host ? [resolve(host)] : []
  const privateHome = homeDirectory()
  if (!homes.includes(privateHome)) homes.push(privateHome)
  return homes
}

/**
 * Load `~/.dsh-pi/agent/models.yml` (or `.yaml`) when present. The launcher's
 * host home wins over its private data home so a user file next to the user's
 * `.dsh-pi` directory is seen; a direct `home` argument bypasses discovery.
 */
export function loadProviderConfigFile(home?: string): ProviderConfigFile {
  for (const candidateHome of home === undefined ? configHomes() : [home]) {
    const dir = providerConfigDir(candidateHome)
    const path = ['models.yml', 'models.yaml']
      .map(name => join(dir, name))
      .find(candidate => existsSync(candidate))
    if (path === undefined) continue
    const text = readFileSync(path, 'utf8')
    return { path, providers: parseProviderConfigFile(text, path) }
  }
  return { providers: {} }
}
