/**
 * Palette catalog and the session accent override.
 * @module dsh-pi/test/theme
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PALETTE_FLAVORS,
  accentOverride,
  createPalette,
  paletteSpec,
  parseHexColor,
  setAccentOverride,
} from '../src/terminal/components/theme.ts'
import { readTuiSettings, toggleSetting, writeTuiSettings } from '../src/terminal/settings-file.ts'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('the catalog lists the five flavors', () => {
  assert.deepEqual([...PALETTE_FLAVORS], ['violet', 'ansi', 'nord', 'solarized', 'gruvbox'])
})

test('named palettes use truecolor roles per scheme', () => {
  for (const flavor of ['nord', 'solarized', 'gruvbox'] as const) {
    const dark = paletteSpec('dark', flavor)
    const light = paletteSpec('light', flavor)
    for (const role of ['accent', 'code', 'success', 'warning', 'error'] as const) {
      assert.match(dark.colors[role].open, /^38;2;\d+;\d+;\d+$/u, `${flavor} ${role} dark`)
      assert.match(dark.colors[role].purpose, new RegExp(`^${flavor} dark #`, 'u'))
    }
    assert.notEqual(dark.colors.code.open, light.colors.code.open, `${flavor} light differs`)
  }
  // ansi and violet keep their existing shapes.
  assert.equal(paletteSpec('dark', 'ansi').colors.accent.open, '95')
  assert.match(paletteSpec('dark', 'violet').colors.accent.open, /^38;2;/u)
})

test('parseHexColor normalizes six-digit colors', () => {
  assert.equal(parseHexColor('#FF0000'), '#ff0000')
  assert.equal(parseHexColor('00ff00'), '#00ff00')
  assert.equal(parseHexColor('  #AbCdEf  '), '#abcdef')
  for (const value of ['red', '#fff', '#12345', '#1234567', '']) assert.equal(parseHexColor(value), undefined)
})

test('the accent override is read at paint time and can be reset', () => {
  try {
    const palette = createPalette(true, 'dark', 'ansi')
    assert.equal(palette.accent('x'), '\x1b[95mx\x1b[39m')
    setAccentOverride('#FF0000')
    assert.equal(accentOverride(), '#ff0000')
    assert.match(palette.accent('x'), /\x1b\[38;2;255;0;0mx\x1b\[39m/u)
    setAccentOverride(undefined)
    assert.equal(accentOverride(), undefined)
    assert.equal(palette.accent('x'), '\x1b[95mx\x1b[39m')

    setAccentOverride('#00ff00')
    const plain = createPalette(false, 'dark', 'ansi')
    assert.equal(plain.accent('x'), 'x', 'color off ignores the override')
  } finally {
    setAccentOverride(undefined)
  }
})

test('settings accept named palettes and cycle through the catalog', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-theme-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const file = join(dir, 'settings.json')
  writeTuiSettings(file, { palette: 'nord' })
  assert.equal(readTuiSettings(file).palette, 'nord')
  writeFileSync(file, JSON.stringify({ palette: 'bogus' }), 'utf8')
  assert.equal(readTuiSettings(file).palette, undefined)

  const snapshot = {
    fullscreen: true, fullscreenExitTranscript: true, showReasoning: true, showHardwareCursor: false,
    vim: false, promptPrediction: true, notify: 'off' as const, activity: 'ohm' as const, palette: 'violet' as const,
  }
  assert.equal(toggleSetting(snapshot, 'palette').palette, 'ansi')
  assert.equal(toggleSetting({ ...snapshot, palette: 'gruvbox' }, 'palette').palette, 'violet')
})
