import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Key, visibleWidth } from '#omp-tui'
import {
  ProviderKeyPrompt,
  ProviderPresetPicker,
  providerHost,
  type ProviderKeyPromptStrings,
  type ProviderKeySlotInfo,
} from '../src/terminal/components/dialogs/provider-wizard.ts'
import {
  mergeProviderDirectory, PROVIDER_PRESETS, searchProviderPresets, selectPresetModel,
} from '../src/terminal/core/provider-presets.ts'
import { createPalette } from '../src/terminal/core/theme.ts'

const keyStrings: ProviderKeyPromptStrings = {
  title: label => `Add provider · ${label}`,
  endpoint: (baseUrl, api) => `Endpoint  ${baseUrl}${api === '' ? '' : ` · ${api}`}`,
  defaultModel: model => `Default model  ${model}`,
  keyLabel: 'API key',
  hint: 'Enter adds a key · blank Enter saves and selects a model · Esc closes',
  existingKey: variable => `Key for ${variable} is already set; leave blank to save and select a model`,
  keysConfigured: count => `API keys configured: ${String(count)}`,
  needKey: variable => `Enter the API key for ${variable}`,
  saving: 'Saving the API key…',
  saveFailed: 'Could not save the provider.',
}

const SEQUENCES: Record<string, string> = {
  [Key.tab]: '\t',
  [Key.escape]: '\x1b',
  [Key.enter]: '\r',
  [Key.space]: ' ',
  [Key.up]: '\x1b[A',
  [Key.down]: '\x1b[B',
}

function textOf(component: { render(width: number): readonly string[] }, width = 76): string {
  return component.render(width).join('\n')
}

interface PromptHarness {
  readonly prompt: ProviderKeyPrompt
  readonly submitted: (string | undefined)[]
  readonly saved: string[]
  readonly closed: number[]
  readonly cancelled: number[]
  readonly renderCount: () => number
  type(text: string): void
  key(...keys: string[]): void
  frame(width?: number): string
}

function promptHarness(options: {
  readonly env?: Record<string, string>
  readonly slots?: readonly ProviderKeySlotInfo[]
  readonly editing?: boolean
  readonly fail?: string
} = {}): PromptHarness {
  const submitted: (string | undefined)[] = []
  const saved: string[] = []
  const closed: number[] = []
  const cancelled: number[] = []
  let renders = 0
  const slots: ProviderKeySlotInfo[] = [...(options.slots ?? [])]
  const prompt = new ProviderKeyPrompt({
    palette: createPalette(false, 'dark', 'violet'),
    strings: keyStrings,
    preset: {
      id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', api: 'openai-responses',
      apiKeyEnv: 'OPENAI_API_KEY', defaultModel: 'gpt-5.5',
    },
    envPresent: variable => (options.env ?? {})[variable] !== undefined,
    listKeys: async () => [...slots],
    render: () => { renders += 1 },
    submit: async (apiKey): Promise<string | undefined> => {
      submitted.push(apiKey)
      if (options.fail !== undefined) return options.fail
      if (apiKey !== undefined) {
        saved.push(apiKey)
        slots.push({ index: slots.length + 1, ref: slots.length === 0 ? 'OPENAI_API_KEY' : `OPENAI_API_KEY_${String(slots.length + 1)}`, source: 'file' })
      }
      return undefined
    },
    close: () => { closed.push(1) },
    cancel: () => { cancelled.push(1) },
    editing: options.editing,
  })
  return {
    prompt,
    submitted,
    saved,
    closed,
    cancelled,
    renderCount: () => renders,
    type: text => { for (const char of text) prompt.handleInput(char) },
    key: (...keys) => {
      for (const key of keys) {
        const sequence = SEQUENCES[key]
        assert.ok(sequence !== undefined, `unknown key ${key}`)
        prompt.handleInput(sequence)
      }
    },
    frame: (width = 76) => textOf(prompt, width),
  }
}

async function flush(): Promise<void> {
  for (let round = 0; round < 20; round += 1) await Promise.resolve()
}

