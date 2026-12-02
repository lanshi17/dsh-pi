/**
 * Host status rows: providers, MCP servers, Loader plugins, presets and the
 * terminal-setup guidance.
 * @module dsh-pi/test/host-views
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  credentialRows,
  directoryLines,
  mcpRows,
  pluginRows,
  presetRows,
  providerRows,
  terminalSetupLines,
  workspaceRows,
} from '../src/terminal/chat/host-views.ts'

test('providers mark the active route', () => {
  const rows = providerRows([
    { id: 'opencode-go', name: 'OpenCode Go' },
    { id: 'deepseek', name: 'DeepSeek' },
  ], 'deepseek')
  assert.equal(rows[0]?.text, '  opencode-go · OpenCode Go')
  assert.equal(rows[1]?.text, '● deepseek · DeepSeek')
  assert.equal(rows[1]?.tone, 'accent')
})

test('mcp rows carry state and failure detail', () => {
  const rows = mcpRows([
    { name: 'fs', configured: true, status: { state: 'connected' } },
    { name: 'old', configured: false, status: { state: 'failed', lastError: 'ENOENT' } },
  ])
  assert.match(rows[0]?.text ?? '', /^fs · connected$/u)
  assert.equal(rows[1]?.tone, 'error')
  assert.match(rows[1]?.text ?? '', /old · failed · ENOENT · retained \(removed\)/u)
})

test('plugin rows show enablement, phase and diagnostics', () => {
  const rows = pluginRows([
    { moduleName: 'a-plugin', enabled: true, fiberPhase: 'active' },
    { moduleName: 'b-plugin', enabled: false, diagnostic: 'boom' },
  ])
  assert.equal(rows[0]?.text, 'on  a-plugin · active')
  assert.equal(rows[1]?.tone, 'error')
  assert.match(rows[1]?.text ?? '', /^off b-plugin · boom$/u)
})

test('preset rows mark the current preset and broken declarations', () => {
  const rows = presetRows([
    { id: 'default', name: 'Default', description: 'house style' },
    { id: 'triage', broken: 'missing skill' },
  ], 'default')
  assert.match(rows[0]?.text ?? '', /^● Default · house style$/u)
  assert.equal(rows[1]?.tone, 'error')
  assert.match(rows[1]?.text ?? '', /broken: missing skill/u)
})

test('terminal setup lists the capabilities the front door expects', () => {
  const lines = terminalSetupLines()
  assert.ok(lines.length >= 4)
  assert.ok(lines.some(line => line.includes('truecolor')))
  assert.ok(lines.some(line => line.includes('OSC 52')))
})

test('credential rows show addresses and kinds only', () => {
  const rows = credentialRows([
    { key: 'deepseek-account-platform/default', kind: 'grant' },
    { key: 'llm/opencode-go', kind: 'api-key' },
  ])
  assert.deepEqual(rows.map(row => row.text), [
    'deepseek-account-platform/default · grant',
    'llm/opencode-go · api-key',
  ])
  assert.ok(rows.every(row => row.tone === 'dim'))
})

test('workspace rows put the current workspace first, then by count', () => {
  const rows = workspaceRows([
    { cwd: '/b', count: 4 },
    { cwd: '/a', count: 1 },
    { cwd: '/c', count: 2 },
  ], '/a')
  assert.deepEqual(rows.map(row => row.text), [
    '● /a · 1 session',
    '  /b · 4 sessions',
    '  /c · 2 sessions',
  ])
  assert.equal(rows[0]?.tone, 'accent')
})

test('directoryLines names the workspace and sandbox roots', () => {
  assert.deepEqual(directoryLines('/work'), [
    'Workspace  /work',
    'Sandbox    no sandbox policy is mounted in this profile',
  ])
  assert.deepEqual(directoryLines('/work', { mode: 'workspace-write', root: '/work', extras: ['/tmp/x'] }), [
    'Workspace  /work',
    'Mode       workspace-write',
    'Extra      /tmp/x',
  ])
  assert.deepEqual(directoryLines('/work', { mode: 'read-only', root: '/srv', extras: [] }), [
    'Workspace  /work',
    'Mode       read-only',
    'Root       /srv',
    'Extra      none',
  ])
})
