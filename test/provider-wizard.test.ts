import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Key, visibleWidth } from '#omp-tui'
import {
  normalizeBaseUrl,
  ProviderKeyPrompt,
  ProviderPresetPicker,
  ProviderWizard,
  PROVIDER_PROTOCOLS,
  suggestCredentialVariable,
  type ProviderDraft,
  type ProviderKeyPromptStrings,
  type ProviderWizardStrings,
} from '../src/terminal/components/provider-wizard.ts'
import { mergeProviderDirectory, PROVIDER_PRESETS, searchProviderPresets, selectPresetModel } from '../src/terminal/chat/provider-presets.ts'
import { createPalette } from '../src/terminal/components/theme.ts'

const strings: ProviderWizardStrings = {
  title: 'Add a model provider',
  labels: {
    name: 'Name', baseUrl: 'Base URL', api: 'Protocol',
    model: 'Model', context: 'Context window', asDefault: 'Default route',
  },
  navHint: 'Tab moves', probeHint: 'Ctrl+T fetches',
  probing: 'fetching', probeOk: count => `ok ${String(count)}`, probeFailed: message => `failed ${message}`,
  saving: 'saving', saveFailed: 'save failed',
  secret: { label: 'API key', dialogHint: 'Enter accepts · Esc clears', openHint: 'Ctrl+K API key' },
  probeNoKey: variable => `no key ${variable}`,
  errors: {
    name: 'bad name', baseUrl: 'bad url', model: 'bad model', context: 'bad context',
  },
}

const keyStrings: ProviderKeyPromptStrings = {
  title: label => `Add provider · ${label}`,
  endpoint: (baseUrl, api) => `Endpoint  ${baseUrl}${api === '' ? '' : ` · ${api}`}`,
  defaultModel: model => `Default model  ${model}`,
  keyLabel: 'API key',
  hint: 'Enter saves and selects a model · Tab opens the full form · Esc cancels',
  existingKey: variable => `Key for ${variable} is already set; leave blank to reuse`,
  needKey: variable => `Enter the API key for ${variable}`,
  saving: 'Saving and selecting a model…',
  saveFailed: 'Could not save the provider.',
}

/** Raw terminal bytes for the key ids the form understands. */
const SEQUENCES: Record<string, string> = {
  [Key.tab]: '\t',
  [Key.shift(Key.tab)]: '\x1b[Z',
  [Key.escape]: '\x1b',
  [Key.enter]: '\r',
  [Key.space]: ' ',
  [Key.up]: '\x1b[A',
  [Key.down]: '\x1b[B',
  [Key.ctrl('t')]: '\x14',
}

/** Drive one wizard with a scripted key sequence and a stubbed gateway. */
function harness(options: {
  readonly env?: Record<string, string>
  readonly storedKey?: boolean
  /** Makes the credential store reject, as a locked or decrypting store does. */
  readonly storedKeyError?: string
  readonly models?: readonly string[]
  readonly failProbe?: string
  readonly initial?: Partial<ProviderDraft>
  readonly editing?: boolean
  readonly strings?: ProviderWizardStrings
} = {}): {
  readonly wizard: ProviderWizard
  readonly submitted: ProviderDraft[]
  readonly cancelled: number[]
  readonly probeCalls: { baseUrl: string, apiKeyEnv: string }[]
  type(text: string): void
  key(...keys: string[]): void
  text(): string
} {
  const submitted: ProviderDraft[] = []
  const cancelled: number[] = []
  const probeCalls: { baseUrl: string, apiKeyEnv: string }[] = []
  const wizard = new ProviderWizard({
    palette: createPalette(false, 'dark', 'violet'),
    strings: options.strings ?? strings,
    envPresent: variable => (options.env ?? {})[variable] !== undefined,
    hasStoredKey: async () => {
      if (options.storedKeyError !== undefined) throw new Error(options.storedKeyError)
      return options.storedKey === true
    },
    probe: async (baseUrl, apiKeyEnv) => {
      probeCalls.push({ baseUrl, apiKeyEnv })
      if (options.failProbe !== undefined) return { error: options.failProbe }
      return { models: options.models ?? ['model-a', 'model-b'] }
    },
    render: () => {},
    submit: draft => { submitted.push(draft) },
    initial: options.initial,
    editing: options.editing,
    cancel: () => { cancelled.push(1) },
  })
  return {
    wizard,
    submitted,
    cancelled,
    probeCalls,
    type: text => { for (const char of text) wizard.handleInput(char) },
    key: (...keys) => {
      for (const key of keys) {
        const sequence = SEQUENCES[key]
        assert.ok(sequence !== undefined, `unknown key ${key}`)
        wizard.handleInput(sequence)
      }
    },
    text: () => wizard.render(72).join('\n'),
  }
}

