/**
 * Bundled SDK client protocol tests against a deterministic fake dsh-pi runtime.
 * @module dsh-pi/test/sdk
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DshPiClient, DshPiHarness } from '../src/app/sdk.ts'

function fakeRuntime(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-sdk-fake-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'fake-dsh-pi.cjs')
  writeFileSync(path, `const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
let pendingInit;
let pendingQuestion;
const emitTurn = (sessionId, messageId, text) => {
  send({ jsonrpc: '2.0', method: 'session.event', params: { sessionId, event: { type: 'agent/inbox/spliced', data: { inserted: [{ id: messageId }] } } } });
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
  if (message.method === 'session/working-directory/get') {
    send({ jsonrpc: '2.0', id: message.id, result: { cwd: '/tmp/sdk-fake-workspace' } });
    return;
  }
  if (message.method === 'session/prompt' || message.method === 'session/query') {
    const sessionId = message.params.sessionId;
    const text = message.params.contentBlocks.find(block => block.type === 'text')?.text ?? '';
    const messageId = 'msg-' + text;
    send({ jsonrpc: '2.0', id: message.id, result: message.method === 'session/query' ? { kind: 'prompt', messageId } : { messageId } });
    if (text === 'ask') {
      send({ jsonrpc: '2.0', id: 'question-1', method: 'user-question/ask', params: { requestId: 'q1', sessionId, questions: [{ id: 'yesno', question: 'Proceed?' }] } });
      pendingQuestion = { sessionId, messageId };
      return;
    }
    emitTurn(sessionId, messageId, 'REPLY ' + text);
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
    emitTurn(pending.sessionId, pending.messageId, 'ANSWER ' + JSON.stringify(message.result));
  }
});
`)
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
  } finally {
    subscription.close()
    await client.close()
  }
})
