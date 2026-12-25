import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { searchTranscript } from '../src/terminal/chat/workspace/search.ts'

function event(type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { type, data, time: 0 } as unknown as SessionEvent
}

const events: SessionEvent[] = [
  event('turn/start', { turn: 3 }),
  event('user/message', {
    content: [{ type: 'text', text: 'Fix the token bug in the footer' }],
    source: { kind: 'user' },
  }),
  event('user/message', {
    content: [{ type: 'text', text: 'injected goal mentions token' }],
    source: { kind: 'plugin', plugin: 'goal' },
  }),
  event('assistant/message', {
    turn: 3,
    step: 1,
    message: { content: [{ type: 'reasoning', text: 'PRIVATE TRACE' }, { type: 'text', text: 'The TOKEN meter keeps a cache' }] },
    stream: [],
  }),
  event('tool/call', { callId: 'c1', name: 'grep', arguments: '{"pattern":"token"}' }),
  event('tool/result', {
    message: { source: { callId: 'c1' }, content: [{ type: 'text', text: 'src/footer.ts: token meter' }] },
  }),
  event('developer/message', { message: { content: [{ type: 'text', text: 'token instructions' }] } }),
  event('turn/end', { turn: 3, reason: { kind: 'completed' } }),
]

test('searchTranscript finds prompts, replies, tool calls and results', () => {
  const { matches, total } = searchTranscript(events, 'token')
  assert.equal(total, 4, 'injected context and developer messages are not searched')
  assert.deepEqual(matches.map(match => match.role), ['you', 'assistant', 'tool', 'result'])
  assert.deepEqual(matches.map(match => match.turn), [3, 3, 3, 3])
  for (const match of matches) assert.match(match.snippet.toLowerCase(), /token/u)
  assert.equal(searchTranscript(events, 'PRIVATE TRACE').total, 0)
  assert.doesNotMatch(matches[1]!.snippet, /PRIVATE TRACE/u)
})

test('searchTranscript is case-insensitive and keeps one row per event', () => {
  const upper = searchTranscript(events, 'TOKEN')
  assert.equal(upper.total, 4)
  const repeated = searchTranscript([
    event('assistant/message', {
      message: { content: [{ type: 'text', text: 'token token token' }] },
      stream: [],
    }),
  ], 'token')
  assert.equal(repeated.total, 1)
  assert.equal(repeated.matches[0]?.occurrences, 3)
  assert.equal(searchTranscript(events, 'token').matches[0]?.occurrences, 1)
})

test('searchTranscript caps rows while reporting the full total', () => {
  const many = Array.from({ length: 5 }, (_, index) => event('assistant/message', {
    turn: index + 1,
    message: { content: [{ type: 'text', text: `match ${String(index)}` }] },
    stream: [],
  }))
  const { matches, total } = searchTranscript(many, 'match', 2)
  assert.equal(total, 5)
  assert.equal(matches.length, 2)
})

test('searchTranscript snippets stay on one line and mark truncation', () => {
  const long = 'a'.repeat(200) + ' needle ' + 'b'.repeat(200)
  const { matches } = searchTranscript([
    event('assistant/message', { message: { content: [{ type: 'text', text: long }] }, stream: [] }),
  ], 'needle')
  const snippet = matches[0]?.snippet ?? ''
  assert.ok(snippet.startsWith('…'), snippet)
  assert.ok(snippet.endsWith('…'), snippet)
  assert.doesNotMatch(snippet, /\n/u)
  assert.ok(snippet.includes('needle'))
  assert.ok(snippet.length < 160, `snippet should stay short: ${String(snippet.length)}`)
})

test('searchTranscript restricts matches to one role', () => {
  assert.deepEqual(searchTranscript(events, 'token', 80, 'tool').matches.map(match => match.role), ['tool'])
  assert.equal(searchTranscript(events, 'token', 80, 'assistant').total, 1)
  assert.equal(searchTranscript(events, 'token', 80, 'you').total, 1)
  assert.equal(searchTranscript(events, 'token', 80, 'result').total, 1)
})

test('searchTranscript ignores an empty query', () => {
  assert.deepEqual(searchTranscript(events, '   '), { matches: [], total: 0 })
  assert.deepEqual(searchTranscript(events, 'absent'), { matches: [], total: 0 })
})

test('assistant search ignores hidden tool-call arguments and duplicates', () => {
  const hidden = searchTranscript([
    event('assistant/message', {
      turn: 1,
      message: {
        content: [
          { type: 'text', text: 'answer' },
          { type: 'tool-call', id: 'c1', name: 'bash', arguments: 'secret_arg' },
        ],
      },
    }),
    event('tool/call', { callId: 'c1', name: 'bash', arguments: 'secret_arg', turn: 1 }),
  ], 'secret_arg')
  assert.deepEqual(hidden.matches.map(match => match.role), ['tool'])
  assert.equal(hidden.total, 1)
})

test('searchTranscript normalizes whitespace in the query', () => {
  const result = searchTranscript([
    event('assistant/message', { message: { content: [{ type: 'text', text: 'foo   bar' }] }, stream: [] }),
  ], 'foo  bar')
  assert.equal(result.total, 1)
  assert.match(result.matches[0]?.snippet ?? '', /foo bar/u)
})