test('suggests an upper-case credential variable from the route name', () => {
  assert.equal(suggestCredentialVariable('tokensplus'), 'TOKENSPLUS_API_KEY')
  assert.equal(suggestCredentialVariable('my-gateway 2'), 'MY_GATEWAY_2_API_KEY')
  assert.equal(suggestCredentialVariable('  '), '')
})

test('a pasted endpoint collapses to the base URL the route needs', () => {
  assert.equal(normalizeBaseUrl('https://api.tokenplus.cn/v1/responses'), 'https://api.tokenplus.cn/v1')
  assert.equal(normalizeBaseUrl('https://api.tokenplus.cn/v1/chat/completions/'), 'https://api.tokenplus.cn/v1')
  assert.equal(normalizeBaseUrl(' https://api.tokenplus.cn/v1/ '), 'https://api.tokenplus.cn/v1')
})

test('a custom route derives its credential variable from the name', () => {
  const h = harness()
  h.type('tokensplus')
  assert.doesNotMatch(h.text(), /API key env/u, 'the credential variable is not a form row')
  h.key(Key.tab) // baseUrl
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab) // api
  h.key(Key.tab) // model
  h.type('some/model')
  h.key(Key.tab) // context
  h.key(Key.tab) // default
  h.key(Key.enter)
  assert.equal(h.submitted.length, 1)
  assert.equal(h.submitted[0]?.apiKeyEnv, 'TOKENSPLUS_API_KEY')
})

test('a complete form submits the route, protocol cycle and default toggle included', () => {
  const h = harness()
  h.type('tokensplus')
  h.key(Key.tab)
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab) // api
  h.key(Key.space) // cycles openai-responses -> openai-completions
  h.key(Key.tab) // model
  h.type('teleai/xing4.1-preview:free')
  h.key(Key.tab) // context
  h.type('1000000')
  h.key(Key.tab) // default
  h.key(Key.space) // toggle on
  h.key(Key.enter) // submit from the last row
  assert.equal(h.submitted.length, 1)
  assert.deepEqual(h.submitted[0], {
    name: 'tokensplus',
    baseUrl: 'https://api.tokenplus.cn/v1',
    api: PROVIDER_PROTOCOLS[1],
    apiKeyEnv: 'TOKENSPLUS_API_KEY',
    model: 'teleai/xing4.1-preview:free',
    context: 1000000,
    asDefault: true,
  })
})

test('invalid fields block submission and name the offending row', () => {
  const h = harness()
  h.type('Bad Name')
  h.key(Key.tab)
  h.type('ftp://nope')
  h.key(Key.tab) // api
  h.key(Key.tab) // model
  h.type('some/model')
  h.key(Key.tab) // context
  h.key(Key.tab) // default row
  h.key(Key.enter) // submit -> rejected
  assert.equal(h.submitted.length, 0, 'an invalid name or URL blocks submission')
  assert.match(h.text(), /bad name/u, 'the first problem is reported')
})

test('a credential store failure reports probeFailed instead of rejecting', async () => {
  const h = harness({ storedKeyError: 'store offline' })
  h.type('tokensplus')
  h.key(Key.tab)
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab, Key.tab) // api, model
  h.key(Key.ctrl('t'))
  await h.wizard.probeDone
  assert.match(h.text(), /failed store offline/u)
  assert.deepEqual(h.probeCalls, [], 'the probe never reached the gateway')
})

