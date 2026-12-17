import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import { shortenCwd, HintEditor } from '../src/terminal/chat/helpers.ts'
import { formatCompletionTime } from '../src/terminal/chat/timing.ts'
import {
  AssistantReportComponent,
  collapseBlankLines,
  ContextCardComponent,
  HeaderComponent,
  ToolActivityComponent,
  ToolCardComponent,
  UserMessageComponent,
} from '../src/terminal/components/transcript.ts'
import { formatResumeTimestamp, ModelDialog, ResumePicker, type ResumeCandidate } from '../src/terminal/components/dialogs.ts'
import { CommandHelpComponent } from '../src/terminal/components/help.ts'
import { createPalette, markdownTheme } from '../src/terminal/components/theme.ts'
import { setLocale } from '../src/terminal/i18n.ts'
import { sep } from 'node:path'

const palette = createPalette(false)
setLocale('en')

/* ---------- autocomplete Enter semantics ---------- */

function makeEditor(): HintEditor {
  // Minimal TUI double — the editor only reads terminal rows for sizing.
  const tui = { terminal: { rows: 24, cols: 80 } } as never
  const theme = {} as never
  return new HintEditor(tui, theme)
}

test('enter with a pre-highlighted non-matching completion submits the typed text verbatim', () => {
  const editor = makeEditor()
  let submitted: string | undefined
  editor.onSubmit = (value: string) => { submitted = value }
  editor.setText('/usage')
  // Inject the open-menu state AFTER setText — setText cancels autocomplete
  // upstream, so injecting before it would measure the test double instead of
  // the implementation.
  const self = editor as unknown as {
    autocompleteState: string
    autocompleteList: { getSelectedItem(): { value: string } }
    cancelAutocomplete(): void
  }
  self.autocompleteState = 'open'
  self.autocompleteList = { getSelectedItem: () => ({ value: 'skill:skill-usage' }) }
  let cancelled = false
  self.cancelAutocomplete = () => { cancelled = true }
  editor.handleInput('\r')
  assert.equal(cancelled, true, 'the menu must close instead of applying the completion')
  assert.equal(submitted, '/usage')
})

test('enter with an exact-match completion submits the typed text unchanged', () => {
  const editor = makeEditor()
  let submitted: string | undefined
  editor.onSubmit = (value: string) => { submitted = value }
  editor.setText('/model')
  const self = editor as unknown as {
    autocompleteState: string
    autocompleteList: { getSelectedItem(): { value: string } }
  }
  self.autocompleteState = 'open'
  self.autocompleteList = { getSelectedItem: () => ({ value: '/model' }) }
  editor.handleInput('\r')
  // The meaningful invariant is the submitted text, not menu bookkeeping:
  // upstream applies the no-op completion and clears the menu itself as part
  // of its normal confirm flow, so menu-cancellation cannot distinguish paths.
  assert.equal(submitted, '/model')
})

/* ---------- footer cwd shortening ---------- */

test('shortenCwd falls back to basename when head+tail cannot fit', () => {
  const formatted = ['', 'mnt', 'data', 'Projects', 'OpenSource', 'Admin', 'dsh-pi', 'uxws'].join(sep)
  const shortened = shortenCwd(formatted, 8)
  assert.equal(shortened, 'uxws')
})

test('shortenCwd keeps head and tail for moderate budgets', () => {
  const formatted = ['', 'mnt', 'data', 'Projects', 'OpenSource', 'Admin', 'dsh-pi', 'uxws'].join(sep)
  const shortened = shortenCwd(formatted, 30)
  assert.ok(shortened.includes('…'), `expected an elision in ${shortened}`)
  assert.ok(shortened.endsWith('uxws'), `expected the tail preserved in ${shortened}`)
  assert.ok(visibleWidth(shortened) <= 30)
})

/* ---------- same-day timestamps ---------- */

test('same-day completion renders clock only', () => {
  const now = Date.now()
  assert.match(formatCompletionTime(now), /^\d{2}:\d{2}:\d{2}$/u)
})

test('older completion keeps the full date', () => {
  const old = new Date('2020-01-15T10:20:30').getTime()
  assert.equal(formatCompletionTime(old), '2020-01-15 10:20:30')
})

test('resume timestamps render local YYYY-MM-DD HH:MM without UTC milliseconds', () => {
  const sample = new Date(2026, 11, 16, 9, 5, 42, 789).getTime()
  assert.equal(formatResumeTimestamp(sample), '2026-12-16 09:05')
})

test('collapseBlankLines collapses consecutive blank rows while preserving single paragraph gaps', () => {
  assert.deepEqual(
    collapseBlankLines(['code', '', '   ', '\x1b[0m', '- item', '', 'next']),
    ['code', '', '- item', '', 'next'],
  )
})

