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
  type BuiltinPluginBridge,
  type BuiltinPluginId,
} from '../src/builtin-plugins.ts'
import { resolveConfig } from '../src/config.ts'
import { apply } from '../src/index.ts'
import { pluginMarketplaceView } from '../src/terminal/chat/plugin-marketplace.ts'
import { createFakeContext } from './helpers.ts'

test('built-in plugins are installed in the catalog but disabled by default', () => {
  const config = resolveConfig({})
  const active = activeBuiltinPlugins(config)
  assert.equal(active.size, 0)
  const states = builtinPluginStates(config, active)
  assert.equal(states.length, BUILTIN_PLUGINS.length)
  assert.ok(states.some(state => state.id === 'orchestration'))
  assert.ok(states.every(state => state.enabled === false && state.active === false))
})

test('a built-in config field enables the plugin and marks departure from active state', () => {
  const config = resolveConfig({ lsp: true, orchestration: true, typesafe: 'auto' })
  const active = activeBuiltinPlugins(config)
  assert.deepEqual([...active].sort(), ['judge', 'lsp', 'orchestration'])
  const states = builtinPluginStates(config, new Set())
  const lsp = states.find(state => state.id === 'lsp')
  assert.equal(lsp?.enabled, true)
  assert.equal(lsp?.active, false)
})

test('response modules use the providerExtensions plugin gate', () => {
  assert.equal(builtinPlugin('provider-extensions')?.configKey, 'providerExtensions')
  assert.equal(resolveConfig({}).providerExtensions, false)
  assert.equal(resolveConfig({ providerExtensions: true }).providerExtensions, true)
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
  apply(fake.ctx, { lsp: true })
  const bridge = fake.bail('dsh-pi/builtin-plugins') as BuiltinPluginBridge | undefined
  assert.ok(bridge)
  const states = bridge.list()
  assert.equal(states.find(state => state.id === 'lsp')?.enabled, true)
  assert.equal(states.find(state => state.id === 'lsp')?.active, true)
  assert.equal(states.find(state => state.id === 'browser')?.enabled, false)

  await bridge.setEnabled('browser', true)
  await bridge.setEnabled('judge', true)
  await bridge.setEnabled('judge', false)
  await bridge.setEnabled('ocr', true)
  await bridge.setEnabled('ocr', false)
  await bridge.setEnabled('lsp', false)
  assert.deepEqual(calls, [
    ['dsh-pi', [{ op: 'set', path: ['browser'], value: true }]],
    ['dsh-pi', [{ op: 'set', path: ['typesafe'], value: 'auto' }]],
    ['dsh-pi', [{ op: 'set', path: ['typesafe'], value: false }]],
    ['dsh-pi', [{ op: 'set', path: ['ocrProvider'], value: 'auto' }]],
    ['dsh-pi', [{ op: 'set', path: ['ocrProvider'], value: 'off' }]],
    ['dsh-pi', [{ op: 'set', path: ['lsp'], value: false }]],
  ])
})

test('marketplace rows mark built-in plugins installed and disabled, with restart notes', () => {
  const config = resolveConfig({ lsp: true })
  const view = pluginMarketplaceView(
    builtinPluginStates(config, new Set()),
    { path: '/profile/package.json', dependencies: [{ name: 'a', version: '1.0.0' }], bundles: ['a'] },
    false,
    true,
  )
  const text = view.rows.map(row => row.text).join('\n')
  assert.match(text, /Built-in plugins · installed · disabled by default/u)
  assert.match(text, /● LSP tool · installed · enabled · restart to apply/u)
  assert.match(text, /○ Browser tool · installed · disabled/u)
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

test('launcher-wide plugin state enables the same built-in across profiles', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-builtin-state-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  assert.deepEqual([...readSharedPlugins(home)], [])
  writeSharedPlugins(new Set<BuiltinPluginId>(['provider-extensions', 'ocr', 'not-a-plugin' as BuiltinPluginId]), home)
  assert.deepEqual([...readSharedPlugins(home)].sort(), ['ocr', 'provider-extensions'])
  const config = resolveConfig({})
  const active = activeBuiltinPlugins(config, readSharedPlugins(home))
  assert.deepEqual([...active].sort(), ['ocr', 'provider-extensions'])
  const states = builtinPluginStates(config, active, readSharedPlugins(home))
  assert.equal(states.find(state => state.id === 'provider-extensions')?.enabled, true)
  assert.equal(states.find(state => state.id === 'lsp')?.enabled, false)
  assert.match(sharedPluginStatePath(home), /builtin-plugins\.json$/u)
})
