/**
 * Keyless public web search fallback for DSH's model-facing `web_search` tool.
 *
 * DSH owns `web_search` and its provider selection (`ctx.web`). When a model
 * route offers native server-side search DSH prefers that provider; otherwise
 * this module contributes one fallback provider that follows the built-in
 * web-search engines of oh-my-pi (pi): Startpage, DuckDuckGo, Ecosia, Google
 * and Mojeek, tried sequentially in that order. Each engine is keyless and
 * scraped HTML; Bing's RSS feed is kept as a last resort for networks where
 * those engines are blocked. A provider that returns sources stops the chain;
 * failures advance to the next engine, like pi's sequential web-search chain.
 *
 * Tool schemas, admission, selection, timeout and rendering remain DSH's; this
 * provider only turns one query into normalized sources.
 *
 * @module dsh-pi/web-search
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  DEFAULT_WEB_SEARCH_ENDPOINT,
  WEB_SEARCH_ENGINES,
  type ResolvedConfig,
  type WebSearchEngineId,
  type WebSearchMode,
} from './config.js'
import type {
  LoggerLike,
  WebLike,
  WebSearchProviderLike,
  WebSearchRequestLike,
  WebSearchResultLike,
  WebSearchSourceLike,
} from './contracts.js'
import { resolveRouteKey } from './model-catalog.js'
import { getService, whenService } from './services.js'
import { isRecord } from './typesafe.js'

export { WEB_SEARCH_ENGINES, type WebSearchEngineId }

/** Canonical metadata for every engine in the `dsh-pi-public` fallback chain. */
export interface WebSearchEngineSpec {
  readonly id: WebSearchEngineId
  readonly title: string
  readonly kind: 'api-key' | 'scholarly' | 'keyless'
  readonly apiKeyEnv?: string
  readonly requiresKey: boolean
  readonly defaultEndpoint: string
}

export const WEB_SEARCH_ENGINE_SPECS: readonly WebSearchEngineSpec[] = [
  { id: 'exa', title: 'Exa', kind: 'api-key', apiKeyEnv: 'EXA_API_KEY', requiresKey: true, defaultEndpoint: 'https://api.exa.ai/search' },
  { id: 'tavily', title: 'Tavily', kind: 'api-key', apiKeyEnv: 'TAVILY_API_KEY', requiresKey: true, defaultEndpoint: 'https://api.tavily.com/search' },
  { id: 'serpapi', title: 'SerpApi', kind: 'api-key', apiKeyEnv: 'SERPAPI_API_KEY', requiresKey: true, defaultEndpoint: 'https://serpapi.com/search.json' },
  { id: 'semantic-scholar', title: 'Semantic Scholar', kind: 'scholarly', apiKeyEnv: 'SEMANTIC_SCHOLAR_API_KEY', requiresKey: false, defaultEndpoint: 'https://api.semanticscholar.org/graph/v1/paper/search' },
  { id: 'openalex', title: 'OpenAlex', kind: 'scholarly', apiKeyEnv: 'OPENALEX_API_KEY', requiresKey: false, defaultEndpoint: 'https://api.openalex.org/works' },
  { id: 'startpage', title: 'Startpage', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://www.startpage.com' },
  { id: 'duckduckgo', title: 'DuckDuckGo', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://html.duckduckgo.com/html/' },
  { id: 'ecosia', title: 'Ecosia', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://www.ecosia.org' },
  { id: 'google', title: 'Google', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://www.google.com' },
  { id: 'mojeek', title: 'Mojeek', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://www.mojeek.de' },
  { id: 'bing', title: 'Bing RSS', kind: 'keyless', requiresKey: false, defaultEndpoint: DEFAULT_WEB_SEARCH_ENDPOINT },
]

export interface MountedWebSearchProvider {
  readonly id: string
  readonly title?: string
  readonly description?: string
}

export interface WebSearchSettingsValues {
  /** Pinned DSH `web.searchProvider` id, or `''` for automatic host selection. */
  readonly searchProvider: string
  readonly mountedProviders: readonly MountedWebSearchProvider[]
  readonly webSearch: boolean
  readonly webSearchGuidance: boolean
  readonly webSearchEndpoint: string
  readonly webSearchEngines: readonly WebSearchEngineId[]
  readonly webSearchOpenAlexMailto: string
  readonly responsesWebSearch: WebSearchMode
  readonly anthropicWebSearch: WebSearchMode
}

export interface WebSearchSettingsBridge {
  readonly values: WebSearchSettingsValues
  readonly save: (patch: Partial<Omit<WebSearchSettingsValues, 'mountedProviders'>>) => Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    'dsh-pi/web-search-settings'(): WebSearchSettingsBridge
  }
}

/** Provider id shown in DSH's web search provider picker. */
export const WEB_SEARCH_PROVIDER_ID = 'dsh-pi-public'

/** Sources returned when a caller omits `maxResults`. */
const DEFAULT_MAX_RESULTS = 10
/** Per-engine transport bound; the host tool budget may abort earlier. */
const DEFAULT_TIMEOUT_MS = 30_000
/** Desktop navigation headers shared by the scraped engines. */
const BROWSER_HEADERS: Readonly<Record<string, string>> = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
}

const DEFAULT_ENDPOINTS: Readonly<Record<WebSearchEngineId, string>> = {
  exa: 'https://api.exa.ai/search',
  tavily: 'https://api.tavily.com/search',
  serpapi: 'https://serpapi.com/search.json',
  'semantic-scholar': 'https://api.semanticscholar.org/graph/v1/paper/search',
  openalex: 'https://api.openalex.org/works',
  startpage: 'https://www.startpage.com',
  duckduckgo: 'https://html.duckduckgo.com/html/',
  ecosia: 'https://www.ecosia.org',
  google: 'https://www.google.com',
  mojeek: 'https://www.mojeek.de',
  bing: DEFAULT_WEB_SEARCH_ENDPOINT,
}

type KeyResolver = () => string | undefined | Promise<string | undefined>

interface SearchContext {
  readonly fetch: typeof globalThis.fetch
  readonly timeoutMs: number
  readonly maxResults: number
  readonly endpoints: Partial<Record<WebSearchEngineId, string>>
  readonly apiKeys: Partial<Record<WebSearchEngineId, KeyResolver>>
  readonly mailto: () => string | undefined
}

interface EngineResult {
  readonly html: string
  readonly url: string
}

/** Maximum response bytes read from one web search engine (4 MiB). */
const MAX_WEB_SEARCH_BYTES = 4 * 1024 * 1024

function safeCodePoint(code: number, fallback: string): string {
  return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/giu, (whole, code: string) => safeCodePoint(Number.parseInt(code, 16), whole))
    .replace(/&#(\d+);/gu, (whole, code: string) => safeCodePoint(Number(code), whole))
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&apos;/giu, "'")
}

function cleanText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/gu, ' ')).replace(/\s+/gu, ' ').trim()
}

