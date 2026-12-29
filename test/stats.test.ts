/**
 * `/stats`: session aggregation and row rendering.
 * @module dsh-pi/test/stats
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { computeStats, formatDuration, statsRows } from '../src/terminal/chat/automation/stats.ts'

function event(type: string, time: number, data: Record<string, unknown> = {}): SessionEvent {
  return { type, time, data } as unknown as SessionEvent
}

const tokens = {
  input: 1200, output: 400, cacheRead: 300, cacheWrite: 100,
  reasoning: 80, webSearch: 4, webFetch: 1, imageSearch: 2, byStep: new Map(),
}

test('computeStats counts turns, steps, messages and tools', () => {
  const stats = computeStats([
    event('turn/start', 1000, { turn: 1 }),
    event('user/message', 1100),
    event('assistant/message', 2000, { turn: 1, step: 1 }),
    event('tool/result', 2100),
    event('turn/start', 3000, { turn: 2 }),
    event('assistant/message', 4000, { turn: 2, step: 1 }),
    event('assistant/message', 5000, { turn: 2, step: 2 }),
    event('assistant/chunk', 5100),
  ], tokens)
  assert.equal(stats.turns, 2)
  assert.equal(stats.steps, 3)
  assert.equal(stats.userMessages, 1)
  assert.equal(stats.assistantMessages, 3)
  assert.equal(stats.toolCalls, 1)
  assert.equal(stats.durationMs, 4100)
  assert.equal(stats.input, 1200)
  assert.equal(stats.cacheRead, 300)
  assert.equal(stats.cacheHitRate, 19)
  const text = statsRows(stats).map(row => row.text).join('\n')
  assert.match(text, /input 1\.2k · output 400 \(reasoning 80\)/u)
  assert.match(text, /read 300 · write 100 · hit 19%/u)
  assert.match(text, /web search 4 · fetch 1 · image search 2/u)
})

test('formatDuration and statsRows render readable values', () => {
  assert.equal(formatDuration(0), '0s')
  assert.equal(formatDuration(12_400), '12s')
  assert.equal(formatDuration(62_000), '1m 02s')
  const rows = statsRows({
    turns: 2, steps: 3, userMessages: 1, assistantMessages: 3, toolCalls: 4,
    durationMs: 62_000, ...tokens,
  })
  const text = rows.map(row => row.text).join('\n')
  assert.match(text, /turns {7}2/u)
  assert.match(text, /tools {7}4 calls/u)
  assert.match(text, /elapsed {5}1m 02s/u)
})
