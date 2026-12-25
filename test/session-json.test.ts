import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { renderSessionJson } from '../src/terminal/chat/session/session-json.ts'

function event(seq: number): SessionEvent {
  return { seq, time: seq, type: 'turn/start', data: { turn: seq } } as unknown as SessionEvent
}

test('renderSessionJson writes header metadata plus the event array', () => {
  const events = [event(1), event(2)]
  const text = renderSessionJson(events, {
    sessionId: 'main',
    title: 'Notes',
    cwd: '/workspace',
    createdAt: 1000,
    exportedAt: 2000,
  })
  const parsed = JSON.parse(text)
  assert.equal(parsed.sessionId, 'main')
  assert.equal(parsed.title, 'Notes')
  assert.equal(parsed.cwd, '/workspace')
  assert.deepEqual(parsed.events, events)
  assert.ok(text.endsWith('\n'))
})

test('renderSessionJson keeps an empty event list explicit', () => {
  const parsed = JSON.parse(renderSessionJson([], {
    sessionId: 'main', title: '', cwd: '/w', createdAt: 1, exportedAt: 2,
  }))
  assert.deepEqual(parsed.events, [])
})
