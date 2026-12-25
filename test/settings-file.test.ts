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
import { visibleWidth } from '#omp-tui'
import { currentLocale, setLocale } from '../src/terminal/core/i18n.ts'
import {
  formatSettingsPanelRows,
  mergeTuiSettings,
  readTuiSettings,
  settingsFilePath,
  settingsRows,
  settingsSnapshot,
  toggleSetting,
  writeTuiSettings,
} from '../src/terminal/core/settings-file.ts'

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
    writeFileSync(file, JSON.stringify({ fullscreen: 'yes', notify: 'osc9' }))
    assert.deepEqual(readTuiSettings(file), { notify: 'osc9' })
    writeFileSync(file, JSON.stringify({ notify: 'webhook' }))
    assert.deepEqual(readTuiSettings(file), {}, 'removed modes are ignored')
    writeFileSync(file, JSON.stringify({ notify: 'notify' }))
    assert.deepEqual(readTuiSettings(file), {}, 'removed notify channel mode is ignored')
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
    writeTuiSettings(file, { autoPreview: false })
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { fullscreen: false, showReasoning: false, autoPreview: false })
    assert.deepEqual(readTuiSettings(file), { fullscreen: false, showReasoning: false, autoPreview: false })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('rows toggle every key and mark only live keys as immediate', () => {
  const snapshot = settingsSnapshot({ fullscreen: true, theme: { palette: 'violet' }, showReasoning: true })
  assert.deepEqual(toggleSetting(snapshot, 'palette'), { palette: 'ansi' })
  assert.deepEqual(toggleSetting(snapshot, 'fullscreen'), { fullscreen: false })
  assert.deepEqual(toggleSetting(snapshot, 'mouseTracking'), { mouseTracking: true })
  assert.equal(mergeTuiSettings({ mouseTracking: true }, { mouseTracking: false }).mouseTracking, false)
  assert.deepEqual(toggleSetting(snapshot, 'showReasoning'), { showReasoning: false })
  assert.deepEqual(toggleSetting(snapshot, 'vim'), { vim: true })
  assert.deepEqual(toggleSetting(snapshot, 'promptPrediction'), { promptPrediction: false })
  assert.deepEqual(toggleSetting(snapshot, 'autoPreview'), { autoPreview: false })
  assert.deepEqual(toggleSetting(snapshot, 'notify'), { notify: 'osc9' })
  assert.deepEqual(toggleSetting(snapshot, 'activity'), { activity: 'dots' })
  assert.deepEqual(toggleSetting({ ...snapshot, activity: 'braille' }, 'activity'), { activity: 'ohm' })
  assert.deepEqual(toggleSetting({ ...snapshot, notify: 'osc9' }, 'notify'), { notify: 'bell' })
  assert.deepEqual(toggleSetting({ ...snapshot, notify: 'bell' }, 'notify'), { notify: 'off' })
  const rows = settingsRows(snapshot)
  assert.equal(rows.find(row => row.key === 'palette')?.live, true)
  assert.equal(rows.find(row => row.key === 'showReasoning')?.live, true)
  assert.equal(rows.find(row => row.key === 'fullscreen')?.live, false)
  assert.equal(rows.find(row => row.key === 'vim')?.live, true)
  assert.equal(rows.find(row => row.key === 'autoPreview')?.live, true)
  assert.equal(rows.find(row => row.key === 'autoPreview')?.value, 'on')
  assert.equal(rows.find(row => row.key === 'notify')?.value, 'off')
  assert.equal(rows.find(row => row.key === 'activity')?.value, 'ohm')
  assert.equal(rows.find(row => row.key === 'palette')?.value, 'violet')
})

test('the language row reflects the active interface and cycles both ways immediately', t => {
  const original = currentLocale()
  t.after(() => setLocale(original))
  setLocale('en')
  const english = settingsSnapshot({})
  assert.deepEqual(settingsRows(english).find(row => row.key === 'lang'),
    { key: 'lang', label: 'Language', value: 'English', live: true })
  assert.deepEqual(toggleSetting(english, 'lang'), { lang: 'zh' })
  setLocale('zh')
  const chinese = settingsSnapshot({})
  assert.deepEqual(settingsRows(chinese).find(row => row.key === 'lang'),
    { key: 'lang', label: '语言', value: '中文', live: true })
  assert.deepEqual(toggleSetting(chinese, 'lang'), { lang: 'en' })
})

test('formatSettingsPanelRows aligns CJK and ASCII labels into one column and localizes notify off', () => {
  try {
    setLocale('zh')
    const base = settingsRows(settingsSnapshot({}))
    assert.equal(base.find(row => row.key === 'notify')?.value, '关')
    const panelRows = formatSettingsPanelRows(base, [
      { label: 'TypeSafe', value: '关  ›', tone: 'accent' },
      { label: 'Web Search 供应商', value: '自动 · 11 引擎  ›', tone: 'accent' },
    ])
    const valueColumns = panelRows.map(row => {
      const split = row.text.indexOf('  ')
      assert.ok(split > 0, `expected separator in ${row.text}`)
      const valueStart = row.text.slice(split).search(/\S/u)
      return visibleWidth(row.text.slice(0, split + valueStart))
    })
    assert.equal(new Set(valueColumns).size, 1, `expected uniform value column, got ${JSON.stringify(valueColumns)}`)
  } finally {
    setLocale('en')
  }
})
