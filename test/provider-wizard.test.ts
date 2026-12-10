import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Key, matchesKey } from '@earendil-works/pi-tui'
import {
  normalizeBaseUrl,
  ProviderWizard,
  PROVIDER_PROTOCOLS,
  suggestCredentialVariable,
  type ProviderDraft,
  type ProviderWizardStrings,
} from '../src/terminal/components/provider-wizard.ts'
import { createPalette } from '../src/terminal/components/theme.ts'

const strings: ProviderWizardStrings = {
  title: 'Add a model provider',
  labels: {
    name: 'Name', baseUrl: 'Base URL', api: 'Protocol', apiKeyEnv: 'API key env',
    model: 'Model', context: 'Context window', asDefault: 'Default route',
  },
  navHint: 'Tab moves', probeHint: 'Ctrl+T fetches', envPresent: '· set', envMissing: variable => `· missing ${variable}`,
  probing: 'fetching', probeOk: count => `ok ${String(count)}`, probeFailed: message => `failed ${message}`,
  probeNoKey: variable => `no key ${variable}`,
  errors: {
    name: 'bad name', baseUrl: 'bad url', apiKeyEnv: 'bad env', model: 'bad model', context: 'bad context',
  },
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
  readonly models?: readonly string[]
  readonly failProbe?: string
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
    strings,
    envPresent: variable => (options.env ?? {})[variable] !== undefined,
    probe: async (baseUrl, apiKeyEnv) => {
      probeCalls.push({ baseUrl, apiKeyEnv })
      if (options.failProbe !== undefined) return { error: options.failProbe }
      return { models: options.models ?? ['model-a', 'model-b'] }
    },
    render: () => {},
    submit: draft => { submitted.push(draft) },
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

test('typing a name fills the credential variable until it is edited by hand', () => {
  const h = harness()
  h.type('tokensplus')
  assert.match(h.text(), /TOKENSPLUS_API_KEY/u)
  h.key(Key.tab) // baseUrl
  h.key(Key.tab) // api
  h.key(Key.tab) // apiKeyEnv
  h.type('-x')
  assert.match(h.text(), /TOKENSPLUS_API_KEY-x/u)
  // The name no longer rewrites the edited variable.
  h.key(Key.shift(Key.tab), Key.shift(Key.tab), Key.shift(Key.tab), Key.shift(Key.tab)) // back to name
  h.type('z')
  assert.match(h.text(), /TOKENSPLUS_API_KEY-x/u)
})

test('a complete form submits the route, protocol cycle and default toggle included', () => {
  const h = harness()
  h.type('tokensplus')
  h.key(Key.tab)
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab) // api
  h.key(Key.space) // cycles openai-responses -> openai-completions
  h.key(Key.tab)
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
  h.key(Key.tab) // apiKeyEnv
  h.key(Key.tab) // model
  h.type('some/model')
  h.key(Key.tab) // context
  h.key(Key.tab) // default row
  h.key(Key.enter) // submit -> rejected
  assert.equal(h.submitted.length, 0, 'an invalid name or URL blocks submission')
  assert.match(h.text(), /bad name/u, 'the first problem is reported')
})

test('Ctrl+T probes the gateway and Enter picks a suggested model', async () => {
  const h = harness({ env: { TOKENSPLUS_API_KEY: 'key' }, models: ['teleai/xing4.1-preview:free', 'other/model'] })
  h.type('tokensplus')
  h.key(Key.tab)
  h.type('https://api.tokenplus.cn/v1')
  h.key(Key.tab, Key.tab, Key.tab) // api, env, model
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
  h.key(Key.tab, Key.tab, Key.tab)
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
  h.key(Key.tab, Key.tab, Key.tab)
  h.key(Key.ctrl('t'))
  await h.wizard.probeDone
  h.key(Key.escape)
  assert.equal(h.cancelled.length, 0, 'first Esc closes the suggestion list')
  h.key(Key.escape)
  assert.equal(h.cancelled.length, 1)
})

test('every row is reachable and the footer advertises the shortcuts', () => {
  const h = harness()
  const labels = ['Name', 'Base URL', 'Protocol', 'API key env', 'Model', 'Context window', 'Default route']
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