test('Ctrl+T probes the gateway and Enter picks a suggested model', async () => {
  const h = harness({ env: { TOKENSPLUS_API_KEY: 'key' }, models: ['teleai/xing4.1-preview:free', 'other/model'] })
  h.type('tokensplus')
  h.key(Key.tab)
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab, Key.tab) // api, model
  h.key(Key.ctrl('t'))
  await h.wizard.probeDone
  assert.deepEqual(h.probeCalls, [{ baseUrl: 'https://api.tokenplus.cn/v1', apiKeyEnv: 'TOKENSPLUS_API_KEY' }])
  assert.match(h.text(), /teleai\/xing4\.1-preview:free/u)
  h.key(Key.enter) // accept the highlighted suggestion
  assert.match(h.text(), /teleai\/xing4\.1-preview:free/u)
  h.key(Key.enter) // leave model
  h.key(Key.enter) // context (empty)
  h.key(Key.enter) // default row: toggles and submits
  assert.equal(h.submitted[0]?.model, 'teleai/xing4.1-preview:free')
})

test('a probe without the credential variable set reports it instead of calling the gateway', async () => {
  const h = harness({ env: {} })
  h.type('tokensplus')
  h.key(Key.tab)
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab, Key.tab)
  h.key(Key.ctrl('t'))
  await h.wizard.probeDone
  assert.equal(h.probeCalls.length, 0)
  assert.match(h.text(), /no key TOKENSPLUS_API_KEY/u)
})

test('Esc cancels the form, and a second Esc after the catalog closes the picker first', async () => {
  const h = harness({ env: { TOKENSPLUS_API_KEY: 'key' } })
  h.type('tokensplus')
  h.key(Key.tab)
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab, Key.tab)
  h.key(Key.ctrl('t'))
  await h.wizard.probeDone
  h.key(Key.escape)
  assert.equal(h.cancelled.length, 0, 'first Esc closes the suggestion list')
  h.key(Key.escape)
  assert.equal(h.cancelled.length, 1)
})

test('every row is reachable and the footer advertises the shortcuts', () => {
  const h = harness()
  const labels = ['Name', 'Base URL', 'Protocol', 'Model', 'Context window', 'Default route']
  const seen = new Set<string>()
  for (let index = 0; index < labels.length; index += 1) {
    const marker = h.text().split('\n').find(line => line.includes('❯'))
    assert.ok(marker !== undefined, 'the active row is marked')
    const label = labels.find(name => marker.includes(name))
    assert.ok(label !== undefined, `row ${String(index)} shows a known label`)
    seen.add(label)
    h.key(Key.tab)
  }
  assert.equal(seen.size, labels.length, `visited ${String(seen.size)} distinct rows`)
  assert.match(h.text(), /Ctrl\+T fetches/u)
})

test('the preset catalog searches id, label, credential variable and keywords', () => {
  assert.ok(searchProviderPresets('token').some(preset => preset.id === 'tokensplus'))
  assert.equal(searchProviderPresets('token')[0]?.id, 'tokensplus', 'prefix match ranks first')
  assert.ok(searchProviderPresets('TOKENSPLUS_API_KEY').some(preset => preset.id === 'tokensplus'))
  assert.deepEqual(searchProviderPresets('API.TOKENPLUS.CN').map(preset => preset.id), ['tokensplus'])
  assert.deepEqual(searchProviderPresets('gpt-5.6-luna').map(preset => preset.id), ['openai-codex'])
  assert.ok(searchProviderPresets('聚合').some(preset => preset.id === 'tokensplus'))
  const antdigital = PROVIDER_PRESETS.find(preset => preset.id === 'antdigital')
  assert.ok(antdigital !== undefined, 'AntDigital MaaS is a packaged preset')
  assert.equal(antdigital.baseUrl, 'https://maas-api.antdigital.com/v1')
  assert.equal(antdigital.api, 'openai-completions')
  assert.equal(antdigital.apiKeyEnv, 'ANTDIGITAL_API_KEY')
  assert.equal(antdigital.defaultModel, 'qwen3.6-plus')
  assert.ok(searchProviderPresets('lingdt').some(preset => preset.id === 'antdigital'))
  assert.ok(searchProviderPresets('蚂蚁数科').some(preset => preset.id === 'antdigital'))
  assert.ok(searchProviderPresets('claude').some(preset => preset.id === 'anthropic'))
  assert.equal(searchProviderPresets('anthopic')[0]?.id, 'anthropic', 'fuzzy typo still finds the provider')
  assert.equal(searchProviderPresets('oauth')[0]?.id, 'xai-oauth', 'id prefix beats category hits')
  assert.deepEqual(
    PROVIDER_PRESETS.filter(preset => preset.group === 'OpenAI').map(preset => preset.id),
    ['openai', 'openai-codex'],
  )
  assert.ok(searchProviderPresets('Qwen / Alibaba').some(preset => preset.id === 'alibaba-coding-plan'))
  assert.deepEqual(searchProviderPresets('no-such-gateway'), [])
  assert.equal(searchProviderPresets('').length, PROVIDER_PRESETS.length)
})

