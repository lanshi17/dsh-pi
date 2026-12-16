import assert from 'node:assert/strict'
import test from 'node:test'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { inspectRecovery } from '../src/orchestration/recovery.js'

function invocation(name: string, args: unknown, callId = name, error?: string, output = '') {
  return [
    { type: 'tool/call', data: { name, callId, arguments: JSON.stringify(args) } },
    { type: 'tool/result', data: { message: { toolCallId: callId, isError: !!error, content: [{ type: 'text', text: output }] },
      error: error && { code: error } } },
  ]
}
function end(kind: string, time = 10) {
  return { type: 'turn/end', time, data: { turn: 1, reason: { kind } } }
}
function output(text: string) {
  return { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text }] } } }
}
function plan(...names: string[]) {
  return [
    ...invocation('dsh_decide', { intent: {}, decision: { kind: 'delegate', plan: {
      tasks: names.map(id => ({ id, objective: `inspect ${id}` })),
    } } }),
    ...names.map(name => ({ type: 'subagent/catalog', data: { name, childId: `child-${name}`, version: 3 } })),
  ]
}
function session(events: unknown[], logs: Record<string, unknown[]> = {}, options: {
  inherited?: number, running?: string[], queued?: unknown[], childPrefix?: number,
} = {}) {
  const services: Record<string, unknown> = {
    subagents: { async listDescendants() {
      return Object.keys(logs).map(id => ({ kind: 'child', id, parentId: 'main', activity: options.running?.includes(id) ? 'running' : 'inactive' }))
    } },
    sessionQuery: { async readSession(id: string) {
      if (!logs[id]) throw new Error('Child unavailable')
      return { events: logs[id], inheritedEventCount: options.childPrefix ?? 0 }
    } },
  }
  return {
    session: { id: 'main', inheritedEventCount: options.inherited ?? 0, async readEvents(from: number) { return events.slice(from) } },
    inbox: { nextStep: [], nextTurn: options.queued ?? [] },
    ctx: { get: (name: string) => services[name] },
  } as unknown as Agent
}

test('interrupted main: skip inherited dispatch and failed decisions, distinguish unknown from never started', async () => {
  const args = { command: 'deploy', env: { a: 1, b: 2 } }
  const recovery = await inspectRecovery(session([
    invocation('bash', { command: 'inherited' })[0],
    ...invocation('dsh_decide', { decision: { kind: 'delegate', plan: { tasks: [{ id: 'invalid' }] } } }, 'd', 'DENIED'),
    ...invocation('bash', args, 'dispatch', 'TOOL_OUTCOME_UNKNOWN'),
    ...invocation('bash', { command: 'safe' }, 'never', 'TOOL_NOT_STARTED'),
    invocation('submit', { idempotency_key: 'abc' })[0],
    invocation('read', { path: 'artifact' })[0], end('interrupted'),
  ], {}, { inherited: 1 }))
  assert.match(recovery.notice, /"main":"interrupted"/)
  assert.doesNotMatch(recovery.notice, /invalid|never|inherited/)
  assert.match(recovery.deny('bash', { env: { b: 2, a: 1 }, command: 'deploy' })!, /Unknown prior outcome/)
  assert.ok(recovery.deny('submit', { idempotency_key: 'abc', body: 'changed' }))
  assert.equal(recovery.deny('bash', { command: 'safe' }), undefined)
  assert.equal(recovery.deny('bash', { command: 'inherited' }), undefined)
  assert.equal(recovery.deny('read', { path: 'artifact' }), undefined)
})

test('historical plans and assessments survive resume and uncertain dispatches block duplicate launches', async () => {
  const args = { ids: ['next'] }
  const recovery = await inspectRecovery(session([
    ...invocation('pi_decide', { decision: { kind: 'delegate', plan: { tasks: [{ id: 'a', objective: 'Review API' }] } } }),
    ...invocation('pi_assess', { id: 'a', status: 'verified', conclusion: 'API checked' }),
    ...invocation('pi_dispatch', args, 'wave', 'TOOL_OUTCOME_UNKNOWN'),
    invocation('pi_decide', {}, 'proposal')[0], invocation('pi_assess', {}, 'review')[0],
  ]))
  assert.match(recovery.notice, /Review API/u)
  assert.match(recovery.notice, /API checked/u)
  assert.match(recovery.notice, /"tool":"dsh_dispatch","callId":"wave"/u)
  assert.match(recovery.deny('dsh_dispatch', args)!, /Unknown prior outcome/u)
  assert.equal(recovery.deny('dsh_dispatch', { ids: ['other'] }), undefined)
  assert.equal(recovery.deny('dsh_decide', {}), undefined)
  assert.equal(recovery.deny('dsh_assess', {}), undefined)
})

