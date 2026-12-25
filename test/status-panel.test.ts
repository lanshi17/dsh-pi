import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import { statusPanelRows } from '../src/terminal/chat/session/status.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'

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
  assert.ok(rows.some(row => row.text === 'Registered tools' && row.bold === true && row.tone === undefined))
  assert.equal(rows.at(-1)?.text, 'bash, read')
  assert.equal(rows.at(-1)?.tone, 'dim')
})

test('statusPanelRows marks empty prompt and tool lists', () => {
  const rows = statusPanelRows([], '', '   ')
  const texts = rows.map(row => row.text)
  assert.ok(texts.includes('(empty)'))
  assert.ok(texts.includes('(none)'))
})

test('statusPanelRows localizes headings and aligns CJK labels by display width', () => {
  setLocale('zh')
  try {
    const rows = statusPanelRows(
      [
        { label: '会话', value: 'main' },
        { label: '推理档位', value: 'high' },
      ],
      '',
      '  ',
    )
    const first = rows[0]?.text ?? ''
    const second = rows[1]?.text ?? ''
    assert.equal(visibleWidth(first.slice(0, first.indexOf('main'))), visibleWidth(second.slice(0, second.indexOf('high'))))
    const texts = rows.map(row => row.text)
    assert.ok(texts.includes('系统提示词'))
    assert.ok(texts.includes('已注册工具'))
    assert.ok(texts.includes('（空）'))
    assert.ok(texts.includes('（无）'))
  } finally {
    setLocale('en')
  }
})
