/**
 * Unified configuration center tabs, settings persistence handoff, plugin
 * toggle, model selection and fullscreen overlay switching.
 * @module dsh-pi/test/settings-center
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { currentLocale, setLocale } from '../src/terminal/core/i18n.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import type { TuiComponent, TuiOverlayOptions, TuiOverlaySession } from '../src/terminal/extension/types.ts'
import type { PiPanelDeps } from '../src/terminal/components/panels.ts'
import { openSettingsCenter, type SettingsCenterDeps } from '../src/terminal/chat/settings/settings-center.ts'
import { createFakeContext } from './helpers.ts'

interface FakeOverlayEntry {
  readonly options: TuiOverlayOptions
  readonly component: TuiComponent
  readonly session: TuiOverlaySession
  closed: boolean
}

function createOverlayHarness() {
  const entries: FakeOverlayEntry[] = []
  const manager = {
    open(request: {
      create(host: {
        signal: AbortSignal
        viewport: { rows: number; columns: number }
        theme: unknown
        display(value: string): string
        invalidate(): void
        close(): void
      }): TuiComponent
      options?: TuiOverlayOptions
    }, placement: string): TuiOverlaySession {
      const entry = { options: request.options ?? {}, closed: false } as FakeOverlayEntry
      const closed = Promise.withResolvers<void>()
      const close = (): void => {
        if (entry.closed) return
        entry.closed = true
        closed.resolve()
      }
      const host = {
        signal: new AbortController().signal,
        viewport: { rows: 40, columns: 100 },
        theme: {},
        display: (value: string) => value,
        invalidate: () => {},
        close,
      }
      const component = request.create(host)
      const session = {
        get state() { return entry.closed ? 'closed' : 'active' },
        closed: closed.promise.then(() => ({ reason: 'closed' as const })),
        close: () => { close(); return closed.promise.then(() => ({ reason: 'closed' as const })) },
      }
      Object.assign(entry, { component, session })
      void placement
      entries.push(entry)
      return session as TuiOverlaySession
    },
  }
  return {
    manager,
    entries,
    latest: () => [...entries].reverse().find(entry => !entry.closed),
  }
}

function createHarness() {
  setLocale('en')
  const overlays = createOverlayHarness()
  const settingCalls: unknown[] = []
  const notices: string[] = []
  const selectedModels: string[] = []
  const providerOpened: string[] = []
  const hostOpened: string[] = []
  const pluginCalls: unknown[] = []
  let current: { provider: string; model: string } | undefined
  let pluginsEnabled = false
  const bridge = {
    list: () => [{
      id: 'orchestration' as const,
      title: { en: 'Orchestration & swarm', zh: '编排与集群' },
      description: { en: 'Delegation', zh: '委派' },
      enabled: pluginsEnabled,
      active: false,
    }],
    async setEnabled(_id: string, enabled: boolean): Promise<void> {
      pluginCalls.push(enabled)
      pluginsEnabled = enabled
    },
  }
  const llm = {
      listProviders: () => [{ id: 'fake', name: 'Fake Provider' }],
      listModels: async () => [{ provider: 'fake', id: 'fake-model', name: 'Fake Model' }],
      resolveModelInfo: async () => ({ reasoning: undefined }),
      listConfigurableProviders: () => [],
    }
  const fake = createFakeContext({
    llm,
    agentDefaultModel: { currentSelection: () => current },
  })
  Object.assign(fake.ctx, { llm })
  fake.ctx.on('dsh-pi/builtin-plugins', () => bridge)
  const agent = {
    model: { current: () => current },
  } as unknown as Agent
  const deps: PiPanelDeps = {
    ctx: fake.ctx,
    agent,
    overlayManager: overlays.manager as unknown as PiPanelDeps['overlayManager'],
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
  const centerDeps: SettingsCenterDeps = {
    panel: deps,
    readSettingsSnapshot: () => ({
      lang: currentLocale(),
      fullscreen: false,
      mouseTracking: false,
      fullscreenExitTranscript: true,
      showReasoning: true,
      showHardwareCursor: false,
      vim: false,
      promptPrediction: false,
      autoPreview: true,
      notify: 'off',
      activity: 'ohm',
      palette: 'violet',
    }),
    applySetting: (key, patch, label) => {
      settingCalls.push([key, patch, label])
    },
    hostSettings: () => [{
      label: 'TypeSafe',
      value: 'off  ›',
      tone: 'accent' as const,
      open: () => { hostOpened.push('typesafe') },
    }],
    configurableProviderIds: () => new Set(['fake']),
    openProviderPicker: () => { providerOpened.push('picker') },
    openProviderRoute: (name, profile) => { providerOpened.push(profile === undefined ? `key:${name}` : `edit:${name}`) },
    openOcrSettings: () => { providerOpened.push('ocr') },
    openWebSearchSettings: () => { providerOpened.push('search') },
    openDshPluginSearch: () => { hostOpened.push('online') },
    selectModel: async (provider, model) => {
      selectedModels.push(`${provider}/${model}`)
      current = { provider, model }
    },
    notify: message => { notices.push(message) },
    openDataCenter: () => { hostOpened.push('data') },
    openMcp: () => { hostOpened.push('mcp') },
  }
  const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))
  return { centerDeps, overlays, settingCalls, notices, selectedModels, providerOpened, hostOpened, pluginCalls, tick }
}

test('configuration center opens on Settings with tabs and host settings', () => {
  const h = createHarness()
  openSettingsCenter(h.centerDeps)
  const entry = h.overlays.latest()
  assert.ok(entry)
  assert.equal(entry.options.width, '100%')
  assert.equal(entry.options.maxHeight, '100%')
  assert.equal(entry.options.margin, 0)
  const text = entry.component.render(100).join('\n')
  assert.match(text, /Configuration center/u)
  assert.match(text, /\[Settings\] · Providers · Models · Plugins · Advanced/u)
  assert.match(text, /Enter toggles the selected option; next-launch items apply after restart\./u)
  assert.match(text, /Full screen \(alternate buffer\)/u)
  assert.match(text, /Host settings/u)
  assert.match(text, /TypeSafe/u)
})

test('number, Tab and arrow keys switch sections and Enter toggles a setting', async () => {
  const h = createHarness()
  openSettingsCenter(h.centerDeps)
  const component = h.overlays.latest()!.component
  component.handleInput?.('2')
  let text = component.render(100).join('\n')
  assert.match(text, /\[Providers\] · Models/u)
  assert.match(text, /Enter opens the selected provider or adds a new provider route\./u)
  assert.match(text, /Model providers/u)
  assert.match(text, /Add model provider/u)
  assert.match(text, /Fake Provider/u)
  component.handleInput?.('\t')
  text = component.render(100).join('\n')
  assert.match(text, /\[Models\] · Plugins/u)
  component.handleInput?.('\x1b[D')
  text = component.render(100).join('\n')
  assert.match(text, /\[Providers\] · Models/u)
  component.handleInput?.('5')
  text = component.render(100).join('\n')
  assert.match(text, /\[Advanced\]/u)
  assert.match(text, /Data center/u)
  component.handleInput?.('1')
  // First selectable row is the fullscreen terminal preference.
  component.handleInput?.('\r')
  assert.deepEqual(h.settingCalls[0], ['fullscreen', { fullscreen: true }, 'Full screen (alternate buffer)'])
  await h.tick()
  text = component.render(100).join('\n')
  assert.match(text, /Full screen \(alternate buffer\)\s+on  \(next launch\)/u)
  assert.match(text, /✓ Full screen \(alternate buffer\): on · next launch/u)
})

test('configuration center renders as a borderless page filling the viewport', () => {
  const h = createHarness()
  openSettingsCenter(h.centerDeps)
  const component = h.overlays.latest()!.component
  component.handleInput?.('4')
  assert.match(component.render(100).join('\n'), /\[Plugins\]/u)
  const lines = component.render(100)
  assert.equal(lines.length, 40, 'page fills all 40 viewport rows')
  for (const line of lines) {
    assert.equal(visibleWidth(line), 100, 'page fills the full viewport width')
  }
  assert.match(lines[0] ?? '', /Configuration center/u)
  assert.doesNotMatch(lines.join('\n'), /[╭╮╰╯]/u, 'page chrome has no dialog border')
  assert.match(lines.at(-1) ?? '', /Esc close/u)
  for (const line of component.render(48)) {
    assert.ok(visibleWidth(line) <= 48, `narrow page line overflows: ${JSON.stringify(line)}`)
  }
})

test('plugin tab toggles the built-in plugin and refreshes its row', async () => {
  const h = createHarness()
  openSettingsCenter(h.centerDeps, { tab: 'plugins' })
  const component = h.overlays.latest()!.component
  let text = component.render(100).join('\n')
  assert.match(text, /○ Orchestration & swarm · installed · disabled/u)
  // The online search row follows the section heading, before the built-ins.
  component.handleInput?.('\x1b[B')
  component.handleInput?.('\r')
  await h.tick()
  assert.deepEqual(h.pluginCalls, [true])
  text = component.render(100).join('\n')
  assert.match(text, /● Orchestration & swarm · installed · enabled · restart to/u)
  assert.match(text, /✓ Orchestration & swarm: enabled · restart dsh-pi to apply\./u)
})

test('plugin tab exposes the online dsh-plugin search entry', () => {
  const h = createHarness()
  openSettingsCenter(h.centerDeps, { tab: 'plugins' })
  const component = h.overlays.latest()!.component
  assert.match(component.render(100).join('\n'), /Search dsh-plugin online…/u)
  component.handleInput?.('\r')
  assert.equal(h.overlays.entries[0]?.closed, true)
  assert.deepEqual(h.hostOpened, ['online'])
})

test('model tab selects a route inline and reloads the current marker', async () => {
  const h = createHarness()
  openSettingsCenter(h.centerDeps, { tab: 'models' })
  await h.tick()
  const component = h.overlays.latest()!.component
  let text = component.render(100).join('\n')
  assert.match(text, /fake\/fake-model/u)
  component.handleInput?.('\r')
  await h.tick()
  await h.tick()
  assert.deepEqual(h.selectedModels, ['fake/fake-model'])
  assert.match(h.notices[0] ?? '', /Model selected: fake\/fake-model/u)
  text = component.render(100).join('\n')
  assert.match(text, /● fake\/fake-model · Fake Model · default · current/u)
  assert.match(text, /✓ Model selected: fake\/fake-model\./u)
})

test('failed model selection shows an inline error status', async () => {
  const h = createHarness()
  openSettingsCenter({
    ...h.centerDeps,
    selectModel: async () => { throw new Error('provider offline') },
  }, { tab: 'models' })
  await h.tick()
  const component = h.overlays.latest()!.component
  component.handleInput?.('\r')
  await h.tick()
  await h.tick()
  const text = component.render(100).join('\n')
  assert.match(text, /✗ Could not select model: provider offline/u)
  assert.match(h.notices[0] ?? '', /Could not select model: provider offline/u)
})

test('model selection from the center preserves the active route reasoning effort', async () => {
  const h = createHarness()
  const calls: unknown[] = []
  const deps: SettingsCenterDeps = {
    ...h.centerDeps,
    panel: {
      ...h.centerDeps.panel,
      agent: {
        model: { current: () => ({ provider: 'fake', model: 'fake-model', reasoningEffort: 'high' }) },
      } as unknown as Agent,
    },
    selectModel: async (provider, model, effort) => {
      calls.push([provider, model, effort])
    },
  }
  openSettingsCenter(deps, { tab: 'models' })
  await h.tick()
  const component = h.overlays.latest()!.component
  component.handleInput?.('\r')
  await h.tick()
  await h.tick()
  assert.deepEqual(calls[0], ['fake', 'fake-model', 'high'])
})

test('provider and host settings rows delegate to existing panels after closing the center', () => {
  const h = createHarness()
  openSettingsCenter(h.centerDeps, { tab: 'providers' })
  const component = h.overlays.latest()!.component
  // Row 0 is the tab bar, row 1 the section, row 2 the Add action.
  component.handleInput?.('\r')
  assert.equal(h.overlays.entries[0]?.closed, true)
  assert.deepEqual(h.providerOpened, ['picker'])

  openSettingsCenter(h.centerDeps)
  const second = h.overlays.latest()!.component
  const text = second.render(100).join('\n')
  assert.match(text, /Host settings/u)
  // The first host row is after the twelve terminal settings and the Host header.
  for (let index = 0; index < 13; index += 1) second.handleInput?.('\x1b[B')
  second.handleInput?.('\r')
  assert.deepEqual(h.hostOpened, ['typesafe'])
})
