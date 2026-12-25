/**
 * Direct behavioral tests for extracted `/wt` and `/security` command controllers.
 * @module dsh-pi/test/terminal-commands
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { PanelRow } from '../src/shared/contracts/contracts.js'
import type { SecurityBridge } from '../src/shared/contracts/bridges.js'
import { executeSecurityCommand } from '../src/terminal/chat/commands/security-command.ts'
import { executeWorktreeCommand } from '../src/terminal/chat/commands/worktree-command.ts'
import { registerTerminalBridges } from '../src/app/terminal-bridges.ts'
import { createFakeContext } from './helpers.ts'

test('executeWorktreeCommand handles add/switch/remove validation and unknown subcommands', async () => {
  const notices: string[] = []
  const switched: string[] = []
  const confirmed: string[] = []
  const porcelain = 'worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /repo-wt\nHEAD def\nbranch refs/heads/feat\n'
  const gitRunner = async (args: readonly string[]) => {
    if (args[0] === 'worktree' && args[1] === 'list') return { stdout: porcelain, stderr: '', code: 0 }
    return { stdout: '/repo\n', stderr: '', code: 0 }
  }
  const deps = {
    cwd: '/repo',
    agentStatus: 'idle',
    gitRunner,
    switchTo: async (path: string) => { switched.push(path) },
    openPanel: () => {},
    openConfirm: (_title: string, detail: string) => { confirmed.push(detail) },
    appendNotice: (text: string) => { notices.push(text) },
  }

  assert.equal((await executeWorktreeCommand('add feat', { ...deps, agentStatus: 'running' })).kind, 'error')
  assert.equal((await executeWorktreeCommand('add bad..branch', deps)).kind, 'error')
  assert.equal((await executeWorktreeCommand('switch feat', deps)).kind, 'success')
  assert.deepEqual(switched, ['/repo-wt'])
  assert.equal((await executeWorktreeCommand('remove main', deps)).kind, 'error')
  assert.equal((await executeWorktreeCommand('remove feat', deps)).kind, 'success')
  assert.deepEqual(confirmed, ['/repo-wt'])
  const unknown = await executeWorktreeCommand('switc', deps)
  assert.equal(unknown.kind, 'error')
  assert.match(unknown.text ?? '', /Did you mean "switch"/u)
})

test('executeSecurityCommand reports disabled state, runs plan/scan/show, and suggests typos', async (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-sec-cmd-'))
  const home = join(dir, 'dsh-home')
  const cwd = join(dir, 'workspace')
  mkdirSync(home, { recursive: true })
  mkdirSync(cwd, { recursive: true })
  const prev = process.env['DSH_HOME']
  process.env['DSH_HOME'] = home
  t.after(() => {
    if (prev === undefined) delete process.env['DSH_HOME']
    else process.env['DSH_HOME'] = prev
    rmSync(dir, { recursive: true, force: true })
  })

  const panels: { title: string, rows: readonly PanelRow[] }[] = []
  const notices: string[] = []
  const fake = createFakeContext()
  registerTerminalBridges(fake.ctx)
  const bridge = fake.bail('dsh-pi/security') as SecurityBridge | undefined
  assert.ok(bridge)
  const deps = {
    cwd,
    bridge,
    isEnabled: () => true,
    readConfig: () => ({ scanners: { demo: { command: 'demo', args: [], format: 'semgrep' as const } } }),
    runner: async () => ({ code: 0, stdout: JSON.stringify({ results: [] }), stderr: '' }),
    openScanPanel: (title: string, rows: readonly PanelRow[]) => { panels.push({ title, rows }) },
    openScanListPanel: () => {},
    appendNotice: (text: string) => { notices.push(text) },
  }

  assert.equal((await executeSecurityCommand('plan', { ...deps, isEnabled: () => false })).kind, 'success')
  assert.equal((await executeSecurityCommand('scan nope', deps)).kind, 'error')
  assert.equal((await executeSecurityCommand('scan demo', deps)).kind, 'success')
  assert.equal(panels.length, 1)
  assert.equal((await executeSecurityCommand('show', deps)).kind, 'success')
  assert.equal(panels.length, 2)
  const typo = await executeSecurityCommand('scna', deps)
  assert.equal(typo.kind, 'error')
  assert.match(typo.text ?? '', /Did you mean "scan"/u)
})
