/**
 * `/todo`: folding the latest snapshot and rendering the panel rows.
 * @module dsh-pi/test/todo
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { latestTodos, todoRows } from '../src/terminal/chat/todo.ts'

function write(todos: unknown): SessionEvent {
  return { type: 'todo/write', data: { todos } } as unknown as SessionEvent
}

test('latestTodos returns the newest valid snapshot', () => {
  assert.deepEqual(latestTodos([]), [])
  const events = [
    write([{ content: 'first', status: 'pending' }]),
    { type: 'user/message', data: {} } as unknown as SessionEvent,
    write([
      { content: 'one', status: 'completed' },
      { content: 'two', status: 'in_progress' },
    ]),
  ]
  assert.deepEqual(latestTodos(events), [
    { content: 'one', status: 'completed' },
    { content: 'two', status: 'in_progress' },
  ])
})

test('latestTodos drops malformed entries and bad snapshots', () => {
  const events = [
    write([{ content: '', status: 'pending' }, { content: 'ok', status: 'bogus' }, { content: 'good', status: 'pending' }]),
  ]
  assert.deepEqual(latestTodos(events), [{ content: 'good', status: 'pending' }])
  assert.deepEqual(latestTodos([{ type: 'todo/write', data: { todos: 'nope' } } as unknown as SessionEvent]), [])
})

test('todoRows renders counts and one glyph per entry', () => {
  const rows = todoRows([
    { content: 'write tests', status: 'completed' },
    { content: 'wire command', status: 'in_progress' },
    { content: 'docs', status: 'pending' },
  ])
  const text = rows.map(row => row.text).join('\n')
  assert.match(text, /1\/3 done · 1 in progress/u)
  assert.match(text, /● write tests/u)
  assert.match(text, /◐ wire command/u)
  assert.match(text, /○ docs/u)
  assert.match(todoRows([]).map(row => row.text).join('\n'), /No todos yet\./u)
})

test('latestTodos resets at a turn boundary', () => {
  const events = [
    write([{ content: 'old', status: 'pending' }]),
    { type: 'turn/start', data: { turn: 2 } } as unknown as SessionEvent,
  ]
  assert.deepEqual(latestTodos(events), [])
  const withNewWrite = [
    ...events,
    write([{ content: 'new', status: 'in_progress' }]),
  ]
  assert.deepEqual(latestTodos(withNewWrite), [{ content: 'new', status: 'in_progress' }])
})
