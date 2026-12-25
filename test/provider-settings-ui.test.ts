import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_WEB_SEARCH_ENDPOINT, WEB_SEARCH_ENGINES } from '../src/shared/config/config.js'
import type { OcrSettingsValues, WebSearchSettingsValues } from '../src/shared/contracts/provider-options.js'
import { formatOcrKeyRow, formatOcrSummary, openOcrSettings } from '../src/terminal/chat/settings/ocr-settings.js'
import { formatWebSearchSummary, openWebSearchSettings } from '../src/terminal/chat/settings/web-search-settings.js'
import { createPalette } from '../src/terminal/core/theme.js'
import { setLocale } from '../src/terminal/core/i18n.js'
import type { PiPanelDeps } from '../src/terminal/components/panels.js'
import { createFakeContext } from './helpers.js'

interface FakeOverlay {
  readonly component: {
    render(width: number): string[]
    handleInput?(data: string): void
  }
  closed: boolean
}

function createHarness() {
  const overlays: FakeOverlay[] = []
  const confirms: Array<{ title: string, detail: string, accept: () => void, cancel: () => void }> = []
  const notices: Array<{ text: string, tone: string }> = []
  const stored = new Map<string, string>()

  const credentials = {
    async describe(ref: string) {
      const name = ref.replace(/^env:/u, '')
      return stored.has(name)
        ? { configured: true, source: 'file', writable: true }
        : { configured: false, source: 'none', writable: true }
    },
    async set(ref: string, value: string) {
      stored.set(ref.replace(/^env:/u, ''), value)
    },
    async unset(ref: string) {
      stored.delete(ref.replace(/^env:/u, ''))
    },
  }

  let ocrValues: OcrSettingsValues = {
    ocrProvider: 'auto',
    ocrMineruPreset: 'custom',
    ocrMineruEndpoint: '',
    ocrMineruApiKeyEnv: '',
    ocrPaddlePreset: 'custom',
    ocrPaddleEndpoint: '',
    ocrPaddleApiKeyEnv: '',
    responsesMedia: 'auto',
    responsesFilePurpose: 'text_recognition',
    anthropicMedia: 'auto',
    anthropicFilePurpose: 'text_recognition',
  }

  let searchValues: WebSearchSettingsValues = {
    searchProvider: '',
    mountedProviders: [
      { id: 'dsh-pi-public', title: 'Public Web' },
      { id: 'native-search', title: 'Native Search' },
    ],
    webSearch: true,
    webSearchGuidance: true,
    webSearchEndpoint: DEFAULT_WEB_SEARCH_ENDPOINT,
    webSearchEngines: [...WEB_SEARCH_ENGINES],
    webSearchOpenAlexMailto: '',
    responsesWebSearch: 'auto',
    anthropicWebSearch: 'auto',
  }

  const fake = createFakeContext({ credentials })
  fake.ctx.on('dsh-pi/ocr-settings', () => ({
    values: ocrValues,
    save: async patch => {
      ocrValues = { ...ocrValues, ...patch }
    },
  }))
  fake.ctx.on('dsh-pi/web-search-settings', () => ({
    values: searchValues,
    save: async patch => {
      searchValues = { ...searchValues, ...patch }
    },
  }))

  const overlayManager = {
    open(request: { create: (host: { close(): void, invalidate(): void }) => FakeOverlay['component'] }) {
      const entry: FakeOverlay = { component: null as unknown as FakeOverlay['component'], closed: false }
      const host = {
        close() { entry.closed = true },
        invalidate() {},
        viewport: { rows: 40, columns: 100 },
      }
      ;(entry as { component: FakeOverlay['component'] }).component = request.create(host)
      overlays.push(entry)
      return { close: () => { entry.closed = true } }
    },
  }

  const deps: PiPanelDeps = {
    ctx: fake.ctx,
    agent: {} as PiPanelDeps['agent'],
    overlayManager: overlayManager as unknown as PiPanelDeps['overlayManager'],
    palette: createPalette(false),
    cwd: process.cwd(),
    tokens: () => ({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      byStep: new Map(),
      reasoning: 0,
      webSearch: 0,
      webFetch: 0,
      imageSearch: 0,
    }),
    contextWindow: () => undefined,
    isDisposed: () => false,
    requestRender: () => {},
  }

  const confirm = (title: string, detail: string, accept: () => void, cancel: () => void) => {
    confirms.push({ title, detail, accept, cancel })
  }
  const notice = (text: string, tone: 'error') => {
    notices.push({ text, tone })
  }
  const activeOverlay = () => [...overlays].reverse().find(o => !o.closed)!
  const tick = () => new Promise(resolve => setTimeout(resolve, 10))
  const typeAndSubmit = (overlay: FakeOverlay, text: string) => {
    for (const ch of text) overlay.component.handleInput?.(ch)
    overlay.component.handleInput?.('\r')
  }

  return {
    deps,
    confirm,
    notice,
    confirms,
    notices,
    stored,
    activeOverlay,
    tick,
    typeAndSubmit,
    getOcr: () => ocrValues,
    getSearch: () => searchValues,
  }
}

