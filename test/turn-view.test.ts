import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { turnViewRange, withinTurnView } from '../src/terminal/chat/session/turn-view.ts'

function event(seq: number, type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { seq, time: 0, type, data } as unknown as SessionEvent
}

const events: SessionEvent[] = [
  event(1, 'turn/start', { turn: 1 }),
  event(2, 'user/message', { content: [{ type: 'text', text: 'one' }], source: { kind: 'user' } }),
  event(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
  event(4, 'turn/start', { turn: 2 }),
  event(5, 'user/message', { content: [{ type: 'text', text: 'two' }], source: { kind: 'user' } }),
  event(6, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  event(7, 'turn/start', { turn: 3 }),
  event(8, 'user/message', { content: [{ type: 'text', text: 'three' }], source: { kind: 'user' } }),
]

test('turnViewRange returns the inclusive start/end window', () => {
  assert.deepEqual(turnViewRange(events, 1), { turn: 1, from: 1, to: 3 })
  assert.deepEqual(turnViewRange(events, 2), { turn: 2, from: 4, to: 6 })
})

test('turnViewRange caps a running turn at the current snapshot', () => {
  assert.deepEqual(turnViewRange(events, 3), { turn: 3, from: 7, to: 8 })
})

test('turnViewRange rejects an unknown turn', () => {
  assert.equal(turnViewRange(events, 9), undefined)
  assert.equal(turnViewRange([], 1), undefined)
})

test('withinTurnView keeps only events in the window', () => {
  const range = turnViewRange(events, 2)!
  assert.deepEqual(events.filter(item => withinTurnView(item, range)).map(item => item.seq), [4, 5, 6])
})
