import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from '../src/app/index.js'
import { PI_COMPLETION_HINT, PI_SUBCOMMANDS } from '../src/shared/text/pi-grammar.js'
import { WEB_SEARCH_ENGINES } from '../src/shared/config/config.js'
import { argumentCompletions } from '../src/terminal/core/slash.js'
import { createFakeContext, createFakeHost } from './helpers.js'

function createInteractiveHost(initial: Record<string, unknown> = {}) {
  const host = createFakeHost()
  const store: Record<string, Record<string, unknown>> = {
    'dsh-pi': { ...initial },
    web: { searchProvider: '' },
  }
  const storedKeys = new Map<string, string>([
    ['MINERU_API_KEY', 'mineru-secret'],
    ['PADDLEOCR_API_KEY', 'paddle-secret'],
    ['TAVILY_API_KEY', 'tavily-secret'],
  ])
  const credentials = {
    async describe(ref: string) {
      const name = ref.replace(/^env:/u, '')
      if (storedKeys.has(name)) return { configured: true, source: 'file', writable: true }
      return { configured: false, source: 'none', writable: true }
    },
    async resolve(name: string) {
      const value = storedKeys.get(name)
      return value === undefined ? undefined : { value }
    },
  }
  const settings = {
    describe: () => Object.entries(store).map(([ns, value]) => ({ ns, value })),
    async mutate(namespace: string, ops: readonly ({ op: 'set', path: string[], value: unknown } | { op: 'unset', path: string[] })[]) {
      const bucket = store[namespace] ?? (store[namespace] = {})
      for (const op of ops) {
        const key = op.path[0]
        if (key === undefined) continue
        if (op.op === 'unset') delete bucket[key]
        else bucket[key] = op.value
      }
    },
  }
  const web = {
    registerSearchProvider: () => () => {},
    listProviders: () => ({
      search: [
        { id: 'dsh-pi-public', title: 'Public Web' },
        { id: 'native-search', title: 'Native Search' },
      ],
    }),
  }
  const liveRef = <T>(key: string, fallback: T) => ({
    get: () => (store['dsh-pi']![key] === undefined ? fallback : store['dsh-pi']![key]) as T,
  }) as unknown as T

  const fake = createFakeContext({ ...host.services, settings, credentials, web })
  apply(fake.ctx, {
    ocrProvider: liveRef('ocrProvider', 'auto'),
    ocrMineruPreset: liveRef('ocrMineruPreset', 'custom'),
    ocrPaddlePreset: liveRef('ocrPaddlePreset', 'custom'),
    ocrMineruEndpoint: liveRef('ocrMineruEndpoint', ''),
    ocrMineruApiKeyEnv: liveRef('ocrMineruApiKeyEnv', ''),
    ocrPaddleEndpoint: liveRef('ocrPaddleEndpoint', ''),
    ocrPaddleApiKeyEnv: liveRef('ocrPaddleApiKeyEnv', ''),
    responsesMedia: liveRef('responsesMedia', 'auto'),
    responsesFilePurpose: liveRef('responsesFilePurpose', 'text_recognition'),
    anthropicMedia: liveRef('anthropicMedia', 'auto'),
    anthropicFilePurpose: liveRef('anthropicFilePurpose', 'text_recognition'),
    webSearch: liveRef('webSearch', true),
    webSearchGuidance: liveRef('webSearchGuidance', true),
    webSearchEngines: liveRef('webSearchEngines', [...WEB_SEARCH_ENGINES]),
    responsesWebSearch: liveRef('responsesWebSearch', 'auto'),
    anthropicWebSearch: liveRef('anthropicWebSearch', 'auto'),
  })
  const dsh = host.commands.find(cmd => cmd.name === 'dsh')!
  const run = (rawInput: string) => dsh.handler({ rawInput, signal: new AbortController().signal })
  return { host, fake, store, run }
}

