/**
 * Multi-surface `/dsh ocr` and `/dsh search` host command handlers.
 *
 * Uses the same Cordis settings bridges (`dsh-pi/ocr-settings`,
 * `dsh-pi/web-search-settings`) and credential inspection as the interactive
 * terminal panels, so TUI, print, RPC, SDK, and ACP stay consistent.
 *
 * @module dsh-pi/provider-commands
 */

import { credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import type { Context } from '@deepseek-ai/cordis'
import {
  FILE_PURPOSES,
  MEDIA_MODES,
  OCR_PROVIDERS,
  WEB_SEARCH_ENGINES,
  WEB_SEARCH_MODES,
  type FilePurpose,
  type MediaMode,
  type OcrProvider,
  type WebSearchEngineId,
  type WebSearchMode,
} from '../shared/config/config.js'
import type { CommandResultLike } from '../shared/contracts/contracts.js'
import { getService } from '../shared/contracts/services.js'
import type { OcrSettingsBridge, WebSearchSettingsBridge } from '../shared/contracts/bridges.js'
import {
  isValidOcrEndpoint,
  mineruEffectiveEndpoint,
  mineruKeyRef,
  MINERU_DEFAULT_KEY_REF,
  paddleEffectiveEndpoint,
  paddleKeyRef,
  PADDLE_DEFAULT_KEY_REF,
  WEB_SEARCH_ENGINE_SPECS,
  type OcrSettingsValues,
  type WebSearchSettingsValues,
} from '../shared/contracts/provider-options.js'
import { closestMatches, joinChoices } from '../shared/text/suggest.js'
import { messageOf } from '../shared/text/utils.js'

export type CredentialStatus = 'encrypted' | 'env' | 'not set' | 'keyless'

interface CredentialStoreLike {
  describe(ref: string): Promise<{ readonly configured?: boolean, readonly source?: string } | undefined>
}

/** Inspect how a credential reference is currently supplied without revealing its secret. */
export async function describeCredentialStatus(ctx: Context, ref: string): Promise<CredentialStatus> {
  const trimmed = ref.trim()
  if (trimmed === '') return 'keyless'
  const store = getService<CredentialStoreLike>(ctx, 'credentials')
  if (store && isCredentialRefName(trimmed)) {
    try {
      const info = await store.describe(credentialRef(trimmed))
      if (info?.configured) return info.source === 'file' ? 'encrypted' : 'env'
      return 'not set'
    } catch {
      // Fall through to env check when credential store inspection fails.
    }
  }
  return process.env[trimmed]?.trim() ? 'env' : 'not set'
}

export interface ProviderCommandContext {
  readonly ocrSettings?: () => OcrSettingsBridge | undefined
  readonly webSearchSettings?: () => WebSearchSettingsBridge | undefined
  readonly describeCredential?: (ref: string) => Promise<CredentialStatus>
  readonly ocrToolRegistered?: () => boolean
}

type OcrSettingsPatch = { -readonly [K in keyof OcrSettingsValues]?: OcrSettingsValues[K] }

function ok(text: string): CommandResultLike {
  return { kind: 'success', text }
}

function err(text: string): CommandResultLike {
  return { kind: 'error', text }
}

function isOneOf<T extends string>(value: string, list: readonly T[]): value is T {
  return (list as readonly string[]).includes(value)
}

async function formatOcrStatus(
  values: OcrSettingsValues,
  describeKey: (ref: string) => Promise<CredentialStatus>,
  toolRegistered: boolean,
): Promise<string> {
  const mineruPreset = values.ocrMineruPreset
  const mineruEndpoint = mineruEffectiveEndpoint(values)
  const mineruRef = mineruKeyRef(values)
  const mineruKey = await describeKey(mineruPreset === 'agent' ? '' : mineruRef || values.ocrMineruApiKeyEnv)
  const paddlePreset = values.ocrPaddlePreset
  const paddleEndpoint = paddleEffectiveEndpoint(values)
  const paddleRef = paddleKeyRef(values)
  const paddleKey = await describeKey(paddleRef || values.ocrPaddleApiKeyEnv)
  const mineruLine = mineruEndpoint
    ? `${mineruPreset === 'custom' ? '' : `${mineruPreset} · `}${mineruEndpoint} · ${
      mineruPreset === 'agent' ? 'keyless' : `key ${mineruRef || 'keyless'} (${mineruKey})`
    }`
    : `off${values.ocrMineruApiKeyEnv ? ` · key ${values.ocrMineruApiKeyEnv} (${mineruKey})` : ''}`
  const paddleLine = paddleEndpoint
    ? `${paddlePreset === 'custom' ? '' : `${paddlePreset} · `}${paddleEndpoint} · key ${paddleRef || 'keyless'} (${paddleKey})`
    : `off${values.ocrPaddleApiKeyEnv ? ` · key ${values.ocrPaddleApiKeyEnv} (${paddleKey})` : ''}`
  return [
    `OCR            ${values.ocrProvider} · dsh_ocr tool ${toolRegistered ? 'registered' : 'off'}`,
    `MinerU         ${mineruLine}`,
    `PaddleOCR      ${paddleLine}`,
    `Responses      media ${values.responsesMedia} · filePurpose ${values.responsesFilePurpose}`,
    `Anthropic      media ${values.anthropicMedia} · filePurpose ${values.anthropicFilePurpose}`,
    '',
    'Usage:',
    '  /dsh ocr [status|auto|native|mineru|paddle|off]',
    '  /dsh ocr mineru <https-or-localhost-url|precise|agent|custom|off> [KEY_REF|keyless]',
    '  /dsh ocr paddle <https-or-localhost-url|cloud|custom|off> [KEY_REF|keyless]',
    `  /dsh ocr responses|anthropic <${MEDIA_MODES.join('|')}> [${FILE_PURPOSES.join('|')}]`,
    'Interactive TUI: /provider ocr or /settings ocr (encrypted keys: /data keys).',
  ].join('\n')
}

export async function runOcrCommand(rest: string, context: ProviderCommandContext): Promise<CommandResultLike> {
  const bridge = context.ocrSettings?.()
  if (bridge === undefined) return err('OCR settings are unavailable in this host profile.')
  const describeKey = context.describeCredential ?? (async (ref: string) => (ref.trim() === '' ? 'keyless' : process.env[ref]?.trim() ? 'env' : 'not set'))
  const toolRegistered = () => context.ocrToolRegistered?.() ?? bridge.values.ocrProvider !== 'off'
  const parts = rest.trim().split(/\s+/u).filter(Boolean)
  const verb = (parts[0] ?? '').toLowerCase()

  if (verb === '' || verb === 'status') {
    return ok(await formatOcrStatus(bridge.values, describeKey, toolRegistered()))
  }

  try {
    if (verb === 'mineru' || verb === 'paddle') {
      const target = parts[1]
      const keyArg = parts[2]
      if (target === undefined) {
        await bridge.save({ ocrProvider: verb })
        const updated = context.ocrSettings?.()?.values ?? { ...bridge.values, ocrProvider: verb }
        return ok(await formatOcrStatus(updated, describeKey, toolRegistered()))
      }
      const patch: OcrSettingsPatch = {}
      const lowerTarget = target.toLowerCase()
      const keyless = (value: string) => ['keyless', 'none', 'off'].includes(value.toLowerCase())
      const applyKey = (): CommandResultLike | undefined => {
        if (keyArg === undefined) return undefined
        const keyField = verb === 'mineru' ? 'ocrMineruApiKeyEnv' : 'ocrPaddleApiKeyEnv'
        if (keyless(keyArg)) {
          patch[keyField] = ''
          return undefined
        }
        if (!isCredentialRefName(keyArg)) {
          return err(`Invalid credential reference "${keyArg}". Use an environment variable name such as ${verb === 'mineru' ? MINERU_DEFAULT_KEY_REF : PADDLE_DEFAULT_KEY_REF}, or "keyless".`)
        }
        patch[keyField] = keyArg
        return undefined
      }
      if (verb === 'mineru' && (lowerTarget === 'precise' || lowerTarget === 'agent' || lowerTarget === 'custom')) {
        patch.ocrMineruPreset = lowerTarget
        if (lowerTarget !== 'custom') patch.ocrMineruEndpoint = ''
        if (lowerTarget === 'precise') {
          if (keyArg !== undefined) {
            if (keyless(keyArg)) return err('MinerU precise OCR requires a token credential reference, for example MINERU_API_KEY.')
            if (!isCredentialRefName(keyArg)) {
              return err(`Invalid credential reference "${keyArg}". Use an environment variable name such as MINERU_API_KEY, or omit it to keep the current reference.`)
            }
            patch.ocrMineruApiKeyEnv = keyArg
          } else if (!bridge.values.ocrMineruApiKeyEnv) {
            patch.ocrMineruApiKeyEnv = MINERU_DEFAULT_KEY_REF
          }
        } else if (lowerTarget === 'agent') {
          if (keyArg !== undefined && !keyless(keyArg)) {
            return err('MinerU agent OCR is keyless and does not use a token credential reference.')
          }
        } else {
          const invalid = applyKey()
          if (invalid) return invalid
        }
      } else if (verb === 'paddle' && (lowerTarget === 'cloud' || lowerTarget === 'custom')) {
        patch.ocrPaddlePreset = lowerTarget
        if (lowerTarget === 'cloud') {
          patch.ocrPaddleEndpoint = ''
          if (keyArg !== undefined) {
            if (keyless(keyArg)) return err('PaddleOCR cloud preset requires a token credential reference, for example PADDLEOCR_API_KEY.')
            if (!isCredentialRefName(keyArg)) {
              return err(`Invalid credential reference "${keyArg}". Use an environment variable name such as PADDLEOCR_API_KEY, or omit it to keep the current reference.`)
            }
            patch.ocrPaddleApiKeyEnv = keyArg
          } else if (!bridge.values.ocrPaddleApiKeyEnv) {
            patch.ocrPaddleApiKeyEnv = PADDLE_DEFAULT_KEY_REF
          }
        } else {
          const invalid = applyKey()
          if (invalid) return invalid
        }
      } else if (lowerTarget === 'off' || lowerTarget === 'clear') {
        if (verb === 'mineru') Object.assign(patch, { ocrMineruEndpoint: '', ocrMineruPreset: 'custom' })
        else Object.assign(patch, { ocrPaddleEndpoint: '', ocrPaddlePreset: 'custom' })
        const invalid = applyKey()
        if (invalid) return invalid
      } else {
        if (!isValidOcrEndpoint(target)) {
          return err(`Invalid ${verb} OCR endpoint "${target}". Use an HTTPS URL (or localhost HTTP) without credentials, query, or fragment.`)
        }
        if (verb === 'mineru') Object.assign(patch, { ocrMineruPreset: 'custom', ocrMineruEndpoint: target })
        else Object.assign(patch, { ocrPaddlePreset: 'custom', ocrPaddleEndpoint: target })
        const invalid = applyKey()
        if (invalid) return invalid
      }
      await bridge.save(patch)
      const updated = context.ocrSettings?.()?.values ?? { ...bridge.values, ...patch }
      return ok(await formatOcrStatus(updated, describeKey, toolRegistered()))
    }

    if (isOneOf<OcrProvider>(verb, OCR_PROVIDERS)) {
      if (parts.length > 1) return err(`Usage: /dsh ocr ${verb}`)
      await bridge.save({ ocrProvider: verb })
      const updated = context.ocrSettings?.()?.values ?? { ...bridge.values, ocrProvider: verb }
      return ok(await formatOcrStatus(updated, describeKey, toolRegistered()))
    }

    if (verb === 'responses' || verb === 'anthropic') {
      const modeArg = (parts[1] ?? '').toLowerCase()
      if (!isOneOf<MediaMode>(modeArg, MEDIA_MODES)) {
        return err(`Usage: /dsh ocr ${verb} <${MEDIA_MODES.join('|')}> [${FILE_PURPOSES.join('|')}]`)
      }
      const purposeArg = parts[2]?.toLowerCase()
      if (purposeArg !== undefined && !isOneOf<FilePurpose>(purposeArg, FILE_PURPOSES)) {
        return err(`Invalid file purpose "${parts[2]}". Expected ${FILE_PURPOSES.join(' or ')}.`)
      }
      const patch: Partial<OcrSettingsValues> = verb === 'responses'
        ? { responsesMedia: modeArg, ...(purposeArg ? { responsesFilePurpose: purposeArg } : {}) }
        : { anthropicMedia: modeArg, ...(purposeArg ? { anthropicFilePurpose: purposeArg } : {}) }
      await bridge.save(patch)
      const updated = context.ocrSettings?.()?.values ?? { ...bridge.values, ...patch }
      return ok(await formatOcrStatus(updated, describeKey, toolRegistered()))
    }
  } catch (error) {
    return err(`Could not update OCR settings: ${messageOf(error)}`)
  }

  const choices = ['status', ...OCR_PROVIDERS, 'responses', 'anthropic']
  const suggestions = closestMatches(verb, choices)
  const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(s => `"${s}"`))}?`
  return err(`Unknown /dsh ocr subcommand "${verb}".${hint} Usage: /dsh ocr [status|auto|native|mineru|paddle|off|responses|anthropic]`)
}

async function formatSearchStatus(
  values: WebSearchSettingsValues,
  describeKey: (ref: string) => Promise<CredentialStatus>,
): Promise<string> {
  const mounted = values.mountedProviders.length === 0
    ? 'none reported'
    : values.mountedProviders.map(p => (p.title ? `${p.id} (${p.title})` : p.id)).join(', ')
  const engineEntries = await Promise.all(values.webSearchEngines.map(async id => {
    const spec = WEB_SEARCH_ENGINE_SPECS.find(item => item.id === id)
    if (!spec?.apiKeyEnv) return `${id} (keyless)`
    const status = await describeKey(spec.apiKeyEnv)
    return `${id} (${status})`
  }))
  const lines = [
    `web.searchProvider  ${values.searchProvider || 'auto'} · mounted: ${mounted}`,
    `dsh-pi-public       ${values.webSearch ? 'on' : 'off'} · guidance ${values.webSearchGuidance ? 'on' : 'off'}`,
    `model native        responses ${values.responsesWebSearch} · anthropic ${values.anthropicWebSearch}`,
    `engines (${String(values.webSearchEngines.length)})        ${engineEntries.join(' → ')}`,
    `Bing RSS endpoint   ${values.webSearchEndpoint}`,
  ]
  if (values.webSearchOpenAlexMailto) {
    lines.push(`OpenAlex mailto     ${values.webSearchOpenAlexMailto}`)
  }
  lines.push(
    '',
    'Usage:',
    '  /dsh search [status|on|off]',
    '  /dsh search provider <auto|provider-id>',
    '  /dsh search engines <e1,e2,...|reset>',
    '  /dsh search mode <auto|native|external|off> [responses|anthropic]',
    'Interactive TUI: /provider search or /settings search (encrypted keys: /data keys).',
  )
  return lines.join('\n')
}

export async function runSearchCommand(rest: string, context: ProviderCommandContext): Promise<CommandResultLike> {
  const bridge = context.webSearchSettings?.()
  if (bridge === undefined) return err('Web search settings are unavailable in this host profile.')
  const describeKey = context.describeCredential ?? (async (ref: string) => (ref.trim() === '' ? 'keyless' : process.env[ref]?.trim() ? 'env' : 'not set'))
  const parts = rest.trim().split(/\s+/u).filter(Boolean)
  const verb = (parts[0] ?? '').toLowerCase()

  if (verb === '' || verb === 'status') {
    return ok(await formatSearchStatus(bridge.values, describeKey))
  }

  try {
    if (verb === 'on' || verb === 'off') {
      if (parts.length > 1) return err(`Usage: /dsh search ${verb}`)
      const webSearch = verb === 'on'
      await bridge.save({ webSearch })
      const updated = context.webSearchSettings?.()?.values ?? { ...bridge.values, webSearch }
      return ok(await formatSearchStatus(updated, describeKey))
    }

    if (verb === 'provider') {
      const target = parts[1]?.trim()
      if (!target || parts.length > 2) {
        const mounted = bridge.values.mountedProviders.map(p => p.id).join(', ')
        return err(`Usage: /dsh search provider <auto|provider-id>${mounted ? ` (mounted: ${mounted})` : ''}`)
      }
      if (/[\s\p{Cc}]/u.test(target)) {
        return err(`Invalid provider id "${target}".`)
      }
      const next = target.toLowerCase() === 'auto' ? '' : target
      await bridge.save({ searchProvider: next })
      const updated = context.webSearchSettings?.()?.values ?? { ...bridge.values, searchProvider: next }
      const note = next !== '' && updated.mountedProviders.length > 0 && !updated.mountedProviders.some(p => p.id === next)
        ? `\nNote: "${next}" is not currently mounted (${updated.mountedProviders.map(p => p.id).join(', ')}).`
        : ''
      return ok(`${await formatSearchStatus(updated, describeKey)}${note}`)
    }

    if (verb === 'engines') {
      const raw = parts.slice(1).join(' ').trim()
      if (raw === '') {
        return err(`Usage: /dsh search engines <e1,e2,...|reset> (valid: ${WEB_SEARCH_ENGINES.join(', ')})`)
      }
      let nextEngines: WebSearchEngineId[]
      if (raw.toLowerCase() === 'reset' || raw.toLowerCase() === 'default') {
        nextEngines = [...WEB_SEARCH_ENGINES]
      } else {
        const tokens = raw.split(/[\s,]+/u).map(token => token.trim().toLowerCase()).filter(Boolean)
        const unknown = tokens.filter(token => !isOneOf<WebSearchEngineId>(token, WEB_SEARCH_ENGINES))
        if (unknown.length > 0) {
          const suggestions = closestMatches(unknown[0]!, WEB_SEARCH_ENGINES)
          const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(s => `"${s}"`))}?`
          return err(`Unknown web search engine "${unknown.join(', ')}".${hint} Valid engines: ${WEB_SEARCH_ENGINES.join(', ')}.`)
        }
        nextEngines = []
        for (const token of tokens) {
          if (isOneOf<WebSearchEngineId>(token, WEB_SEARCH_ENGINES) && !nextEngines.includes(token)) {
            nextEngines.push(token)
          }
        }
      }
      await bridge.save({ webSearchEngines: nextEngines })
      const updated = context.webSearchSettings?.()?.values ?? { ...bridge.values, webSearchEngines: nextEngines }
      return ok(await formatSearchStatus(updated, describeKey))
    }

    if (verb === 'mode') {
      const modeArg = (parts[1] ?? '').toLowerCase()
      const scopeArg = (parts[2] ?? '').toLowerCase()
      if (!isOneOf<WebSearchMode>(modeArg, WEB_SEARCH_MODES)) {
        return err(`Usage: /dsh search mode <${WEB_SEARCH_MODES.join('|')}> [responses|anthropic]`)
      }
      if (scopeArg !== '' && scopeArg !== 'responses' && scopeArg !== 'anthropic') {
        return err(`Unknown provider scope "${parts[2]}". Expected "responses" or "anthropic".`)
      }
      const patch: Partial<WebSearchSettingsValues> = scopeArg === 'responses'
        ? { responsesWebSearch: modeArg }
        : scopeArg === 'anthropic'
          ? { anthropicWebSearch: modeArg }
          : { responsesWebSearch: modeArg, anthropicWebSearch: modeArg }
      await bridge.save(patch)
      const updated = context.webSearchSettings?.()?.values ?? { ...bridge.values, ...patch }
      return ok(await formatSearchStatus(updated, describeKey))
    }
  } catch (error) {
    return err(`Could not update web search settings: ${messageOf(error)}`)
  }

  const choices = ['status', 'on', 'off', 'provider', 'engines', 'mode']
  const suggestions = closestMatches(verb, choices)
  const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(s => `"${s}"`))}?`
  return err(`Unknown /dsh search subcommand "${verb}".${hint} Usage: /dsh search [status|on|off|provider|engines|mode]`)
}
