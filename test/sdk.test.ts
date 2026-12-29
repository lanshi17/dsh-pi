/**
 * Bundled SDK client protocol tests against a deterministic fake dsh-pi runtime.
 * @module dsh-pi/test/sdk
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Agent, Runner, type AgentEvent } from '../src/app/adk.ts'
import {
  DshPiClient,
  DshPiHarness,
  RequestTimeoutError,
  SdkProtocolError,
  TransportClosedError,
  validatedSessionEvent,
} from '../src/app/sdk.ts'

function fakeRuntime(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-sdk-fake-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'fake-dsh-pi.cjs')
  writeFileSync(path, `#!/usr/bin/env bun
if (process.argv.includes('--version')) { process.stdout.write('0.4.0-rc.2\\n'); process.exit(0); }
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
let pendingInit;
let pendingQuestion;
const emitTurn = (sessionId, text) => {
  send({ jsonrpc: '2.0', method: 'session.event', params: { sessionId, event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } } } });
  send({ jsonrpc: '2.0', method: 'session.event', params: { sessionId, event: { type: 'turn/end', data: { reason: { kind: 'completed' } } } } });
  send({ jsonrpc: '2.0', method: 'session.status', params: { sessionId, status: 'idle' } });
};
const initialize = request => send({ jsonrpc: '2.0', id: request.id, result: { serverInfo: { name: 'deepseek-harness-sdk-runtime', version: '0.0.1' } } });
rl.on('line', line => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') {
    if (message.params && message.params.approvalRequests === true) {
      send({ jsonrpc: '2.0', id: 'approval-1', method: 'approval/request', params: { sessionId: 's1', toolName: 'test' } });
      pendingInit = message;
    } else initialize(message);
    return;
  }
  if (message.method === 'shutdown') {
    send({ jsonrpc: '2.0', id: message.id, result: {} });
    setImmediate(() => process.exit(0));
    return;
  }
  if (message.method === 'session/wait') {
    send({ jsonrpc: '2.0', id: message.id, result: {} });
    return;
  }
  if (message.method === 'hang') return;
  if (message.method === 'session/working-directory/get') {
    send({ jsonrpc: '2.0', id: message.id, result: { cwd: '/tmp/sdk-fake-workspace' } });
    return;
  }
  if (message.method === 'session/prompt' || message.method === 'session/query') {
    const sessionId = message.params.sessionId;
    const text = message.params.contentBlocks.filter(block => block.type === 'text').map(block => block.text).join('');
    if (text === 'bad-command') {
      send({ jsonrpc: '2.0', id: message.id, result: { kind: 'command', execution: { commandId: 'bad-cmd', result: { kind: 'success', sourceEventSeq: -1 } } } });
      return;
    }
    if (text === 'bad-completion') {
      send({ jsonrpc: '2.0', id: message.id, result: { kind: 'command', execution: { commandId: 'cmd-bad', result: { kind: 'success', text: 'ok' } } } });
      send({ jsonrpc: '2.0', method: 'session.query.completed', params: { sessionId, commandId: 'cmd-bad', finalResponse: 'ok', finishReason: 'completed' } });
      return;
    }
    const messageId = 'msg-' + text;
    send({ jsonrpc: '2.0', id: message.id, result: message.method === 'session/query' ? { kind: 'prompt', messageId } : { messageId } });
    send({ jsonrpc: '2.0', method: 'session.event', params: { sessionId, event: { type: 'agent/inbox/spliced', data: { inserted: [{ id: messageId }] } } } });
    if (text === 'ask') {
      send({ jsonrpc: '2.0', id: 'question-1', method: 'user-question/ask', params: { requestId: 'q1', sessionId, questions: [{ id: 'yesno', question: 'Proceed?' }] } });
      pendingQuestion = { sessionId };
      return;
    }
    emitTurn(sessionId, 'REPLY ' + text);
    return;
  }
  if (message.id === 'approval-1' && pendingInit !== undefined) {
    const request = pendingInit;
    pendingInit = undefined;
    initialize(request);
    return;
  }
  if (message.id === 'question-1' && pendingQuestion !== undefined) {
    const pending = pendingQuestion;
    pendingQuestion = undefined;
    emitTurn(pending.sessionId, 'ANSWER ' + JSON.stringify(message.result));
  }
});
`)
  chmodSync(path, 0o755)
  return path
}

test('DshPiHarness runs prompts, answers user questions and reuses sessions', async t => {
  const runtime = fakeRuntime(t)
  const harness = new DshPiHarness({
    dshPiBin: runtime,
    provider: 'fake',
    model: 'fake-model',
    onUserQuestion: async (request) => ({
      answers: request.questions.map(question => ({ id: question.id, selected: ['yes'] })),
    }),
  })
  try {
    const notifications: string[] = []
    const result = await harness.run('ask', {
      onNotification: notification => { notifications.push(notification.method) },
    })
    assert.equal(result.finalResponse, 'ANSWER {"answers":[{"id":"yesno","selected":["yes"]}]}')
    assert.equal(result.finishReason, 'completed')
    assert.ok(notifications.includes('session.event'))
    assert.ok(notifications.includes('session.status'))

    const session = harness.session(result.sessionId)
    assert.equal(await session.getWorkingDirectory(), '/tmp/sdk-fake-workspace')
    const second = await session.run('hello')
    assert.equal(second.finalResponse, 'REPLY hello')
    assert.equal(second.sessionId, result.sessionId)
  } finally {
    await harness.close()
  }
})

test('DshPiClient drives approvals, low-level prompts and subscriptions', async t => {
  const runtime = fakeRuntime(t)
  const client = new DshPiClient({ dshPiBin: runtime })
  const seen: { method: string; params: Record<string, unknown> }[] = []
  let approval: unknown
  const subscription = client.subscribe(notification => notification.method === 'session.status')
  try {
    client.start()
    client.onRequest(async (method, params) => {
      seen.push({ method, params })
      approval = { outcome: 'allowed-once' }
      return approval
    })
    const initialized = await client.initialize({
      cwd: process.cwd(), provider: 'fake', model: 'fake-model', approvalRequests: true,
    })
    assert.equal(initialized.serverInfo.name, 'deepseek-harness-sdk-runtime')
    assert.deepEqual(seen, [{
      method: 'approval/request',
      params: { sessionId: 's1', toolName: 'test' },
    }])
    const messageId = await client.prompt('s1', [{ type: 'text', text: 'low' }])
    assert.equal(messageId, 'msg-low')
    const status = await subscription.next()
    assert.equal(status.method, 'session.status')
    assert.deepEqual(status.params, { sessionId: 's1', status: 'idle' })
    await client.waitForSession('s1')
  } finally {
    subscription.close()
    await client.close()
  }
})

test('DshPiClient validates options, handles constructor request handlers and preserves the transport after timeouts', async t => {
  assert.throws(() => new DshPiClient({ requestTimeoutMs: -1 }), RangeError)
  assert.throws(() => new DshPiClient({ initializeTimeoutMs: Number.NaN }), RangeError)
  assert.throws(() => new DshPiHarness({ maxTokens: 0 }), RangeError)
  assert.throws(() => new DshPiHarness({ approvalRequests: 'yes' as never }), TypeError)

  const runtime = fakeRuntime(t)
  const seen: string[] = []
  const client = new DshPiClient({
    dshPiBin: runtime,
    onRequest: async (method) => {
      seen.push(method)
      return { outcome: 'allowed-once' }
    },
  })
  try {
    const initialized = await client.initialize({
      cwd: process.cwd(), provider: 'fake', model: 'fake-model', approvalRequests: true,
    })
    assert.equal(initialized.serverInfo.name, 'deepseek-harness-sdk-runtime')
    assert.deepEqual(seen, ['approval/request'])
    await assert.rejects(client.request('hang', {}, 25), RequestTimeoutError)
    assert.equal(await client.prompt('s1', [{ type: 'text', text: 'after-timeout' }]), 'msg-after-timeout')
    await client.waitForSession('s1')
  } finally {
    await client.close()
  }
})

test('DshPiHarness rejects malformed command results and missing command lifecycle events', async t => {
  const harness = new DshPiHarness({ dshPiBin: fakeRuntime(t), provider: 'fake', model: 'fake-model' })
  try {
    await assert.rejects(harness.run('bad-command'), SdkProtocolError)
    await assert.rejects(harness.run('bad-completion'), /Command completion is missing matching lifecycle events/u)
    assert.equal((await harness.run('ok')).finalResponse, 'REPLY ok')
  } finally {
    await harness.close()
  }
})

test('a spawn failure surfaces diagnostics and close settles without grace-timer waits', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-sdk-missing-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const client = new DshPiClient({ dshPiBin: join(dir, 'missing-runtime.exe') })
  try {
    await assert.rejects(client.initialize({
      cwd: process.cwd(), provider: 'fake', model: 'fake-model',
    }), (error: unknown) => {
      assert.ok(error instanceof TransportClosedError)
      assert.match(error.message, /spawn error/u)
      return true
    })
    const started = Date.now()
    await client.close()
    assert.ok(Date.now() - started < 1_500, 'closing a failed spawn must not wait out dispose grace timers')
  } finally {
    await client.close().catch(() => {})
  }
})

test('validatedSessionEvent rejects malformed aborted turn reasons', () => {
  const valid = validatedSessionEvent({
    type: 'turn/end',
    data: { reason: { kind: 'aborted', reason: { kind: 'hook', reason: 'policy' } } },
  })
  assert.equal(valid.type, 'turn/end')
  assert.throws(
    () => validatedSessionEvent({ type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'hook' } } } }),
    SdkProtocolError,
  )
  assert.throws(
    () => validatedSessionEvent({ type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'unknown' } } } }),
    SdkProtocolError,
  )
})

test('ADK forwards prompts and ordered notifications through the dsh-pi SDK', async t => {
  const runner = new Runner({
    agent: new Agent({ name: 'reviewer', instruction: 'Review', provider: 'fake', model: 'fake-model' }),
    runtime: { dshPiBin: fakeRuntime(t), requestTimeoutMs: 1000 },
  })
  try {
    const stream: AgentEvent[] = []
    for await (const event of runner.runAsync({ newMessage: 'change' })) stream.push(event)
    const final = stream.pop()
    assert.ok(final?.type === 'final')
    assert.equal(final.result.finalResponse, 'REPLY Review\n\nchange')
    assert.equal(final.result.finishReason, 'completed')
    assert.equal(final.sessionId, final.result.sessionId)
    assert.ok(stream.length > 0)
    assert.deepEqual(stream.map(event => {
      assert.equal(event.author, 'reviewer')
      assert.equal(event.sessionId, final.sessionId)
      assert.ok(event.type === 'notification')
      return event.notification
    }), final.result.notifications)
    const next = await runner.run({ sessionId: final.sessionId, newMessage: '/compact' })
    assert.equal(next.sessionId, final.sessionId)
    assert.equal(next.finalResponse, 'REPLY /compact')
    const fresh = await runner.run({ newMessage: 'again' })
    assert.notEqual(fresh.sessionId, next.sessionId)
  } finally {
    await runner.close()
  }
})

test('ADK preserves attachments and propagates errors without a final event', async () => {
  assert.throws(() => new Agent({ name: ' ' }), /name/)
  assert.throws(() => new Agent({ name: 'reader', instruction: ' /compact' }), /slash/)
  const agent = new Agent({ name: 'reader', instruction: 'Read' })
  const blocks = [{ type: 'image', data: 'AA==', mimeType: 'image/png' }]
  assert.deepEqual(agent.prepare(blocks), [{ type: 'text', text: 'Read\n\n' }, ...blocks])
  assert.equal(blocks.length, 1)
  const runner = new Runner({ agent })
  try {
    await assert.rejects(runner.runAsync({ newMessage: ' ' }).next(), /empty/)
  } finally {
    await runner.close()
  }
})

test('ADK streams before a pending user question settles', async t => {
  const answer = Promise.withResolvers<{ cancelled: true }>()
  const runner = new Runner({
    agent: new Agent({ name: 'interactive', provider: 'fake', model: 'fake-model' }),
    runtime: { dshPiBin: fakeRuntime(t), onUserQuestion: () => answer.promise },
  })
  try {
    const events = runner.runAsync({ newMessage: 'ask' })
    const first = await events.next()
    assert.equal(first.value?.type, 'notification')
    answer.resolve({ cancelled: true })
    let response: string | undefined
    for await (const event of events) {
      if (event.type === 'final') response = event.result.finalResponse
    }
    assert.equal(response, 'ANSWER {"cancelled":true}')
  } finally {
    answer.resolve({ cancelled: true })
    await runner.close()
  }
})

test('build runs three SDK agents through one ADK session in graph order', async t => {
  const runner = new Runner({
    agent: new Agent({ name: 'builder', provider: 'fake', model: 'fake-model' }),
    runtime: { dshPiBin: fakeRuntime(t), requestTimeoutMs: 2000 },
  })
  try {
    const steps: string[] = []
    const result = await runner.build({
      task: 'Fix the parser',
      sessionId: 'build-1',
      onStep(step) {
        assert.equal(step.sessionId, 'build-1')
        assert.match(step.finalResponse, /Fix the parser/)
        steps.push(step.name)
      },
    })
    assert.deepEqual(steps, ['plan', 'implement', 'verify'])
    assert.match(result.finalResponse, /Review the changes/)
  } finally {
    await runner.close()
  }
})

test('build stops before the next step when the worker reports a blocker', async () => {
  const runner = new Runner({ agent: new Agent({ name: 'builder' }) })
  const calls: string[] = []
  runner.run = async ({ newMessage, sessionId }) => {
    calls.push(String(newMessage))
    return { sessionId: sessionId!, finalResponse: '[BLOCKED] missing input', finishReason: 'completed', events: [], notifications: [] }
  }
  try {
    await assert.rejects(runner.build({
      task: '/compact',
      steps: [{ name: 'inspect', instruction: 'Check input' }, { name: 'edit', instruction: 'Write changes' }],
    }), /missing input/)
    assert.equal(calls.length, 1)
    assert.match(calls[0]!, /Check input/)
    assert.ok(!calls[0]!.startsWith('/'))
  } finally {
    await runner.close()
  }
})

test('agent build CLI uses the ADK subprocess and prints only the last response', { skip: process.platform === 'win32' }, t => {
  const launcher = fileURLToPath(new URL('../bin/dsh-pi', import.meta.url))
  const result = spawnSync(process.execPath, [launcher, 'agent', 'build', 'Check parser'], {
    encoding: 'utf8', timeout: 15000,
    env: { ...process.env, DSH_PI_DSH: fakeRuntime(t), OPENAI_API_KEY: '' },
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /plan completed[\s\S]*implement completed[\s\S]*verify completed/)
  assert.match(result.stdout, /Review the changes[\s\S]*Check parser/)
  assert.equal(result.stdout.match(/REPLY/g)?.length, 1)
})