test('/dsh ocr reports status, validates endpoints/keys, and persists live changes', async t => {
  const { host, fake, store, run } = createInteractiveHost()
  t.after(() => fake.disposeAll())

  const status = await run('ocr')
  assert.equal(status.kind, 'success')
  assert.match(status.text ?? '', /OCR\s+auto/u)
  assert.match(status.text ?? '', /MinerU/u)
  assert.match(status.text ?? '', /PaddleOCR/u)

  const off = await run('ocr off')
  assert.equal(off.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrProvider, 'off')
  assert.ok(!host.tools.some(tool => tool.name === 'dsh_ocr'))

  const badUrl = await run('ocr mineru http://example.com/file_parse')
  assert.equal(badUrl.kind, 'error')
  assert.match(badUrl.text ?? '', /HTTPS|localhost/iu)

  const badKey = await run('ocr mineru https://mineru.example/file_parse not-valid-env')
  assert.equal(badKey.kind, 'error')
  assert.match(badKey.text ?? '', /credential|environment variable/iu)

  const configured = await run('ocr mineru https://mineru.example/file_parse MINERU_API_KEY')
  assert.equal(configured.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrMineruPreset, 'custom')
  assert.equal(store['dsh-pi']!.ocrMineruEndpoint, 'https://mineru.example/file_parse')
  assert.equal(store['dsh-pi']!.ocrMineruApiKeyEnv, 'MINERU_API_KEY')
  assert.match(configured.text ?? '', /encrypted/iu)

  const switched = await run('ocr mineru')
  assert.equal(switched.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrProvider, 'mineru')
  assert.ok(host.tools.some(tool => tool.name === 'dsh_ocr'))

  const media = await run('ocr responses ocr rich_layout_recognition')
  assert.equal(media.kind, 'success')
  assert.equal(store['dsh-pi']!.responsesMedia, 'ocr')
  assert.equal(store['dsh-pi']!.responsesFilePurpose, 'rich_layout_recognition')

  const cleared = await run('ocr mineru off')
  assert.equal(cleared.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrMineruEndpoint, '')
  assert.equal(store['dsh-pi']!.ocrMineruPreset, 'custom')

  const precise = await run('ocr mineru precise')
  assert.equal(precise.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrMineruPreset, 'precise')
  assert.equal(store['dsh-pi']!.ocrMineruEndpoint, '')
  assert.equal(store['dsh-pi']!.ocrMineruApiKeyEnv, 'MINERU_API_KEY')
  assert.match(precise.text ?? '', /precise · https:\/\/mineru\.net\/api\/v4\/file-urls\/batch/u)
  assert.match(precise.text ?? '', /key MINERU_API_KEY \(encrypted\)/u)

  const preciseKeyless = await run('ocr mineru precise keyless')
  assert.equal(preciseKeyless.kind, 'error')
  assert.match(preciseKeyless.text ?? '', /token|credential/iu)

  const preciseBadKey = await run('ocr mineru precise not-valid-env')
  assert.equal(preciseBadKey.kind, 'error')
  assert.match(preciseBadKey.text ?? '', /credential|environment variable/iu)

  const agent = await run('ocr mineru agent')
  assert.equal(agent.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrMineruPreset, 'agent')
  assert.equal(store['dsh-pi']!.ocrMineruEndpoint, '')
  assert.match(agent.text ?? '', /agent · https:\/\/mineru\.net\/api\/v1\/agent\/parse\/file · keyless/u)

  const agentKey = await run('ocr mineru agent MINERU_API_KEY')
  assert.equal(agentKey.kind, 'error')
  assert.match(agentKey.text ?? '', /keyless/u)

  const custom = await run('ocr mineru custom')
  assert.equal(custom.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrMineruPreset, 'custom')

  const paddleCloud = await run('ocr paddle cloud')
  assert.equal(paddleCloud.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrPaddlePreset, 'cloud')
  assert.equal(store['dsh-pi']!.ocrPaddleEndpoint, '')
  assert.equal(store['dsh-pi']!.ocrPaddleApiKeyEnv, 'PADDLEOCR_API_KEY')
  assert.match(paddleCloud.text ?? '', /cloud · https:\/\/paddleocr\.aistudio-app\.com\/api\/v2\/ocr\/jobs/u)
  assert.match(paddleCloud.text ?? '', /key PADDLEOCR_API_KEY \(encrypted\)/u)

  const paddleKeyless = await run('ocr paddle cloud keyless')
  assert.equal(paddleKeyless.kind, 'error')
  assert.match(paddleKeyless.text ?? '', /token|credential/iu)

  const paddleBadKey = await run('ocr paddle cloud not-valid-env')
  assert.equal(paddleBadKey.kind, 'error')
  assert.match(paddleBadKey.text ?? '', /credential|environment variable/iu)

  const paddleUrl = await run('ocr paddle https://paddle.example/layout-parsing PADDLEOCR_API_KEY')
  assert.equal(paddleUrl.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrPaddlePreset, 'custom')
  assert.equal(store['dsh-pi']!.ocrPaddleEndpoint, 'https://paddle.example/layout-parsing')

  const paddleOff = await run('ocr paddle off')
  assert.equal(paddleOff.kind, 'success')
  assert.equal(store['dsh-pi']!.ocrPaddlePreset, 'custom')
  assert.equal(store['dsh-pi']!.ocrPaddleEndpoint, '')
})