function attrsOf(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const match of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)) {
    const name = match[1]
    if (name === undefined) continue
    attrs[name.toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? '')
  }
  return attrs
}

function acceptsResultUrl(href: string, base: string, hosts: readonly string[]): string | undefined {
  try {
    const url = new URL(href, base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    const host = url.hostname.toLowerCase()
    if (hosts.some(candidate => host === candidate || host.endsWith(`.${candidate}`))) return undefined
    return url.href
  } catch {
    return undefined
  }
}

function dedupe(sources: readonly WebSearchSourceLike[], limit: number): WebSearchSourceLike[] {
  const seen = new Set<string>()
  const out: WebSearchSourceLike[] = []
  for (const source of sources) {
    if (seen.has(source.url)) continue
    seen.add(source.url)
    out.push(source)
    if (out.length >= limit) break
  }
  return out
}

function endpointOf(ctx: SearchContext, id: WebSearchEngineId): string {
  const custom = ctx.endpoints[id]
  return custom === undefined || custom === '' ? DEFAULT_ENDPOINTS[id] : custom
}

function requestSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}

async function readBoundedResponseText(response: Response, label: string, maxBytes = MAX_WEB_SEARCH_BYTES): Promise<string> {
  if (!response.body) {
    const text = await response.text()
    if (Buffer.byteLength(text) > maxBytes) throw new Error(`${label} response exceeds ${maxBytes} bytes`)
    return text
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let received = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > maxBytes) throw new Error(`${label} response exceeds ${maxBytes} bytes`)
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

async function fetchPage(
  label: string,
  ctx: SearchContext,
  url: string | URL,
  init: RequestInit,
  signal: AbortSignal | undefined,
): Promise<EngineResult> {
  const response = await ctx.fetch(url, { ...init, signal: requestSignal(signal, ctx.timeoutMs) })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`${label} HTML error (${response.status})`)
  }
  return { html: await readBoundedResponseText(response, label), url: response.url || String(url) }
}

function browserHeaders(referer?: string, extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    ...BROWSER_HEADERS,
    ...(referer === undefined ? {} : { Referer: referer }),
    ...extra,
  }
}

