import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  MAX_PREVIEW_CHARS,
  MAX_PREVIEW_LINES,
  summarizeSessionPreview,
} from '../src/terminal/chat/session/session-preview.ts'

function event(type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { type, data, seq: 0, time: 0 } as unknown as SessionEvent
}

function user(text: string, kind = 'user'): SessionEvent {
  return event('user/message', {
    content: [{ type: 'text', text }],
    ...(kind === 'user' ? { source: { kind: 'user' } } : { source: { kind, plugin: kind } }),
  })
}

function assistant(text: string): SessionEvent {
  return event('assistant/message', {
    turn: 1,
    step: 1,
    message: { content: [{ type: 'text', text }] },
    stream: [],
  })
}

test('summarizeSessionPreview shows the last messages oldest-first', () => {
  const events = [
    user('first question'),
    assistant('first answer'),
    event('tool/call', { callId: 'c1', name: 'read', arguments: '{}' }),
    event('tool/result', { message: { source: { callId: 'c1' }, content: [{ type: 'text', text: 'noise' }] } }),
    user('second question'),
    assistant('second answer'),
  ]
  assert.deepEqual(summarizeSessionPreview(events), [
    'You: first question',
    'Assistant: first answer',
    'You: second question',
    'Assistant: second answer',
  ])
})

test('summarizeSessionPreview keeps only the tail and caps excerpts', () => {
  const events = Array.from({ length: 10 }, (_, index) => user(`question ${String(index)}`))
  const preview = summarizeSessionPreview(events)
  assert.equal(preview.length, MAX_PREVIEW_LINES)
  assert.equal(preview[0], 'You: question 5')
  assert.equal(preview.at(-1), 'You: question 9')
  const long = summarizeSessionPreview([user('x'.repeat(500))])[0] ?? ''
  assert.ok(long.endsWith('…'))
  assert.ok(long.length <= 'You: '.length + MAX_PREVIEW_CHARS + 1)
})

test('summarizeSessionPreview prefixes local timestamps on request', () => {
  const timed = { ...user('timed prompt'), time: new Date(2026, 10, 30, 9, 5).getTime() } as SessionEvent
  const preview = summarizeSessionPreview([timed], 5, true)
  assert.equal(preview.length, 1)
  assert.match(preview[0] ?? '', /^11-30 09:05  You: timed prompt$/u)
  assert.deepEqual(summarizeSessionPreview([timed]), ['You: timed prompt'], 'timestamps stay opt-in')
})

test('summarizeSessionPreview skips injected context and empty bodies', () => {
  const events = [
    user('real prompt'),
    user('goal continuation', 'goal'),
    assistant('   '),
  ]
  assert.deepEqual(summarizeSessionPreview(events), ['You: real prompt'])
  assert.deepEqual(summarizeSessionPreview([]), [])
})
