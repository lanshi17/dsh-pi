/**
 * Working-indicator presets: every preset covers every timing bucket, and the
 * glyph resolver honours the selected preset.
 * @module dsh-pi/test/activity
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { ACTIVITY_FLAVORS, ACTIVITY_GLYPHS, runningPhaseGlyph } from '../src/terminal/chat/timing.ts'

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