async function fetchJson(
  label: string,
  ctx: SearchContext,
  url: string | URL,
  init: RequestInit,
  signal: AbortSignal | undefined,
): Promise<Record<string, unknown>> {
  // Refuse redirects on API-key requests so non-standard headers (`x-api-key`)
  // and query credentials can never be forwarded cross-origin.
  const response = await ctx.fetch(url, { ...init, redirect: 'error', signal: requestSignal(signal, ctx.timeoutMs) })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`${label} API error (${response.status})`)
  }
  const payload: unknown = JSON.parse(await readBoundedResponseText(response, label))
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error(`${label} API returned an unexpected response body`)
  }
  return payload as Record<string, unknown>
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function stringField(record: Record<string, unknown>, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

function sourceFrom(url: string, title: string, snippet?: string): WebSearchSourceLike {
  return {
    url,
    title,
    ...(snippet === undefined || snippet === '' ? {} : { snippet: snippet.slice(0, 800) }),
  }
}

async function searchExa(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const apiKey = await ctx.apiKeys.exa?.()
  if (apiKey === undefined || apiKey === '') throw new Error('missing EXA_API_KEY')
  const payload = await fetchJson('Exa', ctx, endpointOf(ctx, 'exa'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({
      query,
      numResults: ctx.maxResults,
      type: 'auto',
      contents: { summary: { query } },
    }),
  }, signal)
  const results = Array.isArray(payload.results) ? payload.results : []
  const sources: WebSearchSourceLike[] = []
  for (const value of results) {
    const result = asRecord(value)
    if (result === undefined) continue
    const url = stringField(result, 'url')
    if (url === undefined || !/^https?:\/\//iu.test(url)) continue
    const title = stringField(result, 'title') ?? url
    const highlights = Array.isArray(result.highlights)
      ? result.highlights.filter((item): item is string => typeof item === 'string').join(' ')
      : undefined
    const snippet = stringField(result, 'summary') ?? stringField(result, 'text') ?? highlights
    const publishedAt = stringField(result, 'publishedDate')
    sources.push({
      ...sourceFrom(url, title, snippet),
      ...(publishedAt === undefined ? {} : { publishedAt }),
    })
    if (sources.length >= ctx.maxResults) break
  }
  return sources
}

async function searchTavily(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const apiKey = await ctx.apiKeys.tavily?.()
  if (apiKey === undefined || apiKey === '') throw new Error('missing TAVILY_API_KEY')
  const payload = await fetchJson('Tavily', ctx, endpointOf(ctx, 'tavily'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      query,
      search_depth: 'basic',
      max_results: ctx.maxResults,
      include_answer: 'advanced',
      include_raw_content: false,
    }),
  }, signal)
  const results = Array.isArray(payload.results) ? payload.results : []
  const sources: WebSearchSourceLike[] = []
  for (const value of results) {
    const result = asRecord(value)
    if (result === undefined) continue
    const url = stringField(result, 'url')
    if (url === undefined || !/^https?:\/\//iu.test(url)) continue
    const title = stringField(result, 'title') ?? url
    const snippet = stringField(result, 'content')
    const publishedAt = stringField(result, 'published_date')
    sources.push({
      ...sourceFrom(url, title, snippet),
      ...(publishedAt === undefined ? {} : { publishedAt }),
    })
    if (sources.length >= ctx.maxResults) break
  }
  return sources
}

async function searchSerpApi(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const apiKey = await ctx.apiKeys.serpapi?.()
  if (apiKey === undefined || apiKey === '') throw new Error('missing SERPAPI_API_KEY')
  const url = new URL(endpointOf(ctx, 'serpapi'))
  url.searchParams.set('engine', 'google')
  url.searchParams.set('q', query)
  url.searchParams.set('num', String(ctx.maxResults))
  url.searchParams.set('api_key', apiKey)
  const payload = await fetchJson('SerpApi', ctx, url, { headers: { Accept: 'application/json' } }, signal)
  const results = Array.isArray(payload.organic_results) ? payload.organic_results : []
  const sources: WebSearchSourceLike[] = []
  for (const value of results) {
    const result = asRecord(value)
    if (result === undefined) continue
    const urlValue = stringField(result, 'link')
    if (urlValue === undefined || !/^https?:\/\//iu.test(urlValue)) continue
    const title = stringField(result, 'title') ?? urlValue
    const snippet = stringField(result, 'snippet')
    sources.push(sourceFrom(urlValue, title, snippet))
    if (sources.length >= ctx.maxResults) break
  }
  return sources
}

async function searchSemanticScholar(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const url = new URL(endpointOf(ctx, 'semantic-scholar'))
  url.searchParams.set('query', query)
  url.searchParams.set('limit', String(ctx.maxResults))
  url.searchParams.set('fields', 'title,url,abstract,year,venue,publicationDate,paperId')
  const apiKey = await ctx.apiKeys['semantic-scholar']?.()
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (apiKey !== undefined && apiKey !== '') headers['x-api-key'] = apiKey
  const payload = await fetchJson('Semantic Scholar', ctx, url, { headers }, signal)
  const results = Array.isArray(payload.data) ? payload.data : []
  const sources: WebSearchSourceLike[] = []
  for (const value of results) {
    const result = asRecord(value)
    if (result === undefined) continue
    const paperId = stringField(result, 'paperId')
    const urlValue = stringField(result, 'url')
      ?? (paperId === undefined ? undefined : `https://www.semanticscholar.org/paper/${encodeURIComponent(paperId)}`)
    if (urlValue === undefined || !/^https?:\/\//iu.test(urlValue)) continue
    const title = stringField(result, 'title') ?? urlValue
    const snippet = stringField(result, 'abstract')
    const publishedAt = stringField(result, 'publicationDate')
    sources.push({
      ...sourceFrom(urlValue, title, snippet),
      ...(publishedAt === undefined ? {} : { publishedAt }),
    })
    if (sources.length >= ctx.maxResults) break
  }
  return sources
}

function openAlexAbstract(value: unknown): string | undefined {
  const inverted = asRecord(value)
  if (inverted === undefined) return undefined
  const words: Array<[number, string]> = []
  for (const [word, positions] of Object.entries(inverted)) {
    if (!Array.isArray(positions)) continue
    for (const position of positions) {
      if (typeof position === 'number' && Number.isInteger(position) && position >= 0) {
        words.push([position, word])
      }
    }
  }
  if (words.length === 0) return undefined
  words.sort((a, b) => a[0] - b[0])
  return words.map(entry => entry[1]).join(' ').slice(0, 800)
}

async function searchOpenAlex(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const url = new URL(endpointOf(ctx, 'openalex'))
  url.searchParams.set('search', query)
  url.searchParams.set('per-page', String(ctx.maxResults))
  const apiKey = await ctx.apiKeys.openalex?.()
  if (apiKey !== undefined && apiKey !== '') url.searchParams.set('api_key', apiKey)
  const mailto = ctx.mailto()
  if (mailto !== undefined && mailto !== '') url.searchParams.set('mailto', mailto)
  const payload = await fetchJson('OpenAlex', ctx, url, { headers: { Accept: 'application/json' } }, signal)
  const results = Array.isArray(payload.results) ? payload.results : []
  const sources: WebSearchSourceLike[] = []
  for (const value of results) {
    const result = asRecord(value)
    if (result === undefined) continue
    const location = asRecord(result.primary_location)
    const doi = stringField(result, 'doi')
    const doiUrl = doi === undefined ? undefined : (/^https?:\/\//iu.test(doi) ? doi : `https://doi.org/${doi}`)
    const urlValue = stringField(location ?? {}, 'landing_page_url')
      ?? doiUrl
      ?? stringField(result, 'id')
    if (urlValue === undefined || !/^https?:\/\//iu.test(urlValue)) continue
    const title = stringField(result, 'display_name') ?? stringField(result, 'title') ?? urlValue
    const snippet = openAlexAbstract(result.abstract_inverted_index)
    const publishedAt = stringField(result, 'publication_date')
    sources.push({
      ...sourceFrom(urlValue, title, snippet),
      ...(publishedAt === undefined ? {} : { publishedAt }),
    })
    if (sources.length >= ctx.maxResults) break
  }
  return sources
}

/* ── Startpage ─────────────────────────────────────────────────────────── */

async function fetchStartpageForm(ctx: SearchContext, base: string, signal?: AbortSignal): Promise<Record<string, string> | undefined> {
  let page: EngineResult
  try {
    page = await fetchPage('Startpage', ctx, `${base}/`, { headers: browserHeaders() }, signal)
  } catch (error) {
    if (signal?.aborted === true) throw error
    return undefined
  }
  if (page.html.includes('component---src-pages-captcha') || page.html.includes('/sp/captcha')) return undefined
  const form = /<form\b[^>]*action="[^"]*\/sp\/search"[^>]*>([\s\S]*?)<\/form>/iu.exec(page.html)?.[1]
  if (form === undefined) return undefined
  const inputs: Record<string, string> = {}
  for (const match of form.matchAll(/<input\b[^>]*>/giu)) {
    const attrs = attrsOf(match[0])
    if (attrs.type !== 'hidden') continue
    const name = attrs.name
    if (name === undefined || name === '') continue
    inputs[name] = attrs.value ?? ''
  }
  return inputs.sc === undefined || inputs.sc === '' ? undefined : inputs
}

function parseStartpage(html: string, base: string): WebSearchSourceLike[] {
  const sources: WebSearchSourceLike[] = []
  const blockRe = /<div\b[^>]*\bclass="[^"]*\bresult\b[^"]*"[^>]*>([\s\S]*?)(?=<div\b[^>]*\bclass="[^"]*\bresult\b|<div\b[^>]*\bclass="[^"]*\bnav|$)/giu
  for (const match of html.matchAll(blockRe)) {
    const block = match[1] ?? ''
    let url: string | undefined
    let title = ''
    for (const candidate of block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/giu)) {
      const attrs = attrsOf(`<a ${candidate[1] ?? ''}>`)
      if (!/\bresult-link\b/u.test(attrs.class ?? '')) continue
      url = acceptsResultUrl(attrs.href ?? '', `${base}/`, ['startpage.com'])
      const inner = candidate[2] ?? ''
      const heading = /<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/iu.exec(inner)?.[1]
      title = cleanText(heading ?? inner)
      break
    }
    if (url === undefined || title === '') continue
    const snippet = cleanText(/<p\b[^>]*\bclass="[^"]*\bdescription\b[^"]*"[^>]*>([\s\S]*?)<\/p>/iu.exec(block)?.[1] ?? '')
    sources.push({ url, title, ...(snippet === '' ? {} : { snippet }) })
  }
  return sources
}

async function searchStartpage(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const base = endpointOf(ctx, 'startpage').replace(/\/+$/u, '')
  const formInputs = await fetchStartpageForm(ctx, base, signal)
  let page: EngineResult
  if (formInputs !== undefined) {
    const form = new URLSearchParams(formInputs)
    form.set('query', query)
    page = await fetchPage('Startpage', ctx, `${base}/sp/search`, {
      method: 'POST',
      headers: browserHeaders(`${base}/`, { 'Content-Type': 'application/x-www-form-urlencoded' }),
      body: form.toString(),
    }, signal)
  } else {
    const url = new URL(`${base}/sp/search`)
    url.searchParams.set('query', query)
    page = await fetchPage('Startpage', ctx, url, { headers: browserHeaders(`${base}/`) }, signal)
  }
  if (/\/errors\/|\/captcha\//u.test(page.url) || page.html.includes('component---src-pages-captcha') || page.html.includes('/sp/captcha')) {
    throw new Error('Startpage blocked the request with a CAPTCHA challenge')
  }
  return dedupe(parseStartpage(page.html, base), ctx.maxResults)
}

/* ── DuckDuckGo ────────────────────────────────────────────────────────── */

function unwrapDuckDuckGoUrl(href: string): string | undefined {
  if (href === '') return undefined
  const decoded = href.replace(/&amp;/giu, '&')
  if (/^(?:https?:)?\/\/(?:www\.)?duckduckgo\.com\/y\.js(?:[?#]|$)/iu.test(decoded)) return undefined
  const wrap = /[?&]uddg=([^&]+)/u.exec(decoded)
  if (wrap !== null && wrap[1] !== undefined) {
    try {
      return decodeURIComponent(wrap[1])
    } catch {
      return undefined
    }
  }
  if (decoded.startsWith('//')) return `https:${decoded}`
  if (/^https?:\/\//iu.test(decoded)) return decoded
  return undefined
}

function parseDuckDuckGo(html: string): WebSearchSourceLike[] {
  const sources: WebSearchSourceLike[] = []
  const blockRe = /<div\b[^>]*\bclass="[^"]*\bresult\b[^"]*"[^>]*>([\s\S]*?)(?=<div\b[^>]*\bclass="[^"]*\bresult\b|<div\b[^>]*\bclass="[^"]*\bnav-link\b|$)/giu
  const titleRe = /<a\b[^>]*\bclass="[^"]*\bresult__a\b[^"]*"[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/iu
  const snippetRe = /<(?:a|div|span)\b[^>]*\bclass="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/iu
  for (const match of html.matchAll(blockRe)) {
    const block = match[1] ?? ''
    const title = titleRe.exec(block)
    if (title === null) continue
    const url = unwrapDuckDuckGoUrl(title[1] ?? '')
    const titleText = cleanText(title[2] ?? '')
    if (url === undefined || titleText === '') continue
    const snippet = snippetRe.exec(block)
    const snippetText = snippet === null ? '' : cleanText(snippet[1] ?? '')
    sources.push({ url, title: titleText, ...(snippetText === '' ? {} : { snippet: snippetText }) })
  }
  return sources
}

async function searchDuckDuckGo(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const endpoint = endpointOf(ctx, 'duckduckgo')
  const form = new URLSearchParams({ q: query, kl: 'us-en', b: '' })
  const page = await fetchPage('DuckDuckGo', ctx, endpoint, {
    method: 'POST',
    headers: browserHeaders('https://html.duckduckgo.com/', { 'Content-Type': 'application/x-www-form-urlencoded' }),
    body: form.toString(),
  }, signal)
  if (page.html.includes('anomaly-modal') || page.html.includes('anomaly.js')) {
    throw new Error('DuckDuckGo blocked the request with a bot-detection challenge')
  }
  return dedupe(parseDuckDuckGo(page.html), ctx.maxResults)
}

/* ── Ecosia ────────────────────────────────────────────────────────────── */

function parseEcosia(html: string, base: string): WebSearchSourceLike[] {
  const sources: WebSearchSourceLike[] = []
  for (const match of html.matchAll(/<article\b[^>]*\bdata-test-id="organic-result"[^>]*>([\s\S]*?)<\/article>/giu)) {
    const block = match[1] ?? ''
    const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/giu.exec(block)
    if (anchor === null) continue
    const href = attrsOf(`<a ${anchor[1] ?? ''}>`).href ?? ''
    const url = acceptsResultUrl(href, `${base}/`, ['ecosia.org'])
    if (url === undefined) continue
    const heading = /<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/iu.exec(anchor[2] ?? '')
    const title = cleanText(heading?.[1] ?? anchor[2] ?? '')
    if (title === '') continue
    const snippet = cleanText(/<p\b[^>]*\bdata-test-id="(?:web-)?result-description"[^>]*>([\s\S]*?)<\/p>/iu.exec(block)?.[1] ?? '')
    sources.push({ url, title, ...(snippet === '' ? {} : { snippet }) })
  }
  return sources
}

async function searchEcosia(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const base = endpointOf(ctx, 'ecosia').replace(/\/+$/u, '')
  const url = new URL(`${base}/search`)
  url.searchParams.set('q', query)
  const page = await fetchPage('Ecosia', ctx, url, { headers: browserHeaders(`${base}/`) }, signal)
  if (page.html.includes('Ecosia Firewall') || page.html.includes('_cf_chl_opt') || page.html.includes('/cdn-cgi/challenge-platform/')) {
    throw new Error('Ecosia blocked the request with a bot challenge')
  }
  return dedupe(parseEcosia(page.html, base), ctx.maxResults)
}

/* ── Google ────────────────────────────────────────────────────────────── */

function unwrapGoogleUrl(href: string, base: string): string | undefined {
  try {
    let url = new URL(href, `${base}/`)
    if (url.pathname === '/url' && (url.searchParams.has('q') || url.searchParams.has('url'))) {
      const target = url.searchParams.get('q') ?? url.searchParams.get('url')
      if (target === null || target === '') return undefined
      url = new URL(target)
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    if (url.hostname === 'google.com' || url.hostname === 'www.google.com') return undefined
    return url.href
  } catch {
    return undefined
  }
}

function parseGoogle(html: string, base: string): WebSearchSourceLike[] {
  const sources: WebSearchSourceLike[] = []
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/giu)) {
    const inner = match[2] ?? ''
    if (!/<h3\b/iu.test(inner)) continue
    const href = attrsOf(`<a ${match[1] ?? ''}>`).href ?? ''
    const url = unwrapGoogleUrl(href, base)
    if (url === undefined) continue
    const title = cleanText(/<h3\b[^>]*>([\s\S]*?)<\/h3>/iu.exec(inner)?.[1] ?? '')
    if (title === '') continue
    sources.push({ url, title })
  }
  return sources
}

async function searchGoogle(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const base = endpointOf(ctx, 'google').replace(/\/+$/u, '')
  const url = new URL(`${base}/search`)
  url.searchParams.set('q', query)
  url.searchParams.set('num', String(ctx.maxResults))
  url.searchParams.set('hl', 'en')
  url.searchParams.set('gl', 'us')
  url.searchParams.set('udm', '14')
  url.searchParams.set('pws', '0')
  const page = await fetchPage('Google', ctx, url, { headers: browserHeaders(`${base}/`) }, signal)
  return dedupe(parseGoogle(page.html, base), ctx.maxResults)
}

/* ── Mojeek ────────────────────────────────────────────────────────────── */

function parseMojeek(html: string, base: string): WebSearchSourceLike[] {
  const sources: WebSearchSourceLike[] = []
  for (const listMatch of html.matchAll(/<ul\b[^>]*\bclass="[^"]*\bresults-standard\b[^"]*"[^>]*>([\s\S]*?)<\/ul>/giu)) {
    const list = listMatch[1] ?? ''
    for (const itemMatch of list.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/giu)) {
      const item = itemMatch[1] ?? ''
      const heading = /<h2\b[^>]*>([\s\S]*?)<\/h2>/iu.exec(item)?.[1]
      if (heading === undefined) continue
      const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/iu.exec(heading)
      if (anchor === null) continue
      const href = attrsOf(`<a ${anchor[1] ?? ''}>`).href ?? ''
      const url = acceptsResultUrl(href, `${base}/`, ['mojeek.com', 'mojeek.co.uk', 'mojeek.fr', 'mojeek.de'])
      if (url === undefined) continue
      const title = cleanText(anchor[2] ?? '')
      if (title === '') continue
      const snippet = cleanText(/<p\b[^>]*\bclass="[^"]*\bs\b[^"]*"[^>]*>([\s\S]*?)<\/p>/iu.exec(item)?.[1] ?? '')
      sources.push({ url, title, ...(snippet === '' ? {} : { snippet }) })
    }
  }
  return sources
}

async function searchMojeek(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const base = endpointOf(ctx, 'mojeek').replace(/\/+$/u, '')
  const url = new URL(`${base}/search`)
  url.searchParams.set('q', query)
  url.searchParams.set('t', String(ctx.maxResults))
  const page = await fetchPage('Mojeek', ctx, url, { headers: browserHeaders(`${base}/`) }, signal)
  return dedupe(parseMojeek(page.html, base), ctx.maxResults)
}

/* ── Bing RSS (last resort) ────────────────────────────────────────────── */

function tagText(block: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'iu').exec(block)
  if (match === null) return undefined
  const text = cleanText((match[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, '$1'))
  return text === '' ? undefined : text
}

/**
 * Parse Bing's RSS channel into the seam's source shape.
 * @param xml - response body.
 * @param maxResults - source cap; non-positive returns none.
 * @returns normalized sources, omitting items without a link.
 */
export function parseBingRss(xml: string, maxResults: number): WebSearchSourceLike[] {
  if (!Number.isFinite(maxResults) || maxResults < 1) return []
  const sources: WebSearchSourceLike[] = []
  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/giu)) {
    if (sources.length >= maxResults) break
    const block = match[1] ?? ''
    const url = tagText(block, 'link')
    if (url === undefined || !/^https?:\/\//iu.test(url)) continue
    const title = tagText(block, 'title')
    const snippet = tagText(block, 'description')
    const pubDate = tagText(block, 'pubDate')
    const published = pubDate === undefined ? undefined : Date.parse(pubDate)
    const publishedAt = published === undefined || Number.isNaN(published)
      ? undefined
      : new Date(published).toISOString()
    sources.push({
      url,
      ...(title === undefined ? {} : { title }),
      ...(snippet === undefined ? {} : { snippet }),
      ...(publishedAt === undefined ? {} : { publishedAt }),
    })
  }
  return sources
}

async function searchBing(query: string, ctx: SearchContext, signal?: AbortSignal): Promise<WebSearchSourceLike[]> {
  const endpoint = endpointOf(ctx, 'bing')
  const url = new URL(endpoint)
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'rss')
  const response = await ctx.fetch(url, {
    headers: {
      Accept: 'application/rss+xml, application/xml;q=0.9, text/html;q=0.8',
      'User-Agent': 'Mozilla/5.0 (compatible; dsh-pi web_search)',
    },
    signal: requestSignal(signal, ctx.timeoutMs),
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`Bing RSS search failed with HTTP ${response.status}`)
  }
  return parseBingRss(await readBoundedResponseText(response, 'Bing RSS'), ctx.maxResults).slice(0, ctx.maxResults)
}

