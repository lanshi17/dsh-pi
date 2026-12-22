/**
 * Working-indicator presets: every preset covers every timing bucket, and the
 * glyph resolver honours the selected preset.
 * @module dsh-pi/test/activity
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { visibleWidth } from '#omp-tui'
import {
  ACTIVITY_FLAVORS,
  ACTIVITY_FRAME_INTERVAL_MS,
  ACTIVITY_FRAMES,
  ACTIVITY_GLYPHS,
  ACTIVITY_PHASE_COLORS,
  activityFrame,
  runningPhaseGlyph,
  STATUS_PULSE_PERIOD_MS,
} from '../src/terminal/chat/timing.ts'

test('every activity preset names a glyph for every bucket', () => {
  for (const flavor of ACTIVITY_FLAVORS) {
    for (const bucket of ['ttft', 'thinking', 'responding', 'tools'] as const) {
      assert.equal(typeof ACTIVITY_GLYPHS[flavor][bucket], 'string')
      assert.notEqual(ACTIVITY_GLYPHS[flavor][bucket], '', `${flavor}.${bucket} is not empty`)
    }
  }
  assert.notEqual(ACTIVITY_GLYPHS.ohm.responding, ACTIVITY_GLYPHS.braille.responding)
})

test('the resolver uses the selected preset while running', () => {
  const events = [{ seq: 0, type: 'step/start', time: 0, data: { turn: 1, step: 1 } }] as unknown as SessionEvent[]
  assert.equal(runningPhaseGlyph(events, true, false, 'responding', ACTIVITY_GLYPHS.dots), ACTIVITY_GLYPHS.dots.responding)
  assert.equal(runningPhaseGlyph(events, true, false, 'thinking'), ACTIVITY_GLYPHS.ohm.thinking)
  assert.equal(runningPhaseGlyph(events, false, true, undefined, ACTIVITY_GLYPHS.braille), '⊙')
})

test('every activity preset ships a varied shape frame sequence', () => {
  for (const flavor of ACTIVITY_FLAVORS) {
    const frames = ACTIVITY_FRAMES[flavor]
    assert.ok(frames.length > 1)
    assert.ok(new Set(frames).size > 1, `${flavor} frames must vary in shape`)
    const width = visibleWidth(frames[0] ?? '')
    assert.ok(width > 1, `${flavor} fireworks need a multi-cell bloom`)
    assert.ok(frames.every(frame => visibleWidth(frame) === width), `${flavor} frames keep a stable width`)
    assert.equal(activityFrame(flavor, 'thinking', 0).frame, frames[0])
  }
  assert.notEqual(activityFrame('ohm', 'responding', 0).frame, activityFrame('braille', 'responding', 0).frame)
})

test('activityFrame cycles shapes while keeping one stable color per phase', () => {
  const first = activityFrame('braille', 'thinking', 0)
  const nextShape = activityFrame('braille', 'thinking', ACTIVITY_FRAME_INTERVAL_MS)
  assert.notEqual(nextShape.frame, first.frame)
  assert.equal(activityFrame('braille', 'thinking', STATUS_PULSE_PERIOD_MS).color, first.color)
  assert.equal(first.color, ACTIVITY_PHASE_COLORS.thinking)
  assert.notEqual(ACTIVITY_PHASE_COLORS.tools, ACTIVITY_PHASE_COLORS.thinking)
})
