/**
 * Browser relay: config, CDP correlation, session actions and the tool over a
 * fake DevTools transport.
 * @module dsh-pi/test/browser
 */

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  BrowserError,
  BrowserManager,
  CdpConnection,
  browserConfigPath,
  parseBrowserConfig,
  readBrowserConfig,
  type CdpTransport,
} from '../src/tools/browser/browser.ts'
import { createBrowserTool, registerBrowserTool } from '../src/tools/browser/browser-tool.ts'

function tempDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-browser-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

interface FakeCdp {
  readonly transport: CdpTransport
  readonly sent: { id?: number, method?: string, params?: unknown, sessionId?: string }[]
  emit(method: string, params: unknown, sessionId?: string): void
}

function fakeCdp(): FakeCdp {
  const messageHandlers = new Set<(data: string) => void>()
  const closeHandlers = new Set<() => void>()
  const sent: FakeCdp['sent'] = []
  const emitMessage = (message: unknown): void => {
    const data = JSON.stringify(message)
    for (const handler of messageHandlers) handler(data)
  }
  const emit = (method: string, params: unknown, sessionId?: string): void => {
    emitMessage({ method, params, ...sessionId === undefined ? {} : { sessionId } })
  }
  const transport: CdpTransport = {
    connect: async () => ({
      send: (data: string) => {
        const message = JSON.parse(data) as { id: number, method: string, params: Record<string, unknown>, sessionId?: string }
        sent.push(message)
        const outcome = respond(message, emitMessage)
        if (outcome !== undefined) queueMicrotask(() => emitMessage({ id: message.id, ...outcome }))
      },
      close: () => { for (const handler of closeHandlers) handler() },
      onMessage: handler => { messageHandlers.add(handler); return () => { messageHandlers.delete(handler) } },
      onClose: handler => { closeHandlers.add(handler); return () => { closeHandlers.delete(handler) } },
    }),
  }
  return { transport, sent, emit }
}

function respond(message: { method: string, params: Record<string, unknown> }, emit: (m: unknown) => void): { result?: unknown, error?: unknown } | undefined {
  switch (message.method) {
    case 'Target.createTarget': return { result: { targetId: 't1' } }
    case 'Target.attachToTarget': return { result: { sessionId: 's1' } }
    case 'Page.enable':
    case 'Runtime.enable':
    case 'Target.closeTarget':
      return { result: {} }
    case 'Page.navigate':
      queueMicrotask(() => emit({ method: 'Page.loadEventFired', params: {}, sessionId: 's1' }))
      return { result: { frameId: 'f1' } }
    case 'Page.captureScreenshot': return { result: { data: Buffer.from('png').toString('base64') } }
    case 'Runtime.evaluate': {
      const expression = String(message.params['expression'] ?? '')
      if (expression.includes('boom')) return { result: { exceptionDetails: { text: 'boom' } } }
      if (expression.includes('innerText')) {
        return { result: { result: { value: JSON.stringify({ title: 'T', url: 'https://example.test', text: 'hello' }) } } }
      }
      if (expression.includes('location.href')) {
        return { result: { result: { value: JSON.stringify({ url: 'https://example.test', title: 'T' }) } } }
      }
      if (expression.includes('.click()')) return { result: { result: { value: 'clicked' } } }
      if (expression.includes('setter')) return { result: { result: { value: 'typed' } } }
      if (expression.includes('1+1')) return { result: { result: { value: 2 } } }
      return { result: { result: { value: null } } }
    }
    default:
      return { error: { message: `unknown ${message.method}` } }
  }
}

function manager(fake: FakeCdp): BrowserManager {
  return new BrowserManager({ endpoint: 'http://127.0.0.1:9222' }, fake.transport, undefined, { webSocketUrl: 'ws://fake' })
}

test('parseBrowserConfig validates the endpoint', () => {
  assert.deepEqual(parseBrowserConfig(JSON.stringify({ endpoint: 'http://localhost:9333' })).config, { endpoint: 'http://localhost:9333' })
  assert.deepEqual(parseBrowserConfig('{}').config, { endpoint: 'http://127.0.0.1:9222' })
  assert.match(parseBrowserConfig('{"endpoint":"ws://x"}').errors[0] ?? '', /http\(s\) URL/u)
  assert.match(parseBrowserConfig('{nope').errors[0] ?? '', /not valid JSON/u)
})

