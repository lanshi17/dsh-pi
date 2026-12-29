/**
 * DAP config, formatting, the client against a fake adapter, the manager and
 * the `dap` tool.
 * @module dsh-pi/test/dap
 */

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  DapClient,
  DapError,
  DapManager,
  dapConfigPath,
  formatBreakpoints,
  formatEvaluate,
  formatStack,
  formatStop,
  formatThreads,
  formatVariables,
  parseDapConfig,
  readDapConfig,
  resolveAdapter,
  type DapConfig,
} from '../src/tools/dap/dap.ts'
import { createDapTool, registerDapTool } from '../src/tools/dap/dap-tool.ts'

const fixture = fileURLToPath(new URL('./fixtures/fake-dap.mjs', import.meta.url))

function fakeConfig(): DapConfig {
  return { adapters: { fake: { command: process.execPath, args: [fixture], type: 'fake' } }, default: 'fake' }
}

function tempDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-dap-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

test('parseDapConfig validates adapters', () => {
  const parsed = parseDapConfig(JSON.stringify({
    default: 'node',
    adapters: {
      node: { command: 'node', args: ['adapter.js'], type: 'node', request: 'launch' },
      broken: { command: '' },
      badArgs: { command: 'x', args: [1] },
      badRequest: { command: 'x', request: 'start' },
    },
  }))
  assert.deepEqual(parsed.config.adapters['node'], {
    command: 'node',
    args: ['adapter.js'],
    type: 'node',
    request: 'launch',
  })
  assert.equal(parsed.config.default, 'node')
  assert.equal(parsed.config.adapters['broken'], undefined)
  assert.equal(parsed.config.adapters['badArgs'], undefined)
  assert.equal(parsed.config.adapters['badRequest'], undefined)
  assert.equal(parsed.errors.length, 3)
  assert.match(parseDapConfig('{nope').errors[0] ?? '', /not valid JSON/u)
  assert.match(parseDapConfig('{}').errors[0] ?? '', /needs an "adapters" object/u)
})

test('readDapConfig reads the user file', t => {
  const home = tempDir(t)
  mkdirSync(join(home, '.dsh-pi'), { recursive: true })
  writeFileSync(dapConfigPath(home), JSON.stringify({ adapters: { node: { command: 'node' } }, default: 'node' }), 'utf8')
  const config = readDapConfig(home)
  assert.equal(config.adapters['node']?.command, 'node')
  assert.equal(config.default, 'node')
  assert.deepEqual(readDapConfig(join(home, 'missing')).adapters, {})
})

test('resolveAdapter prefers the request, then the default, then the only adapter', () => {
  const config: DapConfig = { adapters: { a: { command: 'a' }, b: { command: 'b' } }, default: 'b' }
  assert.equal(resolveAdapter(config, 'a').name, 'a')
  assert.equal(resolveAdapter(config).name, 'b')
  assert.equal(resolveAdapter({ adapters: { only: { command: 'x' } } }).name, 'only')
  assert.throws(() => resolveAdapter({ adapters: {} }), (error: unknown) => {
    assert.ok(error instanceof DapError)
    assert.match(error.message, /No debug adapter is configured/u)
    return true
  })
  assert.throws(() => resolveAdapter(config, 'nope'), /Unknown debug adapter "nope"/u)
})

test('formatters render threads, stack, variables, evaluate, breakpoints and stops', () => {
  assert.equal(formatThreads({ threads: [{ id: 1, name: 'main' }] }), '#1 main')
  assert.equal(formatThreads({}), 'No threads.')
  assert.equal(
    formatStack({ stackFrames: [{ id: 1, name: 'main', source: { path: '/a.js' }, line: 3, column: 1 }] }),
    '#1 main at /a.js:3:1',
  )
  assert.equal(formatStack({}), 'No stack frames.')
  assert.equal(
    formatVariables('Locals', { variables: [{ name: 'x', value: '1', type: 'number' }] }),
    'Locals\n  x = 1: number',
  )
  assert.equal(formatVariables('Locals', {}), 'Locals\n  (none)')
  assert.equal(formatEvaluate({ result: '42', type: 'number' }), '42 (number)')
  assert.equal(formatEvaluate({}), 'No result.')
  assert.equal(formatBreakpoints({ breakpoints: [{ verified: true, line: 3 }] }), 'line 3 verified')
  assert.equal(formatBreakpoints({ breakpoints: [{ verified: false, line: 4, message: 'no code' }] }), 'line 4 unverified · no code')
  assert.equal(formatStop({ reason: 'breakpoint', threadId: 2 }), 'stopped (breakpoint) · thread 2')
  assert.equal(formatStop({}), 'stopped (stopped)')
})

