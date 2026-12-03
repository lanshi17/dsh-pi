import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  AGENT_CARD_PATHS,
  discoverA2aAgents,
  readAgentCard,
  sendA2aTask,
  taskText,
  type A2aFetch,
} from '../src/a2a-client.js'
import {
  A2A_ENDPOINTS_ENV,
  MAX_A2A_ENDPOINTS,
  a2aConfigPath,
  isHttpUrl,
  readA2aEndpoints,
} from '../src/a2a-config.js'

function home(): { dir: string; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-a2a-'))
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

function writeConfig(dir: string, value: unknown): string {
  mkdirSync(join(dir, '.dsh-pi'), { recursive: true })
  const file = join(dir, '.dsh-pi', 'a2a.json')
  writeFileSync(file, JSON.stringify(value))
  return file
}

test('endpoint configuration accepts objects, bare URLs and env overrides', () => {
  const { dir, cleanup } = home()
  try {
    const file = writeConfig(dir, { agents: [
      { url: 'http://127.0.0.1:8080/', name: ' reviewer ', tokenEnv: 'REVIEWER_TOKEN' },
      'http://127.0.0.1:9090',
      { url: 'ftp://nope' },
      { url: 'not a url' },
      { url: 'http://127.0.0.1:8080' },
      { url: 'http://127.0.0.1:7070', tokenEnv: 'not a var!' },
    ] })
    assert.deepEqual(readA2aEndpoints({ env: {}, configPath: file }), [
      { url: 'http://127.0.0.1:8080', name: 'reviewer', tokenEnv: 'REVIEWER_TOKEN' },
      { url: 'http://127.0.0.1:9090' },
      { url: 'http://127.0.0.1:7070' },
    ])
    const env = { [A2A_ENDPOINTS_ENV]: JSON.stringify(['http://127.0.0.1:1234']) }
    assert.deepEqual(readA2aEndpoints({ env, configPath: file }), [{ url: 'http://127.0.0.1:1234' }],
      'the environment override wins')
    assert.deepEqual(readA2aEndpoints({ env: { [A2A_ENDPOINTS_ENV]: '{oops' }, configPath: file }), [])
    assert.deepEqual(readA2aEndpoints({ env: {}, configPath: join(dir, 'missing.json') }), [])
    const many = { agents: Array.from({ length: MAX_A2A_ENDPOINTS + 5 }, (_, index) => ({ url: `http://127.0.0.1:${String(8000 + index)}` })) }
    assert.equal(readA2aEndpoints({ env: {}, configPath: writeConfig(dir, many) }).length, MAX_A2A_ENDPOINTS)
    assert.equal(a2aConfigPath(dir), join(dir, '.dsh-pi', 'a2a.json'))
    assert.equal(isHttpUrl('https://example.test'), true)
    assert.equal(isHttpUrl('file:///etc/passwd'), false)
  } finally {
    cleanup()
  }
})

interface FakeResponse { status?: number; body?: unknown }

/** A fetch double over a per-URL handler that records every call. */
function fakeFetch(handler: (url: string, init?: RequestInit) => FakeResponse | Promise<FakeResponse>): {
  fetchImpl: A2aFetch
  calls: { url: string; body?: unknown; headers?: Record<string, string> }[]
} {
  const calls: { url: string; body?: unknown; headers?: Record<string, string> }[] = []
  const fetchImpl: A2aFetch = async (url, init) => {
    calls.push({
      url,
      ...init?.body === undefined ? {} : { body: JSON.parse(String(init.body)) as unknown },
      ...init?.headers === undefined ? {} : { headers: init.headers as Record<string, string> },
    })
    const answer = await handler(url, init)
    const status = answer.status ?? 200
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => answer.body,
    } as unknown as Response
  }
  return { fetchImpl, calls }
}

const CARD = {
  name: 'reviewer',
  description: 'Reviews pull requests',
  url: 'http://127.0.0.1:8080/rpc',
  version: '1.2.0',
  capabilities: { streaming: true },
  skills: [{ id: 'review', name: 'Review' }],
}

test('discovery lists only endpoints that answer with an A2A card', async () => {
  const { fetchImpl, calls } = fakeFetch((url) => {
    if (url === `http://127.0.0.1:8080${AGENT_CARD_PATHS[0]}`) return { body: CARD }
    if (url === `http://127.0.0.1:9090${AGENT_CARD_PATHS[0]}`) return { status: 404 }
    if (url === `http://127.0.0.1:9090${AGENT_CARD_PATHS[1]}`) return { body: { ...CARD, name: 'legacy', url: 'http://127.0.0.1:9090/rpc' } }
    if (url === `http://127.0.0.1:7070${AGENT_CARD_PATHS[0]}`) return { body: { description: 'no name' } }
    throw new Error('connection refused')
  })
  const discovery = await discoverA2aAgents([
    { url: 'http://127.0.0.1:8080', tokenEnv: 'A2A_TOKEN' },
    { url: 'http://127.0.0.1:9090' },
    { url: 'http://127.0.0.1:7070' },
    { url: 'http://127.0.0.1:6060' },
  ], { fetchImpl, env: { A2A_TOKEN: 'secret-token' } })
  assert.deepEqual(discovery.agents.map(agent => agent.key), ['reviewer', 'legacy'])
  assert.equal(discovery.skipped, 2)
  assert.equal(discovery.agents[0]?.card.url, 'http://127.0.0.1:8080/rpc')
  assert.equal(calls[0]?.headers?.authorization, 'Bearer secret-token')
  assert.equal(calls.find(call => call.url.startsWith('http://127.0.0.1:9090'))?.headers?.authorization, undefined)
})