test('the preset catalog searches id, label, credential variable and keywords', () => {
  assert.ok(searchProviderPresets('token').some(preset => preset.id === 'tokensplus'))
  assert.equal(searchProviderPresets('token')[0]?.id, 'tokensplus', 'prefix match ranks first')
  assert.ok(searchProviderPresets('TOKENSPLUS_API_KEY').some(preset => preset.id === 'tokensplus'))
  assert.deepEqual(searchProviderPresets('API.TOKENPLUS.CN').map(preset => preset.id), ['tokensplus'])
  assert.equal(searchProviderPresets('gpt-5.6-luna')[0]?.id, 'openai-codex')
  assert.ok(searchProviderPresets('聚合').some(preset => preset.id === 'tokensplus'))
  const antdigital = PROVIDER_PRESETS.find(preset => preset.id === 'antdigital')
  assert.ok(antdigital !== undefined)
  assert.equal(antdigital.baseUrl, 'https://maas-api.antdigital.com/v1')
  assert.equal(antdigital.api, 'openai-completions')
  assert.equal(antdigital.apiKeyEnv, 'ANTDIGITAL_API_KEY')
  assert.equal(antdigital.defaultModel, 'qwen3.6-plus')
  assert.ok(searchProviderPresets('lingdt').some(preset => preset.id === 'antdigital'))
  assert.ok(searchProviderPresets('蚂蚁数科').some(preset => preset.id === 'antdigital'))
  assert.ok(searchProviderPresets('claude').some(preset => preset.id === 'anthropic'))
  assert.equal(searchProviderPresets('anthopic')[0]?.id, 'anthropic')
  assert.deepEqual(
    PROVIDER_PRESETS.filter(preset => preset.group === 'OpenAI').map(preset => preset.id),
    ['openai', 'openai-codex'],
  )
  assert.ok(searchProviderPresets('Qwen / Alibaba').some(preset => preset.id === 'alibaba-coding-plan'))
  assert.deepEqual(searchProviderPresets('no-such-gateway'), [])
  assert.equal(searchProviderPresets('').length, PROVIDER_PRESETS.length)
})

test('merges installed provider metadata over packaged presets and appends unknown routes', () => {
  const merged = mergeProviderDirectory(PROVIDER_PRESETS, [
    { provider: 'openai', displayName: 'OpenAI (new)', declared: false, defaultBaseURL: 'https://new.example/v1', nativeAuth: { env: ['NEW_OPENAI_KEY'] } },
    { provider: 'future-builtin', displayName: 'Future Builtin', declared: false, defaultBaseURL: 'https://future.example/v1', nativeAuth: { env: ['FUTURE_KEY'] } },
    { provider: 'declared-route', displayName: 'Declared', declared: true, defaultBaseURL: 'https://declared.example/v1' },
  ])
  const openai = merged.find(entry => entry.id === 'openai')
  assert.equal(openai?.label, 'OpenAI')
  assert.equal(openai?.baseUrl, 'https://new.example/v1')
  assert.equal(openai?.apiKeyEnv, 'NEW_OPENAI_KEY')
  const future = merged.find(entry => entry.id === 'future-builtin')
  assert.equal(future?.label, 'Future Builtin')
  assert.equal(future?.apiKeyEnv, 'FUTURE_KEY')
  assert.equal(merged.some(entry => entry.id === 'declared-route'), false)
})

test('selects the packaged default model, else the first advertised model', () => {
  assert.equal(selectPresetModel({ defaultModel: 'gpt-5.5' }, ['gpt-6', 'gpt-5.5']), 'gpt-5.5')
  assert.equal(selectPresetModel({ defaultModel: 'gpt-5.5' }, ['gpt-6']), 'gpt-6')
  assert.equal(selectPresetModel({ defaultModel: 'gpt-5.5' }, []), 'gpt-5.5')
  assert.equal(selectPresetModel({}, ['first', 'second']), 'first')
  assert.equal(selectPresetModel({}, []), undefined)
})

