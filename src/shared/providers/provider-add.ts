/**
 * Pure parser and settings-value builder for declaring provider routes
 * (shared by CLI `dsh-pi data provider` and terminal `/provider add`).
 * @module dsh-pi/provider-add
 */

import { DEFAULT_PROVIDER_PROTOCOL } from '../config/provider-namespaces.js'
import { providerDefaults } from './provider-catalog.js'
import { isModelModality, normalizeModelModalities, type ModelModality } from './model-modalities.js'

export function validProviderUrl(value: string): boolean {
  const url = URL.parse(value)
  return !!url && /^https?:\/\/[^\s]+$/u.test(value) && !url.username && !url.password && !url.search && !url.hash
}

/** One validated route declaration. */
export interface ProviderAddProfile {
  readonly name: string
  readonly displayName?: string
  readonly apiKeyEnv?: string
  readonly api: string
  readonly baseURL: string
  readonly model: string
  /**
   * Route a pi-ai catalog provider already ships: persist only the credential
   * reference (and optional display name) so DSH inherits the installed
   * endpoint, protocol and full model catalog instead of narrowing them.
   */
  readonly catalog?: boolean
  /** Key-only onboarding can select the full packaged Responses model list. */
  readonly presetModels?: boolean
  readonly contextWindow?: number
  readonly maxTokens?: number
  /** Request input modalities declared for the route's model entries; omitted leaves provider defaults in force. */
  readonly input?: readonly ModelModality[]
  /** Also make this route the default model for new sessions. */
  readonly asDefault?: boolean
}

/** Parse outcome. */
export type ProviderAddResult = { readonly profile: ProviderAddProfile } | { readonly error: string }

const USAGE = 'Usage: /provider add <name> --base-url <url> --model <id> [--api <protocol>] [--api-key-env <ENV>] [--display <name>] [--context <tokens>] [--max-tokens <tokens>] [--input text,image]'

/** Split arguments on whitespace, honoring single and double quotes. */
function tokenize(raw: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: string | undefined
  for (const char of raw) {
    if (quote !== undefined) {
      if (char === quote) quote = undefined
      else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (/\s/u.test(char)) {
      if (current !== '') {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += char
  }
  if (current !== '') tokens.push(current)
  return tokens
}

/** Parse a positive integer flag. */
function positiveInt(value: string, flag: string): number | string {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : `--${flag} needs a positive integer`
}

/** Parse `/provider add` or `dsh-pi data provider set` arguments. */
export function parseProviderAdd(raw: string | readonly string[]): ProviderAddResult {
  const tokens = typeof raw === 'string' ? tokenize(raw.trim()) : raw
  const positional: string[] = []
  const flags = new Map<string, string>()
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    if (!token.startsWith('--')) {
      positional.push(token)
      continue
    }
    const name = token.slice(2)
    if (name === 'default') {
      if (flags.has(name)) return { error: '--default appears twice.' }
      flags.set(name, 'true')
      continue
    }
    const value = tokens[index + 1]
    if (value === undefined || value.startsWith('--')) return { error: `--${name} needs a value. ${USAGE}` }
    if (flags.has(name)) return { error: `--${name} appears twice.` }
    flags.set(name, value)
    index += 1
  }
  if (positional.length !== 1) return { error: `Name the route exactly once. ${USAGE}` }
  const name = positional[0]!
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(name)) return { error: `Route names are lower-case letters, digits and dashes: "${name}".` }
  const baseURL = flags.get('base-url')
  if (baseURL === undefined) return { error: `--base-url is required. ${USAGE}` }
  if (!validProviderUrl(baseURL)) return { error: '--base-url must be an http(s) URL without credentials, query or fragment.' }
  const model = flags.get('model')
  if (model === undefined || model.trim() === '') return { error: `--model is required. ${USAGE}` }
  const api = flags.get('api') ?? DEFAULT_PROVIDER_PROTOCOL
  const apiKeyEnv = flags.get('api-key-env')
  if (apiKeyEnv !== undefined && !/^[A-Z_][A-Z0-9_]*$/u.test(apiKeyEnv)) {
    return { error: `--api-key-env must be an upper-case environment variable: "${apiKeyEnv}".` }
  }
  let contextWindow: number | undefined
  const context = flags.get('context')
  if (context !== undefined) {
    const parsed = positiveInt(context, 'context')
    if (typeof parsed === 'string') return { error: parsed }
    contextWindow = parsed
  }
  let maxTokens: number | undefined
  const max = flags.get('max-tokens')
  if (max !== undefined) {
    const parsed = positiveInt(max, 'max-tokens')
    if (typeof parsed === 'string') return { error: parsed }
    maxTokens = parsed
  }
  let input: readonly ModelModality[] | undefined
  const modalities = flags.get('input')
  if (modalities !== undefined) {
    const parts = modalities.split(',').map(part => part.trim()).filter(part => part !== '')
    const invalid = parts.find(part => !isModelModality(part))
    if (parts.length === 0) return { error: '--input needs text, image, or text,image.' }
    if (invalid !== undefined) return { error: `--input accepts only text and image, not "${invalid}".` }
    input = normalizeModelModalities(parts)
  }
  const known = new Set(['base-url', 'model', 'api', 'api-key-env', 'display', 'context', 'max-tokens', 'input', 'default'])
  for (const flag of flags.keys()) if (!known.has(flag)) return { error: `Unknown flag --${flag}. ${USAGE}` }
  return {
    profile: {
      name,
      ...flags.get('display') === undefined ? {} : { displayName: flags.get('display')! },
      ...apiKeyEnv === undefined ? {} : { apiKeyEnv },
      api,
      baseURL,
      model,
      ...contextWindow === undefined ? {} : { contextWindow },
      ...maxTokens === undefined ? {} : { maxTokens },
      ...input === undefined ? {} : { input },
      ...flags.has('default') ? { asDefault: true } : {},
    },
  }
}

/** Build the `llm-pi-ai` settings value for one route. */
export function providerSettingsValue(profile: ProviderAddProfile): Record<string, unknown> {
  if (profile.catalog === true) {
    return {
      ...profile.displayName === undefined ? {} : { displayName: profile.displayName },
      ...profile.apiKeyEnv === undefined ? {} : { apiKeyEnv: profile.apiKeyEnv },
    }
  }
  const defaults = providerDefaults(profile.api, profile.baseURL)
  const entries = defaults && profile.presetModels ? defaults.models : [{ id: profile.model }]
  return {
    ...profile.displayName === undefined ? {} : { displayName: profile.displayName },
    ...profile.apiKeyEnv === undefined ? {} : { apiKeyEnv: profile.apiKeyEnv },
    api: profile.api,
    baseURL: profile.baseURL,
    models: entries.map(({ id }) => {
      const packagedDefault = defaults?.models.some(model => model.id === id) ?? false
      const declaredInput = packagedDefault ? ['text', 'image'] as const : profile.input
      return {
        id,
        ...packagedDefault ? {
          contextWindow: defaults!.contextWindow, reasoningEfforts: { ...defaults!.reasoningEfforts },
        } : {},
        ...declaredInput === undefined ? {} : { input: [...declaredInput] },
        ...profile.contextWindow === undefined ? {} : { contextWindow: profile.contextWindow },
        ...profile.maxTokens === undefined ? {} : { maxTokens: profile.maxTokens },
      }
    }),
  }
}

/** Parse `/provider remove <name>`. */
export function parseProviderRemove(raw: string): { readonly name: string } | { readonly error: string } {
  const name = raw.trim()
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(name)) {
    return { error: 'Usage: /provider remove <name> (lower-case letters, digits and dashes).' }
  }
  return { name }
}
