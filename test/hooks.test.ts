/**
 * Shell hooks: parsing, payload, execution, trust binding and the pre-tool
 * denial seam.
 * @module dsh-pi/test/hooks
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.ts'
import type { LoggerLike } from '../src/shared/contracts/contracts.ts'
import {
  hooksFilePath,
  hooksStatus,
  hooksStatusText,
  hookPayload,
  isFileTrusted,
  loadHooksFile,
  parseHooksJson,
  registerHooks,
  registerHooksSettings,
  runHookCommand,
  sha256,
  trustFilePath,
  trustHooks,
  untrustHooks,
  userHooksFilePath,
} from '../src/security/hooks.ts'
import { createFakeContext } from './helpers.ts'

function tempDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-hooks-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

function writeHooks(path: string, hooks: Record<string, unknown>): void {
  mkdirSync(join(path, '..', '.dsh-pi'), { recursive: true })
  writeFileSync(path, JSON.stringify({ version: 1, hooks }), 'utf8')
}

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  return predicate()
}

test('parseHooksJson validates events, entries, match and timeouts', () => {
  const parsed = parseHooksJson(JSON.stringify({
    version: 1,
    hooks: {
      'session-start': [{ command: 'echo hi' }],
      'pre-tool': [
        { command: 'check', match: 'bash' },
        { command: 'check2', match: ['edit', 'write'], timeoutMs: 5 },
        { command: 'slow', timeoutMs: 999_999 },
      ],
      'turn-end': [{ command: 'done' }],
      unknown: [{ command: 'ignored' }],
    },
  }))
  assert.deepEqual(parsed.errors, [])
  assert.deepEqual(parsed.hooks['session-start'], [{ command: 'echo hi', timeoutMs: 10_000 }])
  assert.deepEqual(parsed.hooks['pre-tool']?.[0], { command: 'check', match: ['bash'], timeoutMs: 10_000 })
  assert.deepEqual(parsed.hooks['pre-tool']?.[1], { command: 'check2', match: ['edit', 'write'], timeoutMs: 100 })
  assert.equal(parsed.hooks['pre-tool']?.[2]?.timeoutMs, 60_000)
  assert.equal(parsed.hooks['turn-end']?.length, 1)
  assert.equal((parsed.hooks as Record<string, unknown>)['unknown'], undefined)
})

test('hooks settings bridge exposes switches and persists hook event filters', async () => {
  const mutations: unknown[] = []
  const fake = createFakeContext({
    settings: { mutate: async (ns: string, ops: unknown[]) => { mutations.push({ ns, ops }) } },
  })
  registerHooksSettings(fake.ctx, resolveConfig({ hooks: false, hookEvents: ['session-start'] }))
  const bridge = fake.bail('dsh-pi/hooks-settings') as {
    values: { hooks: boolean, hookEvents: readonly string[] }
    save: (patch: Record<string, unknown>) => Promise<void>
  }
  assert.deepEqual(bridge.values, { hooks: false, hookEvents: ['session-start'] })
  await bridge.save({ hooks: true, hookEvents: ['turn-end'] })
  assert.deepEqual(mutations, [{
    ns: 'dsh-pi',
    ops: [
      { op: 'set', path: ['hooks'], value: true },
      { op: 'set', path: ['hookEvents'], value: ['turn-end'] },
    ],
  }])
})

test('parseHooksJson reports malformed files and drops bad entries', () => {
  assert.match(parseHooksJson('{not json').errors[0] ?? '', /not valid JSON/u)
  assert.match(parseHooksJson('{}').errors[0] ?? '', /needs a "hooks" object/u)
  assert.match(parseHooksJson(JSON.stringify({ hooks: { 'pre-tool': 'x' } })).errors[0] ?? '', /must be an array/u)
  const bad = parseHooksJson(JSON.stringify({
    hooks: {
      'pre-tool': [{ command: '' }, { command: 'ok', match: [] }, { command: 'ok2', timeoutMs: -1 }, { command: 'fine' }],
    },
  }))
  assert.ok(bad.errors.length >= 3)
  assert.deepEqual(bad.hooks['pre-tool']?.map(entry => entry.command), ['fine'])
})

test('hookPayload carries event facts and optional tool/result/turn', () => {
  const payload = JSON.parse(hookPayload({
    event: 'pre-tool',
    sessionId: 's1',
    cwd: '/work',
    tool: { name: 'bash', callId: 'c1', arguments: { command: 'ls' } },
    turn: 2,
  })) as Record<string, unknown>
  assert.equal(payload['event'], 'pre-tool')
  assert.equal(payload['sessionId'], 's1')
  assert.equal(payload['cwd'], '/work')
  assert.deepEqual(payload['tool'], { name: 'bash', callId: 'c1', arguments: { command: 'ls' } })
  assert.equal(payload['turn'], 2)
  assert.equal(typeof payload['at'], 'string')
})

test('runHookCommand runs the shell with the payload on stdin', async () => {
  const echoed = await runHookCommand('cat', 'hello payload', process.cwd(), 5_000, {})
  assert.equal(echoed.code, 0)
  assert.equal(echoed.stdout, 'hello payload')
  const denied = await runHookCommand('echo blocked >&2; exit 2', '', process.cwd(), 5_000, {})
  assert.equal(denied.code, 2)
  assert.match(denied.stderr, /blocked/u)
  const timed = await runHookCommand('exec sleep 60', '', process.cwd(), 100, {})
  assert.equal(timed.timedOut, true)
})

test('trust binds to file contents and revokes on edit', t => {
  const root = tempDir(t)
  const cwd = join(root, 'project')
  const home = join(root, 'home')
  mkdirSync(cwd, { recursive: true })
  writeHooks(hooksFilePath(cwd), { 'session-start': [{ command: 'echo hi' }] })
  const state = loadHooksFile(hooksFilePath(cwd))
  assert.equal(state.exists, true)
  assert.equal(state.sha256, sha256(readFileSync(hooksFilePath(cwd), 'utf8')))
  assert.equal(isFileTrusted(state, {}), false)

  const result = trustHooks(cwd, home)
  assert.deepEqual(result.trusted, [hooksFilePath(cwd)])
  assert.deepEqual(result.missing, [userHooksFilePath(home)])
  assert.equal(isFileTrusted(loadHooksFile(hooksFilePath(cwd)), readTrustOf(home)), true)
  assert.equal(hooksStatus(cwd, home, true).projectTrusted, true)

  writeHooks(hooksFilePath(cwd), { 'session-start': [{ command: 'echo changed' }] })
  assert.equal(isFileTrusted(loadHooksFile(hooksFilePath(cwd)), readTrustOf(home)), false)
  untrustHooks(home)
  assert.equal(isFileTrusted(loadHooksFile(hooksFilePath(cwd)), readTrustOf(home)), false)
  assert.equal(trustFilePath(home), join(home, '.dsh-pi', 'hooks-trust.json'))
})

/** Read the trust record through the public status path. */
function readTrustOf(home: string): Record<string, string> {
  try {
    const parsed = JSON.parse(readFileSync(trustFilePath(home), 'utf8')) as { files?: Record<string, string> }
    return parsed.files ?? {}
  } catch {
    return {}
  }
}