test('model suggestions rank fuzzy matches ahead of gateway order', async () => {
  const h = harness({
    env: { TOKENSPLUS_API_KEY: 'key' },
    models: ['alpha-4o-mini', 'alpha-4o', 'other/model'],
  })
  h.type('tokensplus')
  h.key(Key.tab)
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab, Key.tab)
  h.key(Key.ctrl('t'))
  await h.wizard.probeDone
  h.type('alpha4o')
  const frame = h.text()
  assert.ok(frame.indexOf('alpha-4o') < frame.indexOf('alpha-4o-mini'), 'exact match comes before a longer catalog peer')
  assert.doesNotMatch(frame, /other\/model/u)
  h.key(Key.enter) // accept the highlighted suggestion
  h.key(Key.enter) // leave model
  h.key(Key.enter) // context
  h.key(Key.enter) // default row: submit
  assert.equal(h.submitted[0]?.model, 'alpha-4o')
})

test('the route form wraps long hints and empty model states at narrow widths', async () => {
  const h = harness({
    env: { TOKENSPLUS_API_KEY: 'key' },
    models: ['alpha-4o'],
    strings: {
      ...strings,
      navHint: 'Tab/Shift+Tab move · Enter on the last row saves · Esc cancels',
      modelNoMatch: 'No matching models · type another query or Esc closes the list',
    },
  })
  h.type('tokensplus')
  h.key(Key.tab)
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab, Key.tab)
  h.key(Key.ctrl('t'))
  await h.wizard.probeDone
  h.type('zzz')
  const rows = h.wizard.render(52)
  assert.ok(rows.every(row => visibleWidth(row) <= 52))
  const frame = rows.join('\n')
  assert.match(frame, /No matching models/u)
  assert.match(frame, /closes the list/u)
  assert.match(frame, /Esc cancels/u)
})

test('Chinese route labels align their values by terminal display width', () => {
  const h = harness({
    strings: {
      ...strings,
      labels: {
        name: '名称', baseUrl: '接口地址', api: '协议',
        model: '模型', context: '上下文窗口', asDefault: '设为默认',
      },
    },
  })
  const rows = h.wizard.render(72)
  const valueColumn = (label: string): number => {
    const row = rows.find(line => line.includes(label))
    assert.ok(row !== undefined, `missing row ${label}`)
    const marker = row.indexOf('>')
    assert.ok(marker >= 0, `missing input marker in ${label}`)
    return visibleWidth(row.slice(0, marker))
  }
  assert.equal(valueColumn('名称'), valueColumn('接口地址'))
  assert.equal(valueColumn('名称'), valueColumn('模型'))
})

test('typing a provider search makes Enter select the first match', () => {
  const chosen: string[] = []
  let custom = 0
  let cancelled = 0
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: {
      title: 'Add a model provider', custom: '＋ Custom route…', customHint: 'blank form',
      noMatch: 'no preset matches', footer: 'type to search',
    },
    presets: PROVIDER_PRESETS,
    choose: preset => { chosen.push(preset.id) },
    chooseCustom: () => { custom += 1 },
    cancel: () => { cancelled += 1 },
  })
  const frame = (): string => picker.render(76).join('\n')
  assert.match(frame(), /Custom route/u)
  for (const char of 'token') picker.handleInput(char)
  assert.match(frame(), /TokenPlus/u)
  assert.doesNotMatch(frame(), /Anthropic/u)
  picker.handleInput('\r')
  assert.deepEqual(chosen, ['tokensplus'])
  // Escape clears the filter first, then cancels.
  picker.handleInput('\x1b')
  assert.equal(cancelled, 0)
  picker.handleInput('\x1b')
  assert.equal(cancelled, 1)
  assert.equal(custom, 0)
})

