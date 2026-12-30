/**
 * Provider onboarding flow: the key prompt stays key-only and a separate
 * default-model picker chooses the new-session route after the key saves.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ProvidersBridge } from '../src/shared/contracts/bridges.js'
import { createProviderCommands } from '../src/terminal/chat/commands/provider-command.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import type { TuiOverlayManager } from '../src/terminal/extension/overlay-manager.ts'
import type { PiPanelDeps } from '../src/terminal/components/panels.ts'
import { createFakeContext } from './helpers.ts'

interface FakeOverlay {
  component: {
    render(width: number): string[]
    handleInput?(data: string): void
  }
  closed: boolean
}

type DiscoverModels = (
  namespace: string,
  request: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<{ id: string; name?: string; contextWindow?: number; maxTokens?: number; inputModalities?: readonly ('text' | 'image')[] }[]>

function createHarness(options: {
  readonly directory?: readonly { readonly provider: string; readonly displayName: string; readonly declared?: boolean; readonly settingsNs: string; readonly settingsPath: readonly string[] }[]
  readonly discoverModels?: DiscoverModels
} = {}) {
  setLocale('en')
  const overlays: FakeOverlay[] = []
  const notices: string[] = []
  const selectedRoutes: string[] = []
  const storedValues = new Map<string, string>()
  const profiles = new Map<string, Record<string, unknown>>()
  const slots = new Map<string, { index: number; ref: string; source: string; preview?: string }[]>()
  const addedKeys: { baseRef: string; rawKey: string }[] = []
  const setKeys: { baseRef: string; index: number; rawKey: string }[] = []
  const removedKeys: { baseRef: string; index: number }[] = []
  let pendingKey: string | undefined
  const store: Record<string, unknown> = {}

  const settings = {
    async mutate(_namespace: string, ops: readonly ({ op: 'set'; path: string[]; value: unknown } | { op: 'unset'; path: string[] })[]) {
      for (const op of ops) {
        if (op.op === 'set' && op.path.length === 2 && op.path[0] === 'providers' && op.path[1] !== undefined) {
          store[op.path[1]] = op.value
        }
      }
    },
  }
  const credentials = {
    async set(ref: string, value: string) {
      storedValues.set(ref, value)
    },
  }
  const bridge: ProvidersBridge = {
    maxProviderKeys: 3,
    readProfiles: () => profiles,
    readDeclaredModels: () => new Map(),
    mergeDeclaredModels: () => [],
    resolveRouteKey: async () => pendingKey,
    refreshModels: async () => [],
    describeKeySlots: async baseRef => slots.get(baseRef) ?? [],
    addKey: async (baseRef, rawKey) => {
      addedKeys.push({ baseRef, rawKey })
      const list = slots.get(baseRef) ?? []
      const slot = { index: list.length + 1, ref: list.length === 0 ? baseRef : `${baseRef}_${list.length + 1}`, source: 'file' }
      list.push(slot)
      slots.set(baseRef, list)
      pendingKey = rawKey
      return slot
    },
    setKey: async (baseRef, index, rawKey) => {
      setKeys.push({ baseRef, index, rawKey })
      const list = slots.get(baseRef) ?? []
      const slot = list.find(candidate => candidate.index === index)
      if (slot !== undefined) slot.source = 'file'
      pendingKey = rawKey
    },
    removeKey: async (baseRef, index) => {
      removedKeys.push({ baseRef, index })
      const list = slots.get(baseRef) ?? []
      slots.set(baseRef, list.filter(slot => slot.index !== index))
    },
    readAuxiliary: () => undefined,
    setAuxiliary: async () => {},
  }
  const llm = {
    listConfigurableProviders: () => options.directory ?? [{
      provider: 'openai',
      displayName: 'OpenAI',
      declared: false,
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'openai'],
    }],
    listProviders: () => [],
    discoverModels: options.discoverModels ?? (async () => [
      { id: 'gpt-6', name: 'GPT 6' },
      { id: 'gpt-5.5', name: 'GPT 5.5', contextWindow: 200_000 },
    ]),
  }
  const fake = createFakeContext({ settings, credentials })
  Object.assign(fake.ctx, { llm })
  const overlayManager = {
    open(request: {
      create(host: { signal: AbortSignal; viewport: { rows: number; columns: number }; display(value: string): string; invalidate(): void; close(): void }): FakeOverlay['component']
    }) {
      const entry: FakeOverlay = { component: null as unknown as FakeOverlay['component'], closed: false }
      const host = {
        signal: new AbortController().signal,
        viewport: { rows: 40, columns: 100 },
        display: (value: string) => value,
        invalidate: () => {},
        close: () => { entry.closed = true },
      }
      entry.component = request.create(host)
      overlays.push(entry)
      return { close: () => { entry.closed = true } }
    },
  }
  const commands = createProviderCommands({
    ctx: fake.ctx,
    agent: {} as Agent,
    palette: createPalette(false),
    overlayManager: overlayManager as unknown as TuiOverlayManager,
    piPanelDeps: {} as PiPanelDeps,
    providers: bridge,
    openConfirm: () => {},
    appendNotice: (text) => { notices.push(text) },
    requestRender: () => {},
    selectRoute: async (provider, model) => { selectedRoutes.push(`${provider}/${model}`) },
  })
  const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 10))
  const active = (marker: string): FakeOverlay => {
    const found = [...overlays].reverse().find(overlay => !overlay.closed && overlay.component.render(80).join('\n').includes(marker))
    assert.ok(found, `expected an active overlay containing ${marker}`)
    return found
  }
  const type = (overlay: FakeOverlay, text: string): void => {
    for (const char of text) overlay.component.handleInput?.(char)
  }
  return { commands, overlays, notices, selectedRoutes, storedValues, store, slots, profiles, addedKeys, setKeys, removedKeys, tick, active, type }
}

async function startKeyEntry(h: ReturnType<typeof createHarness>): Promise<void> {
  h.commands.openProviderKeyPrompt(h.commands.presetForRoute('openai', {}))
  await h.tick()
  const prompt = h.active('Add provider · OpenAI')
  const frame = prompt.component.render(80).join('\n')
  assert.match(frame, /API key:/u)
  assert.doesNotMatch(frame, /api\.openai\.com|openai-responses|gpt-5\.5|Default model/u)
  h.type(prompt, 'sk-openai-test')
  prompt.component.handleInput?.('\r')
  await h.tick()
  await h.tick()
}

test('provider onboarding saves the key, then lets the user pick a non-default model as the new-session default', async () => {
  const h = createHarness()
  await startKeyEntry(h)
  assert.equal(h.selectedRoutes.length, 0, 'saving the key must not silently pick a default model')
  assert.ok(h.storedValues.has('OPENAI_API_KEY'))
  assert.deepEqual(h.store['openai'], { apiKeyEnv: 'OPENAI_API_KEY' })

  const picker = h.active('Choose default model · OpenAI')
  const frame = picker.component.render(80).join('\n')
  assert.match(frame, /gpt-6/u)
  assert.match(frame, /GPT 5\.5 · 200k/u)
  assert.doesNotMatch(frame, /api\.openai\.com|openai-responses/u)
  picker.component.handleInput?.('\x1b[A')
  picker.component.handleInput?.('\r')
  await h.tick()

  assert.deepEqual(h.selectedRoutes, ['openai/gpt-6'])
  assert.ok(h.notices.includes('Provider "openai" saved and set as the default (openai/gpt-6).'))
  assert.equal(picker.closed, true)
})

test('skipping the default-model picker keeps the saved route and leaves the default unchanged', async () => {
  const h = createHarness()
  await startKeyEntry(h)
  const picker = h.active('Choose default model · OpenAI')
  picker.component.handleInput?.('\x1b')
  await h.tick()

  assert.deepEqual(h.selectedRoutes, [])
  assert.deepEqual(h.store['openai'], { apiKeyEnv: 'OPENAI_API_KEY' })
  assert.ok(h.notices.includes('Provider "openai" saved; the next request can use it.'))
  assert.equal(picker.closed, true)
})

test('a packaged preset missing from the installed catalog saves an explicit route and its model list', async () => {
  const h = createHarness({
    discoverModels: async () => [
      { id: 'claude-sonnet-5', name: 'Claude Sonnet 5' },
      { id: 'claude-opus-5', name: 'Claude Opus 5' },
    ],
  })
  h.commands.openProviderKeyPrompt(h.commands.presetForRoute('commandcode', {}))
  await h.tick()
  const prompt = h.active('Add provider · Command Code')
  h.type(prompt, 'sk-commandcode-test')
  prompt.component.handleInput?.('\r')
  await h.tick()
  await h.tick()
  assert.deepEqual(h.store['commandcode'], {
    apiKeyEnv: 'COMMAND_CODE_API_KEY',
    api: 'openai-responses',
    baseURL: 'https://api.commandcode.ai/provider/v1',
    models: [{ id: 'claude-sonnet-5' }],
  })
  const picker = h.active('Choose default model · Command Code')
  assert.match(picker.component.render(80).join('\n'), /claude-sonnet-5/u)
  picker.component.handleInput?.('\r')
  await h.tick()
  assert.deepEqual(h.selectedRoutes, ['commandcode/claude-sonnet-5'])
  assert.ok(h.notices.includes('Provider "commandcode" saved and set as the default (commandcode/claude-sonnet-5).'))
})

test('discovered input modalities and output caps are saved on the route model', async () => {
  const h = createHarness({
    discoverModels: async () => [{
      id: 'claude-sonnet-5',
      name: 'Claude Sonnet 5',
      contextWindow: 200_000,
      maxTokens: 8192,
      inputModalities: ['text', 'image'],
    }],
  })
  h.commands.openProviderKeyPrompt(h.commands.presetForRoute('commandcode', {}))
  await h.tick()
  const prompt = h.active('Add provider · Command Code')
  h.type(prompt, 'sk-commandcode-test')
  prompt.component.handleInput?.('\r')
  await h.tick()
  await h.tick()
  assert.deepEqual(h.store['commandcode'], {
    apiKeyEnv: 'COMMAND_CODE_API_KEY',
    api: 'openai-responses',
    baseURL: 'https://api.commandcode.ai/provider/v1',
    models: [{
      id: 'claude-sonnet-5',
      contextWindow: 200_000,
      maxTokens: 8192,
      input: ['text', 'image'],
    }],
  })
})

test('pressing Enter during the connectivity check skips discovery and saves the preset default', async () => {
  let aborted = false
  const h = createHarness({
    discoverModels: (_namespace, _request, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => {
        aborted = true
        reject(new Error('aborted'))
      }, { once: true })
    }),
  })
  h.commands.openProviderKeyPrompt(h.commands.presetForRoute('commandcode', {}))
  await h.tick()
  const prompt = h.active('Add provider · Command Code')
  h.type(prompt, 'sk-commandcode-test')
  prompt.component.handleInput?.('\r')
  await h.tick()
  assert.match(prompt.component.render(80).join('\n'), /Checking connectivity… Press Enter to skip/u)
  prompt.component.handleInput?.('\r')
  await h.tick()
  await h.tick()
  await h.tick()
  assert.equal(aborted, true)
  assert.deepEqual(h.store['commandcode'], {
    apiKeyEnv: 'COMMAND_CODE_API_KEY',
    api: 'openai-responses',
    baseURL: 'https://api.commandcode.ai/provider/v1',
    models: [{ id: 'claude-sonnet-5' }],
  })
  assert.deepEqual(h.selectedRoutes, ['commandcode/claude-sonnet-5'])
  assert.ok(h.notices.includes('Provider "commandcode" saved and set as the default (commandcode/claude-sonnet-5).'))
  assert.equal(prompt.closed, true)
})

test('editing a configured provider replaces the selected key slot instead of adding a new one', async () => {
  const h = createHarness()
  const profile = { apiKeyEnv: 'OPENAI_API_KEY' }
  h.profiles.set('openai', profile)
  h.slots.set('OPENAI_API_KEY', [{ index: 1, ref: 'OPENAI_API_KEY', source: 'file' }])
  h.commands.editProvider('openai', profile)
  await h.tick()
  const prompt = h.active('Edit provider "openai"')
  const frame = prompt.component.render(80).join('\n')
  assert.match(frame, /Replace API key #1:/u)
  assert.match(frame, /#1 OPENAI_API_KEY · file/u)
  h.type(prompt, 'sk-replacement-key')
  prompt.component.handleInput?.('\r')
  await h.tick()
  await h.tick()
  assert.deepEqual(h.setKeys, [{ baseRef: 'OPENAI_API_KEY', index: 1, rawKey: 'sk-replacement-key' }])
  assert.deepEqual(h.addedKeys, [])
  assert.equal(prompt.closed, true)
  assert.ok(h.notices.includes('Provider "openai" saved; the next request can use it.'))
})

test('editing a configured provider can still add another key slot with the arrow keys', async () => {
  const h = createHarness()
  const profile = { apiKeyEnv: 'OPENAI_API_KEY' }
  h.profiles.set('openai', profile)
  h.slots.set('OPENAI_API_KEY', [{ index: 1, ref: 'OPENAI_API_KEY', source: 'file' }])
  h.commands.editProvider('openai', profile)
  await h.tick()
  const prompt = h.active('Edit provider "openai"')
  prompt.component.handleInput?.('\x1b[B')
  assert.match(prompt.component.render(80).join('\n'), /API key #2:/u)
  h.type(prompt, 'sk-second-key')
  prompt.component.handleInput?.('\r')
  await h.tick()
  await h.tick()
  assert.deepEqual(h.addedKeys, [{ baseRef: 'OPENAI_API_KEY', rawKey: 'sk-second-key' }])
  assert.deepEqual(h.setKeys, [])
  assert.equal(prompt.closed, true)
})

test('editing a configured provider removes the selected key slot after Delete then Enter', async () => {
  const h = createHarness()
  const profile = { apiKeyEnv: 'OPENAI_API_KEY' }
  h.profiles.set('openai', profile)
  h.slots.set('OPENAI_API_KEY', [
    { index: 1, ref: 'OPENAI_API_KEY', source: 'file', preview: 'sk-t••••••••' },
    { index: 2, ref: 'OPENAI_API_KEY_2', source: 'file', preview: 'sk-s••••••••' },
  ])
  h.commands.editProvider('openai', profile)
  await h.tick()
  const prompt = h.active('Edit provider "openai"')
  prompt.component.handleInput?.('\x1b[3~')
  assert.match(prompt.component.render(80).join('\n'), /Press Enter to confirm deleting API key #1 \(OPENAI_API_KEY ·\s+sk-t••••••••\)/u)
  prompt.component.handleInput?.('\r')
  await h.tick()
  await h.tick()
  assert.deepEqual(h.removedKeys, [{ baseRef: 'OPENAI_API_KEY', index: 1 }])
  assert.deepEqual(h.addedKeys, [])
  assert.deepEqual(h.setKeys, [])
  assert.equal(prompt.closed, true)
  assert.ok(h.notices.some(notice => notice.includes('API key #1 (OPENAI_API_KEY) removed')))
})
