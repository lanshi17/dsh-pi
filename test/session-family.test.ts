/**
 * Session-family slicing: seeds must be contiguous, turn-closed prefixes;
 * tree rows follow one lineage.
 * @module dsh-pi/test/session-family
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionRecord } from '@deepseek-ai/dsh-session-query'
import {
  familyEntries,
  familyRows,
  forkSeed,
  rewindBoundary,
  snippet,
  turnChoices,
} from '../src/terminal/chat/session-family.ts'

function event(seq: number, type: string, data: unknown = {}): SessionEvent {
  return { seq, type, time: 1_700_000_000_000 + seq * 1_000, data } as unknown as SessionEvent
}

function user(seq: number, text: string, source = 'user'): SessionEvent {
  return event(seq, 'user/message', { content: [{ type: 'text', text }], source: { kind: source } })
}

/** Two closed turns: start/msg/end, start/msg/end. */
function twoTurns(): SessionEvent[] {
  return [
    event(0, 'session/start'),
    event(1, 'turn/start', { turn: 1 }),
    user(2, 'first prompt'),
    event(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    event(4, 'turn/start', { turn: 2 }),
    user(5, 'second prompt'),
    event(6, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ]
}

test('a whole-log fork copies the closed conversation', () => {
  const seed = forkSeed(twoTurns())
  assert.equal(seed.length, 7)
  assert.equal(seed.at(-1)?.type, 'turn/end')
})

test('a fork refuses an open turn, an empty log and a bad boundary', () => {
  const open = [...twoTurns().slice(0, 6)]
  assert.throws(() => forkSeed(open), /ends inside open turn 2/u)
  assert.throws(() => forkSeed([]), /no events/u)
  assert.throws(() => forkSeed([event(0, 'session/start')]), /no completed turn/u)
  assert.throws(() => forkSeed(twoTurns(), 1), /ends inside open turn 1/u)
  assert.throws(() => forkSeed(twoTurns(), 99), /past the last event/u)
  const broken = twoTurns()
  broken[3] = { ...broken[3], seq: 4 } as SessionEvent
  assert.throws(() => forkSeed(broken), /not contiguous/u)
})

test('rewind boundaries land just before the chosen turn', () => {
  const events = twoTurns()
  assert.equal(rewindBoundary(events, 2), 3, 'turn 2 starts at seq 4, so the copy ends at 3')
  assert.equal(rewindBoundary(events, 1), 0, 'rewinding before turn 1 leaves only the session start')
  assert.equal(forkSeed(events, 0).length, 1)
  assert.throws(() => rewindBoundary(events, 9), /no turn 9/u)
})

test('turn choices ignore injected context and keep prompt order', () => {
  const events = [
    event(0, 'turn/start', { turn: 1 }),
    user(1, '<system-reminder>session</system-reminder>'),
    user(2, 'real first prompt'),
    event(3, 'turn/end', { turn: 1 }),
    event(4, 'turn/start', { turn: 2 }),
    user(5, 'second\nprompt line'),
    event(6, 'turn/end', { turn: 2 }),
  ]
  assert.deepEqual(turnChoices(events).map(choice => [choice.turn, choice.snippet]), [
    [1, 'real first prompt'],
    [2, 'second prompt line'],
  ])
  assert.equal(snippet('x'.repeat(80)).length, 60)
})

function record(id: string, createdAt: number, parentSession?: string): SessionRecord {
  return {
    header: { id, createdAt, ...parentSession === undefined ? {} : { parentSession } },
    live: false,
    persisted: true,
  } as unknown as SessionRecord
}

test('the tree lays out ancestors and descendants, not siblings', () => {
  const records = [
    record('root', 1),
    record('child-a', 2, 'root'),
    record('child-b', 3, 'root'),
    record('grandchild', 4, 'child-a'),
  ]
  const entries = familyEntries(records, 'child-a')
  assert.deepEqual(entries.map(entry => [entry.id, entry.relation]), [
    ['root', 'parent'],
    ['child-a', 'current'],
    ['grandchild', 'child'],
  ])
  const rows = familyRows(entries, new Map([['root', 'Root']]), () => '09:00:00')
  assert.match(rows[0]?.text ?? '', /^↑ Root/u)
  assert.match(rows[1]?.text ?? '', /^● Untitled session/u)
  assert.equal(rows[2]?.tone, 'dim')
})