test('the provider picker searches built-in presets without a custom-route escape hatch', () => {
  const chosen: string[] = []
  let cancelled = 0
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: {
      title: 'Choose a model provider', noMatch: 'No provider matches.',
      footer: 'Type to search · ↑/↓ choose · Enter opens/expands · ←/→ collapse/expand · Esc clears search or closes',
    },
    presets: PROVIDER_PRESETS,
    choose: preset => { chosen.push(preset.id) },
    cancel: () => { cancelled += 1 },
  })
  const frame = (): string => textOf(picker)
  assert.doesNotMatch(frame(), /Custom route|自定义路由/u)
  for (const char of 'token') picker.handleInput(char)
  assert.match(frame(), /TokenPlus/u)
  assert.doesNotMatch(frame(), /Anthropic/u)
  picker.handleInput('\r')
  assert.deepEqual(chosen, ['tokensplus'])
  picker.handleInput('\x1b')
  assert.equal(cancelled, 0)
  picker.handleInput('\x1b')
  assert.equal(cancelled, 1)
})

test('the picker reports an empty search with no custom row', () => {
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: { title: 'Choose', noMatch: 'No provider matches.', footer: 'Esc' },
    presets: PROVIDER_PRESETS,
    choose: () => assert.fail('nothing must be chosen'),
    cancel: () => {},
  })
  for (const char of 'zzz') picker.handleInput(char)
  const frame = textOf(picker)
  assert.match(frame, /No provider matches/u)
  assert.doesNotMatch(frame, /Custom route/u)
})

test('the picker collapses same-vendor plans into expandable tree branches', () => {
  const chosen: string[] = []
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: { title: 'Choose', noMatch: 'No provider matches.', footer: 'type to search' },
    presets: PROVIDER_PRESETS,
    choose: preset => { chosen.push(preset.id) },
    cancel: () => {},
  })
  const frame = (): string => textOf(picker, 90)
  assert.match(frame(), /▸ OpenAI \(2\)/u)
  assert.doesNotMatch(frame(), /OpenAI Codex/u)
  picker.handleInput('\x1b[B')
  picker.handleInput('\x1b[B')
  picker.handleInput('\x1b[C')
  assert.match(frame(), /▾ OpenAI \(2\)/u)
  assert.match(frame(), /├─ OpenAI/u)
  assert.match(frame(), /└─ OpenAI Codex/u)
  picker.handleInput('\x1b[D')
  assert.match(frame(), /▸ OpenAI \(2\)/u)
  picker.handleInput('\r')
  assert.match(frame(), /▾ OpenAI \(2\)/u)
  picker.handleInput('\x1b[B')
  picker.handleInput('\r')
  assert.deepEqual(chosen, ['openai'])
})

test('the picker shows a result count and wraps its footer', () => {
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: {
      title: 'Choose', noMatch: 'No provider matches.',
      footer: 'Type to search · ↑/↓ choose · Enter opens/expands · ←/→ collapse/expand · Esc clears search or closes',
      filterLabel: 'Filter',
      count: (shown, total) => `${String(shown)} of ${String(total)} providers`,
    },
    presets: PROVIDER_PRESETS,
    choose: () => {},
    cancel: () => {},
  })
  const frame = textOf(picker, 88)
  assert.match(frame, /Filter/u)
  assert.match(frame, new RegExp(`${String(PROVIDER_PRESETS.length)} of ${String(PROVIDER_PRESETS.length)} providers`, 'u'))
  assert.match(frame, /search or closes/u)
})

test('providerHost extracts the endpoint host for picker labels', () => {
  assert.equal(providerHost('https://api.openai.com/v1'), 'api.openai.com')
  assert.equal(providerHost(''), '')
  assert.equal(providerHost('not a url'), '')
})

test('the provider picker fits a short available height', () => {
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: { title: 'Choose', noMatch: 'No provider matches.', footer: 'Type to search · ↑/↓ choose · Enter confirm · Esc close' },
    presets: PROVIDER_PRESETS,
    choose: () => {},
    cancel: () => {},
    availableRows: () => 10,
  })
  for (let index = 0; index < 10; index += 1) picker.handleInput('\x1b[B')
  const rows = picker.render(80)
  assert.ok(rows.length <= 10, `picker height ${String(rows.length)} exceeds 10 rows`)
})

