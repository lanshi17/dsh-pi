import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import { statusReportLines } from '../src/terminal/chat/session/status.ts'
import { StatusInfoDialog } from '../src/terminal/components/dialogs/status-info.ts'
import type { StatusReport } from '../src/terminal/core/status-report.ts'
import { createPalette } from '../src/terminal/core/theme.ts'

const palette = createPalette(false)

function sampleReport(overrides: Partial<StatusReport> = {}): StatusReport {
  return {
    identity: [
      { label: 'Session', value: 'main' },
      { label: 'Directory', value: '/workspace' },
    ],
    context: {
      label: 'Context window',
      summary: '12,345 / 128,000',
      percentText: '10%',
      percent: 10,
    },
    groups: [
      {
        heading: 'Provider',
        layout: 'fields',
        fields: [{ label: 'Model', value: 'deepseek/v4' }],
      },
      {
        heading: 'Activity',
        layout: 'stats',
        fields: [
          { label: 'Turns', value: '4' },
          { label: 'Tool calls', value: '12' },
        ],
      },
      {
        heading: 'Tokens',
        layout: 'stats',
        fields: [
          { label: 'Input', value: '12,345' },
          { label: 'Output', value: '2,345' },
        ],
      },
    ],
    systemPrompt: { heading: 'System prompt', text: 'line one\nline two', empty: '(empty)' },
    tools: { heading: 'Registered tools', names: ['bash', 'read'], empty: '(none)' },
    ...overrides,
  }
}

test('statusReportLines formats the structured report in OMP section order', () => {
  assert.deepEqual(statusReportLines(sampleReport()), [
    'Session: main',
    'Directory: /workspace',
    '',
    'Context window: 12,345 / 128,000 (10%)',
    '',
    'Provider',
    'Model: deepseek/v4',
    '',
    'Activity',
    'Turns: 4',
    'Tool calls: 12',
    '',
    'Tokens',
    'Input: 12,345',
    'Output: 2,345',
    '',
    'System prompt',
    'line one',
    'line two',
    '',
    'Registered tools',
    'bash',
    'read',
  ])
})

test('statusReportLines falls back for unknown capacity and empty prompt/tools', () => {
  const lines = statusReportLines(sampleReport({
    identity: [],
    context: { label: 'Context window', summary: '12 used · capacity unknown' },
    groups: [],
    systemPrompt: { heading: 'System prompt', text: '   ', empty: '(empty)' },
    tools: { heading: 'Registered tools', names: [], empty: '(none)' },
  }))
  assert.deepEqual(lines, [
    'Context window: 12 used · capacity unknown',
    '',
    'System prompt',
    '(empty)',
    '',
    'Registered tools',
    '(none)',
  ])
})

test('StatusInfoDialog renders the OMP session-info box with context meter and stats grid', () => {
  const dialog = new StatusInfoDialog({
    palette,
    report: sampleReport(),
    strings: { title: '⬢ Session status', footer: '↑/↓ PgUp/PgDn scroll · Esc close' },
    cancel: () => {},
    availableRows: () => 22,
  })
  const lines = dialog.render(80)
  assert.equal(lines.length, 22)
  for (const line of lines) assert.equal(visibleWidth(line), 80)
  const text = lines.join('\n')
  assert.match(text, /⬢ Session status/u)
  assert.match(text, /Session\s+main/u)
  assert.match(text, /Context window/u)
  assert.match(text, /12,345 \/ 128,000\s+10%/u)
  assert.match(text, /[█░]{8,}/u)
  const statsRow = lines.find(line => line.includes('Activity') && line.includes('Tokens'))
  assert.ok(statsRow !== undefined, 'wide stats groups share a row')
  assert.match(text, /System prompt/u)
  assert.match(text, /Registered tools/u)
  assert.match(text, /↑\/↓ PgUp\/PgDn scroll · Esc close/u)
})

test('StatusInfoDialog scrolls long reports with a thumb bar and closes on Esc/q', () => {
  const prompt = Array.from({ length: 80 }, (_, index) => `prompt line ${String(index)}`).join('\n')
  let cancelled = 0
  const dialog = new StatusInfoDialog({
    palette,
    report: sampleReport({
      identity: [],
      groups: [],
      systemPrompt: { heading: 'System prompt', text: prompt, empty: '(empty)' },
      tools: { heading: 'Registered tools', names: ['tool-a'], empty: '(none)' },
    }),
    strings: { title: 'Session info', footer: '↑/↓ scroll · Esc close' },
    cancel: () => { cancelled += 1 },
    availableRows: () => 14,
  })
  const initial = dialog.render(80)
  assert.equal(initial.length, 14)
  for (const line of initial) assert.equal(visibleWidth(line), 80)
  assert.match(initial.join('\n'), /prompt line 0/u)
  assert.doesNotMatch(initial.join('\n'), /tool-a/u)
  assert.ok(initial.some(line => line.includes('█')), 'filled thumb bar is visible')
  assert.ok(initial.slice(1, -1).some(line => (line.match(/│/gu)?.length ?? 0) === 3), 'scroll track is visible')

  dialog.handleInput('\x1b[6~')
  const paged = dialog.render(80).join('\n')
  assert.doesNotMatch(paged, /prompt line 0/u)
  assert.match(paged, /prompt line 9/u)

  dialog.handleInput('\x1b[F')
  const end = dialog.render(80).join('\n')
  assert.match(end, /prompt line 79/u)
  assert.match(end, /tool-a/u)

  dialog.handleInput('\x1b[H')
  assert.match(dialog.render(80).join('\n'), /prompt line 0/u)

  dialog.handleInput('\x1b')
  dialog.handleInput('q')
  assert.equal(cancelled, 2)
})

test('StatusInfoDialog keeps CJK labels and narrow widths aligned', () => {
  const dialog = new StatusInfoDialog({
    palette,
    report: sampleReport({
      identity: [
        { label: '会话', value: 'main-session' },
        { label: '推理档位', value: 'high' },
      ],
      context: { label: '上下文窗口', summary: '已用 12 · 容量未知' },
      groups: [{
        heading: '模式',
        layout: 'fields',
        fields: [{ label: '代理', value: '运行中' }],
      }],
      systemPrompt: { heading: '系统提示词', text: '', empty: '（空）' },
      tools: { heading: '已注册工具', names: [], empty: '（无）' },
    }),
    strings: { title: '⬢ 会话状态', footer: '↑/↓ 滚动 · Esc 关闭' },
    cancel: () => {},
    availableRows: () => 18,
  })
  const lines = dialog.render(64)
  for (const line of lines) assert.equal(visibleWidth(line), 64)
  const text = lines.join('\n')
  assert.match(text, /会话\s+main-session/u)
  assert.match(text, /推理档位\s+high/u)
  assert.match(text, /（空）/u)
  assert.match(text, /（无）/u)
  assert.match(text, /Esc 关闭/u)
})