test('hooksStatusText names the gate and each file state', t => {
  const root = tempDir(t)
  const cwd = join(root, 'project')
  const home = join(root, 'home')
  mkdirSync(cwd, { recursive: true })
  const disabled = hooksStatusText(hooksStatus(cwd, home, false))
  assert.match(disabled, /Hooks: disabled/u)
  writeHooks(hooksFilePath(cwd), { 'pre-tool': [{ command: 'x' }] })
  const untrusted = hooksStatusText(hooksStatus(cwd, home, true))
  assert.match(untrusted, /Hooks: enabled/u)
  assert.match(untrusted, /untrusted · 1 hook/u)
  trustHooks(cwd, home)
  assert.match(hooksStatusText(hooksStatus(cwd, home, true)), /trusted · 1 hook/u)
})

test('hookEvents restricts which configured host seams run', async t => {
  const root = tempDir(t)
  const cwd = join(root, 'project')
  const home = join(root, 'home')
  mkdirSync(cwd, { recursive: true })
  writeHooks(hooksFilePath(cwd), { 'pre-tool': [{ command: 'exit 2', match: 'bash' }] })
  trustHooks(cwd, home)
  const fake = createFakeContext()
  const control = registerHooks(fake.ctx, resolveConfig({ hooks: true, hookEvents: [] }), fake.ctx.logger as unknown as LoggerLike, { home })
  const listener = [...(fake.listeners.get('tools/pre-execute') ?? [])][0] as (
    exec: unknown,
    next: () => Promise<{ kind: string }>,
  ) => Promise<{ kind: string; reason?: string }>
  assert.ok(listener !== undefined)
  const decision = await listener({
    name: 'bash',
    callId: 'c1',
    arguments: { command: 'rm -rf /' },
    agent: { session: { id: 's', header: { cwd } } },
  }, async () => ({ kind: 'allow' }))
  assert.equal(decision.kind, 'allow')
  control.dispose()
})

