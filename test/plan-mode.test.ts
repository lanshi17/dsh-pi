/**
 * Host plan mode: log-state detection and the prompt strip.
 * @module dsh-pi/test/plan-mode
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { PLAN_MODE_LINE, planModeActive } from '../src/terminal/chat/plan-mode.ts'
import { PlanModeComponent } from '../src/terminal/components/transcript.ts'
import { createPalette } from '../src/terminal/components/theme.ts'

function event(seq: number, type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { seq, type, data, time: 0 } as unknown as SessionEvent
}

test('planModeActive reads the newest plan/mode event', () => {
  assert.equal(planModeActive([]), false)
  assert.equal(planModeActive([event(1, 'plan/mode', { active: true })]), true)
  assert.equal(planModeActive([event(1, 'plan/mode', { active: true }), event(2, 'plan/mode', { active: false })]), false)
  assert.equal(planModeActive([event(1, 'plan/mode', { active: false }), event(2, 'plan/mode', { active: true })]), true)
  assert.equal(planModeActive([
    event(1, 'plan/mode', { active: true }),
    event(2, 'user/message', { content: [], source: { kind: 'user' } }),
  ]), true)
  assert.equal(planModeActive([event(1, 'plan/mode')]), false)
})

test('the plan strip renders only while active', () => {
  const strip = new PlanModeComponent(createPalette(false))
  assert.deepEqual(strip.render(80), [])
  strip.update(true)
  const rows = strip.render(80)
  assert.equal(rows.length, 1)
  assert.match(rows[0] ?? '', /Plan mode/u)
  assert.match(rows[0] ?? '', /\/plan off/u)
  strip.update(false)
  assert.deepEqual(strip.render(80), [])
})

test('the strip truncates to the terminal width', () => {
  const strip = new PlanModeComponent(createPalette(false))
  strip.update(true)
  const row = strip.render(20)[0] ?? ''
  assert.ok(visibleWidth(row) <= 20, `row is ${String(visibleWidth(row))} cells`)
})

test('the strip text names the approval tool', () => {
  assert.match(PLAN_MODE_LINE, /exit_plan_mode/u)
  assert.match(PLAN_MODE_LINE, /\/plan off/u)
})