test('key prompt masks input, saves one key and closes', async () => {
  const h = promptHarness()
  const initial = h.frame()
  assert.match(initial, /Endpoint\s+https:\/\/api\.openai\.com\/v1 · openai-responses/u)
  assert.match(initial, /Default model\s+gpt-5\.5/u)
  assert.match(initial, /API key:/u)
  h.type('sk-secret-one')
  assert.doesNotMatch(h.frame(), /sk-secret-one/u)
  assert.match(h.frame(), /•{13}▏/u)
  h.key(Key.enter)
  await flush()
  assert.deepEqual(h.submitted, ['sk-secret-one'])
  assert.equal(h.closed.length, 1)
  assert.equal(h.cancelled.length, 0)
  assert.ok(h.renderCount() >= 1)
})

test('a second open labels the next key slot for multi-key onboarding', async () => {
  const h = promptHarness({ slots: [{ index: 1, ref: 'OPENAI_API_KEY', source: 'file' }] })
  await flush()
  assert.match(h.frame(), /API keys configured: 1/u)
  assert.match(h.frame(), /#1 OPENAI_API_KEY · file/u)
  assert.match(h.frame(), /API key #2:/u)
  h.type('sk-secret-two')
  h.key(Key.enter)
  await flush()
  assert.deepEqual(h.submitted, ['sk-secret-two'])
  assert.equal(h.closed.length, 1)
})

test('key prompt lists existing keys and closes on blank Enter after a saved key', async () => {
  const h = promptHarness({ slots: [{ index: 1, ref: 'OPENAI_API_KEY', source: 'file' }] })
  await flush()
  assert.match(h.frame(), /API keys configured: 1/u)
  assert.match(h.frame(), /#1 OPENAI_API_KEY · file/u)
  h.key(Key.enter)
  await flush()
  assert.deepEqual(h.submitted, [undefined])
  assert.equal(h.closed.length, 1)
})

test('blank Enter without any key asks for one and never submits', async () => {
  const h = promptHarness({ env: {} })
  await flush()
  h.key(Key.enter)
  await flush()
  assert.deepEqual(h.submitted, [])
  assert.match(h.frame(), /Enter the API key for OPENAI_API_KEY/u)
})

test('an environment key is reusable and opens the env hint', async () => {
  const h = promptHarness({ env: { OPENAI_API_KEY: 'from-env' } })
  await flush()
  assert.match(h.frame(), /Key for OPENAI_API_KEY is already set/u)
  h.key(Key.enter)
  await flush()
  assert.deepEqual(h.submitted, [undefined])
  assert.equal(h.closed.length, 1)
})

test('a failed key save keeps the draft and reports the error', async () => {
  const h = promptHarness({ fail: 'Could not store the key.' })
  h.type('sk-typed')
  h.key(Key.enter)
  await flush()
  assert.match(h.frame(), /Could not store the key\./u)
  assert.match(h.frame(), /•{8}/u)
  assert.equal(h.closed.length, 0)
})

test('Esc without any key closes as a cancel', async () => {
  const h = promptHarness()
  await flush()
  h.key(Key.escape)
  assert.equal(h.cancelled.length, 1)
  assert.equal(h.closed.length, 0)
})

test('key prompt wraps endpoint and hint at narrow widths', async () => {
  const prompt = new ProviderKeyPrompt({
    palette: createPalette(false, 'dark', 'violet'),
    strings: keyStrings,
    preset: {
      id: 'long', label: 'Long Gateway', baseUrl: 'https://api.generativelanguage.example.test/v1beta',
      api: 'google-generative-ai', apiKeyEnv: 'LONG_GATEWAY_API_KEY', defaultModel: 'gemini-4-neon',
    },
    envPresent: () => false,
    listKeys: async () => [],
    render: () => {},
    submit: () => {},
    close: () => {},
    cancel: () => {},
  })
  await flush()
  for (let width = 20; width <= 40; width += 3) {
    const rows = prompt.render(width)
    assert.ok(rows.every(row => visibleWidth(row) <= width), `rows fit ${String(width)}`)
  }
  assert.match(textOf(prompt, 40), /Long Gateway/u)
})