test('the client speaks DAP against the fake adapter', async t => {
  const cwd = tempDir(t)
  const program = join(cwd, 'main.js')
  writeFileSync(program, 'console.log(1)\n', 'utf8')
  const client = DapClient.start({ command: process.execPath, args: [fixture], cwd })
  try {
    await client.initialize('fake')
    const stopped = client.waitForEvent('stopped')
    await client.launch('launch', 'fake', { program })
    await client.configurationDone()
    assert.equal(formatStop(await stopped), 'stopped (entry) · thread 1')

    const breakpoints = await client.request('setBreakpoints', {
      source: { path: program },
      breakpoints: [{ line: 3 }],
      sourceModified: false,
    })
    assert.match(formatBreakpoints(breakpoints), /line 3 verified/u)

    const nextStop = client.waitForEvent('stopped')
    await client.request('continue', { threadId: 1 })
    assert.equal(formatStop(await nextStop), 'stopped (breakpoint) · thread 1')

    assert.match(formatStack(await client.request('stackTrace', { threadId: 1 })), new RegExp(`#1 main at ${program.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}:3:1`, 'u'))
    assert.match(formatEvaluate(await client.request('evaluate', { expression: 'x' })), /42 \(number\)/u)
    await assert.rejects(client.request('nope', {}), /unknown command nope/u)
  } finally {
    await client.stop()
  }
})

test('the manager starts, reuses and stops one session', async t => {
  const cwd = tempDir(t)
  const manager = new DapManager(fakeConfig())
  try {
    const session = await manager.start(cwd)
    assert.equal(session.adapterName, 'fake')
    assert.equal(manager.session(cwd).client, session.client)
    await assert.rejects(Promise.resolve().then(() => manager.session(cwd, 'nope')), /Unknown debug adapter/u)
    await manager.stop(cwd)
    assert.throws(() => manager.session(cwd), /No active debug session/u)
  } finally {
    await manager.dispose()
  }
})