test('openOcrSettings cycles provider, validates & confirms external endpoint, and stores encrypted key', async () => {
  setLocale('en')
  const h = createHarness()

  assert.equal(formatOcrSummary(h.getOcr(), false), 'auto')
  await openOcrSettings(h.deps, h.confirm, h.notice)

  // Row 0: cycle OCR provider auto -> native
  const panel0 = h.activeOverlay()
  const rendered0 = panel0.component.render(90).join('\n')
  assert.match(rendered0, /OCR Providers/u)
  assert.match(rendered0, /MinerU preset/u)
  assert.match(rendered0, /MinerU endpoint/u)
  assert.match(rendered0, /PaddleOCR endpoint/u)
  panel0.component.handleInput?.('\r')
  await h.tick()
  assert.equal(h.getOcr().ocrProvider, 'native')

  // Row 1: MinerU endpoint — reject insecure remote HTTP, then accept HTTPS after confirmation
  const panel1 = h.activeOverlay()
  panel1.component.handleInput?.('\x1b[B') // down to MinerU preset
  panel1.component.handleInput?.('\x1b[B') // down to MinerU endpoint
  panel1.component.handleInput?.('\r')
  const badPrompt = h.activeOverlay()
  h.typeAndSubmit(badPrompt, 'http://mineru.example/file_parse')
  await h.tick()
  assert.equal(h.notices.length, 1)
  assert.equal(h.getOcr().ocrMineruEndpoint, '')

  const panel2 = h.activeOverlay()
  panel2.component.handleInput?.('\r') // already at selected index 2
  const goodPrompt = h.activeOverlay()
  h.typeAndSubmit(goodPrompt, 'https://mineru.example/file_parse')
  assert.equal(h.confirms.length, 1)
  h.confirms[0]!.accept()
  await h.tick()
  assert.equal(h.getOcr().ocrMineruEndpoint, 'https://mineru.example/file_parse')
  assert.equal(formatOcrSummary(h.getOcr(), false), 'native · MinerU')

  // Row 2: MinerU API key — keyless defaults to storing MINERU_API_KEY and saving key ref
  const panel3 = h.activeOverlay()
  panel3.component.handleInput?.('\x1b[B') // down to MinerU API key
  panel3.component.handleInput?.('\r')
  const keyDialog = h.activeOverlay()
  h.typeAndSubmit(keyDialog, 'secret-mineru-token')
  await h.tick()
  assert.equal(h.stored.get('MINERU_API_KEY'), 'secret-mineru-token')
  assert.equal(h.getOcr().ocrMineruApiKeyEnv, 'MINERU_API_KEY')
})