test('/dsh search reports status, switches DSH provider, reorders engines, and updates model modes', async t => {
  const { fake, store, run } = createInteractiveHost()
  t.after(() => fake.disposeAll())

  const status = await run('search')
  assert.equal(status.kind, 'success')
  assert.match(status.text ?? '', /web\.searchProvider.*auto/u)
  assert.match(status.text ?? '', /dsh-pi-public/u)
  assert.match(status.text ?? '', /tavily.*encrypted/iu)

  const pinned = await run('search provider dsh-pi-public')
  assert.equal(pinned.kind, 'success')
  assert.equal(store.web!.searchProvider, 'dsh-pi-public')

  const auto = await run('search provider auto')
  assert.equal(auto.kind, 'success')
  assert.equal(store.web!.searchProvider, undefined)

  const badEngine = await run('search engines tavily,bogus')
  assert.equal(badEngine.kind, 'error')
  assert.match(badEngine.text ?? '', /bogus/u)

  const ordered = await run('search engines tavily,duckduckgo,bing')
  assert.equal(ordered.kind, 'success')
  assert.deepEqual(store['dsh-pi']!.webSearchEngines, ['tavily', 'duckduckgo', 'bing'])

  const reset = await run('search engines reset')
  assert.equal(reset.kind, 'success')
  assert.deepEqual(store['dsh-pi']!.webSearchEngines, [...WEB_SEARCH_ENGINES])

  const toggled = await run('search off')
  assert.equal(toggled.kind, 'success')
  assert.equal(store['dsh-pi']!.webSearch, false)

  const mode = await run('search mode native responses')
  assert.equal(mode.kind, 'success')
  assert.equal(store['dsh-pi']!.responsesWebSearch, 'native')
  assert.equal(store['dsh-pi']!.anthropicWebSearch, undefined)

  const bothModes = await run('search mode external')
  assert.equal(bothModes.kind, 'success')
  assert.equal(store['dsh-pi']!.responsesWebSearch, 'external')
  assert.equal(store['dsh-pi']!.anthropicWebSearch, 'external')
})

test('/dsh status, /dsh config, and PI_COMPLETION_HINT advertise OCR and search controls', async t => {
  const { fake, run } = createInteractiveHost()
  t.after(() => fake.disposeAll())

  assert.ok(PI_SUBCOMMANDS.includes('ocr'))
  assert.ok(PI_SUBCOMMANDS.includes('search'))
  assert.ok(argumentCompletions(PI_COMPLETION_HINT, 'ocr ').some(c => c.value === 'ocr mineru'))
  assert.ok(argumentCompletions(PI_COMPLETION_HINT, 'search ').some(c => c.value === 'search engines'))

  const status = await run('status')
  assert.match(status.text ?? '', /web search:/iu)
  const cfg = await run('config')
  assert.match(cfg.text ?? '', /OCR\s+auto · MinerU off · PaddleOCR off/u)
  assert.match(cfg.text ?? '', /web search\s+dsh-pi-public on/u)
})
