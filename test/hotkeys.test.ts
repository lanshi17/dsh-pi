/**
 * `/hotkeys`: layout of the localized shortcut panel.
 * @module dsh-pi/test/hotkeys
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import { hotkeyRows } from '../src/terminal/chat/hotkeys.ts'
import { HotkeyRegistry } from '../src/terminal/chat/hotkey-registry.ts'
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

  const cjk = hotkeyRows([
    { title: '扩展', items: [{ keys: '滚轮', action: '滚动' }, { keys: 'Ctrl+Home', action: '顶部' }] },
  ])
  const wheelRow = cjk[1]?.text ?? ''
  const homeRow = cjk[2]?.text ?? ''
  assert.equal(
    visibleWidth(wheelRow.slice(0, wheelRow.indexOf('滚动'))),
    visibleWidth(homeRow.slice(0, homeRow.indexOf('顶部'))),
  )
})

test('the shared hotkey table lets extensions override and restore built-ins', () => {
  const errors: string[] = []
  const registry = new HotkeyRegistry((id, error) => { errors.push(`${id}:${String(error)}`) })
  const seen: string[] = []
  registry.register({ id: 'builtin', keys: 'Ctrl+X', action: 'built in', group: 'Built-in', priority: 50, match: data => data === 'x', run: () => { seen.push('builtin') } })
  const dispose = registry.register({ id: 'ext', keys: 'Ctrl+X', action: 'extension', priority: 100, match: data => data === 'x', run: () => { seen.push('ext') } })
  assert.equal(registry.dispatch('x'), true)
  assert.deepEqual(seen, ['ext'])
  assert.deepEqual(registry.groups(), [{ title: 'Extensions', items: [{ keys: 'Ctrl+X', action: 'extension' }] }])
  dispose()
  assert.equal(registry.dispatch('x'), true)
  assert.deepEqual(seen, ['ext', 'builtin'])
  registry.register({ id: 'broken', keys: 'Ctrl+Y', action: 'throws', priority: 100, match: data => data === 'y', run: () => { throw new Error('boom') } })
  assert.equal(registry.dispatch('y'), true)
  assert.deepEqual(errors, ['broken:Error: boom'])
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
