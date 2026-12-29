import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { renderSessionJsonl } from '../src/terminal/chat/session/session-jsonl.ts'

function event(seq: number, type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { seq, time: seq, type, data } as unknown as SessionEvent
}

test('renderSessionJsonl writes one parseable event per line', () => {
  const events = [
    event(1, 'turn/start', { turn: 1 }),
    event(2, 'user/message', { content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }),
  ]
  const text = renderSessionJsonl(events)
  const lines = text.trimEnd().split('\n')
  assert.equal(lines.length, 2)
  assert.deepEqual(lines.map(line => JSON.parse(line)), events)
  assert.ok(text.endsWith('\n'))
})

test('renderSessionJsonl returns an empty string for an empty log', () => {
  assert.equal(renderSessionJsonl([]), '')
})
