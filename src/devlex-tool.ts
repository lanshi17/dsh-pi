/**
 * The model-callable `devlex` tool: resolve developer jargon, colloquial
 * descriptions, UI/UX symptoms and reverse terminology goals through the
 * DevLex MCP service.
 *
 * Failures (bad arguments, missing configuration, an MCP error or timeout)
 * throw so the agent marks the tool result `isError: true`.
 *
 * @module dsh-pi/devlex-tool
 */

import type { LoggerLike, ToolDefinitionLike, ToolsLike } from './contracts.js'
import {
  DEVLEX_DOMAINS,
  DEVLEX_MODES,
  DEVLEX_TOOL_NAME,
  DevlexError,
  type DevlexManager,
} from './devlex.js'
import { registerOptionalTool } from './tool-helpers.js'
import { isRecord } from './typesafe.js'
import { messageOf } from './utils.js'

/** Default number of concepts requested from DevLex. */
export const DEVLEX_DEFAULT_TOP_K = 5

/** Highest top_k DevLex accepts. */
export const DEVLEX_MAX_TOP_K = 15

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []
}

function listLine(label: string, values: readonly string[]): string | undefined {
  return values.length === 0 ? undefined : `   ${label}: ${values.join(', ')}`
}

/**
 * Render a DevLex `resolve_term` payload as compact model-readable text.
 * @param payload - structured MCP result.
 * @returns formatted concepts and suggested search keywords.
 */
export function formatDevlexPayload(payload: Readonly<Record<string, unknown>>): string {
  const query = typeof payload['query'] === 'string' ? payload['query'] : ''
  const mode = typeof payload['mode'] === 'string' ? payload['mode'] : 'resolve'
  const domain = typeof payload['domain_filter'] === 'string' ? payload['domain_filter'] : ''
  const catalog = typeof payload['catalog_concepts'] === 'number' ? payload['catalog_concepts'] : undefined
  const retriever = typeof payload['retriever'] === 'string' ? payload['retriever'] : ''
  const header = [
    `DevLex ${mode}${query === '' ? '' : ` · "${query}"`}`,
    ...domain === '' ? [] : [`domain=${domain}`],
    ...catalog === undefined ? [] : [`catalog=${String(catalog)} concepts`],
    ...retriever === '' ? [] : [retriever],
  ].join(' · ')
  if (typeof payload['text'] === 'string' && !Array.isArray(payload['results'])) return payload['text']
  const results = Array.isArray(payload['results']) ? payload['results'].filter(isRecord) : []
  const lines: string[] = [header]
  if (results.length === 0) {
    lines.push('No DevLex concepts matched.')
  }
  for (const [index, result] of results.entries()) {
    const canonical = typeof result['canonical_term'] === 'string' ? result['canonical_term'] : ''
    const chinese = typeof result['chinese_term'] === 'string' ? result['chinese_term'] : ''
    const domainLabel = typeof result['domain_label'] === 'string'
      ? result['domain_label']
      : typeof result['domain'] === 'string' ? result['domain'] : ''
    const conceptType = typeof result['concept_type'] === 'string' ? result['concept_type'] : ''
    const register = typeof result['register'] === 'string' ? result['register'] : ''
    const score = typeof result['score'] === 'number' ? result['score'] : undefined
    const title = `${String(index + 1)}. ${canonical}${chinese === '' ? '' : ` (${chinese})`}`
    const tags = [domainLabel, conceptType, register].filter(tag => tag !== '')
    const scoreText = score === undefined ? '' : ` · score=${String(score)}`
    lines.push(`${title}${tags.length === 0 ? '' : ` [${tags.join(' · ')}]`}${scoreText}`)
    const definition = typeof result['definition'] === 'string' ? result['definition'] : ''
    if (definition !== '') lines.push(`   definition: ${definition}`)
    const aliases = listLine('aliases', stringList(result['aliases']))
    if (aliases !== undefined) lines.push(aliases)
    const slang = listLine('slang', stringList(result['slang']))
    if (slang !== undefined) lines.push(slang)
    const related = listLine('related', stringList(result['related_terms']))
    if (related !== undefined) lines.push(related)
    const confusable = listLine('confusable', stringList(result['confusable_terms']))
    if (confusable !== undefined) lines.push(confusable)
    const disambiguation = typeof result['disambiguation'] === 'string' ? result['disambiguation'] : ''
    if (disambiguation !== '') lines.push(`   disambiguation: ${disambiguation}`)
    const keywords = listLine('search_keywords', stringList(result['search_keywords']))
    if (keywords !== undefined) lines.push(keywords)
  }
  const suggested = payload['suggested_search_keywords']
  if (isRecord(suggested)) {
    const english = listLine('suggested_search_keywords', stringList(suggested['general_english']))
    if (english !== undefined) lines.push(english.replace(/^ {3}/u, ''))
    const platforms = listLine('platforms', stringList(suggested['platforms']))
    if (platforms !== undefined) lines.push(platforms.replace(/^ {3}/u, ''))
  }
  return lines.join('\n')
}

