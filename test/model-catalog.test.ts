/**
 * Model catalogs: the declared-model fallback that keeps a configured
 * provider visible when its adapter advertises nothing.
 * @module dsh-pi/test/model-catalog
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { LlmModelInfo } from '@deepseek-ai/dsh-llm'
import { mergeDeclaredModels, readDeclaredProviderModels } from '../src/providers/models/model-catalog.ts'
import { readModelChoices } from '../src/terminal/components/dialogs/dialogs.ts'
import { registerTerminalBridges } from '../src/app/terminal-bridges.ts'
import { createFakeContext } from './helpers.js'

interface FakeOptions {
  readonly providers?: readonly { readonly id: string }[]
  readonly models?: Record<string, readonly LlmModelInfo[]>
  readonly modelsError?: Error
  readonly directory?: readonly { readonly provider: string; readonly settingsNs: string; readonly settingsPath: readonly string[] }[]
  readonly settings?: unknown
  readonly settingsThrows?: boolean
  readonly noSettings?: boolean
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
  }
  const settings = {
    describe: () => {
      if (options.settingsThrows === true) throw new Error('settings unavailable')
      return [{ ns: 'llm-pi-ai', value: options.settings, autoGenerate: false, schema: {}, revision: 1, applies: 'live' }]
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
