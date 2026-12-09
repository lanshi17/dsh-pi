import assert from 'node:assert/strict'
import childProcess, { type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
// @ts-expect-error OMP loads this JavaScript extension directly, without declarations.
import { DshTransport } from '../omp/dsh-transport.mjs'
import { readRequest, type Request } from '../src/omp-bridge/protocol.js'

interface Transport {
  ready(): Promise<{ contextWindow?: number; maxTokens?: number }>
  request(packet: Record<string, unknown>, handlers: {
    onUpdate(): void
    onQuestion(): Promise<string>
  }): Promise<unknown>
  close(): Promise<void>
}

type SentRequest = Exclude<Request, { type: 'close' }>

interface Harness {
  readonly transport: Transport
  send(frame: unknown): void
  requests(): SentRequest[]
}

/**
 * A DshTransport wired to a fake DSH child: `send` writes frames into the
 * child's stdout (what the transport reads), and `requests` is what the
 * transport wrote to its stdin.
 */
function start(t: TestContext): Harness {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const seen: SentRequest[] = []
  createInterface({ input: stdin }).on('line', line => {
    const packet = readRequest(line)
    if (packet.type !== 'error' && packet.type !== 'close') seen.push(packet)
  })
  const child = Object.assign(new EventEmitter(), {
    pid: 1, stdin, stdout, exitCode: null, signalCode: null,
    kill() { stdout.end(); child.emit('close', 1, null) },
  })
  stdin.once('finish', () => { stdout.end(); child.emit('close', 0, null) })
  const spawn = t.mock.method(childProcess, 'spawn', () => child as unknown as ChildProcess)
  syncBuiltinESMExports()
  const patch = process.env.DSH_PI_OMP_PATCH
  const executable = process.env.DSH_PI_DSH
  let transport: Transport
  try {
    process.env.DSH_PI_OMP_PATCH = 'unused.yml'
    process.env.DSH_PI_DSH = process.execPath
    transport = new DshTransport() as Transport
  } finally {
    spawn.mock.restore()
    syncBuiltinESMExports()
    if (patch === undefined) delete process.env.DSH_PI_OMP_PATCH
    else process.env.DSH_PI_OMP_PATCH = patch
    if (executable === undefined) delete process.env.DSH_PI_DSH
    else process.env.DSH_PI_DSH = executable
  }
  t.after(() => transport.close())
  return {
    transport,
    send: frame => { stdout.write(`${JSON.stringify(frame)}\n`) },
    requests: () => seen,
  }
}

const handlers = { onUpdate: () => {}, onQuestion: async () => '' }

test('a ready packet without a positive capacity is rejected', async t => {
  for (const [label, packet] of [
    ['zero window', { contextWindow: 0 }],
    ['non-numeric window', { contextWindow: '1M' }],
    ['negative output cap', { maxTokens: -1 }],
  ] as const) {
    const { transport, send, requests } = start(t)
    const ready = transport.ready()
    send({ type: 'ready', sessionId: 'session', ...packet })
    await assert.rejects(ready, /invalid ready packet/u, label)
  }
})

test('a ready packet keeps the exact route capacity', async t => {
  const { transport, send, requests } = start(t)
  const ready = transport.ready()
  send({ type: 'ready', sessionId: 'session', contextWindow: 1_000_000, maxTokens: 128_000 })
  assert.deepEqual(await ready, {
    type: 'ready', sessionId: 'session', contextWindow: 1_000_000, maxTokens: 128_000,
  })
})

test('a model switch rejects a non-positive window before it reaches the footer', async t => {
  const { transport, send, requests } = start(t)
  send({ type: 'ready', sessionId: 'session' })
  await transport.ready()
  const selection = transport.request({ type: 'select-model', provider: 'fake', model: 'tiny' }, handlers)
  await setImmediate()
  const id = requests()[0]?.id
  assert.ok(id !== undefined)
  send({ type: 'model-selected', id, selection: { provider: 'fake', model: 'tiny' }, name: 'Tiny', contextWindow: -1 })
  await assert.rejects(selection, /invalid model selection/u)
})

test('a valid model switch carries the resolved capacity', async t => {
  const { transport, send, requests } = start(t)
  send({ type: 'ready', sessionId: 'session' })
  await transport.ready()
  const selection = transport.request({ type: 'select-model', provider: 'fake', model: 'large' }, handlers)
  await setImmediate()
  const id = requests()[0]?.id
  assert.ok(id !== undefined)
  const packet = {
    type: 'model-selected', id, selection: { provider: 'fake', model: 'large' }, name: 'Large',
    contextWindow: 8192, maxTokens: 4096,
  }
  send(packet)
  assert.deepEqual(await selection, packet)
})

test('a completion with malformed usage is rejected', async t => {
  const { transport, send, requests } = start(t)
  send({ type: 'ready', sessionId: 'session' })
  await transport.ready()
  const completion = transport.request({ type: 'prompt', content: [{ type: 'text', text: 'Hi' }] }, handlers)
  await setImmediate()
  const id = requests()[0]?.id
  assert.ok(id !== undefined)
  // A negative bucket is the shape a future adapter bug would send; the
  // frontend must not fold it into its session totals.
  send({ type: 'done', id, reason: 'completed', usage: { input: -1, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 } })
  await assert.rejects(completion, /invalid completion/u)
})

test('a completion with complete usage reaches the frontend', async t => {
  const { transport, send, requests } = start(t)
  send({ type: 'ready', sessionId: 'session' })
  await transport.ready()
  const completion = transport.request({ type: 'prompt', content: [{ type: 'text', text: 'Hi' }] }, handlers)
  await setImmediate()
  const id = requests()[0]?.id
  assert.ok(id !== undefined)
  const packet = {
    type: 'done', id, reason: 'completed',
    usage: { input: 10, output: 5, cacheRead: 90, cacheWrite: 20, totalTokens: 125, contextTokens: 120 },
  }
  send(packet)
  assert.deepEqual(await completion, packet)
})

test('a session listing round trip carries metadata newest first', async t => {
  const { transport, send, requests } = start(t)
  send({ type: 'ready', sessionId: 'session' })
  await transport.ready()
  const listing = transport.request({ type: 'sessions' }, handlers)
  await setImmediate()
  assert.deepEqual(requests()[0], { type: 'sessions', id: requests()[0]?.id })
  const packet = {
    type: 'sessions',
    id: requests()[0]?.id,
    complete: false,
    sessions: [
      { id: 'a', title: 'Fix the parser', cwd: '/tmp/ws', updatedAt: 1_700_000_000_000 },
      { id: 'b', updatedAt: 1_600_000_000_000 },
    ],
  }
  send(packet)
  assert.deepEqual(await listing, packet)
})

test('a session listing with a malformed row is rejected', async t => {
  // A protocol violation closes the bridge, so every row gets its own transport.
  for (const row of [
    { id: '', updatedAt: 1 },
    { id: 'a', updatedAt: 'now' },
    { id: 'a', updatedAt: Number.NaN },
    { id: 'a', updatedAt: 1, title: 7 },
    { id: 'a', updatedAt: 1, cwd: null },
  ]) {
    const { transport, send, requests } = start(t)
    send({ type: 'ready', sessionId: 'session' })
    await transport.ready()
    const listing = transport.request({ type: 'sessions' }, handlers)
    await setImmediate()
    const id = requests()[0]?.id
    assert.ok(id !== undefined)
    send({ type: 'sessions', id, complete: true, sessions: [row] })
    await assert.rejects(listing, /invalid session list|closed/u, JSON.stringify(row))
    await transport.close().catch(() => {})
  }
})

test('model discovery stays available during a turn and receives its own reply', async t => {
  const { transport, send, requests } = start(t)
  send({ type: 'ready', sessionId: 'session' })
  const completion = transport.request({ type: 'prompt', content: [{ type: 'text', text: 'Hi' }] }, handlers)
  const listing = transport.request({ type: 'models' }, handlers)
  await setImmediate()
  const prompt = requests().find(request => request.type === 'prompt')
  const models = requests().find(request => request.type === 'models')
  assert.ok(prompt && models)
  const catalog = { type: 'models', id: models.id, models: [{ provider: 'gateway', model: 'chat', name: 'Chat' }] }
  send(catalog)
  assert.deepEqual(await listing, catalog)
  send({ type: 'error', id: prompt.id, message: 'Connection error.' })
  await assert.rejects(completion, /Connection error/u)
  const selection = transport.request({ type: 'select-model', provider: 'gateway', model: 'chat' }, handlers)
  await setImmediate()
  const id = requests().find(request => request.type === 'select-model')?.id
  assert.ok(id)
  const selected = { type: 'model-selected', id, selection: { provider: 'gateway', model: 'chat' }, name: 'Chat' }
  send(selected)
  assert.deepEqual(await selection, selected)
})
