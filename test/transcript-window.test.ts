import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { eventsAfterSeq, lastSeq } from '../src/terminal/chat/session/window.ts'

function event(seq: number, type = 'turn/start'): SessionEvent {
  return { type, seq, time: 0, data: { turn: seq } } as unknown as SessionEvent
}

test('lastSeq reports the newest durable sequence', () => {
  assert.equal(lastSeq([]), undefined)
  assert.equal(lastSeq([event(1), event(4), event(9)]), 9)
})

test('eventsAfterSeq refuses to replay cleared history', () => {
  const events = [event(1), event(2), event(5), event(8)]
  assert.deepEqual(eventsAfterSeq(events, undefined), events)
  const seq = (value: number): SessionEvent['seq'] => value as SessionEvent['seq']
  assert.deepEqual(eventsAfterSeq(events, seq(2)).map(item => item.seq), [5, 8])
  assert.deepEqual(eventsAfterSeq(events, seq(8)).map(item => item.seq), [])
  assert.deepEqual(eventsAfterSeq(events, seq(0)).map(item => item.seq), [1, 2, 5, 8])
})

test('eventsAfterSeq keeps events appended after a clear', () => {
  const before = [event(1), event(2)]
  const marker = lastSeq(before)
  const after = [...before, event(3), event(4)]
  assert.deepEqual(eventsAfterSeq(after, marker).map(item => item.seq), [3, 4])
})