const SEARCHERS: Readonly<Record<WebSearchEngineId, (query: string, ctx: SearchContext, signal?: AbortSignal) => Promise<WebSearchSourceLike[]>>> = {
  exa: searchExa,
  tavily: searchTavily,
  serpapi: searchSerpApi,
  'semantic-scholar': searchSemanticScholar,
  openalex: searchOpenAlex,
  startpage: searchStartpage,
  duckduckgo: searchDuckDuckGo,
  ecosia: searchEcosia,
  google: searchGoogle,
  mojeek: searchMojeek,
  bing: searchBing,
}

/** Normalize engines' raw results through the chain's shared limit. */
function limitSources(sources: readonly WebSearchSourceLike[], limit: number): WebSearchSourceLike[] {
  return sources.slice(0, limit)
}

export interface WebSearchProviderOptions {
  /** Bing endpoint or endpoint map; functions are read per search so settings edits apply live. */
  readonly endpoint?: string | (() => string)
  readonly endpoints?: Partial<Record<WebSearchEngineId, string>>
  /** Ordered subset of engines to query; read live per search when passed as a function. */
  readonly engines?: readonly WebSearchEngineId[] | (() => readonly WebSearchEngineId[])
  /** API keys for credentialed providers; defaults to the pi environment variables. */
  readonly apiKeys?: Partial<Record<WebSearchEngineId, string | KeyResolver>>
  /** OpenAlex polite-pool contact; defaults to `OPENALEX_MAILTO`. */
  readonly mailto?: string | (() => string | undefined)
  /** Live enable switch; false hides the provider from DSH selection. */
  readonly enabled?: () => boolean
  /** Transport override for tests; the global fetch otherwise. */
  readonly fetch?: typeof globalThis.fetch
  /** Per-engine transport timeout override for tests. */
  readonly timeoutMs?: number
}