test('the picker offers the custom route when nothing matches', () => {
  let custom = 0
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: {
      title: 'Add a model provider', custom: '＋ Custom route…', customHint: 'blank form',
      noMatch: 'no preset matches', footer: 'type to search',
    },
    presets: PROVIDER_PRESETS,
    choose: () => {},
    chooseCustom: () => { custom += 1 },
    cancel: () => {},
  })
  for (const char of 'zzz') picker.handleInput(char)
  assert.match(picker.render(76).join('\n'), /no preset matches/u)
  picker.handleInput('\r')
  assert.equal(custom, 1, 'Enter on the custom row starts a blank form')
})

test('the picker shows a result count and wraps its footer without duplicate search status', () => {
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: {
      title: 'Add a model provider', custom: '＋ Custom route…', customHint: 'blank form',
      noMatch: 'no preset matches',
      footer: 'Type to search · ↑/↓ choose · Enter opens/expands · ←/→ collapse/expand · Esc clears search or closes',
      filterLabel: 'Filter',
      count: (shown, total) => `${String(shown)} of ${String(total)} providers`,
    },
    presets: PROVIDER_PRESETS,
    choose: () => {},
    chooseCustom: () => {},
    cancel: () => {},
  })
  let frame = picker.render(88).join('\n')
  assert.match(frame, /Filter/u)
  assert.match(frame, new RegExp(`${String(PROVIDER_PRESETS.length)} of ${String(PROVIDER_PRESETS.length)} providers`, 'u'))
  assert.match(frame, /search or closes/u)
  assert.equal((frame.match(/Type to search/gu) ?? []).length, 1, 'the list must not add a second search hint')
  for (const char of 'token') picker.handleInput(char)
  frame = picker.render(88).join('\n')
  const matched = searchProviderPresets('token').length
  assert.match(frame, new RegExp(`${String(matched)} of ${String(PROVIDER_PRESETS.length)} providers`, 'u'))
})

test('the picker collapses same-vendor plans into expandable tree branches', () => {
  const chosen: string[] = []
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: {
      title: 'Add a model provider', custom: '＋ Custom route…', customHint: 'blank form',
      noMatch: 'no preset matches', footer: 'type to search',
    },
    presets: PROVIDER_PRESETS,
    choose: preset => { chosen.push(preset.id) },
    chooseCustom: () => {},
    cancel: () => {},
  })
  const frame = (): string => picker.render(90).join('\n')
  assert.match(frame(), /▸ OpenAI \(2\)/u)
  assert.doesNotMatch(frame(), /OpenAI Codex/u)
  // Initial selection is TokenPlus; move down past Anthropic to the OpenAI branch.
  picker.handleInput('\x1b[B')
  picker.handleInput('\x1b[B')
  picker.handleInput('\x1b[C')
  assert.match(frame(), /▾ OpenAI \(2\)/u)
  assert.match(frame(), /├─ OpenAI/u)
  assert.match(frame(), /└─ OpenAI Codex/u)
  picker.handleInput('\x1b[D')
  assert.match(frame(), /▸ OpenAI \(2\)/u)
  assert.doesNotMatch(frame(), /OpenAI Codex/u)
  picker.handleInput('\r')
  assert.match(frame(), /▾ OpenAI \(2\)/u)
  picker.handleInput('\x1b[B')
  picker.handleInput('\r')
  assert.deepEqual(chosen, ['openai'])
})

test('typing a query searches grouped presets directly without expanding', () => {
  const chosen: string[] = []
  const picker = new ProviderPresetPicker({
    palette: createPalette(false, 'dark', 'violet'),
    strings: {
      title: 'Add a model provider', custom: '＋ Custom route…', customHint: 'blank form',
      noMatch: 'no preset matches', footer: 'type to search',
    },
    presets: PROVIDER_PRESETS,
    choose: preset => { chosen.push(preset.id) },
    chooseCustom: () => {},
    cancel: () => {},
  })
  for (const char of 'codex') picker.handleInput(char)
  assert.match(picker.render(90).join('\n'), /OpenAI Codex/u)
  picker.handleInput('\r')
  assert.deepEqual(chosen, ['openai-codex'])
})