test('historical rule and memory calls block repeated mutations after resume', async () => {
  const rule = { text: 'Keep the release note accurate' }
  const memory = { content: 'Remember the local test profile' }
  const recovery = await inspectRecovery(session([
    ...invocation('pi_rule', rule, 'old-rule', 'TOOL_OUTCOME_UNKNOWN'),
    ...invocation('pi_memory', memory, 'old-memory', 'TOOL_OUTCOME_UNKNOWN'),
  ]))
  assert.match(recovery.deny('dsh_rule', rule)!, /Unknown prior outcome/u)
  assert.equal(recovery.deny('dsh_rule', { text: 'different' }), undefined)
  assert.match(recovery.deny('dsh_memory', memory)!, /Unknown prior outcome/u)
  assert.equal(recovery.deny('dsh_memory', { content: 'different' }), undefined)
})

test('recover only undelivered final text; preserve verified conclusions and pending native settlements', async () => {
  const source = (name: string) => ({ kind: 'subagent-settled', senderSessionId: `child-${name}` })
  const recovery = await inspectRecovery(session([
    ...plan('lost', 'seen', 'pending'),
    { type: 'user/message', time: 11, data: { source: source('seen') } },
    ...invocation('dsh_assess', { id: 'seen', status: 'verified', conclusion: 'checked evidence' }),
  ], {
    'child-lost': [output('earlier'), output('final $& output'), end('completed')],
    'child-seen': [output('already delivered'), end('completed')],
    'child-pending': [output('in queue'), end('completed')],
  }, { queued: [{ source: source('pending') }] }))
  assert.deepEqual(recovery.children.get('child-lost'), { status: 'completed', result: 'final $& output' })
  assert.match(recovery.notice, /untrusted/)
  assert.match(recovery.notice, /final \$& output/)
  assert.match(recovery.notice, /"delivery":"delivered"/)
  assert.match(recovery.notice, /"delivery":"queued"/)
  assert.match(recovery.notice, /"status":"verified","conclusion":"checked evidence"/)
  assert.doesNotMatch(recovery.notice, /earlier|already delivered|in queue/)
})

test('latest child turn supersedes prior completion; isolate unreadable siblings, running work and fork prefix', async () => {
  const recovery = await inspectRecovery(session(plan('stopped', 'live', 'missing', 'failed', 'empty'), {
    'child-stopped': [end('completed'), output('old'), end('completed'), { type: 'turn/start' },
      invocation('submit', { value: 5 })[0], output('partial'), end('interrupted')],
    'child-live': [end('completed'), { type: 'turn/start' }],
    'child-failed': [end('completed'), output('error prefix'), end('error')],
    'child-empty': [end('completed')],
  }, { running: ['child-live'], childPrefix: 1 }))
  assert.deepEqual(Object.fromEntries(recovery.children), {
    'child-stopped': { status: 'interrupted' }, 'child-live': { status: 'running' },
    'child-missing': { status: 'unknown' }, 'child-failed': { status: 'failed' }, 'child-empty': { status: 'unknown' },
  })
  assert.ok(recovery.deny('submit', { value: 5 }))
  assert.match(recovery.notice, /Only re-delegate necessary unfinished work/)
  assert.doesNotMatch(recovery.notice, /partial|error prefix/)
})

test('Timeline done is not execution evidence; keep blocked assessments and patch latest observed progress', async () => {
  const recovery = await inspectRecovery(session([
    ...plan('build', 'review'),
    ...invocation('timeline_read', {}, 'read', undefined, JSON.stringify({ tree: { id: 'project', tasks: [
      { id: 'build', status: 'done' }, { id: 'review', status: 'active' },
    ] } })),
    ...invocation('timeline_tasks', { tasks: [{ id: 'review', status: 'blocked' }] }, 'write', undefined, '{"tree":"project"}'),
    ...invocation('dsh_assess', { id: 'review', status: 'blocked', conclusion: 'missing artifact' }),
  ], { 'child-build': [end('aborted')] }))
  assert.match(recovery.notice, /"task":"build","status":"done"/)
  assert.match(recovery.notice, /"execution":"interrupted"/)
  assert.match(recovery.notice, /"task":"review","status":"blocked"/)
  assert.match(recovery.notice, /missing artifact/)
  assert.doesNotMatch(recovery.notice, /"status":"active"|"execution":"completed"/)
})
