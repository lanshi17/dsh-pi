import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { latestTodos } from '../src/terminal/core/todo.js'
import { eventCounts, shortSession } from '../src/terminal/components/panels.js'

function event(type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { type, data } as unknown as SessionEvent
}

test('shortSession keeps short ids and folds long ones', () => {
  assert.equal(shortSession('main'), 'main')
  const long = 'main-session-0694bf75-31e3-452e-82fd-d28a2251ad7d'
  assert.equal(shortSession(long), 'main-session-0…51ad7d')
})

test('latestTodos reads the last todo/write snapshot', () => {
  const events = [
    event('todo/write', { todos: [{ content: 'old', status: 'pending' }] }),
    event('turn/start'),
    event('todo/write', { todos: [
      { content: 'write tests', status: 'completed' },
      { content: 'ship it', status: 'in_progress' },
    ] }),
  ]
  assert.deepEqual(latestTodos(events), [
    { content: 'write tests', status: 'completed' },
    { content: 'ship it', status: 'in_progress' },
  ])
  assert.deepEqual(latestTodos([]), [])
})

test('latestTodos shared with DSH Hub and stats resets at a turn boundary', () => {
  const events = [
    event('todo/write', { todos: [{ content: 'write tests', status: 'in_progress' }] }),
    event('turn/start'),
  ]
  assert.deepEqual(latestTodos(events), [])
})

test('eventCounts folds turns, steps, tool calls and messages', () => {
  const events = [
    event('turn/start'),
    event('step/start'),
    event('tool/call'),
    event('assistant/message'),
    event('turn/end'),
    event('turn/start'),
  ]
  assert.deepEqual(eventCounts(events), { turns: 2, steps: 1, toolCalls: 1, assistant: 1 })
})