test('registerHooks installs nothing while disabled', () => {
  const fake = createFakeContext()
  const control = registerHooks(fake.ctx, resolveConfig({ hooks: false }), fake.ctx.logger as unknown as LoggerLike)
  assert.equal(fake.listeners.size, 0)
  assert.match(control.statusText(process.cwd()), /Hooks: disabled/u)
  control.dispose()
})

test('an untrusted hooks file never runs', async t => {
  const root = tempDir(t)
  const cwd = join(root, 'project')
  mkdirSync(cwd, { recursive: true })
  writeHooks(hooksFilePath(cwd), { 'session-start': [{ command: 'echo ran > ran.txt' }] })
  const fake = createFakeContext()
  const control = registerHooks(fake.ctx, resolveConfig({ hooks: true }), fake.ctx.logger as unknown as LoggerLike, { home: join(root, 'home') })
  fake.emit('agent/created', { agent: { session: { id: 's', header: { cwd } } } })
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(waitForExists(join(cwd, 'ran.txt')), false)
  control.dispose()
})

test('a trusted session-start hook runs with the session cwd', async t => {
  const root = tempDir(t)
  const cwd = join(root, 'project')
  const home = join(root, 'home')
  mkdirSync(cwd, { recursive: true })
  writeHooks(hooksFilePath(cwd), { 'session-start': [{ command: 'echo ran > ran.txt' }] })
  trustHooks(cwd, home)
  const fake = createFakeContext()
  const control = registerHooks(fake.ctx, resolveConfig({ hooks: true }), fake.ctx.logger as unknown as LoggerLike, { home })
  fake.emit('agent/created', { agent: { session: { id: 's', header: { cwd } } } })
  assert.equal(await waitFor(() => waitForExists(join(cwd, 'ran.txt'))), true)
  control.dispose()
})

test('a pre-tool hook exiting 2 denies the call; exit 0 allows it', async t => {
  const root = tempDir(t)
  const cwd = join(root, 'project')
  const home = join(root, 'home')
  mkdirSync(cwd, { recursive: true })
  writeHooks(hooksFilePath(cwd), {
    'pre-tool': [
      { command: 'echo "blocked: rm -rf" >&2; exit 2', match: 'bash' },
      { command: 'exit 0', match: 'edit' },
    ],
  })
  trustHooks(cwd, home)
  const fake = createFakeContext()
  const control = registerHooks(fake.ctx, resolveConfig({ hooks: true }), fake.ctx.logger as unknown as LoggerLike, { home })
  const listener = [...(fake.listeners.get('tools/pre-execute') ?? [])][0] as (
    exec: unknown,
    next: () => Promise<{ kind: string }>,
  ) => Promise<{ kind: string; reason?: string }>
  assert.ok(listener !== undefined)

  const denied = await listener({
    name: 'bash',
    callId: 'c1',
    arguments: { command: 'rm -rf /' },
    agent: { session: { id: 's', header: { cwd } } },
  }, async () => ({ kind: 'allow' }))
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason ?? '', /blocked: rm -rf/u)

  const allowed = await listener({
    name: 'edit',
    callId: 'c2',
    arguments: {},
    agent: { session: { id: 's', header: { cwd } } },
  }, async () => ({ kind: 'allow' }))
  assert.equal(allowed.kind, 'allow')

  const unmatched = await listener({
    name: 'grep',
    callId: 'c3',
    arguments: {},
    agent: { session: { id: 's', header: { cwd } } },
  }, async () => ({ kind: 'allow' }))
  assert.equal(unmatched.kind, 'allow')
  control.dispose()
})

test('a denied decision from another listener is not overridden', async t => {
  const root = tempDir(t)
  const cwd = join(root, 'project')
  const home = join(root, 'home')
  mkdirSync(cwd, { recursive: true })
  writeHooks(hooksFilePath(cwd), { 'pre-tool': [{ command: 'exit 2' }] })
  trustHooks(cwd, home)
  const fake = createFakeContext()
  const control = registerHooks(fake.ctx, resolveConfig({ hooks: true }), fake.ctx.logger as unknown as LoggerLike, { home })
  const listener = [...(fake.listeners.get('tools/pre-execute') ?? [])][0] as (
    exec: unknown,
    next: () => Promise<{ kind: string; reason?: string }>,
  ) => Promise<{ kind: string; reason?: string }>
  const decision = await listener({ name: 'bash', callId: 'c1', arguments: {}, agent: { session: { id: 's', header: { cwd } } } }, async () => ({ kind: 'deny', reason: 'policy' }))
  assert.equal(decision.kind, 'deny')
  assert.equal(decision.reason, 'policy')
  control.dispose()
})

/** Synchronous file-existence probe kept separate for readability. */
function waitForExists(path: string): boolean {
  try {
    readFileSync(path)
    return true
  } catch {
    return false
  }
}