test('readBrowserConfig prefers the environment, then the user file', t => {
  const home = tempDir(t)
  assert.deepEqual(readBrowserConfig(home, {}), { endpoint: 'http://127.0.0.1:9222' })
  mkdirSync(join(home, '.dsh-pi'), { recursive: true })
  writeFileSync(browserConfigPath(home), JSON.stringify({ endpoint: 'http://127.0.0.1:9333' }), 'utf8')
  assert.deepEqual(readBrowserConfig(home, {}), { endpoint: 'http://127.0.0.1:9333' })
  assert.deepEqual(readBrowserConfig(home, { DSH_BROWSER_ENDPOINT: 'http://env:1234' }), { endpoint: 'http://env:1234' })
})

test('the connection correlates responses, errors and events', async () => {
  const fake = fakeCdp()
  const connection = await CdpConnection.connect(fake.transport, 'ws://fake')
  try {
    const [a, b] = await Promise.all([
      connection.send('Target.createTarget', { url: 'about:blank' }),
      connection.send('Target.attachToTarget', { targetId: 't1' }),
    ])
    assert.deepEqual(a, { targetId: 't1' })
    assert.deepEqual(b, { sessionId: 's1' })
    await assert.rejects(connection.send('nope', {}), /unknown nope/u)

    const event = connection.waitForEvent('Page.loadEventFired', 's1')
    fake.emit('Page.loadEventFired', { frameId: 'f1' }, 's1')
    assert.deepEqual(await event, { frameId: 'f1' })
  } finally {
    connection.close()
  }
})

test('the session navigates, reads, clicks, types, evaluates and screenshots', async t => {
  const dir = tempDir(t)
  const fake = fakeCdp()
  const browser = manager(fake)
  try {
    const session = await browser.sessionFor()
    assert.equal(await session.navigate('https://example.test'), 'opened https://example.test — T')
    await assert.rejects(session.navigate('file:///etc/passwd'), /non-http\(s\)/u)
    assert.match(await session.snapshot(), /^T — https:\/\/example\.test\n\nhello$/u)
    assert.equal(await session.click('#go'), 'clicked #go')
    assert.equal(await session.type('#q', 'hi'), 'typed into #q')
    assert.equal(await session.evaluate('1+1'), '2')
    await assert.rejects(session.evaluate('boom'), /boom/u)
    const path = join(dir, '.dsh-pi', 'shot.png')
    assert.equal(await session.screenshot('shot.png', dir), path)
    assert.equal(readFileSync(path, 'utf8'), 'png')
  } finally {
    await browser.close()
  }
})