function resolveEndpoint(endpoint: WebSearchProviderOptions['endpoint']): string {
  return typeof endpoint === 'function' ? endpoint() : endpoint ?? DEFAULT_WEB_SEARCH_ENDPOINT
}

const API_KEY_ENV: Partial<Readonly<Record<WebSearchEngineId, string>>> = Object.fromEntries(
  WEB_SEARCH_ENGINE_SPECS.filter(spec => spec.apiKeyEnv !== undefined).map(spec => [spec.id, spec.apiKeyEnv!]),
)

function resolveKeyOption(
  value: string | KeyResolver | undefined,
  env: string | undefined,
): KeyResolver {
  if (typeof value === 'function') return value
  if (typeof value === 'string') return () => value
  return () => (env === undefined ? undefined : process.env[env])
}

function resolveEngines(engines: WebSearchProviderOptions['engines']): readonly WebSearchEngineId[] {
  const list = typeof engines === 'function' ? engines() : engines
  return list !== undefined && list.length > 0 ? list : WEB_SEARCH_ENGINES
}

function resolveStringOption(value: string | (() => string | undefined) | undefined, env: string): () => string | undefined {
  if (typeof value === 'function') return value
  if (typeof value === 'string') return () => value
  return () => process.env[env]
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

/**
 * Build the pi-style fallback search provider.
 * @param options - endpoints, live enable switch, transport and timeout.
 * @returns a provider ready for `ctx.web.registerSearchProvider`.
 */
export function createWebSearchProvider(options: WebSearchProviderOptions = {}): WebSearchProviderLike {
  const fetchFn = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const endpoints: Partial<Record<WebSearchEngineId, string>> = { ...options.endpoints }
  const apiKeys: Partial<Record<WebSearchEngineId, KeyResolver>> = {}
  for (const id of WEB_SEARCH_ENGINES) {
    apiKeys[id] = resolveKeyOption(options.apiKeys?.[id], API_KEY_ENV[id])
  }
  const mailto = resolveStringOption(options.mailto, 'OPENALEX_MAILTO')
  return {
    id: WEB_SEARCH_PROVIDER_ID,
    title: 'Public Web',
    available: () => (options.enabled?.() ?? true) && resolveEndpoint(options.endpoint) !== '',
    async search(request: WebSearchRequestLike, signal?: AbortSignal): Promise<WebSearchResultLike> {
      const context: SearchContext = {
        fetch: fetchFn,
        timeoutMs,
        maxResults: Math.max(1, request.maxResults ?? DEFAULT_MAX_RESULTS),
        endpoints: { ...endpoints, bing: resolveEndpoint(options.endpoint) },
        apiKeys,
        mailto,
      }
      const failures: string[] = []
      for (const id of resolveEngines(options.engines)) {
        if (isAborted(signal)) break
        try {
          const sources = await SEARCHERS[id](request.query, context, signal)
          if (sources.length > 0) {
            return { sources: limitSources(sources, context.maxResults), truncated: false }
          }
          failures.push(`${id}: no results`)
        } catch (error) {
          if (isAborted(signal)) break
          failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (isAborted(signal)) throw new Error('web search aborted')
      throw new Error(`All built-in web search engines failed: ${failures.join('; ')}`)
    },
  }
}

/** @deprecated Use {@link createWebSearchProvider}; kept for existing imports. */
export const createBingSearchProvider = createWebSearchProvider

function readDshSearchProvider(ctx: Context): string {
  const settings = getService<{ describe(options?: { readonly redactSecrets?: boolean }): readonly { readonly ns: string, readonly value: unknown }[] }>(ctx, 'settings')
  try {
    const entry = settings?.describe({ redactSecrets: true }).find(item => item.ns === 'web')
    if (entry && isRecord(entry.value) && typeof entry.value.searchProvider === 'string') {
      return entry.value.searchProvider.trim()
    }
  } catch {
    // Missing or unreadable settings namespace falls back to env/auto.
  }
  return process.env['DSH_WEB_SEARCH_PROVIDER']?.trim() ?? ''
}

function readMountedSearchProviders(ctx: Context): readonly MountedWebSearchProvider[] {
  const web = getService<{ listProviders?(): { readonly search?: readonly MountedWebSearchProvider[] } }>(ctx, 'web')
  try {
    return web?.listProviders?.().search ?? []
  } catch {
    return []
  }
}

/** Read current Web Search settings across `dsh-pi` and DSH `web` namespaces. */
export function readWebSearchSettings(ctx: Context, config: ResolvedConfig): WebSearchSettingsValues {
  return {
    searchProvider: readDshSearchProvider(ctx),
    mountedProviders: readMountedSearchProviders(ctx),
    webSearch: config.webSearch,
    webSearchGuidance: config.webSearchGuidance,
    webSearchEndpoint: config.webSearchEndpoint,
    webSearchEngines: config.webSearchEngines,
    webSearchOpenAlexMailto: config.webSearchOpenAlexMailto,
    responsesWebSearch: config.responsesWebSearch,
    anthropicWebSearch: config.anthropicWebSearch,
  }
}

/**
 * Register the fallback search provider with the host web seam and expose the
 * `dsh-pi/web-search-settings` host bridge.
 */
export function registerWebSearch(ctx: Context, config: ResolvedConfig, logger: LoggerLike): void {
  ctx.on('dsh-pi/web-search-settings', () => ({
    values: readWebSearchSettings(ctx, config),
    save: async patch => {
      const settings = getService<{
        mutate(ns: string, ops: readonly ({ op: 'set', path: string[], value: unknown } | { op: 'unset', path: string[] })[]): Promise<void>
      }>(ctx, 'settings')
      if (!settings) throw new Error('Settings service unavailable')
      if (patch.searchProvider !== undefined) {
        const trimmed = patch.searchProvider.trim()
        await settings.mutate('web', [
          trimmed === ''
            ? { op: 'unset', path: ['searchProvider'] }
            : { op: 'set', path: ['searchProvider'], value: trimmed },
        ])
      }
      const dshPiOps = Object.entries(patch)
        .filter(([key, value]) => key !== 'searchProvider' && value !== undefined)
        .map(([key, value]) => ({ op: 'set' as const, path: [key], value }))
      if (dshPiOps.length > 0) await settings.mutate('dsh-pi', dshPiOps)
    },
  }))

  whenService<WebLike>(ctx, 'web', web => {
    if (typeof web.registerSearchProvider !== 'function') return
    const apiKeys: Partial<Record<WebSearchEngineId, KeyResolver>> = {}
    for (const spec of WEB_SEARCH_ENGINE_SPECS) {
      if (spec.apiKeyEnv !== undefined) {
        const envName = spec.apiKeyEnv
        apiKeys[spec.id] = () => resolveRouteKey(ctx, envName)
      }
    }
    const provider = createWebSearchProvider({
      endpoint: () => config.webSearchEndpoint,
      engines: () => config.webSearchEngines,
      apiKeys,
      mailto: () => config.webSearchOpenAlexMailto || process.env['OPENALEX_MAILTO'],
      enabled: () => config.webSearch,
    })
    try {
      const dispose = web.registerSearchProvider(provider)
      ctx.effect(() => () => dispose(), 'dsh-pi web search provider')
    } catch (error) {
      logger.warn?.(`dsh-pi: web search provider could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}