/**
 * Build the `devlex` definition.
 * @param manager - lazy DevLex MCP client manager.
 * @returns a registry-ready tool definition.
 */
export function createDevlexTool(manager: DevlexManager): ToolDefinitionLike {
  return {
    name: DEVLEX_TOOL_NAME,
    description:
      'Retrieve canonical developer terminology and search keywords from the DevLex MCP service for code search and technical Q&A. '
      + 'Use mode=resolve (default) to translate developer jargon, Chinese/English colloquialisms or vague UI/UX and engineering symptoms '
      + 'into canonical concepts with definitions, aliases, related terms, confusable-term disambiguation and search keywords; '
      + 'use mode=reverse to turn a desired aesthetic or functional effect into concepts plus English search keywords for GitHub, Dribbble, Behance and Awwwards. '
      + 'Configure the DevLex MCP server in ~/.dsh-pi/devlex.json or set DEVLEX_ROOT to a DevLex checkout.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Developer jargon, colloquial description, technical question or desired visual/engineering effect.',
        },
        mode: {
          type: 'string',
          enum: [...DEVLEX_MODES],
          default: 'resolve',
          description: 'resolve maps jargon/symptoms to concepts; reverse suggests concepts and English search keywords.',
        },
        domain: {
          type: 'string',
          enum: [...DEVLEX_DOMAINS],
          description: 'Optional domain filter for context disambiguation.',
        },
        top_k: {
          type: 'integer',
          minimum: 1,
          maximum: DEVLEX_MAX_TOP_K,
          default: DEVLEX_DEFAULT_TOP_K,
          description: 'Number of concepts to return (1-15).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args, exec) {
      if (!isRecord(args)) throw new TypeError('devlex: arguments must be an object')
      const query = typeof args['query'] === 'string' ? args['query'].trim() : ''
      if (query === '') throw new TypeError('devlex: "query" must be a non-empty string.')
      const rawMode = args['mode']
      if (rawMode !== undefined && (typeof rawMode !== 'string' || !(DEVLEX_MODES as readonly string[]).includes(rawMode))) {
        throw new TypeError(`devlex: "mode" must be one of ${DEVLEX_MODES.join(', ')}.`)
      }
      const mode = typeof rawMode === 'string' ? rawMode : 'resolve'
      const rawDomain = args['domain']
      if (rawDomain !== undefined && (typeof rawDomain !== 'string' || !(DEVLEX_DOMAINS as readonly string[]).includes(rawDomain))) {
        throw new TypeError(`devlex: "domain" must be one of ${DEVLEX_DOMAINS.join(', ')}.`)
      }
      const rawTopK = args['top_k']
      if (rawTopK !== undefined && (
        typeof rawTopK !== 'number' || !Number.isSafeInteger(rawTopK)
        || rawTopK < 1 || rawTopK > DEVLEX_MAX_TOP_K
      )) {
        throw new TypeError(`devlex: "top_k" must be an integer between 1 and ${String(DEVLEX_MAX_TOP_K)}.`)
      }
      const topK = typeof rawTopK === 'number' ? rawTopK : DEVLEX_DEFAULT_TOP_K
      const signal = isRecord(exec) && exec['signal'] instanceof AbortSignal ? exec['signal'] : undefined
      try {
        const payload = await manager.resolveTerm({
          query,
          mode,
          top_k: topK,
          ...typeof rawDomain === 'string' ? { domain: rawDomain } : {},
        }, signal)
        return formatDevlexPayload(payload)
      } catch (error: unknown) {
        const message = messageOf(error)
        throw error instanceof DevlexError
          ? new DevlexError(`devlex ${mode} failed: ${message}`)
          : new DevlexError(`devlex ${mode} failed: ${message}`, { cause: error })
      }
    },
  }
}

/**
 * Register the tool when the tools service is mounted.
 * @param tools - host tools service.
 * @param manager - DevLex MCP manager.
 * @param logger - host logger for registration failures.
 * @returns the registration disposer, or undefined when refused/deferred.
 */
export function registerDevlexTool(
  tools: ToolsLike,
  manager: DevlexManager,
  logger: LoggerLike,
): (() => void) | undefined {
  return registerOptionalTool(tools, createDevlexTool(manager), logger, { deferIfPresent: true, article: 'a' })
}