test('a chosen preset prefills the form', () => {
  const submitted: ProviderDraft[] = []
  const preset = PROVIDER_PRESETS.find(entry => entry.id === 'tokensplus')
  assert.ok(preset !== undefined)
  const wizard = new ProviderWizard({
    palette: createPalette(false, 'dark', 'violet'),
    strings,
    envPresent: () => false,
    hasStoredKey: async () => false,
    probe: async () => ({ models: [] }),
    render: () => {},
    submit: draft => { submitted.push(draft) },
    cancel: () => {},
    initial: { name: preset.id, baseUrl: preset.baseUrl, api: preset.api, apiKeyEnv: preset.apiKeyEnv },
  })
  const frame = wizard.render(76).join('\n')
  assert.match(frame, /tokensplus/u)
  assert.match(frame, /https:\/\/api\.tokenplus\.cn\/v1/u)
  assert.doesNotMatch(frame, /API key env/u)
  // Model is the only missing field; fill it and submit.
  for (const char of 'teleai/xing4.1-preview:free') wizard.handleInput(char)
  wizard.handleInput('\r')
  wizard.handleInput('\r')
  wizard.handleInput('\r')
  assert.equal(submitted[0]?.name, 'tokensplus')
  assert.equal(submitted[0]?.api, 'openai-responses')
  assert.equal(submitted[0]?.apiKeyEnv, 'TOKENSPLUS_API_KEY')
  assert.equal(submitted[0]?.baseUrl, 'https://api.tokenplus.cn/v1')
  assert.equal(submitted[0]?.model, 'teleai/xing4.1-preview:free')
})

test('editing starts on Base URL, locks the name, and submits the existing route', () => {
  const submitted: ProviderDraft[] = []
  const wizard = new ProviderWizard({
    palette: createPalette(false, 'dark', 'violet'),
    strings,
    envPresent: () => true,
    hasStoredKey: async () => false,
    probe: async () => ({ models: [] }),
    render: () => {},
    submit: draft => { submitted.push(draft) },
    cancel: () => {},
    initial: {
      name: 'commandcode',
      baseUrl: 'https://api.commandcode.ai/provider/v1',
      api: 'openai-responses',
      apiKeyEnv: 'COMMANDCODE_API_KEY',
      model: 'deepseek/deepseek-v4.1-flash',
      context: 1000000,
    },
    editing: true,
  })
  const frame = wizard.render(76).join('\n')
  assert.match(frame, /commandcode/u)
  assert.match(frame, /❯\s+Base URL/u, 'editing starts on the first editable field')
  wizard.handleInput('x')
  assert.match(wizard.render(76).join('\n'), /provider\/v1x/u)
  assert.doesNotMatch(wizard.render(76).join('\n'), /xcommandcode/u, 'the locked provider name cannot be edited')
  wizard.handleInput('\x7f')
  for (let index = 0; index < 4; index += 1) wizard.handleInput('\t')
  wizard.handleInput('\r')
  assert.equal(submitted[0]?.name, 'commandcode')
  assert.equal(submitted[0]?.model, 'deepseek/deepseek-v4.1-flash')
  assert.equal(submitted[0]?.context, 1000000)
})

test('merges installed provider metadata over packaged presets and appends unknown routes', () => {
  const preset = PROVIDER_PRESETS.find(entry => entry.id === 'openai')
  assert.ok(preset !== undefined)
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
  assert.equal(merged.filter(entry => entry.id === 'tokensplus').length, 1)
})

test('selects the packaged default model, else the first advertised model', () => {
  assert.equal(selectPresetModel({ defaultModel: 'gpt-5.5' }, ['gpt-6', 'gpt-5.5']), 'gpt-5.5')
  assert.equal(selectPresetModel({ defaultModel: 'gpt-5.5' }, ['gpt-6']), 'gpt-6')
  assert.equal(selectPresetModel({ defaultModel: 'gpt-5.5' }, []), 'gpt-5.5')
  assert.equal(selectPresetModel({}, ['first', 'second']), 'first')
  assert.equal(selectPresetModel({}, []), undefined)
})

