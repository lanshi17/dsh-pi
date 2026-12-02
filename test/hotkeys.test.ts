/**
 * `/hotkeys`: layout of the localized shortcut panel.
 * @module dsh-pi/test/hotkeys
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hotkeyRows } from '../src/terminal/chat/hotkeys.ts'
import { messages, setLocale } from '../src/terminal/i18n.ts'

test('hotkeyRows aligns keys and keeps one heading per group', () => {
  const rows = hotkeyRows([
    { title: 'Editing', items: [{ keys: 'Enter', action: 'Submit' }, { keys: 'PageUp / PageDown', action: 'Scroll' }] },
    { title: 'Session', items: [{ keys: 'Ctrl+D', action: 'Exit' }] },
  ])
  const text = rows.map(row => row.text).join('\n')
  assert.match(text, /^Editing$/mu)
  assert.match(text, /^Session$/mu)
  assert.match(text, /Enter {2,}Submit/u)
  assert.match(text, /PageUp \/ PageDown {2,}Scroll/u)
  assert.match(text, /Ctrl\+D {2,}Exit/u)
})

test('the catalog carries both languages with the same keys', () => {
  try {
    const en = messages().hotkeys
    setLocale('zh')
    const zh = messages().hotkeys
    assert.equal(zh.title, '键盘快捷键')
    assert.deepEqual(
      zh.groups.flatMap(group => group.items.map(item => item.keys)),
      en.groups.flatMap(group => group.items.map(item => item.keys)),
    )
    assert.notEqual(zh.groups[0]?.items[0]?.action, en.groups[0]?.items[0]?.action)
  } finally {
    setLocale('en')
  }
})
