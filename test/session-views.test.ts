/**
 * Pure session views behind `/tokens`, `/trace`, `/tips`, `/recap` and `/init`.
 * @module dsh-pi/test/session-views
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  INIT_PROMPT,
  jobRows,
  RECAP_PROMPT,
  clockLabel,
  tipLines,
  timelineRows,
  tokenSummary,
  traceEntries,
  traceRows,
} from '../src/terminal/chat/session/session-views.ts'
import { DEFAULT_INIT_SKILL } from '../src/terminal/core/config.ts'

function event(seq: number, type: string, time = 1_700_000_000_000 + seq * 1_000): SessionEvent {
  return { seq, type, time } as unknown as SessionEvent
}

test('the trace keeps the newest events in log order', () => {
  const events = Array.from({ length: 10 }, (_, index) => event(index, index % 2 === 0 ? 'user/message' : 'assistant/message'))
  const entries = traceEntries(events, 4)
  assert.deepEqual(entries.map(entry => entry.seq), [6, 7, 8, 9])
  assert.equal(entries[0]?.type, 'user/message')
  assert.deepEqual(traceEntries([], 10), [])
})

test('trace rows carry seq, clock time and type', () => {
  const rows = traceRows(traceEntries([event(42, 'session/title', 0)]))
  assert.equal(rows.length, 1)
  assert.match(rows[0]?.text ?? '', /^\s*42\s+\d{2}:\d{2}:\d{2}  session\/title$/u)
  assert.equal(rows[0]?.selectable, false)
  assert.equal(clockLabel(0), new Date(0).toTimeString().slice(0, 8))
})

test('the token summary reports usage, cache and context', () => {
  const text = tokenSummary(
    { input: 36_386, output: 4_153, cacheRead: 373_248, cacheWrite: 0, reasoning: 180, webSearch: 4, webFetch: 3, imageSearch: 1, byStep: new Map() },
    { used: 32_090, window: 1_000_000 },
  )
  assert.match(text, /input 36k · output 4\.2k/u)
  assert.match(text, /read 373k · write 0 · hit 91%/u)
  assert.match(text, /Context  32k \/ 1.0m \(3%\)/u)
  assert.match(tokenSummary({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, webSearch: 0, webFetch: 0, imageSearch: 0, byStep: new Map() }), /window unknown/u)
})

test('recap and init prompts state their boundaries', () => {
  assert.match(RECAP_PROMPT, /Recap this session/u)
  assert.match(RECAP_PROMPT, /Do not edit files/u)
  assert.match(INIT_PROMPT, /BTAE project/u)
  assert.match(INIT_PROMPT, /btae-coding-agent/u)
  assert.match(INIT_PROMPT, /epe init/u)
  assert.match(INIT_PROMPT, /AGENTS\.md/u)
  assert.match(INIT_PROMPT, /merge into it instead of overwriting/u)
  assert.match(INIT_PROMPT, /git check-ignore/u)
  assert.equal(DEFAULT_INIT_SKILL, 'btae-coding-agent')
})

test('tips render as bullets', () => {
  assert.deepEqual(tipLines(['a', 'b']), ['- a', '- b'])
})

test('background jobs render status, label, kind and progress', () => {
  const rows = jobRows([
    {
      id: 'bash-1',
      kind: 'bash',
      label: 'npm test',
      status: 'running',
      progress: '2/3',
      startedAt: 0,
      output: { total: 0, earliest: 0 },
    } as never,
    {
      id: 'bash-2',
      kind: 'bash',
      label: 'lint',
      status: 'failed',
      detail: 'exit code: 1',
      startedAt: 0,
      output: { total: 0, earliest: 0 },
    } as never,
  ], () => '09:00:00')
  assert.match(rows[0]?.text ?? '', /^running\s+npm test · bash · 09:00:00 · 2\/3$/u)
  assert.equal(rows[0]?.tone, 'accent')
  assert.equal(rows[1]?.tone, 'error')
  assert.match(rows[1]?.text ?? '', /exit code: 1$/u)
})

test('the timeline lists selectable turns with time and snippet', () => {
  const rows = timelineRows([
    { turn: 1, at: 0, snippet: 'first' },
    { turn: 2, at: 0, snippet: 'second' },
  ], () => '10:00:00')
  assert.deepEqual(rows.map(row => row.text), [
    'turn 1 · 10:00:00 · first',
    'turn 2 · 10:00:00 · second',
  ])
  assert.ok(rows.every(row => row.selectable === true))
})