test('key prompt masks input, saves one key and opens the full form on Tab', async () => {
  const submitted: (string | undefined)[] = []
  let advanced = 0
  let cancelled = 0
  let renders = 0
  const prompt = new ProviderKeyPrompt({
    palette: createPalette(false, 'dark', 'violet'),
    strings: keyStrings,
    preset: {
      id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', api: 'openai-responses',
      apiKeyEnv: 'OPENAI_API_KEY', defaultModel: 'gpt-5.5',
    },
    envPresent: () => false,
    hasStoredKey: async () => false,
    render: () => { renders += 1 },
    submit: async (apiKey): Promise<string | undefined> => { submitted.push(apiKey); return undefined },
    advanced: () => { advanced += 1 },
    cancel: () => { cancelled += 1 },
  })
  for (const char of 'sk-secret-value') prompt.handleInput(char)
  const frame = prompt.render(76).join('\n')
  assert.match(frame, /Endpoint\s+https:\/\/api\.openai\.com\/v1 · openai-responses/u)
  assert.match(frame, /Default model\s+gpt-5\.5/u)
  assert.doesNotMatch(frame, /sk-secret-value/u)
  assert.match(frame, /•{15}▏/u)
  prompt.handleInput('\r')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(submitted, ['sk-secret-value'])
  assert.ok(renders >= 1)
  prompt.handleInput('\t')
  assert.equal(advanced, 1)
  prompt.handleInput('\x1b')
  assert.equal(cancelled, 1)
})

test('key prompt wraps its endpoint and hint at narrow widths', () => {
  const prompt = new ProviderKeyPrompt({
    palette: createPalette(false, 'dark', 'violet'),
    strings: keyStrings,
    preset: {
      id: 'long', label: 'Long Gateway', baseUrl: 'https://api.generativelanguage.example.test/v1beta',
      api: 'google-generative-ai', apiKeyEnv: 'LONG_GATEWAY_API_KEY', defaultModel: 'gemini-4-neon',
    },
    envPresent: () => false,
    hasStoredKey: async () => false,
    render: () => {},
    submit: () => {},
    advanced: () => {},
    cancel: () => {},
  })
  const rows = prompt.render(52)
  assert.ok(rows.every(row => visibleWidth(row) <= 52))
  const frame = rows.join('\n')
  assert.match(frame, /generativelanguage\.example\.test/u)
  assert.match(frame, /Tab opens the/u)
  assert.match(frame, /full form/u)
  assert.match(frame, /Esc cancels/u)
})

test('key prompt requires a key unless a credential already exists, and reports save errors', async () => {
  let stored = false
  const submitted: (string | undefined)[] = []
  let failure: string | undefined
  const prompt = new ProviderKeyPrompt({
    palette: createPalette(false, 'dark', 'violet'),
    strings: keyStrings,
    preset: {
      id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', api: 'openai-completions',
      apiKeyEnv: 'DEEPSEEK_API_KEY', defaultModel: 'deepseek-v4-pro',
    },
    envPresent: () => false,
    hasStoredKey: async () => stored,
    render: () => {},
    submit: async (apiKey) => {
      submitted.push(apiKey)
      return failure
    },
    advanced: () => {},
    cancel: () => {},
  })
  await Promise.resolve()
  prompt.handleInput('\r')
  assert.match(prompt.render(76).join('\n'), /Enter the API key for DEEPSEEK_API_KEY/u)
  stored = true
  // The constructor already read `false`; wait for the next stored-key read only after re-render cycle.
  let reused = false
  const reusePrompt = new ProviderKeyPrompt({
    palette: createPalette(false, 'dark', 'violet'),
    strings: keyStrings,
    preset: {
      id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', api: 'openai-completions',
      apiKeyEnv: 'DEEPSEEK_API_KEY',
    },
    envPresent: () => false,
    hasStoredKey: async () => true,
    render: () => {},
    submit: (apiKey) => { reused = apiKey === undefined; submitted.push(apiKey) },
    advanced: () => {},
    cancel: () => {},
  })
  await Promise.resolve()
  reusePrompt.handleInput('\r')
  assert.equal(reused, true)
  failure = 'quota exceeded'
  for (const char of 'sk-new') prompt.handleInput(char)
  prompt.handleInput('\r')
  await Promise.resolve()
  await Promise.resolve()
  assert.match(prompt.render(76).join('\n'), /quota exceeded/u)
  assert.ok(submitted.length >= 2)
})