test('a card without a name is not an agent, and a duplicate name gets a suffix', async () => {
  const { fetchImpl } = fakeFetch(() => ({ body: CARD }))
  const discovery = await discoverA2aAgents([
    { url: 'http://127.0.0.1:8080' },
    { url: 'http://127.0.0.1:9091' },
  ], { fetchImpl })
  assert.deepEqual(discovery.agents.map(agent => agent.key), ['reviewer', 'reviewer-2'])
  assert.equal(readAgentCard({ url: 'http://x.test' }, 'http://x.test'), undefined)
  assert.equal(readAgentCard({ name: 'x' }, 'http://x.test')?.url, 'http://x.test', 'the endpoint URL is the fallback')
})

/** A JSON-RPC answer for one method. */
function rpc(result: unknown): FakeResponse {
  return { body: { jsonrpc: '2.0', id: '1', result } }
}

const AGENT = {
  key: 'reviewer',
  name: 'reviewer',
  card: { name: 'reviewer', url: 'http://127.0.0.1:8080/rpc' },
  endpoint: { url: 'http://127.0.0.1:8080' },
}

test('a message answer completes without polling', async () => {
  const { fetchImpl, calls } = fakeFetch(() => rpc({
    kind: 'message', role: 'agent', messageId: 'm1', parts: [{ kind: 'text', text: 'looks good' }],
  }))
  const result = await sendA2aTask(AGENT, 'review this', { fetchImpl })
  assert.deepEqual(result, { text: 'looks good', state: 'completed' })
  assert.equal(calls.length, 1)
  assert.equal((calls[0]?.body as { method: string }).method, 'message/send')
})

test('a working task is polled until it settles, and artifacts win over history', async () => {
  let polls = 0
  const { fetchImpl, calls } = fakeFetch((url, init) => {
    const method = (init?.body === undefined ? '' : String(init.body)).includes('tasks/get') ? 'tasks/get' : 'message/send'
    if (method === 'message/send') {
      return rpc({ kind: 'task', id: 't1', status: { state: 'working' } })
    }
    polls += 1
    return polls < 2
      ? rpc({ kind: 'task', id: 't1', status: { state: 'working' } })
      : rpc({
        kind: 'task',
        id: 't1',
        status: { state: 'completed' },
        artifacts: [{ artifactId: 'a1', parts: [{ kind: 'text', text: 'final answer' }] }],
        history: [{ role: 'agent', parts: [{ kind: 'text', text: 'older wording' }] }],
      })
  })
  const result = await sendA2aTask(AGENT, 'work', { fetchImpl, pollMs: 1 })
  assert.deepEqual(result, { text: 'final answer', state: 'completed', taskId: 't1' })
  assert.ok(calls.length >= 3)
})

test('a failure state is returned, not thrown, and a JSON-RPC error throws', async () => {
  const { fetchImpl } = fakeFetch(() => rpc({
    kind: 'task', id: 't2', status: { state: 'failed', message: { role: 'agent', parts: [{ kind: 'text', text: 'no access' }] } },
  }))
  const failed = await sendA2aTask(AGENT, 'work', { fetchImpl })
  assert.equal(failed.state, 'failed')
  assert.equal(failed.text, 'no access')

  const errorAnswer = fakeFetch(() => ({ body: { jsonrpc: '2.0', id: '1', error: { code: -32000, message: 'boom' } } }))
  await assert.rejects(sendA2aTask(AGENT, 'work', { fetchImpl: errorAnswer.fetchImpl }), /boom/u)

  const legacy = fakeFetch((_url, init) => {
    const body = String(init?.body ?? '')
    if (body.includes('message/send')) return { body: { jsonrpc: '2.0', id: '1', error: { code: -32601, message: 'Method not found' } } }
    return rpc({ kind: 'task', id: 't3', status: { state: 'completed' } })
  })
  const retried = await sendA2aTask(AGENT, 'work', { fetchImpl: legacy.fetchImpl })
  assert.equal(retried.state, 'completed')
  assert.equal(legacy.calls.length, 2)
  assert.match(String((legacy.calls[1]?.body as { method?: string } | undefined)?.method), /tasks\/send/u)
})

test('an unsettled task times out instead of hanging the command', async () => {
  const { fetchImpl } = fakeFetch(() => rpc({ kind: 'task', id: 't4', status: { state: 'working' } }))
  await assert.rejects(sendA2aTask(AGENT, 'work', { fetchImpl, pollMs: 1, timeoutMs: 30 }), /did not settle within/u)
})

test('task text prefers artifacts, then the status message, then agent history', () => {
  assert.equal(taskText({
    artifacts: [{ parts: [{ kind: 'text', text: 'artifact' }] }],
    status: { message: { parts: [{ kind: 'text', text: 'status' }] } },
    history: [{ role: 'agent', parts: [{ kind: 'text', text: 'history' }] }],
  }), 'artifact')
  assert.equal(taskText({ status: { message: { parts: [{ kind: 'text', text: 'status' }] } } }), 'status')
  assert.equal(taskText({ history: [{ role: 'user', parts: [{ kind: 'text', text: 'mine' }] }, { role: 'agent', parts: [{ kind: 'text', text: 'theirs' }] }] }), 'theirs')
  assert.equal(taskText({}), '')
})
