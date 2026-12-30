/**
 * Model catalogs: the declared-model fallback that keeps a configured
 * provider visible when its adapter advertises nothing.
 * @module dsh-pi/test/model-catalog
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { LlmDiscoveredModel, LlmModelInfo } from '@deepseek-ai/dsh-llm'
import {
  mergeDeclaredModels,
  readDeclaredProviderModels,
  refreshProviderModels,
} from '../src/providers/models/model-catalog.ts'
import { readModelChoices } from '../src/terminal/components/dialogs/dialogs.ts'
import { registerTerminalBridges } from '../src/app/terminal-bridges.ts'
import { createFakeContext } from './helpers.js'

interface FakeOptions {
  readonly providers?: readonly { readonly id: string }[]
  readonly models?: Record<string, readonly LlmModelInfo[]>
  readonly modelsError?: Error
  readonly directory?: readonly { readonly provider: string; readonly displayName?: string; readonly settingsNs: string; readonly settingsPath: readonly string[] }[]
  readonly settings?: unknown
  readonly settingsThrows?: boolean
  readonly noSettings?: boolean
  readonly mutateCalls?: unknown[][]
  readonly discoverModels?: () => Promise<readonly LlmDiscoveredModel[]>
}

/** One context exposing just what the catalog readers touch. */
function fakeContext(options: FakeOptions = {}): Context {
  const llm = {
    listProviders: () => [...options.providers ?? [{ id: 'fake' }]],
    listConfigurableProviders: () => [...options.directory ?? []],
    listModels: async (provider: string) => {
      if (options.modelsError !== undefined) throw options.modelsError
      return [...options.models?.[provider] ?? []]
    },
    resolveModelInfo: async (provider: string, model: string) => {
      if (options.modelsError !== undefined) throw options.modelsError
      return { provider, id: model, name: model }
    },
    discoverModels: async () => options.discoverModels === undefined ? [] : [...await options.discoverModels()],
  }
  const settings = {
    describe: () => {
      if (options.settingsThrows === true) throw new Error('settings unavailable')
      return [{ ns: 'llm-pi-ai', value: options.settings, autoGenerate: false, schema: {}, revision: 1, applies: 'live' }]
    },
    async mutate(namespace: string, ops: readonly unknown[]): Promise<void> {
      options.mutateCalls?.push([namespace, ops])
    },
  }
  const services: Record<string, unknown> = { llm }
  if (options.noSettings !== true) services['settings'] = settings
  const fake = createFakeContext(services)
  Object.assign(fake.ctx, { llm })
  registerTerminalBridges(fake.ctx)
  return fake.ctx
}

const fakeDirectory = [{
  provider: 'fake',
  settingsNs: 'llm-pi-ai',
  settingsPath: ['providers', 'fake'],
}]

test('declared models come from the stored provider profile', () => {
  const ctx = fakeContext({
    settings: {
      providers: {
        fake: {
          apiKeyEnv: 'MISSING_KEY',
          models: [
            { id: 'fake-large', name: 'Fake Large', contextWindow: 65536 },
            { id: 'fake-small' },
            { id: 'fake-large', name: 'Duplicate ignored' },
            { id: '' },
            { name: 'no id' },
          ],
        },
        other: { models: [{ id: 'other-model' }] },
      },
    },
    directory: fakeDirectory,
  })
  const declared = readDeclaredProviderModels(ctx)
  assert.deepEqual(declared.get('fake'), [
    { id: 'fake-large', name: 'Fake Large', contextWindow: 65536 },
    { id: 'fake-small' },
  ])
  assert.equal(declared.get('other'), undefined, 'a provider the adapter never registered is not invented')
})

test('a missing or unreadable settings surface degrades to no declarations', () => {
  assert.equal(readDeclaredProviderModels(fakeContext({ noSettings: true })).size, 0)
  assert.equal(readDeclaredProviderModels(fakeContext({ settingsThrows: true, directory: fakeDirectory })).size, 0)
  assert.equal(readDeclaredProviderModels(fakeContext({ settings: undefined, directory: fakeDirectory })).size, 0)
})

