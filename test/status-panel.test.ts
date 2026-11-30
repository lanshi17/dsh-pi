import assert from 'node:assert/strict'
import { test } from 'node:test'
import { statusPanelRows } from '../src/terminal/chat/status.ts'

test('statusPanelRows aligns labels and appends prompt and tools', () => {
  const rows = statusPanelRows(
    [
      { label: 'Session', value: 'main' },
      { label: 'Model', value: 'deepseek/v4' },
      { label: 'Context', value: '12% used' },
    ],
    'line one\nline two',
    'bash, read',
  )
  assert.equal(rows[0]?.text, 'Session  main')
  assert.equal(rows[1]?.text, 'Model    deepseek/v4')
  assert.equal(rows[2]?.text, 'Context  12% used')
  assert.deepEqual(rows.slice(3, 6).map(row => row.text), ['', 'System prompt', 'line one'])
  assert.ok(rows.some(row => row.text === 'line two'))
  assert.ok(rows.some(row => row.text === 'Registered tools' && row.tone === 'accent'))
  assert.equal(rows.at(-1)?.text, 'bash, read')
  assert.equal(rows.at(-1)?.tone, 'dim')
})

test('statusPanelRows marks empty prompt and tool lists', () => {
  const rows = statusPanelRows([], '', '   ')
  const texts = rows.map(row => row.text)
  assert.ok(texts.includes('(empty)'))
  assert.ok(texts.includes('(none)'))
})