test('the tool drives every action and explains bad arguments', async t => {
  const dir = tempDir(t)
  const fake = fakeCdp()
  const browser = manager(fake)
  const tool = createBrowserTool(browser, () => dir)
  try {
    assert.match(String(await tool.execute({ action: 'open', url: 'https://example.test' }, {})), /opened https:\/\/example\.test/u)
    assert.match(String(await tool.execute({ action: 'snapshot', selector: 'main' }, {})), /hello/u)
    assert.match(String(await tool.execute({ action: 'click', selector: '#go' }, {})), /clicked #go/u)
    assert.match(String(await tool.execute({ action: 'type', selector: '#q', text: 'hi' }, {})), /typed into #q/u)
    assert.match(String(await tool.execute({ action: 'eval', expression: '1+1' }, {})), /^2$/u)
    const cwd = join(dir, 'session')
    const exec = { agent: { session: { header: { cwd } } } }
    const shot = String(await tool.execute({ action: 'screenshot', path: 'shot.png' }, exec))
    assert.equal(shot, join(cwd, '.dsh-pi', 'shot.png'))
    assert.equal(readFileSync(shot, 'utf8'), 'png')
    await assert.rejects(() => tool.execute({ action: 'screenshot', path: join(dir, 'outside.png') }, exec), /browser screenshot failed: Path must stay inside/u)
    await assert.rejects(() => tool.execute({ action: 'eval', expression: 'boom' }, {}), /browser eval failed: boom/u)
    await assert.rejects(() => tool.execute({ action: 'nope' }, {}), /unknown action "nope"/u)
    await assert.rejects(() => tool.execute({ action: 'open' }, {}), /needs "url"/u)
    await assert.rejects(() => tool.execute({ action: 'click' }, {}), /needs "selector"/u)
    await assert.rejects(() => tool.execute({ action: 'eval' }, {}), /needs "expression"/u)
    assert.match(String(await tool.execute({ action: 'close' }, {})), /Browser closed/u)
  } finally {
    await browser.close()
  }
})

test('registerBrowserTool defers to a host-provided browser tool', () => {
  const registered: unknown[] = []
  const logger = { info: () => {}, warn: () => {} }
  const tools = {
    getAll: () => [{ name: 'browser' }],
    register: (definition: unknown) => { registered.push(definition); return () => {} },
  }
  const fake = fakeCdp()
  assert.equal(registerBrowserTool(tools, manager(fake), logger), undefined)
  assert.equal(registered.length, 0)
})

test('a closed connection rejects pending work', async () => {
  const fake = fakeCdp()
  const connection = await CdpConnection.connect(fake.transport, 'ws://fake')
  const pending = connection.send('never', {})
  connection.close()
  await assert.rejects(pending, (error: unknown) => {
    assert.ok(error instanceof BrowserError)
    return true
  })
})

test('a failed Page.navigate leaves no load waiter or unhandled rejection behind', async t => {
  const dir = tempDir(t)
  const repo = fileURLToPath(new URL('..', import.meta.url))
  const browserModule = new URL('../src/tools/browser/browser.ts', import.meta.url).href
  const program = join(dir, 'navigate-fail.mts')
  writeFileSync(program, [
    `import { BrowserManager, type CdpTransport } from ${JSON.stringify(browserModule)}`,
    'const messageHandlers = new Set<(data: string) => void>()',
    'const closeHandlers = new Set<() => void>()',
    'const emit = (message: unknown): void => { const data = JSON.stringify(message); for (const h of messageHandlers) h(data) }',
    'const transport: CdpTransport = {',
    '  connect: async () => ({',
    '    send: (data: string) => {',
    '      const m = JSON.parse(data) as { id: number, method: string }',
    "      if (m.method === 'Target.createTarget') queueMicrotask(() => emit({ id: m.id, result: { targetId: 't1' } }))",
    "      else if (m.method === 'Target.attachToTarget') queueMicrotask(() => emit({ id: m.id, result: { sessionId: 's1' } }))",
    "      else if (m.method === 'Page.navigate') queueMicrotask(() => emit({ id: m.id, error: { message: 'net::ERR_NAME_NOT_RESOLVED' } }))",
    '      else queueMicrotask(() => emit({ id: m.id, result: {} }))',
    '    },',
    '    close: () => { for (const h of closeHandlers) h() },',
    '    onMessage: h => { messageHandlers.add(h); return () => { messageHandlers.delete(h) } },',
    '    onClose: h => { closeHandlers.add(h); return () => { closeHandlers.delete(h) } },',
    '  }),',
    '}',
    "const manager = new BrowserManager({ endpoint: 'http://127.0.0.1:9222' }, transport, undefined, { webSocketUrl: 'ws://fake' })",
    'const session = await manager.sessionFor()',
    'try {',
    "  await session.navigate('https://broken.test')",
    "  console.log('unexpected-success')",
    '} catch (error) {',
    '  console.log(`failed: ${(error as Error).message}`)',
    '}',
    'await manager.close()',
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
    }, 3_000)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, stdout, stderr })
    })
  })
  const elapsed = Date.now() - started
  assert.match(result.stdout, /failed: net::ERR_NAME_NOT_RESOLVED/u)
  assert.equal(result.signal, null, result.stderr)
  assert.equal(result.code, 0, result.stderr)
  assert.ok(elapsed < 3_000, `the failed navigate kept the process alive for ${String(elapsed)} ms`)
})