test('declared models fill the gaps without shadowing live entries', () => {
  const live: LlmModelInfo[] = [
    { provider: 'fake', id: 'fake-model', name: 'Fake Model', description: 'live' },
  ]
  assert.deepEqual(
    mergeDeclaredModels('fake', live, [{ id: 'fake-model', name: 'Profile Name' }, { id: 'extra-model' }]),
    [
      { provider: 'fake', id: 'fake-model', name: 'Fake Model', description: 'live' },
      { provider: 'fake', id: 'extra-model', name: 'extra-model' },
    ],
  )
  assert.deepEqual(mergeDeclaredModels('fake', live, undefined), live)
  assert.deepEqual(mergeDeclaredModels('fake', [], [{ id: 'only', name: 'Only' }]), [
    { provider: 'fake', id: 'only', name: 'Only' },
  ])
})

test('declared model metadata keeps input modalities and output caps', () => {
  const ctx = fakeContext({
    settings: {
      providers: {
        fake: {
          models: [
            { id: 'vision', input: ['image', 'text'], maxTokens: 4096 },
            { id: 'unknown-input', input: ['audio'] },
          ],
        },
      },
    },
    directory: fakeDirectory,
  })
  const declared = readDeclaredProviderModels(ctx)
  assert.deepEqual(declared.get('fake'), [
    { id: 'vision', maxTokens: 4096, inputModalities: ['text', 'image'] },
    { id: 'unknown-input' },
  ])
  assert.deepEqual(mergeDeclaredModels('fake', [], declared.get('fake')), [
    { provider: 'fake', id: 'vision', name: 'vision', inputModalities: ['text', 'image'] },
    { provider: 'fake', id: 'unknown-input', name: 'unknown-input' },
  ])
})

test('route refresh persists discovered input modalities and output caps', async t => {
  const previous = process.env['FAKE_ROUTE_KEY']
  process.env['FAKE_ROUTE_KEY'] = 'test-key'
  t.after(() => {
    if (previous === undefined) delete process.env['FAKE_ROUTE_KEY']
    else process.env['FAKE_ROUTE_KEY'] = previous
  })
  const mutateCalls: unknown[][] = []
  const ctx = fakeContext({
    providers: [{ id: 'fake' }],
    directory: [{
      provider: 'fake',
      displayName: 'Fake',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'fake'],
    }],
    settings: {
      providers: {
        fake: {
          baseURL: 'https://gw.example/v1',
          api: 'openai-completions',
          apiKeyEnv: 'FAKE_ROUTE_KEY',
          models: [{ id: 'existing' }],
        },
      },
    },
    mutateCalls,
    discoverModels: async () => [
      { id: 'vision', name: 'Vision', contextWindow: 200000, maxTokens: 8192, inputModalities: ['text', 'image'] },
      { id: 'existing' },
    ],
  })
  assert.deepEqual(await refreshProviderModels(ctx), [])
  assert.deepEqual(mutateCalls, [[
    'llm-pi-ai',
    [{
      op: 'set',
      path: ['providers', 'fake', 'models'],
      value: [
        { id: 'existing' },
        { id: 'vision', name: 'Vision', contextWindow: 200000, maxTokens: 8192, input: ['text', 'image'] },
      ],
    }],
  ]])
})

test('the /model picker lists declared models from a provider that advertises none', async () => {
  const ctx = fakeContext({
    providers: [{ id: 'fake' }],
    models: { fake: [] },
    directory: fakeDirectory,
    settings: {
      providers: {
        fake: { apiKeyEnv: 'MISSING_KEY', models: [{ id: 'declared-a', name: 'Declared A' }, { id: 'declared-b' }] },
      },
    },
  })
  const choices = await readModelChoices(ctx, undefined)
  assert.deepEqual(choices.map(choice => `${choice.provider}/${choice.model}`), [
    'fake/declared-a',
    'fake/declared-b',
  ])
  assert.equal(choices[0]?.modelName, 'Declared A')
})

test('a rejected catalog and rejected metadata still leave the declared routes selectable', async () => {
  const ctx = fakeContext({
    providers: [{ id: 'fake' }],
    modelsError: new Error('INVALID_CATALOG'),
    directory: fakeDirectory,
    settings: { providers: { fake: { models: [{ id: 'declared-a' }] } } },
  })
  const choices = await readModelChoices(ctx, { provider: 'fake', model: 'declared-a' })
  assert.deepEqual(choices.map(choice => choice.model), ['declared-a'])
})

test('the current route is kept even when nothing lists it', async () => {
  const ctx = fakeContext({ providers: [{ id: 'fake' }], models: { fake: [] } })
  const choices = await readModelChoices(ctx, { provider: 'fake', model: 'hand-picked' })
  assert.deepEqual(choices.map(choice => choice.model), ['hand-picked'])
})
