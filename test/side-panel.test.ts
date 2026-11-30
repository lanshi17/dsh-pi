/**
 * Side panel and split layout: fixed height, ANSI-aware padding, and a
 * divider-width gap that keeps the transcript's own budget.
 * @module dsh-pi/test/side-panel
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SidePanel, SplitTranscript } from '../src/terminal/components/side-panel.ts'
import type { TranscriptViewport } from '../src/terminal/components/transcript-viewport.ts'
import { createPalette } from '../src/terminal/components/theme.ts'

const palette = createPalette(false)

test('the panel pads to its row count and wraps long lines', () => {
  const panel = new SidePanel(() => ['⬢ Session', 'x'.repeat(60)], () => 6, palette)
  const rows = panel.render(20)
  assert.equal(rows.length, 6)
  assert.match(rows[0] ?? '', /⬢ Session/u)
  assert.equal(rows[5], '', 'short content is padded to the row count')
  assert.ok(rows.every(row => row.length <= 20))
})

test('closed split renders the transcript at full width', () => {
  const transcript = {
    render: (width: number) => [`w=${width}`],
    renderWindow: () => ['unused'],
    invalidate: () => {},
  } as unknown as TranscriptViewport
  const panel = new SidePanel(() => ['p'], () => 1, palette)
  const split = new SplitTranscript(transcript, panel, () => 1, text => text, () => false)
  assert.deepEqual(split.render(80), ['w=80'])
})

test('open split keeps the height, pads the left, and draws the divider', () => {
  const transcript = {
    render: () => [''],
    renderWindow: (width: number, height: number) => {
      assert.ok(width < 80)
      return Array.from({ length: height }, (_, index) => `L${index}`)
    },
    invalidate: () => {},
  } as unknown as TranscriptViewport
  const panel = new SidePanel(() => ['P0', 'P1'], () => 3, palette)
  const split = new SplitTranscript(transcript, panel, () => 3, text => text, () => true)
  const rows = split.render(80)
  assert.equal(rows.length, 3)
  assert.match(rows[0] ?? '', /^L0\s+│ P0$/u)
  assert.match(rows[2] ?? '', /^L2\s+│\s*$/u)
})