test('HeaderComponent optically centers in tall viewports and stays top-aligned on short or compact ones', () => {
  let rows = 36
  let compact = false
  const header = new HeaderComponent(() => undefined, palette, false, () => compact, () => rows)
  const tall = header.render(100)
  const firstNonEmptyTall = tall.findIndex(line => line.trim() !== '')
  assert.ok(firstNonEmptyTall >= 5, `expected optical top padding on tall viewport, got ${firstNonEmptyTall}`)

  rows = 10
  const short = header.render(100)
  assert.equal(short.findIndex(line => line.trim() !== ''), 0, 'short viewport must stay top-aligned')

  rows = 36
  compact = true
  const compactLines = header.render(100)
  assert.equal(compactLines.length, 1)
})

test('transcript lifecycle headings localize cleanly in Chinese while preserving unprefixed body lines', () => {
  const md = markdownTheme(palette)
  setLocale('zh')
  try {
    const user = new UserMessageComponent('检查一下状态', palette, md)
    const userLines = user.render(80).map(line => line.trimEnd())
    assert.equal(userLines[0], '你')
    assert.ok(userLines.includes('检查一下状态'))
    assert.equal(userLines.at(-1), '')

    const activity = new ToolActivityComponent(palette, () => true)
    activity.phase = 'tools'
    assert.match(activity.render(80).join('\n'), /Agent · 正在执行工具调用…/u)
    activity.phase = 'settled'
    assert.match(activity.render(80).join('\n'), /Agent · 无工具调用/u)

    const report = new AssistantReportComponent(
      [{ type: 'text', text: '一切正常' }],
      'completed',
      Date.now(),
      palette,
      md,
      '',
      [],
    )
    const reportText = report.render(80).join('\n')
    assert.match(reportText, /最终结果 · 已完成/u)
    assert.match(reportText, /完成于 \d{2}:\d{2}:\d{2}/u)

    const contextCard = new ContextCardComponent('skill-catalog', 'body text', palette)
    assert.match(contextCard.render(80)[0] ?? '', /上下文 · skill-catalog · Ctrl\+O 展开/u)

    setLocale('en')
    user.invalidate()
    report.invalidate()
    contextCard.invalidate()
    assert.match(user.render(80).join('\n'), /^You\s+检查一下状态/u)
    assert.match(report.render(80).join('\n'), /Final result · Completed\s+一切正常\s+Completed \d{2}:/u)
    assert.match(contextCard.render(80)[0] ?? '', /Context · skill-catalog · Ctrl\+O to expand/u)

    const failedCard = new ToolCardComponent('read', { valid: true, value: { file_path: 'missing.ts' } }, undefined, 6, 40, palette, md)
    failedCard.updateResult({
      callId: 'c1',
      message: { content: [{ type: 'text', text: 'Error: not found' }], isError: true },
    } as never)
    const failedHeader = failedCard.render(80).find(line => line.includes('Tool / read')) ?? ''
    assert.ok(failedHeader.startsWith('× Tool / read'), `failed expanded card must use × glyph, got: ${failedHeader}`)
  } finally {
    setLocale('en')
  }
})

/* ---------- context card collapse ---------- */

test('collapsed context card renders exactly one header line', () => {
  const body = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n')
  const card = new ContextCardComponent('skill-catalog', body, palette)
  const rows = card.render(100)
  assert.equal(rows.length, 1)
  assert.match(rows[0] ?? '', /Context · skill-catalog · Ctrl\+O to expand/u)
})

test('expanded context card renders the body with reminder frame stripped', () => {
  const card = new ContextCardComponent('catalog', '<system-reminder>\nalpha\nbeta\n</system-reminder>', palette)
  card.setExpanded(true)
  const text = card.render(100).map(row => row.trimEnd()).join('\n')
  assert.match(text, /alpha\nbeta/u)
  assert.doesNotMatch(text, /system-reminder/u)
})

/* ---------- resume picker ---------- */

function candidate(id: string, title: string, index: number, disabledReason?: string): ResumeCandidate {
  return {
    record: {
      header: { id, cwd: '/workspace', createdAt: index },
      live: false,
      persisted: true,
    } as unknown as ResumeCandidate['record'],
    title,
    lastActivityAt: index,
    currentWorkspace: true,
    workspaceLabel: '/workspace',
    ...disabledReason === undefined ? {} : { disabledReason },
  }
}

function makePicker(rows: ResumeCandidate[]): { picker: ResumePicker, resumed: string[] } {
  const resumed: string[] = []
  const picker = new ResumePicker(
    undefined,
    8,
    '/workspace',
    () => 30,
    createPalette(false),
    selected => { resumed.push(String(selected.record.header.id)) },
    () => {},
  )
  picker.setCandidates(rows)
  return { picker, resumed }
}

