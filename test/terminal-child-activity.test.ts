import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { Container, visibleWidth } from '@earendil-works/pi-tui'
import { ChildActivity } from '../src/terminal/components/child-activity.ts'
import { createPalette } from '../src/terminal/components/theme.ts'

function event(type: string, data: unknown): SessionEvent {
  return { type, data, ignorable: type.startsWith('plugin:') || undefined } as SessionEvent
}

function call(callId: string, name: string, args: unknown): SessionEvent {
  return event('tool/call', { callId, name, arguments: JSON.stringify(args) })
}

function result(callId: string, isError = false, meta?: unknown): SessionEvent {
  return event('tool/result', { message: { source: { kind: 'tool', callId }, isError, content: [] }, meta })
}

const plan = call('plan', 'dsh_decide', {
  intent: { goal: 'Review two modules' },
  decision: { kind: 'delegate', plan: { tasks: [
    { id: 'alpha', objective: 'Review module A' },
    { id: 'beta', objective: 'Review module B' },
  ] } },
})

function catalog(name: string): SessionEvent {
  return event('subagent/catalog', { name, version: 3, childId: `session-${name}`, label: `Short ${name}`, mode: 'continuable' })
}

function settled(name: string, stopReason?: string): SessionEvent {
  return event('user/message', {
    id: `finished-${name}`,
    source: { kind: 'subagent-settled', senderSessionId: `session-${name}`, stopReason, summary: `Outcome of ${name}` },
    content: [{ type: 'text', text: 'Settlement notice' }, { type: 'text', text: 'Its closing message:' },
      { type: 'text', text: 'Review ready' }, { type: 'reasoning', text: 'PRIVATE TRACE' }],
  })
}

function transcript(events: SessionEvent[] = []) {
  const chat = new Container()
  const activity = new ChildActivity(createPalette(false), row => chat.addChild(row))
  function append(...batch: SessionEvent[]): void {
    for (const entry of batch) {
      if (entry.type === 'tool/call') activity.toolCall(entry.data)
      else activity.observe(entry)
    }
  }
  append(...events)
  return { append, read: (width = 100) => chat.render(width).join('\n') }
}

test('live and replayed child activity follows session ids, inbox delivery and accepted assessments', () => {
  const events = [plan, result('plan'), call('a', 'subagent', { name: 'alpha' }), catalog('alpha'), result('a'), catalog('beta')]
  const live = transcript(events)
  assert.match(live.read(), /alpha · Running · Review module A/u)
  assert.doesNotMatch(live.read(), /Completed|Verified/u)
  const update = {
    id: 'progress', source: { kind: 'agent-message', senderSessionId: 'session-beta' },
    content: [{ type: 'text', text: 'Agent beta sent a message: ' }, { type: 'reasoning', text: 'PRIVATE TRACE' },
      { type: 'text', text: 'Found\n2 issues\x1b[31m' }],
  }
  const pending = event('agent/inbox/spliced', { inserted: [update] })
  live.append(pending)
  assert.match(live.read(), /beta · Running · Review module B\n  Found 2 issues\\x1b/u)
  const outcomes = [settled('alpha', 'completed'), settled('beta', 'error'), event('user/message', update)]
  live.append(...outcomes)
  assert.match(live.read(), /alpha · Completed · awaiting review · Review module A\n  Review ready/u)
  assert.match(live.read(), /beta · Failed \(error\) · Review module B/u)
  assert.doesNotMatch(live.read(), /PRIVATE TRACE|\x1b|sent a message/u)
  const review = [call('review', 'dsh_assess', { id: 'alpha', status: 'verified', conclusion: 'Tests passed' }), result('review')]
  live.append(...review)
  assert.match(live.read(), /alpha · Verified · Review module A\n  Tests passed/u)
  assert.equal(live.read().match(/Subagent /gu)?.length, 2)
  const replay = transcript([...events, pending, ...outcomes, ...review])
  assert.equal(replay.read(), live.read())
  assert.ok(replay.read(28).split('\n').every(line => visibleWidth(line) <= 28))
})

test('historical child activity replays launch failures and reviews under the original objectives', () => {
  const oldPlan = call('old', 'pi_decide', { decision: { kind: 'delegate', plan: { tasks: [
    { id: 'alpha', objective: 'Inspect A' }, { id: 'beta', objective: 'Inspect B' },
  ] } } })
  const history = [oldPlan, result('old'), call('wave', 'pi_dispatch', {}), catalog('alpha'), result('wave', false, { failed: ['beta'] })]
  const view = transcript([...history, settled('alpha', 'completed'), call('review', 'pi_assess', { id: 'alpha', status: 'verified' }), result('review')])
  assert.match(view.read(), /alpha · Verified · Inspect A/u)
  assert.match(view.read(), /beta · Failed to start · Inspect B/u)
  const chat = new Container()
  const activity = new ChildActivity(createPalette(false), row => chat.addChild(row))
  for (const entry of history) activity.seed(entry)
  activity.observe(settled('alpha', 'completed'))
  assert.match(chat.render(100).join('\n'), /alpha · Completed · awaiting review · Inspect A/u)
})

