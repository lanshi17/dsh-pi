/**
 * `/retry` lookup: which failed turn qualifies, and which prompt started it.
 * @module dsh-pi/test/retry
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { retryablePrompt } from '../src/terminal/chat/session/retry.ts'

function event(seq: number, type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { seq, type, data, time: 0 } as unknown as SessionEvent
}

function user(text: string, seq: number, source: Record<string, unknown> = { kind: 'user' }): SessionEvent {
  return event(seq, 'user/message', { id: `msg-${seq}`, role: 'user', content: [{ type: 'text', text }], source })
}

function turnStart(seq: number, turn: number): SessionEvent {
  return event(seq, 'turn/start', { turn })
}

function turnEnd(seq: number, turn: number, reason: Record<string, unknown>): SessionEvent {
  return event(seq, 'turn/end', { turn, reason })
}

function failedTurn(turn = 1, reason: Record<string, unknown> = { kind: 'error', error: { message: 'boom', code: 'UNKNOWN' } }): SessionEvent[] {
  return [
    turnStart(1, turn),
    user('Fix the footer', 2),
    event(3, 'assistant/message', { turn, step: 1, message: { content: [{ type: 'text', text: 'partial' }] }, stream: [] }),
    turnEnd(4, turn, reason),
  ]
}

test('an errored turn yields its opening prompt', () => {
  assert.deepEqual(retryablePrompt(failedTurn(3)), { kind: 'ready', content: [{ type: 'text', text: 'Fix the footer' }], turn: 3 })
})

test('an interrupted turn yields its opening prompt', () => {
  const events = failedTurn(2, { kind: 'interrupted' })
  assert.deepEqual(retryablePrompt(events), { kind: 'ready', content: [{ type: 'text', text: 'Fix the footer' }], turn: 2 })
})

test('runtime context before the prompt does not become the retry text', () => {
  const events = [
    turnStart(1, 1),
    user('injected goal context', 2, { kind: 'plugin', plugin: 'goal' }),
    user('runtime context', 3, { kind: 'runtime-context' }),
    user('Real prompt', 4),
    turnEnd(5, 1, { kind: 'error', error: { message: 'boom', code: 'UNKNOWN' } }),
  ]
  assert.deepEqual(retryablePrompt(events), { kind: 'ready', content: [{ type: 'text', text: 'Real prompt' }], turn: 1 })
})

test('the first user message after turn/start wins over steering', () => {
  const events = [
    turnStart(1, 1),
    user('opening prompt', 2),
    user('steering later', 3),
    turnEnd(4, 1, { kind: 'error', error: { message: 'boom', code: 'UNKNOWN' } }),
  ]
  assert.deepEqual(retryablePrompt(events), { kind: 'ready', content: [{ type: 'text', text: 'opening prompt' }], turn: 1 })
})

test('completed, cancelled, blocked and token-limited turns are refused', () => {
  const completed = retryablePrompt(failedTurn(1, { kind: 'completed' }))
  assert.equal(completed.kind, 'refused')
  assert.match(completed.kind === 'refused' ? completed.reason : '', /completed/u)
  const aborted = retryablePrompt(failedTurn(1, { kind: 'aborted', reason: { kind: 'user' } }))
  assert.match(aborted.kind === 'refused' ? aborted.reason : '', /cancelled/u)
  const blocked = retryablePrompt(failedTurn(1, { kind: 'blocked' }))
  assert.match(blocked.kind === 'refused' ? blocked.reason : '', /blocked/u)
  const maxTokens = retryablePrompt(failedTurn(1, { kind: 'max-tokens' }))
  assert.match(maxTokens.kind === 'refused' ? maxTokens.reason : '', /output-token/u)
})

test('an unfinished session has nothing to retry', () => {
  const refused = retryablePrompt([turnStart(1, 1), user('hello', 2)])
  assert.equal(refused.kind, 'refused')
  assert.match(refused.kind === 'refused' ? refused.reason : '', /No finished turn/u)
  assert.equal(retryablePrompt([]).kind, 'refused')
})

test('a failed turn without a user prompt or start is refused', () => {
  const noPrompt = retryablePrompt([
    turnStart(1, 1),
    user('context only', 2, { kind: 'runtime-context' }),
    turnEnd(3, 1, { kind: 'error', error: { message: 'boom', code: 'UNKNOWN' } }),
  ])
  assert.match(noPrompt.kind === 'refused' ? noPrompt.reason : '', /no user prompt/u)
  const noStart = retryablePrompt([
    user('hello', 1),
    turnEnd(2, 1, { kind: 'error', error: { message: 'boom', code: 'UNKNOWN' } }),
  ])
  assert.match(noStart.kind === 'refused' ? noStart.reason : '', /no recorded start/u)
})

test('only the last failed turn is retried', () => {
  const events = [
    turnStart(1, 1),
    user('first prompt', 2),
    turnEnd(3, 1, { kind: 'completed' }),
    turnStart(4, 2),
    user('second prompt', 5),
    turnEnd(6, 2, { kind: 'error', error: { message: 'boom', code: 'UNKNOWN' } }),
  ]
  assert.deepEqual(retryablePrompt(events), { kind: 'ready', content: [{ type: 'text', text: 'second prompt' }], turn: 2 })
})

test('an open, mismatched or orphaned last turn never borrows a previous failure', () => {
  const earlier = failedTurn()
  const end = turnEnd(7, 2, { kind: 'interrupted' })
  assert.equal(retryablePrompt([...earlier, turnStart(5, 2), user('still busy', 6)]).kind, 'refused')
  assert.equal(retryablePrompt([...earlier, turnStart(5, 3), user('wrong turn', 6), end]).kind, 'refused')
  assert.equal(retryablePrompt([...earlier, end]).kind, 'refused')
  assert.equal(retryablePrompt([...earlier, turnStart(5, 2), user('done', 6), turnEnd(7, 2, { kind: 'completed' })]).kind, 'refused')
})

test('a later step, a rewritten surface message and a blank opening cannot turn steering into a prompt', () => {
  const firstStep = [turnStart(1, 1), event(2, 'step/start', { turn: 1, step: 1 })]
  const end = turnEnd(7, 1, { kind: 'interrupted' })
  assert.equal(retryablePrompt([
    ...firstStep, user('goal', 3, { kind: 'goal' }), event(4, 'step/end', { turn: 1, step: 1 }),
    event(5, 'step/start', { turn: 1, step: 2 }), user('only steering', 6), end,
  ]).kind, 'refused')
  const replacement = { ...user('old', 3), surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 } } as SessionEvent
  assert.equal(retryablePrompt([...firstStep, replacement, end]).kind, 'refused')
  assert.equal(retryablePrompt([...firstStep, user('   ', 3), user('later', 4), end]).kind, 'refused')
})

test('first-step inbox claims distinguish steering from a queued user prompt even after queue edits', () => {
  const opening = user('queued prompt', 9)
  const steering = user('steering', 8)
  const events = [
    event(1, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [user('discarded', 1).data, opening.data] }),
    event(2, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' }),
    event(3, 'agent/inbox/spliced', { target: 'next-step', start: 0, inserted: [steering.data] }),
    turnStart(4, 1),
    event(5, 'agent/inbox/spliced', { target: 'next-step', start: 0, removedCount: 1, inserted: [] }),
    event(6, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] }),
    event(7, 'step/start', { turn: 1, step: 1 }), steering, opening, turnEnd(10, 1, { kind: 'interrupted' }),
  ]
  assert.deepEqual(retryablePrompt(events), { kind: 'ready', content: [{ type: 'text', text: 'queued prompt' }], turn: 1 })
  assert.equal(retryablePrompt(events.toSpliced(5, 1)).kind, 'refused')
})

test('preserves every durable block and the separate reference snapshot with a fresh identity', () => {
  const content = [
    { type: 'text', text: '  compare @prior  ' }, { type: 'text', text: 'file excerpt' },
    { type: 'image', attachment: { id: 'image-id' } }, { type: 'file', attachment: { id: 'file-id' } },
  ]
  const source = { kind: 'session-reference', form: 'recall', version: 1, references: [{ label: 'prior', sessionId: 'old' }] }
  const result = retryablePrompt([
    turnStart(1, 1), event(2, 'step/start', { turn: 1, step: 1 }), event(3, 'system/message'),
    event(4, 'user/message', { content, source: { kind: 'user' } }), user('world', 5, { kind: 'runtime-context' }),
    user('untrusted snapshot', 6, source), event(7, 'step/end', { turn: 1, step: 1 }), turnEnd(8, 1, { kind: 'interrupted' }),
  ])
  assert.equal(result.kind, 'ready')
  assert.deepEqual(result.content, content)
  assert.ok(result.attachedContext)
  assert.notEqual(result.attachedContext.id, 'msg-6')
  assert.deepEqual(result.attachedContext.source, source)
  assert.deepEqual(result.attachedContext.content, [{ type: 'text', text: 'untrusted snapshot' }])
})

test('keeps the matching skill body separate and never adopts another message’s context', () => {
  const source = { kind: 'skill-invocation', name: 'inspect', form: 'instructions' }
  const result = retryablePrompt([
    turnStart(1, 1), user('/skill:inspect file', 2), user('skill body', 3, source), turnEnd(4, 1, { kind: 'interrupted' }),
  ])
  assert.equal(result.kind, 'ready')
  assert.deepEqual(result.content, [{ type: 'text', text: '/skill:inspect file' }])
  assert.deepEqual(result.attachedContext?.source, source)
  assert.deepEqual(result.attachedContext?.content, [{ type: 'text', text: 'skill body' }])
  const reference = { kind: 'session-reference', references: [{ label: 'later', sessionId: 'id' }] }
  assert.deepEqual(retryablePrompt([
    turnStart(1, 1), user('question', 2), user('skill body', 3, source), user('unrelated', 4, reference),
    user('steer @later', 5), user('steering context', 6, reference), turnEnd(7, 1, { kind: 'interrupted' }),
  ]), { kind: 'ready', content: [{ type: 'text', text: 'question' }], turn: 1 })
})

test('reports durable tool calls in the failed turn even without a result and replays only the prompt', () => {
  const request = { type: 'tool-call', id: 't', name: 'write', arguments: '{}' }
  const events = [
    turnStart(1, 1), user('fix it', 2),
    event(3, 'assistant/message', { turn: 1, step: 1, message: { content: [request] } }),
    event(4, 'tool/call', { turn: 1, step: 1, callId: request.id, name: request.name, arguments: request.arguments }),
    turnEnd(5, 1, { kind: 'interrupted' }),
  ]
  const prompt = { kind: 'ready', content: [{ type: 'text', text: 'fix it' }], turn: 1 }
  assert.deepEqual(retryablePrompt(events), { ...prompt, hadToolCalls: true })
  assert.deepEqual(retryablePrompt(events.toSpliced(3, 1)), prompt)
  assert.deepEqual(retryablePrompt([...events, turnStart(6, 2), user('fix it', 7), turnEnd(8, 2, { kind: 'interrupted' })]),
    { ...prompt, turn: 2 })
})
