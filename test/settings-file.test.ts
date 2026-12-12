/**
 * `/settings` persistence: a user-level file layered over the profile row,
 * tolerant of corruption, with only presentation keys.
 * @module dsh-pi/test/settings-file
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  mergeTuiSettings,
  readTuiSettings,
  settingsFilePath,
  settingsRows,
  settingsSnapshot,
  toggleSetting,
  writeTuiSettings,
} from '../src/terminal/settings-file.ts'

test('the settings file path sits beside the user rules', () => {
  assert.equal(settingsFilePath('/home/me'), '/home/me/.dsh-pi/settings.json')
})

test('reading tolerates a missing, corrupt or foreign file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-settings-'))
  try {
    const file = join(dir, 'settings.json')
    assert.deepEqual(readTuiSettings(file), {})
    writeFileSync(file, '{not json')
    assert.deepEqual(readTuiSettings(file), {})
    writeFileSync(file, JSON.stringify({ fullscreen: 'yes', palette: 'monokai', showReasoning: false, nope: 1 }))
    assert.deepEqual(readTuiSettings(file), { showReasoning: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('settings layer over the profile without disturbing other theme keys', () => {
  const merged = mergeTuiSettings(
    { fullscreen: true, theme: { palette: 'violet', leftPrompt: 'x' } },
    { fullscreen: false, palette: 'ansi', showReasoning: false },
  )
  assert.equal(merged.fullscreen, false)
  assert.equal(merged.showReasoning, false)
  assert.equal(merged.theme?.palette, 'ansi')
  assert.equal(merged.theme?.leftPrompt, 'x', 'untouched theme keys survive')
})

test('writing merges with what is already on disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-settings-'))
  try {
    const file = join(dir, 'nested', 'settings.json')
    writeTuiSettings(file, { fullscreen: false })
    writeTuiSettings(file, { showReasoning: false })
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { fullscreen: false, showReasoning: false })
    assert.deepEqual(readTuiSettings(file), { fullscreen: false, showReasoning: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('rows toggle every key and mark only live keys as immediate', () => {
  const snapshot = settingsSnapshot({ fullscreen: true, theme: { palette: 'violet' }, showReasoning: true })
  assert.deepEqual(toggleSetting(snapshot, 'palette'), { palette: 'ansi' })
  assert.deepEqual(toggleSetting(snapshot, 'fullscreen'), { fullscreen: false })
  assert.deepEqual(toggleSetting(snapshot, 'mouseWheel'), { mouseWheel: false })
  assert.deepEqual(toggleSetting(snapshot, 'showReasoning'), { showReasoning: false })
  assert.deepEqual(toggleSetting(snapshot, 'vim'), { vim: true })
  assert.deepEqual(toggleSetting(snapshot, 'notify'), { notify: 'osc9' })
  assert.deepEqual(toggleSetting(snapshot, 'activity'), { activity: 'dots' })
  assert.deepEqual(toggleSetting({ ...snapshot, activity: 'braille' }, 'activity'), { activity: 'ohm' })
  assert.deepEqual(toggleSetting({ ...snapshot, notify: 'osc9' }, 'notify'), { notify: 'bell' })
  assert.deepEqual(toggleSetting({ ...snapshot, notify: 'bell' }, 'notify'), { notify: 'off' })
  const rows = settingsRows(snapshot)
  assert.equal(rows.find(row => row.key === 'palette')?.live, true)
  assert.equal(rows.find(row => row.key === 'showReasoning')?.live, true)
  assert.equal(rows.find(row => row.key === 'fullscreen')?.live, false)
  assert.equal(rows.find(row => row.key === 'mouseWheel')?.live, false, 'the wheel mode is applied when the screen is taken')
  assert.equal(rows.find(row => row.key === 'vim')?.live, true)
  assert.equal(rows.find(row => row.key === 'notify')?.value, 'off')
  assert.equal(rows.find(row => row.key === 'activity')?.value, 'ohm')
  assert.equal(rows.find(row => row.key === 'palette')?.value, 'violet')
})