test('failed plan, launch and assessment do not imply an active or verified child', () => {
  const view = transcript([plan, result('plan', true)])
  assert.equal(view.read(), '')
  view.append(plan, result('plan'), call('start', 'subagent_fork', { name: 'alpha' }), result('start', true))
  assert.match(view.read(), /alpha · Failed to start/u)
  assert.match(view.read(), /beta · Planned/u)
  view.append(catalog('beta'), settled('beta', 'completed'), call('review', 'dsh_assess', { id: 'beta', status: 'verified' }), result('review', true))
  assert.match(view.read(), /beta · Completed · awaiting review/u)
  assert.doesNotMatch(view.read(), /Verified/u)
  view.append(call('hold', 'dsh_assess', { id: 'beta', status: 'blocked', conclusion: 'Missing evidence' }), result('hold'))
  assert.match(view.read(), /beta · Blocked · Review module B\n  Missing evidence/u)
})

test('the accepted tree can precede the plan receipt and dispatch can partially fail', () => {
  const view = transcript([plan, event('plugin:timeline/tree', { tree: { id: 'selected', tasks: [
    { id: 'beta', status: 'pending', done: [0, 1], note: 'Queued for review' },
  ] } }), result('plan', false, { tree: 'selected' }), call('wave', 'dsh_dispatch', {}), catalog('alpha'),
  result('wave', false, { failed: ['beta'] }), event('plugin:timeline/tree', { tree: { id: 'other', tasks: [
    { id: 'beta', status: 'done', done: [1, 1], note: 'Other tree' },
  ] } })])
  assert.match(view.read(), /alpha · Running/u)
  assert.match(view.read(), /beta · Failed to start · Review module B\n  Timeline pending 0\/1 · Queued for review/u)
  assert.doesNotMatch(view.read(), /Other tree/u)
})

test('turn views retain earlier objectives only for children with a visible update', () => {
  const chat = new Container()
  const activity = new ChildActivity(createPalette(false), row => chat.addChild(row))
  for (const entry of [plan, result('plan'), catalog('alpha'), catalog('beta')]) activity.seed(entry)
  assert.deepEqual(chat.render(100), [])
  activity.observe(settled('beta', 'aborted'))
  assert.match(chat.render(100).join('\n'), /beta · Failed \(aborted\) · Review module B/u)
  assert.doesNotMatch(chat.render(100).join('\n'), /alpha/u)
})

test('a failed wave marks only the assignments named by DSH error receipts', () => {
  const view = transcript([plan, result('plan'), call('dispatch', 'dsh_dispatch', {}), event('tool/result', {
    message: { source: { callId: 'dispatch' }, isError: true, content: [{ type: 'text', text: 'Error: [{"id":"beta","error":"denied"}]' }] },
  })])
  assert.match(view.read(), /alpha · Planned/u)
  assert.match(view.read(), /beta · Failed to start/u)
})

test('native catalog labels work without a plan or Timeline and legacy notices never imply success', () => {
  const view = transcript([catalog('solo'), settled('solo')])
  assert.match(view.read(), /solo · Settled · Short solo\n  Outcome of solo/u)
  assert.doesNotMatch(view.read(), /Verified|Completed|Timeline/u)
})

test('Timeline task updates complement execution and do not replace verification', () => {
  const view = transcript([plan, result('plan'), catalog('alpha')])
  view.append(event('plugin:timeline/tree', { tree: { tasks: [
    { id: 'unassigned', status: 'active', note: 'unrelated' },
    { id: 'alpha', status: 'active', done: [1, 3], note: 'Checked schemas' },
  ] } }))
  assert.match(view.read(), /Timeline active 1\/3 · Checked schemas/u)
  assert.doesNotMatch(view.read(), /unrelated/u)
  view.append(call('timeline', 'timeline_tasks', { tasks: [{ id: 'alpha' }] }), result('timeline', false, {
    timeline: { version: 1, tasks: [{ id: 'alpha', status: 'done', after: 1, note: 'Report ready' }] },
  }))
  assert.match(view.read(), /alpha · Running · Review module A\n  Timeline done 100% · Report ready/u)
  assert.doesNotMatch(view.read(), /Verified|Completed|Checked schemas/u)
})