test('the dap tool drives a full session', async t => {
  const cwd = tempDir(t)
  const program = join(cwd, 'main.js')
  writeFileSync(program, 'console.log(1)\n', 'utf8')
  const manager = new DapManager(fakeConfig())
  const tool = createDapTool(manager, () => cwd)
  try {
    const launched = String(await tool.execute({ action: 'launch', program: 'main.js' }, {}))
    assert.match(launched, /stopped \(entry\)/u)
    assert.equal(launched.match(/stopped \(entry\)/gu)?.length, 1, `launch must not duplicate the stop header:\n${launched}`)
    assert.match(launched, /#1 main at .*main\.js:3:1/u)

    const breakpoints = String(await tool.execute({ action: 'breakpoints', file: 'main.js', lines: [3, 5] }, {}))
    assert.match(breakpoints, /line 3 verified/u)
    assert.match(breakpoints, /line 5 verified/u)

    const continued = String(await tool.execute({ action: 'continue' }, {}))
    assert.match(continued, /stopped \(breakpoint\)/u)

    assert.match(String(await tool.execute({ action: 'threads' }, {})), /#1 main/u)
    assert.match(String(await tool.execute({ action: 'stack' }, {})), /#2 caller/u)
    assert.match(String(await tool.execute({ action: 'variables', frameId: 1 }, {})), /Locals\n {2}x = 1: number/u)
    assert.match(String(await tool.execute({ action: 'evaluate', expression: 'x' }, {})), /42 \(number\)/u)

    assert.match(String(await tool.execute({ action: 'disconnect' }, {})), /Debug session ended/u)
    await assert.rejects(() => tool.execute({ action: 'threads' }, {}), /No active debug session/u)
  } finally {
    await manager.dispose()
  }
})

test('the dap tool explains bad arguments and missing configuration', async t => {
  const cwd = tempDir(t)
  const empty = new DapManager({ adapters: {} })
  const tool = createDapTool(empty, () => cwd)
  await assert.rejects(() => tool.execute({ action: 'nope' }, {}), /unknown action "nope"/u)
  await assert.rejects(() => tool.execute({ action: 'launch' }, {}), /No debug adapter is configured/u)
  await assert.rejects(() => tool.execute({ action: 'breakpoints', file: 'a.js' }, {}), /needs "file"|non-empty "lines"/u)
  await assert.rejects(() => tool.execute({ action: 'evaluate' }, {}), /needs "expression"/u)
  await empty.dispose()

  const manager = new DapManager(fakeConfig())
  const configured = createDapTool(manager, () => cwd)
  try {
    await assert.rejects(() => configured.execute({ action: 'threads' }, {}), /No active debug session/u)
    await assert.rejects(() => configured.execute({ action: 'breakpoints', file: '' }, {}), /needs "file"/u)
    await assert.rejects(() => configured.execute({ action: 'breakpoints', file: 'a.js', lines: [] }, {}), /non-empty "lines"/u)
    await assert.rejects(() => configured.execute({ action: 'variables' }, {}), /needs a positive integer "frameId"/u)
  } finally {
    await manager.dispose()
  }
})

test('a refused initialize leaves no handshake waiter behind', async t => {
  const dir = tempDir(t)
  const repo = fileURLToPath(new URL('..', import.meta.url))
  const refuse = fileURLToPath(new URL('./fixtures/fake-dap-refuse.mjs', import.meta.url))
  const dapModule = new URL('../src/tools/dap/dap.ts', import.meta.url).href
  const program = join(dir, 'refuse.mts')
  writeFileSync(program, [
    `import { DapManager } from ${JSON.stringify(dapModule)}`,
    'const manager = new DapManager({',
    `  adapters: { refuse: { command: process.execPath, args: [${JSON.stringify(refuse)}], type: 'refuse' } },`,
    "  default: 'refuse',",
    '})',
    'try {',
    `  await manager.start(${JSON.stringify(dir)})`,
    "  console.log('started')",
    '} catch (error) {',
    "  console.log(`refused: ${(error as Error).message}`)",
    '}',
    'await manager.dispose()',
    "console.log('done')",
  ].join('\n'), 'utf8')
  const started = Date.now()
  const result = await new Promise<{ readonly code: number | null, readonly signal: NodeJS.Signals | null, readonly stdout: string, readonly stderr: string }>((resolve) => {
    const child = spawn(process.execPath, [program], { cwd: repo, env: process.env })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve({ code: null, signal: 'SIGKILL', stdout, stderr })
    }, 12_000)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, stdout, stderr })
    })
  })
  const elapsed = Date.now() - started
  assert.match(result.stdout, /refused: adapter refuses to initialize/u)
  assert.equal(result.signal, null, result.stderr)
  assert.equal(result.code, 0, result.stderr)
  assert.ok(elapsed < 12_000, `the failed handshake kept the process alive for ${String(elapsed)} ms`)
})

test('registerDapTool defers to a host-provided dap tool', () => {
  const registered: unknown[] = []
  const logger = { info: () => {}, warn: () => {} }
  const tools = {
    getAll: () => [{ name: 'dap' }],
    register: (definition: unknown) => { registered.push(definition); return () => {} },
  }
  assert.equal(registerDapTool(tools, new DapManager(fakeConfig()), logger), undefined)
  assert.equal(registered.length, 0)
})
