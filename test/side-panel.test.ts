/**
 * Side panel and split layout: fixed height, ANSI-aware padding, and a
 * divider-width gap that keeps the transcript's own budget.
 * @module dsh-pi/test/side-panel
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import { SidePanel, SplitTranscript } from '../src/terminal/components/layout/side-panel.ts'
import type { TranscriptViewport } from '../src/terminal/components/transcript/transcript-viewport.ts'

test('the panel pads to its row count and wraps long lines', () => {
  const panel = new SidePanel(() => ['⬢ Session', 'x'.repeat(60)], () => 6)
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
  const panel = new SidePanel(() => ['p'], () => 1)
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
  const panel = new SidePanel(() => ['P0', 'P1'], () => 3)
  const split = new SplitTranscript(transcript, panel, () => 3, text => text, () => true)
  const rows = split.render(80)
  assert.equal(rows.length, 3)
  assert.match(rows[0] ?? '', /^L0\s+│ P0$/u)
  assert.match(rows[2] ?? '', /^L2\s+│\s*$/u)
})

test('the open panel keeps the latest message visible and stacks below narrow conversations', () => {
  const transcript = {
    renderWindow: (width: number) => ['old', 'middle', 'recent', `latest at ${width}`],
  } as unknown as TranscriptViewport
  const panel = new SidePanel(() => ['Session'], () => 3)
  const split = new SplitTranscript(transcript, panel, () => 3, text => text, () => true)
  assert.deepEqual(split.render(42), ['recent', 'latest at 42', 'Session'])
  assert.match(split.render(80).at(-1) ?? '', /^latest at 52\s+│/u)

  const tallPanel = new SidePanel(() => ['Session', 'Model'], () => 8)
  const tallSplit = new SplitTranscript(transcript, tallPanel, () => 8, text => text, () => true)
  const stacked = tallSplit.render(42)
  assert.equal(stacked.length, 8)
  assert.ok(stacked.includes('─'.repeat(42)), 'stacked narrow panel must carry a horizontal hairline divider')
})

test('the right-hand rail reserves one third of the screen and reports its bounds', () => {
  const transcript = {
    render: () => [''],
    renderWindow: (width: number, height: number) => Array.from({ length: height }, () => 'x'.repeat(width)),
    invalidate: () => {},
  } as unknown as TranscriptViewport
  const panel = new SidePanel(() => ['P'], () => 4)
  const split = new SplitTranscript(transcript, panel, () => 4, text => text, () => true)
  assert.equal(split.panelWidth(120), 40)
  assert.equal(split.panelWidth(96), 32)
  assert.equal(split.panelWidth(80), 26)
  assert.deepEqual(split.panelBounds(120), { x: 80, y: 0, width: 40, height: 4 })
  assert.deepEqual(split.panelBounds(42), { x: 0, y: 2, width: 42, height: 2 })
})

test('every split row fits the terminal width exactly', () => {
  const transcript = {
    render: () => [''],
    renderWindow: (width: number, height: number) => Array.from({ length: height }, () => 'x'.repeat(width)),
    invalidate: () => {},
  } as unknown as TranscriptViewport
  const panel = new SidePanel(() => ['y'.repeat(200)], () => 2)
  const split = new SplitTranscript(transcript, panel, () => 2, text => text, () => true)
  for (const width of [40, 60, 80, 100, 120]) {
    const rows = split.render(width)
    assert.equal(rows.length, 2)
    for (const row of rows) {
      assert.equal(visibleWidth(row), width, `row fits ${width} columns: ${JSON.stringify(row)}`)
    }
  }
})
