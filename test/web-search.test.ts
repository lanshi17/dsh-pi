import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { resolveConfig } from '../src/config.js'
import { registerPromptSections, WEB_SEARCH_SECTION } from '../src/persona.js'
import type { PromptSectionLike } from '../src/contracts.js'
import {
  createWebSearchProvider,
  registerWebSearch,
  WEB_SEARCH_ENGINES,
  WEB_SEARCH_PROVIDER_ID,
} from '../src/web-search.js'
import { createFakeContext } from './helpers.js'

type Engine = (typeof WEB_SEARCH_ENGINES)[number]

const STARTPAGE_HOME = '<html><body><form action="/sp/search"><input type="hidden" name="sc" value="TOKEN"><input type="hidden" name="cat" value="web"></form></body></html>'
const STARTPAGE_RESULTS = '<div class="result"><a class="result-link" href="https://example.test/s"><h2>Startpage Result</h2></a><p class="description">Startpage snippet</p></div>'
const DDG_RESULTS = '<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.test%2Fd">DDG Result</a><a class="result__snippet">DDG snippet</a></div>'
const ECOSIA_RESULTS = '<article data-test-id="organic-result"><a href="https://example.test/e"><h2 data-test-id="result-title">Ecosia Result</h2></a><p data-test-id="web-result-description">Ecosia snippet</p></article>'
const GOOGLE_RESULTS = '<a href="/url?q=https%3A%2F%2Fexample.test%2Fg&sa=U"><h3>Google Result</h3></a>'
const MOJEEK_RESULTS = '<ul class="results-standard"><li><h2><a class="title" href="https://example.test/m">Mojeek Result</a></h2><p class="s">Mojeek snippet</p></li></ul>'
const BING_RSS = '<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel>'
  + '<item><title>DeepSeek &amp; Harness</title><link>https://example.test/b</link><description>Bing snippet</description><pubDate>Tue, 15 Dec 2026 07:22:00 GMT</pubDate></item>'
  + '<item><title>Second</title><link>https://example.test/c</link><description>Second snippet</description></item>'
  + '</channel></rss>'
const EXA_RESULTS = JSON.stringify({
  results: [{ title: 'Exa Result', url: 'https://example.test/x', summary: 'Exa summary', publishedDate: '2026-01-02T00:00:00.000Z' }],
})
const TAVILY_RESULTS = JSON.stringify({
  results: [{ title: 'Tavily Result', url: 'https://example.test/t', content: 'Tavily snippet', published_date: '2026-01-03' }],
})
const SERPAPI_RESULTS = JSON.stringify({
  organic_results: [{ title: 'SerpApi Result', link: 'https://example.test/serp', snippet: 'Serp snippet' }],
})
const SEMANTIC_RESULTS = JSON.stringify({
  data: [{ title: 'Semantic Result', url: 'https://example.test/paper', abstract: 'Semantic abstract', publicationDate: '2025-05-01' }],
})
const OPENALEX_RESULTS = JSON.stringify({
  results: [{
    display_name: 'OpenAlex Result',
    doi: 'https://doi.org/10.1/x',
    primary_location: { landing_page_url: 'https://example.test/oa' },
    publication_date: '2024-03-01',
    abstract_inverted_index: { Hello: [0], world: [1] },
  }],
})

interface RecordedRequest {
  readonly path: string
  readonly body: string
}

interface Fixture {
  readonly endpoints: Partial<Record<Engine, string>>
  readonly endpoint: string
  readonly requests: RecordedRequest[]
}

