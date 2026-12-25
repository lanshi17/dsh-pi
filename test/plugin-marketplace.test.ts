/**
 * Built-in plugin catalog, host enablement bridge and marketplace rows.
 * @module dsh-pi/test/plugin-marketplace
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  BUILTIN_PLUGINS,
  activeBuiltinPlugins,
  builtinPlugin,
  builtinPluginStates,
  readSharedPlugins,
  sharedPluginStatePath,
  writeSharedPlugins,
} from '../src/app/builtin-plugins.ts'
import type { BuiltinPluginBridge, BuiltinPluginId } from '../src/shared/contracts/bridges.js'
import { resolveConfig } from '../src/shared/config/config.ts'
import { apply } from '../src/app/index.ts'
import { pluginMarketplaceView } from '../src/terminal/chat/marketplace/plugin-marketplace.ts'
import { createFakeContext } from './helpers.ts'

test('built-in plugins are installed in the catalog and enabled by default', () => {
  const config = resolveConfig({})
  const active = activeBuiltinPlugins(config)
  assert.equal(active.size, BUILTIN_PLUGINS.length)
  const states = builtinPluginStates(config, active)
  assert.equal(states.length, BUILTIN_PLUGINS.length)
  assert.ok(states.some(state => state.id === 'orchestration'))
  assert.ok(states.every(state => state.enabled === true && state.active === true))
})

test('a built-in config field can disable a plugin and mark departure from active state', () => {
  const config = resolveConfig({ lsp: false, typesafe: false, ocrProvider: 'off' })
  const active = activeBuiltinPlugins(config)
  assert.equal(active.has('lsp'), false)
  assert.equal(active.has('judge'), false)
  assert.equal(active.has('ocr'), false)
  assert.equal(active.has('browser'), true)
  const states = builtinPluginStates(config, new Set(BUILTIN_PLUGINS.map(plugin => plugin.id)))
  const lsp = states.find(state => state.id === 'lsp')
  assert.equal(lsp?.enabled, false)
  assert.equal(lsp?.active, true)
})

test('response modules use the providerExtensions plugin gate', () => {
  assert.equal(builtinPlugin('provider-extensions')?.configKey, 'providerExtensions')
  assert.equal(resolveConfig({}).providerExtensions, true)
  assert.equal(resolveConfig({ providerExtensions: false }).providerExtensions, false)
})

test('model failover is a built-in plugin gated by modelFailover', () => {
  assert.equal(builtinPlugin('model-failover')?.configKey, 'modelFailover')
  assert.equal(resolveConfig({}).modelFailover, true)
  assert.equal(resolveConfig({ modelFailover: false }).modelFailover, false)
  assert.equal(activeBuiltinPlugins(resolveConfig({ modelFailover: false })).has('model-failover'), false)
})

test('host bridge lists state and persists toggles through settings.mutate', async () => {
  const calls: unknown[] = []
  const fake = createFakeContext({
    settings: {
      async mutate(namespace: string, ops: readonly unknown[]): Promise<void> {
        calls.push([namespace, ops])
      },
    },
  })
  apply(fake.ctx, { browser: false })
  const bridge = fake.bail('dsh-pi/builtin-plugins') as BuiltinPluginBridge | undefined
  assert.ok(bridge)
  const states = bridge.list()
  assert.equal(states.find(state => state.id === 'lsp')?.enabled, true)
  assert.equal(states.find(state => state.id === 'lsp')?.active, true)
  assert.equal(states.find(state => state.id === 'browser')?.enabled, false)
  assert.equal(states.find(state => state.id === 'browser')?.active, false)

  await bridge.setEnabled('browser', true)
  await bridge.setEnabled('judge', false)
  await bridge.setEnabled('judge', true)
  await bridge.setEnabled('ocr', false)
  await bridge.setEnabled('ocr', true)
  await bridge.setEnabled('lsp', false)
  assert.deepEqual(calls, [
    ['dsh-pi', [{ op: 'set', path: ['browser'], value: true }]],
    ['dsh-pi', [{ op: 'set', path: ['typesafe'], value: false }]],
    ['dsh-pi', [{ op: 'set', path: ['typesafe'], value: 'auto' }]],
    ['dsh-pi', [{ op: 'set', path: ['ocrProvider'], value: 'off' }]],
    ['dsh-pi', [{ op: 'set', path: ['ocrProvider'], value: 'auto' }]],
    ['dsh-pi', [{ op: 'set', path: ['lsp'], value: false }]],
  ])
})

test('marketplace rows mark built-in plugins installed and enabled, with restart notes', () => {
  const config = resolveConfig({ browser: false })
  const view = pluginMarketplaceView(
    builtinPluginStates(config, new Set(BUILTIN_PLUGINS.map(plugin => plugin.id))),
    { path: '/profile/package.json', dependencies: [{ name: 'a', version: '1.0.0' }], bundles: ['a'] },
    false,
    true,
  )
  const text = view.rows.map(row => row.text).join('\n')
  assert.match(text, /Built-in plugins · installed · enabled by default/u)
  assert.match(text, /○ Browser tool · installed · disabled · restart to apply/u)
  assert.match(text, /● LSP tool · installed · enabled/u)
  assert.match(text, /a\s+1\.0\.0/u)
  const lspIndex = view.rows.findIndex(row => row.text.includes('LSP tool'))
  assert.equal(view.pluginIds[lspIndex], 'lsp')
  assert.equal(view.rows[lspIndex]?.selectable, true)
  const header = view.rows.findIndex(row => row.text.startsWith('Built-in plugins'))
  assert.equal(view.rows[header]?.selectable, false)
})

test('marketplace rows explain unavailable bridge and keep updates non-selectable', () => {
  const view = pluginMarketplaceView(builtinPluginStates(resolveConfig({}), new Set()), {
    path: '/profile/package.json', dependencies: [], bundles: [],
  }, true, false)
  assert.match(view.rows.map(row => row.text).join('\n'), /当前配置无法读取内置插件状态/u)
  assert.equal(view.rows.filter(row => row.selectable !== false).length, 0)
})

test('launcher-wide plugin state applies explicit enable/disable overrides across profiles', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-builtin-state-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const initial = readSharedPlugins(home)
  assert.equal(initial.enabled.size, 0)
  assert.equal(initial.disabled.size, 0)
  writeSharedPlugins({
    enabled: new Set<BuiltinPluginId>(['provider-extensions', 'not-a-plugin' as BuiltinPluginId]),
    disabled: new Set<BuiltinPluginId>(['lsp', 'ocr']),
  }, home)
  const shared = readSharedPlugins(home)
  assert.deepEqual([...shared.enabled].sort(), ['provider-extensions'])
  assert.deepEqual([...shared.disabled].sort(), ['lsp', 'ocr'])
  const config = resolveConfig({})
  const active = activeBuiltinPlugins(config, shared)
  assert.equal(active.has('provider-extensions'), true)
  assert.equal(active.has('lsp'), false)
  assert.equal(active.has('ocr'), false)
  assert.equal(active.has('orchestration'), true)
  const states = builtinPluginStates(config, active, shared)
  assert.equal(states.find(state => state.id === 'provider-extensions')?.enabled, true)
  assert.equal(states.find(state => state.id === 'lsp')?.enabled, false)
  assert.equal(states.find(state => state.id === 'orchestration')?.enabled, true)
  assert.match(sharedPluginStatePath(home), /builtin-plugins\.json$/u)
})