test('openOcrSettings switches MinerU cloud presets and hides token rows for the keyless agent preset', async () => {
  setLocale('en')
  const h = createHarness()
  await openOcrSettings(h.deps, h.confirm, h.notice)

  // Row 0 provider, row 1 MinerU preset: custom -> precise.
  const panel0 = h.activeOverlay()
  panel0.component.handleInput?.('\x1b[B')
  panel0.component.handleInput?.('\r')
  await h.tick()
  assert.equal(h.getOcr().ocrMineruPreset, 'precise')
  assert.equal(h.getOcr().ocrMineruEndpoint, '')
  assert.equal(h.getOcr().ocrMineruApiKeyEnv, 'MINERU_API_KEY')
  assert.equal(formatOcrSummary(h.getOcr(), false), 'auto · MinerU (precise)')
  const precisePanel = h.activeOverlay()
  const preciseText = precisePanel.component.render(90).join('\n')
  assert.match(preciseText, /MinerU preset\s+precise \(MinerU Cloud · token/u)
  assert.match(preciseText, /MinerU endpoint\s+https:\/\/mineru\.net\/api\/v4\/file-urls\/batch/u)
  assert.match(preciseText, /MinerU API key/u)

  // Precise -> agent: keyless preset hides token rows.
  precisePanel.component.handleInput?.('\r')
  await h.tick()
  assert.equal(h.getOcr().ocrMineruPreset, 'agent')
  assert.equal(formatOcrSummary(h.getOcr(), false), 'auto · MinerU (agent)')
  const agentPanel = h.activeOverlay()
  const agentText = agentPanel.component.render(90).join('\n')
  assert.match(agentText, /MinerU preset\s+agent \(MinerU Cloud lightweight · keyless/u)
  assert.match(agentText, /MinerU endpoint\s+https:\/\/mineru\.net\/api\/v1\/agent\/parse\/file/u)
  assert.doesNotMatch(agentText, /MinerU API key|MinerU key ref/u)

  // Agent -> custom: endpoint is unset but key rows return.
  agentPanel.component.handleInput?.('\r')
  await h.tick()
  assert.equal(h.getOcr().ocrMineruPreset, 'custom')
  assert.equal(h.getOcr().ocrMineruEndpoint, '')
  assert.equal(formatOcrSummary(h.getOcr(), false), 'auto')
  const customText = h.activeOverlay().component.render(90).join('\n')
  assert.match(customText, /MinerU preset\s+custom/u)
  assert.match(customText, /MinerU API key/u)
})

test('openOcrSettings switches PaddleOCR to the cloud jobs preset and validates its key reference', async () => {
  setLocale('en')
  const h = createHarness()
  await openOcrSettings(h.deps, h.confirm, h.notice)

  // Rows: provider 0, MinerU preset 1, MinerU endpoint 2, MinerU key 3, MinerU ref 4, PaddleOCR preset 5.
  const panel0 = h.activeOverlay()
  for (let i = 0; i < 5; i++) panel0.component.handleInput?.('\x1b[B')
  panel0.component.handleInput?.('\r')
  await h.tick()
  assert.equal(h.getOcr().ocrPaddlePreset, 'cloud')
  assert.equal(h.getOcr().ocrPaddleEndpoint, '')
  assert.equal(h.getOcr().ocrPaddleApiKeyEnv, 'PADDLEOCR_API_KEY')
  assert.equal(formatOcrSummary(h.getOcr(), false), 'auto · PaddleOCR (cloud)')
  const cloudText = h.activeOverlay().component.render(90).join('\n')
  assert.match(cloudText, /PaddleOCR preset\s+cloud \(PaddleOCR-VL · token/u)
  assert.match(cloudText, /PaddleOCR endpoint\s+https:\/\/paddleocr\.aistudio-app\.com\/api\/v2\/ocr\/jobs/u)
  assert.match(cloudText, /PaddleOCR API key/u)

  // Cloud -> custom -> cloud, keeping the generated default endpoint and key reference.
  const panel1 = h.activeOverlay()
  panel1.component.handleInput?.('\r')
  await h.tick()
  assert.equal(h.getOcr().ocrPaddlePreset, 'custom')
  assert.equal(formatOcrSummary(h.getOcr(), false), 'auto')
  const panel2 = h.activeOverlay()
  panel2.component.handleInput?.('\r')
  await h.tick()
  assert.equal(h.getOcr().ocrPaddlePreset, 'cloud')
  assert.equal(h.getOcr().ocrPaddleApiKeyEnv, 'PADDLEOCR_API_KEY')

  // Row 8 is the PaddleOCR key-reference row; invalid references report a notice.
  const panel3 = h.activeOverlay()
  for (let i = 0; i < 3; i++) panel3.component.handleInput?.('\x1b[B')
  panel3.component.handleInput?.('\r')
  const refPrompt = h.activeOverlay()
  h.typeAndSubmit(refPrompt, 'not-an-env')
  await h.tick()
  assert.equal(h.notices.length, 1)
  assert.match(h.notices[0]!.text, /Invalid credential reference/u)
})

test('openWebSearchSettings switches DSH provider, manages engine priority, and stores encrypted search keys', async () => {
  setLocale('en')
  const h = createHarness()

  assert.equal(formatWebSearchSummary(h.getSearch(), false), 'auto · 11 engines')
  await openWebSearchSettings(h.deps, h.confirm, h.notice)

  // Row 0: cycle DSH searchProvider '' -> 'dsh-pi-public'
  const panel0 = h.activeOverlay()
  const rendered0 = panel0.component.render(90).join('\n')
  assert.match(rendered0, /Web Search Providers/u)
  assert.match(rendered0, /DSH search provider/u)
  panel0.component.handleInput?.('\r')
  await h.tick()
  assert.equal(h.getSearch().searchProvider, 'dsh-pi-public')
  assert.equal(formatWebSearchSummary(h.getSearch(), false), 'dsh-pi-public · 11 engines')

  // Navigate to Row 5 ("Engines & API keys") and open Engines sub-panel
  const panel1 = h.activeOverlay()
  for (let i = 0; i < 5; i++) panel1.component.handleInput?.('\x1b[B')
  panel1.component.handleInput?.('\r')
  await h.tick()

  // Engine list: 0 = exa, 1 = tavily. Select tavily (down once + enter)
  const enginesPanel = h.activeOverlay()
  assert.match(enginesPanel.component.render(90).join('\n'), /Tavily \(tavily\)/u)
  enginesPanel.component.handleInput?.('\x1b[B')
  enginesPanel.component.handleInput?.('\r')

  // Tavily action menu: row 0 = Store encrypted API key (TAVILY_API_KEY)
  const tavilyMenu0 = h.activeOverlay()
  assert.match(tavilyMenu0.component.render(90).join('\n'), /Store encrypted API key \(TAVILY_API_KEY\)/u)
  tavilyMenu0.component.handleInput?.('\r')
  const credDialog = h.activeOverlay()
  h.typeAndSubmit(credDialog, 'tvly-encrypted-secret')
  await h.tick()
  assert.equal(h.stored.get('TAVILY_API_KEY'), 'tvly-encrypted-secret')

  // Reopen Tavily menu (enginesPanel reopened at index 1) and move Tavily to #1 priority
  const enginesPanel2 = h.activeOverlay()
  assert.match(enginesPanel2.component.render(90).join('\n'), /Tavily \(tavily\)\s+Encrypted/u)
  enginesPanel2.component.handleInput?.('\r')
  const tavilyMenu1 = h.activeOverlay()
  // Row 0 = Rotate, Row 1 = Delete, Row 2 = Move to #1 priority
  tavilyMenu1.component.handleInput?.('\x1b[B')
  tavilyMenu1.component.handleInput?.('\x1b[B')
  tavilyMenu1.component.handleInput?.('\r')
  await h.tick()
  assert.equal(h.getSearch().webSearchEngines[0], 'tavily')

  // Tavily is now at index 0: delete its encrypted key after confirmation
  const enginesPanel3 = h.activeOverlay()
  enginesPanel3.component.handleInput?.('\r')
  const tavilyMenu2 = h.activeOverlay()
  // Row 0 = Rotate, Row 1 = Delete encrypted key
  tavilyMenu2.component.handleInput?.('\x1b[B')
  tavilyMenu2.component.handleInput?.('\r')
  assert.equal(h.confirms.length, 1)
  h.confirms[0]!.accept()
  await h.tick()
  assert.equal(h.stored.has('TAVILY_API_KEY'), false)
})

test('formatOcrKeyRow avoids duplicating keyless label in English and Chinese', () => {
  const spec = { title: 'MinerU', defaultApiKeyEnv: 'MINERU_API_KEY' }
  const enKeyless = formatOcrKeyRow(spec, '', undefined, true, false)
  assert.equal(enKeyless.text, 'MinerU API key  Keyless · default MINERU_API_KEY')
  assert.equal(enKeyless.tone, 'dim')

  const zhKeyless = formatOcrKeyRow(spec, '', undefined, true, true)
  assert.equal(zhKeyless.text, 'MinerU API key  无密钥 · 默认 MINERU_API_KEY')
  assert.equal(zhKeyless.tone, 'dim')

  const zhEncrypted = formatOcrKeyRow(spec, 'MINERU_API_KEY', { configured: true, source: 'file' }, true, true)
  assert.equal(zhEncrypted.text, 'MinerU API key  已加密 · MINERU_API_KEY')
  assert.equal(zhEncrypted.tone, 'success')
})
