import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPalette, paletteSpec, renderPalette } from '../src/terminal/components/theme.ts'

test('renderPalette reports the active scheme, flavor and color state', () => {
  const palette = createPalette(false, 'dark', 'omp')
  const rows = renderPalette(palette, 'dark', false, 'omp')
  assert.equal(rows[1], 'dark scheme · omp flavor · color off')
  assert.match(rows.join('\n'), /oh-my-pi dark #a798d7/u, 'the omp flavor reports its pinned accent')
})

test('renderPalette defaults to the ansi flavor', () => {
  const rows = renderPalette(createPalette(false), 'light', false)
  assert.equal(rows[1], 'light scheme · ansi flavor · color off')
  assert.match(rows.join('\n'), /ESC\[95m ESC\[39m/u)
})

test('paletteSpec pins the omp accents and keeps code legible per scheme', () => {
  assert.equal(paletteSpec('dark', 'omp').colors.accent.purpose, 'oh-my-pi dark #a798d7')
  assert.equal(paletteSpec('light', 'omp').colors.accent.purpose, 'oh-my-pi light #4f7070')
  assert.notEqual(paletteSpec('dark', 'omp').colors.code.open, paletteSpec('light', 'omp').colors.code.open)
  assert.equal(paletteSpec('dark', 'ansi').colors.accent.open, '95')
  assert.equal(paletteSpec('dark', 'ansi').attributes.bold.open, '1')
  assert.equal(paletteSpec('dark', 'ansi').attributes.bold.close, '22')
})