function selectedRow(picker: ResumePicker): string {
  const text = picker.render(100).join('\n')
  const line = text.split('\n').find(row => row.includes('❯'))
  return line ?? ''
}

test('initial selection lands on the first resumable row, not the disabled current session', () => {
  const { picker } = makePicker([
    candidate('current', 'Current session', 2, 'unavailable: current session'),
    candidate('old', 'Old session', 1),
  ])
  assert.ok(selectedRow(picker).includes('Old session'), selectedRow(picker))
})

test('arrow navigation never rests on a disabled row', () => {
  const { picker } = makePicker([
    candidate('current', 'Current session', 3, 'unavailable: current session'),
    candidate('old', 'Old session', 2),
    candidate('older', 'Older session', 1),
  ])
  for (const key of ['\x1b[B', '\x1b[B', '\x1b[B', '\x1b[A', '\x1b[A', '\x1b[A']) {
    picker.handleInput(key)
    assert.equal(selectedRow(picker).includes('Current session'), false, `selection on disabled row after ${key}`)
  }
})

test('enter on the highlighted enabled row resumes it', () => {
  const { picker, resumed } = makePicker([
    candidate('current', 'Current session', 2, 'unavailable: current session'),
    candidate('old', 'Old session', 1),
  ])
  picker.handleInput('\r')
  assert.deepEqual(resumed, ['old'])
})

/* ---------- model picker adaptive columns ---------- */

function choice(provider: string, model: string, modelName: string) {
  return { provider, model, modelName }
}

test('wide render keeps the full long route visible', () => {
  const longModel = 'gemini-4-argon-contributor-multilingual'
  const dialog = new ModelDialog(
    [choice('local-audit', longModel, 'Gemini')],
    undefined, 8, palette, () => {}, () => {},
  )
  const rows = dialog.render(110).join('\n')
  assert.ok(rows.includes(`local-audit/${longModel}`), rows)
})

test('narrow render keeps descriptions and ellipsizes clipped ids', () => {
  const dialog = new ModelDialog(
    [choice('opencode-go', 'gemini-4-argon-contributor-multilingual', 'Gemini 4 Argon Contributor')],
    undefined, 8, palette, () => {}, () => {},
  )
  const rows = dialog.render(54).join('\n')
  assert.match(rows, /Gemini 4 Argon/u, 'description must survive narrow widths')
  assert.match(rows, /…/u, 'clipped id must carry an explicit ellipsis')
})

test('a short model picker keeps the highlighted choice and keyboard hints visible after resize', () => {
  let rows = 20
  let selected: string | undefined
  const choices = Array.from({ length: 12 }, (_, i) => choice('fixture', `model-${i}`, `Choice ${i}`))
  const dialog = new ModelDialog(choices, undefined, 8, palette,
    ({ choice: picked }) => { selected = picked.model }, () => {}, () => rows)
  dialog.render(110)
  for (let i = 0; i < 6; i += 1) dialog.handleInput('\x1b[B')
  rows = 8
  const short = dialog.render(54)
  assert.ok(short.length <= rows)
  assert.match(short.join('\n'), /→ fixture\/model-6/u)
  assert.match(short.join('\n'), /Esc clear\/close/u)
  assert.match(short.at(-1) ?? '', /^╰.*╯$/u)
  rows = 4
  const shortest = dialog.render(54)
  assert.equal(shortest.length, rows)
  assert.match(shortest.join('\n'), /→ fixture\/model-6/u)
  dialog.handleInput('\r')
  assert.equal(selected, 'model-6')
})

/* ---------- /help skill-catalog exclusion ---------- */

test('the help Commands component renders only what grouping supplies', () => {
  // The integration evidence lives in app-boot (/help shows grouped commands);
  // this unit test pins the renderer's contract that sections with no skill
  // entries produce no skill rows — the bare-/help behavior my change relies on.
  const component = new CommandHelpComponent([
    { title: 'Terminal', entries: [{ name: '/model', args: '', description: 'Switch model' }] },
  ], palette)
  const text = component.render(100).join('\n')
  assert.match(text, /\/model/u)
  // The hint line above the sections mentions `/skill:` by name, so the
  // assertion targets rendered entries, not incidental prose.
  assert.doesNotMatch(text, /^\s*\/skill:/mu)
})

/* ---------- shell line scenarios are integration-tested in PTY (ux2/v6) ----------
   Unit-level: spawn wiring is thin by design; behavior evidence lives in the
   e2e artifacts. Recorded in EVIDENCE as integration-verified. */