async function fixture(
  t: { after(fn: () => void): void },
  active: readonly Engine[],
  handlerOverrides: Partial<Record<Engine, (url: URL, body: string, res: import('node:http').ServerResponse) => void>> = {},
): Promise<Fixture> {
  const requests: RecordedRequest[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', chunk => chunks.push(chunk as Buffer))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      requests.push({ path: `${req.method ?? 'GET'} ${url.pathname}${url.search}`, body })
      const engine = engineForPath(url.pathname)
      if (engine === undefined) {
        res.statusCode = 404
        res.end('not found')
        return
      }
      if (!active.includes(engine)) {
        res.statusCode = 403
        res.end('Forbidden')
        return
      }
      const override = handlerOverrides[engine]
      if (override !== undefined) {
        override(url, body, res)
        return
      }
      if (engine === 'startpage') {
        res.setHeader('content-type', 'text/html')
        res.end(url.pathname.endsWith('/sp/search') ? STARTPAGE_RESULTS : STARTPAGE_HOME)
        return
      }
      if (engine === 'duckduckgo') {
        res.setHeader('content-type', 'text/html')
        res.end(DDG_RESULTS)
        return
      }
      if (engine === 'ecosia') {
        res.setHeader('content-type', 'text/html')
        res.end(ECOSIA_RESULTS)
        return
      }
      if (engine === 'google') {
        res.setHeader('content-type', 'text/html')
        res.end(GOOGLE_RESULTS)
        return
      }
      if (engine === 'mojeek') {
        res.setHeader('content-type', 'text/html')
        res.end(MOJEEK_RESULTS)
        return
      }
      if (engine === 'exa') {
        res.setHeader('content-type', 'application/json')
        res.end(EXA_RESULTS)
        return
      }
      if (engine === 'tavily') {
        res.setHeader('content-type', 'application/json')
        res.end(TAVILY_RESULTS)
        return
      }
      if (engine === 'serpapi') {
        res.setHeader('content-type', 'application/json')
        res.end(SERPAPI_RESULTS)
        return
      }
      if (engine === 'semantic-scholar') {
        res.setHeader('content-type', 'application/json')
        res.end(SEMANTIC_RESULTS)
        return
      }
      if (engine === 'openalex') {
        res.setHeader('content-type', 'application/json')
        res.end(OPENALEX_RESULTS)
        return
      }
      res.setHeader('content-type', 'application/rss+xml')
      res.end(BING_RSS)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`
  return {
    endpoints: {
      startpage: `${origin}/startpage`,
      duckduckgo: `${origin}/ddg`,
      ecosia: `${origin}/ecosia`,
      google: `${origin}/google`,
      mojeek: `${origin}/mojeek`,
      exa: `${origin}/exa`,
      tavily: `${origin}/tavily`,
      serpapi: `${origin}/serpapi`,
      'semantic-scholar': `${origin}/semantic`,
      openalex: `${origin}/openalex`,
    },
    endpoint: `${origin}/bing/search`,
    requests,
  }
}

function engineForPath(path: string): Engine | undefined {
  if (path === '/exa') return 'exa'
  if (path === '/tavily') return 'tavily'
  if (path === '/serpapi') return 'serpapi'
  if (path === '/semantic') return 'semantic-scholar'
  if (path === '/openalex') return 'openalex'
  if (path.startsWith('/startpage')) return 'startpage'
  if (path === '/ddg') return 'duckduckgo'
  if (path.startsWith('/ecosia')) return 'ecosia'
  if (path.startsWith('/google')) return 'google'
  if (path.startsWith('/mojeek')) return 'mojeek'
  if (path.startsWith('/bing')) return 'bing'
  return undefined
}

function providerFor(data: Fixture) {
  return createWebSearchProvider({
    endpoints: data.endpoints,
    endpoint: data.endpoint,
    apiKeys: { exa: 'exa-key', tavily: 'tavily-key', serpapi: 'serp-key' },
    fetch: globalThis.fetch,
    timeoutMs: 5_000,
  })
}

test('Exa, Tavily, SerpApi, Semantic Scholar and OpenAlex parse as service providers', async t => {
  const exa = await fixture(t, ['exa'])
  const exaResult = await providerFor(exa).search({ query: 'q', maxResults: 5 }, new AbortController().signal)
  assert.deepEqual(exaResult.sources, [
    { url: 'https://example.test/x', title: 'Exa Result', snippet: 'Exa summary', publishedAt: '2026-01-02T00:00:00.000Z' },
  ])
  assert.equal(exa.requests.at(-1)?.path, 'POST /exa')

  const tavily = await fixture(t, ['tavily'])
  const tavilyResult = await providerFor(tavily).search({ query: 'q', maxResults: 5 }, new AbortController().signal)
  assert.deepEqual(tavilyResult.sources, [
    { url: 'https://example.test/t', title: 'Tavily Result', snippet: 'Tavily snippet', publishedAt: '2026-01-03' },
  ])

  const serpapi = await fixture(t, ['serpapi'])
  const serpapiResult = await providerFor(serpapi).search({ query: 'q', maxResults: 5 }, new AbortController().signal)
  assert.deepEqual(serpapiResult.sources, [
    { url: 'https://example.test/serp', title: 'SerpApi Result', snippet: 'Serp snippet' },
  ])

  const semantic = await fixture(t, ['semantic-scholar'])
  const semanticResult = await providerFor(semantic).search({ query: 'q', maxResults: 5 }, new AbortController().signal)
  assert.deepEqual(semanticResult.sources, [
    { url: 'https://example.test/paper', title: 'Semantic Result', snippet: 'Semantic abstract', publishedAt: '2025-05-01' },
  ])

  const openalex = await fixture(t, ['openalex'])
  const openalexResult = await providerFor(openalex).search({ query: 'q', maxResults: 5 }, new AbortController().signal)
  assert.deepEqual(openalexResult.sources, [
    { url: 'https://example.test/oa', title: 'OpenAlex Result', snippet: 'Hello world', publishedAt: '2024-03-01' },
  ])
})

test('the Startpage engine runs the token form flow first in the chain', async t => {
  const data = await fixture(t, ['startpage', 'duckduckgo', 'bing'])
  const result = await providerFor(data).search({ query: 'deepseek harness', maxResults: 5 }, new AbortController().signal)
  assert.equal(result.sources.length, 1)
  assert.deepEqual(result.sources[0], {
    url: 'https://example.test/s',
    title: 'Startpage Result',
    snippet: 'Startpage snippet',
  })
  const startpageRequests = data.requests.filter(request => request.path.includes('/startpage'))
  assert.deepEqual(startpageRequests.map(request => request.path), ['GET /startpage/', 'POST /startpage/sp/search'])
  assert.match(startpageRequests[1]?.body ?? '', /query=deepseek\+harness/u)
  assert.match(startpageRequests[1]?.body ?? '', /sc=TOKEN/u)
})

test('fallback advances from a blocked Startpage to DuckDuckGo', async t => {
  const data = await fixture(t, ['duckduckgo', 'bing'])
  const result = await providerFor(data).search({ query: 'deepseek harness', maxResults: 5 }, new AbortController().signal)
  assert.equal(result.sources[0]?.url, 'https://example.test/d')
  assert.equal(result.sources[0]?.title, 'DDG Result')
  assert.equal(result.sources[0]?.snippet, 'DDG snippet')
  assert.equal(data.requests.at(-1)?.path, 'POST /ddg')
})

test('Ecosia, Google and Mojeek parse as pi-style fallbacks', async t => {
  const ecosia = await fixture(t, ['ecosia', 'bing'])
  const ecosiaResult = await providerFor(ecosia).search({ query: 'q', maxResults: 5 }, new AbortController().signal)
  assert.deepEqual(ecosiaResult.sources[0], {
    url: 'https://example.test/e',
    title: 'Ecosia Result',
    snippet: 'Ecosia snippet',
  })

  const google = await fixture(t, ['google', 'bing'])
  const googleResult = await providerFor(google).search({ query: 'q', maxResults: 5 }, new AbortController().signal)
  assert.deepEqual(googleResult.sources[0], { url: 'https://example.test/g', title: 'Google Result' })

  const mojeek = await fixture(t, ['mojeek', 'bing'])
  const mojeekResult = await providerFor(mojeek).search({ query: 'q', maxResults: 5 }, new AbortController().signal)
  assert.deepEqual(mojeekResult.sources[0], {
    url: 'https://example.test/m',
    title: 'Mojeek Result',
    snippet: 'Mojeek snippet',
  })
})

test('Bing RSS is the final fallback and honors maxResults and the query', async t => {
  const data = await fixture(t, ['bing'])
  const result = await providerFor(data).search({ query: 'deepseek harness', maxResults: 1 }, new AbortController().signal)
  assert.equal(result.sources.length, 1)
  assert.deepEqual(result.sources[0], {
    url: 'https://example.test/b',
    title: 'DeepSeek & Harness',
    snippet: 'Bing snippet',
    publishedAt: '2026-12-15T07:22:00.000Z',
  })
  const bingRequest = data.requests.at(-1)
  assert.ok(bingRequest !== undefined)
  assert.match(bingRequest.path, /^GET \/bing\/search\?/u)
  assert.match(bingRequest.path, /[?&]q=deepseek(?:\+|%20)harness(?:&|$)/u)
  assert.match(bingRequest.path, /[?&]format=rss(?:&|$)/u)
})

test('the chain rejects with every engine failure when all engines are blocked', async t => {
  const data = await fixture(t, [])
  await assert.rejects(
    () => providerFor(data).search({ query: 'x', maxResults: 5 }, new AbortController().signal),
    /All built-in web search engines failed: exa: .*tavily: .*serpapi: .*semantic-scholar: .*openalex: .*startpage: .*duckduckgo: .*ecosia: .*google: .*mojeek: .*bing: /u,
  )
  assert.equal(data.requests.length, WEB_SEARCH_ENGINES.length + 1, 'Startpage makes one extra home probe before fallback')
})

test('the provider is unavailable when the feature is disabled', () => {
  let enabled = true
  const provider = createWebSearchProvider({ enabled: () => enabled })
  assert.equal(provider.id, WEB_SEARCH_PROVIDER_ID)
  assert.equal(provider.available(), true)
  enabled = false
  assert.equal(provider.available(), false)
})

test('registerWebSearch contributes a disposable search provider to the web seam', () => {
  const providers: ReturnType<typeof createWebSearchProvider>[] = []
  const web = {
    registerSearchProvider(provider: ReturnType<typeof createWebSearchProvider>) {
      providers.push(provider)
      return () => {
        const index = providers.indexOf(provider)
        if (index !== -1) providers.splice(index, 1)
      }
    },
  }
  const fake = createFakeContext({ web })
  registerWebSearch(fake.ctx, resolveConfig({}), { warn: () => {} })
  assert.equal(providers.length, 1)
  assert.equal(providers[0]?.id, WEB_SEARCH_PROVIDER_ID)
  fake.disposeAll()
  assert.equal(providers.length, 0)
})

test('the prompt guidance section follows the live webSearchGuidance toggle', () => {
  let enabled = true
  const sections: PromptSectionLike[] = []
  const config = resolveConfig({ webSearchGuidance: { get: () => enabled } as unknown as boolean })
  const disposers = registerPromptSections({
    section(definition) {
      sections.push(definition)
      return () => {}
    },
  }, config)
  const section = sections.find(candidate => candidate.name === WEB_SEARCH_SECTION)
  assert.ok(section)
  const text = section.text as (context: unknown) => string
  assert.match(text({}), /web_search/u)
  enabled = false
  assert.equal(text({}), '')
  for (const dispose of disposers) dispose()
})
