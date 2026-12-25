import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { visibleWidth } from '#omp-tui'
import {
  ACTIVITY_INTENTS,
  AssistantReportComponent,
  matchesToolCardFilter,
  ToolActivityComponent,
  ToolCardComponent,
} from '../src/terminal/components/transcript/transcript.ts'
import { TOOL_LABEL_TONES, toolCallLabel, toolCallTone } from '../src/terminal/components/transcript/tool-label.ts'
import { createPalette, markdownTheme } from '../src/terminal/core/theme.ts'

function card(definition?: ToolDefinition): ToolCardComponent {
  const palette = createPalette(false)
  return new ToolCardComponent('bash', { value: { command: 'ls' }, valid: true }, definition, 6, 1000, palette, markdownTheme(palette))
}

const presenter = {
  name: 'bash',
  presentCall: () => ({ card: 'generic' as const, title: 'Run ls' }),
  presentResult: (_args: unknown, result: { isError: boolean }) => ({
    card: 'generic' as const,
    title: result.isError ? 'ls failed' : 'ls finished',
  }),
} as unknown as ToolDefinition

function result(isError: boolean): Parameters<ToolCardComponent['updateResult']>[0] {
  return {
    turn: 0,
    step: 0,
    ...isError
      ? { error: { name: 'BashError', code: 'EXIT', reason: 'command failed' } }
      : {},
    message: { source: { callId: 'c1' }, content: [{ type: 'text', text: 'out' }], isError },
  } as unknown as Parameters<ToolCardComponent['updateResult']>[0]
}

test('matchesToolCardFilter separates running, failed and all cards', () => {
  const running = { hasResult: false, isError: false }
  const ok = { hasResult: true, isError: false }
  const failed = { hasResult: true, isError: true }
  assert.equal(matchesToolCardFilter(running, 'running'), true)
  assert.equal(matchesToolCardFilter(ok, 'running'), false)
  assert.equal(matchesToolCardFilter(failed, 'running'), false)
  assert.equal(matchesToolCardFilter(failed, 'failed'), true)
  assert.equal(matchesToolCardFilter(ok, 'failed'), false)
  for (const card of [running, ok, failed]) assert.equal(matchesToolCardFilter(card, 'all'), true)
  assert.equal(matchesToolCardFilter({ ...ok, visibility: 'hidden' }, 'hidden'), true)
  assert.equal(matchesToolCardFilter({ ...ok, visibility: 'collapsed' }, 'hidden'), false)
  assert.equal(matchesToolCardFilter(ok, 'hidden'), false)
  assert.equal(matchesToolCardFilter(ok, 'ok'), true)
  assert.equal(matchesToolCardFilter(failed, 'ok'), false)
  assert.equal(matchesToolCardFilter(running, 'ok'), false)
  const titled = { ...failed, title: 'Run ls', name: 'bash', errorLabel: 'BashError: EXIT' }
  assert.equal(matchesToolCardFilter(titled, 'failed', 'run'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'bash'), true, 'the tool name is searchable')
  assert.equal(matchesToolCardFilter(titled, 'failed', 'exit'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'BASH'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'missing'), false)
  assert.equal(matchesToolCardFilter(titled, 'running', 'bash'), false)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'name:bash'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'name:run'), false, 'name: skips the title')
  assert.equal(matchesToolCardFilter(titled, 'failed', 'title:run'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'title:bash'), false, 'title: skips the tool name')
  assert.equal(matchesToolCardFilter(titled, 'failed', 'error:exit'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'error:run'), false)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'NAME:BASH'), true, 'prefixes are case-insensitive')
  assert.equal(matchesToolCardFilter(titled, 'failed', 'name:'), true, 'an empty field matches all')
})

test('ToolCardComponent toggles between collapsed and expanded', () => {
  const target = card()
  assert.equal(target.visibilityState, 'collapsed')
  assert.equal(target.toggleExpanded(), 'expanded')
  assert.equal(target.visibilityState, 'expanded')
  assert.equal(target.toggleExpanded(), 'collapsed')
})

test('ToolCardComponent exposes title and result status for the picker', () => {
  const target = card(presenter)
  assert.equal(target.title, 'Run ls')
  assert.equal(target.hasResult, false)
  assert.equal(target.isError, false)
  target.updateResult(result(false))
  assert.equal(target.hasResult, true)
  assert.equal(target.isError, false)
  assert.equal(target.title, 'ls finished')
  const failed = card(presenter)
  failed.updateResult(result(true))
  assert.equal(failed.isError, true)
  assert.equal(failed.title, 'ls failed')
  assert.equal(failed.errorLabel, 'BashError: EXIT: command failed')
  target.updateResult(result(false))
  assert.equal(target.errorLabel, undefined)
})

test('ToolCardComponent renders one compact row while hidden and reopens expanded', () => {
  const target = card()
  target.setVisibility('hidden')
  assert.deepEqual(target.render(80).map(line => line.trimEnd()), ['○ Bash'])
  target.updateResult(result(false))
  assert.deepEqual(target.render(80).map(line => line.trimEnd()), ['● Bash'])
  target.updateResult(result(true))
  assert.deepEqual(target.render(80).map(line => line.trimEnd()), ['× Bash'])
  assert.equal(target.toggleExpanded(), 'expanded')
  assert.ok(target.render(80).length > 0)
})

test('bash cards accept calls without a runtime description', () => {
  const palette = createPalette(false)
  const definition = {
    name: 'bash',
    presentCall: () => ({ card: 'terminal' as const, title: 'ls', rawInput: 'ls' }),
  } as unknown as ToolDefinition
  const target = new ToolCardComponent(
    'bash',
    { value: { command: 'ls' }, valid: true },
    definition,
    6,
    1000,
    palette,
    markdownTheme(palette),
  )
  target.setVisibility('hidden')
  assert.deepEqual(target.render(80).map(line => line.trimEnd()), ['○ Bash · ls'])
  target.updateResult(result(false))
  assert.deepEqual(target.render(80).map(line => line.trimEnd()), ['● Bash · ls'])
  target.toggleExpanded()
  const expanded = target.render(80).join('\n')
  assert.match(expanded, /Tool \/ Bash/u)
  assert.match(expanded, /\$ ls/u)
  assert.doesNotMatch(expanded, /undefined/u)
})

test('a settled tool card renders and expands from its structured result without keeping duplicate payloads', () => {
  const palette = createPalette(false)
  const definition = {
    name: 'write',
    presentCall: () => ({ card: 'diff' as const, title: 'Write big.txt', diffs: [{ path: 'big.txt', oldText: null, newText: 'x'.repeat(64) }] }),
    presentResult: () => ({
      card: 'diff' as const,
      title: 'Write big.txt',
      diffs: [{ path: 'big.txt', oldText: null, newText: 'y'.repeat(64) }],
    }),
  } as unknown as ToolDefinition
  const target = new ToolCardComponent(
    'write',
    { value: { file_path: 'big.txt', content: 'x'.repeat(64) }, valid: true },
    definition,
    6,
    1000,
    palette,
    markdownTheme(palette),
  )
  target.updateResult({
    turn: 0,
    step: 0,
    meta: { diffs: [{ path: 'big.txt', oldText: null, newText: 'y'.repeat(64) }] },
    message: { source: { callId: 'c2' }, content: [{ type: 'text', text: 'wrote big.txt' }], isError: false },
  } as unknown as Parameters<ToolCardComponent['updateResult']>[0])
  assert.equal(target.hasResult, true)
  assert.equal(target.title, 'Write big.txt')
  assert.deepEqual(target.appliedDiffs, [{ path: 'big.txt', oldText: null, newText: 'y'.repeat(64) }])
  target.setVisibility('expanded')
  const expanded = target.render(80).join('\n')
  assert.match(expanded, /big\.txt/u)
  assert.match(expanded, /y{64}/u)
  assert.doesNotMatch(expanded, /x{64}/u)
})

test('activity shows all four entries, folds the moving middle, and reopens history', () => {
  const palette = createPalette(false)
  let compact = true
  const feed = new ToolActivityComponent(palette, () => compact)
  const names = ['read', 'write', 'read', 'edit', 'bash', 'grep', 'glob']
  const add = (index: number): void => {
    const name = names[index]!
    const definition = { presentCall: () => ({ card: 'generic', title: `entry-${index}` }) } as unknown as ToolDefinition
    const entry = new ToolCardComponent(name, { value: {}, valid: true }, definition, 6, 1000, palette, markdownTheme(palette))
    entry.setVisibility('hidden')
    feed.add(entry)
  }
  const entries = (): string[] => feed.render(100).join('\n').match(/entry-\d/g) ?? []
  for (let index = 0; index < 4; index++) add(index)
  assert.deepEqual(entries(), ['entry-0', 'entry-1', 'entry-2', 'entry-3'])
  assert.doesNotMatch(feed.render(100).join('\n'), /more action/u)
  add(4)
  assert.deepEqual(entries(), ['entry-0', 'entry-1', 'entry-3', 'entry-4'])
  assert.match(feed.render(100).join('\n'), /1 more action \(1 Read\) · Ctrl\+O to expand/u)
  add(5)
  add(6)
  assert.deepEqual(entries(), ['entry-0', 'entry-1', 'entry-5', 'entry-6'])
  assert.match(feed.render(100).join('\n'), /3 more actions \(1 Read, 1 Edit, 1 Bash\)/u)
  feed.phase = 'settled'
  assert.deepEqual(entries(), ['entry-0', 'entry-1', 'entry-5', 'entry-6'])
  assert.match(feed.render(100).join('\n'), /Agent · 7 actions \(2 Read, 2 Edit, 1 Bash, 1 Grep, 1 Glob\).*\n[^]*3 more actions/u)
  compact = false
  assert.deepEqual(entries(), names.map((_, index) => `entry-${index}`))
  compact = true
  assert.deepEqual(entries(), ['entry-0', 'entry-1', 'entry-5', 'entry-6'])
})

test('the live Agent row follows the newest streamed content across active phases and drops it on settlement', () => {
  let text = '  Hello\n\tworld  '
  const feed = new ToolActivityComponent(createPalette(false), () => true, () => text)
  assert.deepEqual(feed.render(40), ['Agent · Hello world'])
  feed.phase = 'tools'
  assert.deepEqual(feed.render(40), ['Agent · Hello world'])
  feed.phase = 'responding'
  text += '中文'
  assert.deepEqual(feed.render(28), ['Agent · ⋯中文⋯'])
  assert.deepEqual(feed.render(24), ['Agent · ⋯文⋯'])
  text = 'safe\x1b[2J'
  assert.deepEqual(feed.render(40), ['Agent · safe\\x1b[2J'])
  feed.phase = 'tools'
  assert.deepEqual(feed.render(40), ['Agent · safe\\x1b[2J'])
  text = ''
  assert.deepEqual(feed.render(40), [])
  feed.phase = 'settled'
  assert.doesNotMatch(feed.render(40).join(''), /safe/u)
})

test('the live Agent row never renders wider than half the screen or the compact tool log rows', () => {
  const longLabel = {
    name: 'bash',
    presentCall: () => ({
      card: 'generic' as const,
      title: 'A long command title that fills the compact tool log row completely',
    }),
  } as unknown as ToolDefinition
  const feed = new ToolActivityComponent(
    createPalette(false),
    () => true,
    () => 'Codex preview keeps the newest streamed text while tool rows execute',
  )
  const tool = card(longLabel)
  tool.setVisibility('hidden')
  feed.add(tool)
  feed.phase = 'tools'
  const lines = feed.render(40)
  const previewLine = lines[0] ?? ''
  const toolLine = lines.find(line => line.includes('○ Bash')) ?? ''
  assert.ok(visibleWidth(previewLine) > 0)
  assert.equal(visibleWidth(previewLine), 20)
  assert.ok(visibleWidth(previewLine) <= visibleWidth(toolLine))
  assert.equal(visibleWidth(toolLine), 40)

  const short = new ToolActivityComponent(createPalette(false), () => true, () => 'Codex preview keeps the newest streamed text while tool rows execute')
  const shortTool = card()
  shortTool.setVisibility('hidden')
  short.add(shortTool)
  short.phase = 'tools'
  const shortLines = short.render(40)
  const shortPreviewLine = shortLines.find(line => line.includes('Agent ·')) ?? ''
  const shortToolLine = shortLines.find(line => line.includes('○ Bash')) ?? ''
  assert.ok(visibleWidth(shortToolLine) < 40)
  assert.ok(visibleWidth(shortPreviewLine) <= visibleWidth(shortToolLine))

  const solo = new ToolActivityComponent(createPalette(false), () => true, () => 'Codex preview keeps the newest streamed text while tool rows execute')
  solo.phase = 'tools'
  assert.equal(visibleWidth(solo.render(40)[0] ?? ''), 20)
})

test('an active feed stays hidden until streamed response text arrives', () => {
  const palette = createPalette(false)
  const phase: keyof typeof ACTIVITY_INTENTS = 'thinking'
  const feed = new ToolActivityComponent(palette, () => true)
  feed.phase = phase
  assert.deepEqual(feed.render(100), [])
})

test('a settled feed still opens its complete history outside the compact mode', () => {
  const palette = createPalette(false)
  const feed = new ToolActivityComponent(palette, () => false)
  for (let index = 0; index < 5; index++) {
    const entry = card(presenter)
    entry.setVisibility('hidden')
    entry.updateResult(result(false))
    feed.add(entry)
  }
  feed.phase = 'settled'
  const rows = feed.render(100).join('\n')
  assert.equal((rows.match(/● Bash ·/gu) ?? []).length, 5)
  const stopped = new AssistantReportComponent([], 'error', 0, palette, markdownTheme(palette), '', [feed]).render(100).join('\n')
  assert.match(stopped, /Final result · Stopped: error/u)
  assert.match(stopped, /Ended 1970/u)
  assert.doesNotMatch(stopped, /Completed 1970/u)
})

test('the final result never renders reasoning and surfaces even folded failures', () => {
  const palette = createPalette(false)
  const feed = new ToolActivityComponent(palette, () => true)
  for (let index = 0; index < 5; index++) {
    const entry = card(presenter)
    entry.setVisibility('hidden')
    entry.updateResult(result(index === 2))
    feed.add(entry)
  }
  const rows = new AssistantReportComponent([
    { type: 'reasoning', text: 'PRIVATE TRACE' },
    { type: 'text', text: 'Public answer' },
  ], 'completed', 0, palette, markdownTheme(palette), '', [feed]).render(100).join('\n')
  assert.match(rows, /Final result · Completed/u)
  assert.match(rows, /Public answer/u)
  assert.match(rows, /Failed · BashError: EXIT: command failed/u)
  assert.doesNotMatch(rows, /PRIVATE TRACE/u)
})

test('a mid-turn user message seals the group before it', () => {
  const palette = createPalette(false)
  let compact = true
  const earlier = new ToolActivityComponent(palette, () => compact)
  const failed = card()
  failed.setVisibility('hidden')
  failed.updateResult(result(true))
  earlier.add(failed)
  earlier.sealed = true

  // While the turn runs the rows stay where they were, without a live phase.
  assert.deepEqual(earlier.render(100).map(line => line.trimEnd()), ['× Bash'])
  assert.doesNotMatch(earlier.render(100).join('\n'), /Agent ·/u)

  // After the turn the sealed rows remain beside the count and failure status.
  earlier.phase = 'settled'
  assert.match(earlier.render(100).join('\n'), /1 action \(1 Bash\) · 1 failed · Ctrl\+O to expand/u)
  assert.match(earlier.render(100).join('\n'), /× Bash/u)
  compact = false
  assert.match(earlier.render(100).join('\n'), /× Bash/u)
})

test('tool labels refine edit/read/ocr/websearch/bash/browser and keep other names', () => {
  assert.equal(toolCallLabel('edit'), 'Edit')
  assert.equal(toolCallLabel('write'), 'Edit')
  assert.equal(toolCallLabel('apply_patch'), 'Edit')
  assert.equal(toolCallLabel('read'), 'Read')
  assert.equal(toolCallLabel('read_image'), 'Read')
  assert.equal(toolCallLabel('dsh_ocr'), 'OCR')
  assert.equal(toolCallLabel('web_search'), 'Websearch')
  assert.equal(toolCallLabel('deepseek_web_search'), 'Websearch')
  assert.equal(toolCallLabel('bash'), 'Bash')
  assert.equal(toolCallLabel('sh'), 'Bash')
  assert.equal(toolCallLabel('browser'), 'Browser')
  assert.equal(toolCallLabel('grep'), 'Grep')
  assert.equal(toolCallLabel('dsh_rule'), 'Dsh_rule')
  assert.equal(toolCallTone('edit'), 'warning')
  assert.equal(toolCallTone('write'), 'warning')
  assert.equal(toolCallTone('read'), 'code')
  assert.equal(toolCallTone('dsh_ocr'), 'accent')
  assert.equal(toolCallTone('web_search'), 'brand')
  assert.equal(toolCallTone('bash'), 'success')
  assert.equal(toolCallTone('browser'), 'error')
  const categoryTones = ['edit', 'read', 'dsh_ocr', 'web_search', 'bash', 'browser'].map(toolCallTone)
  assert.equal(new Set(categoryTones).size, TOOL_LABEL_TONES.length)

  const palette = createPalette(false)
  const labels = ['write', 'read', 'dsh_ocr', 'web_search', 'bash', 'browser', 'glob']
  const feed = new ToolActivityComponent(palette, () => true)
  for (const name of labels) {
    const definition = { presentCall: () => ({ card: 'generic', title: `note-${name}` }) } as unknown as ToolDefinition
    const entry = new ToolCardComponent(name, { value: {}, valid: true }, definition, 6, 1000, palette, markdownTheme(palette))
    entry.setVisibility('hidden')
    entry.updateResult(result(false))
    feed.add(entry)
    const row = entry.render(80).join('\n')
    assert.match(row, new RegExp(`^● ${toolCallLabel(name)} · `, 'u'))
  }
  feed.phase = 'settled'
  assert.match(feed.render(120).join('\n'), /Agent · 7 actions \(1 Edit, 1 Read, 1 OCR, 1 Websearch, 1 Bash, 1 Browser, 1 Glob\)/u)

  const ocr = new ToolCardComponent('dsh_ocr', { value: {}, valid: true }, undefined, 6, 1000, palette, markdownTheme(palette))
  ocr.setVisibility('expanded')
  assert.match(ocr.render(80).join('\n'), /Tool \/ OCR/u)

  const accentPalette = createPalette(true)
  const highlighted = new ToolCardComponent('read', { value: {}, valid: true }, undefined, 6, 1000, accentPalette, markdownTheme(accentPalette))
  highlighted.setVisibility('hidden')
  assert.ok(highlighted.render(80)[0]!.includes(accentPalette.bold(accentPalette.code('Read'))))
  highlighted.setVisibility('expanded')
  assert.ok(highlighted.render(80).join('\n').includes(accentPalette.bold(accentPalette.code('Read'))))
  const editCard = new ToolCardComponent('edit', { value: {}, valid: true }, undefined, 6, 1000, accentPalette, markdownTheme(accentPalette))
  editCard.setVisibility('hidden')
  assert.ok(editCard.render(80)[0]!.includes(accentPalette.bold(accentPalette.warning('Edit'))))
})

test('the report collects result facts from every group of a turn', () => {
  const palette = createPalette(false)
  const earlier = new ToolActivityComponent(palette, () => true)
  const failed = card()
  failed.setVisibility('hidden')
  failed.updateResult(result(true))
  earlier.add(failed)
  earlier.sealed = true

  const later = new ToolActivityComponent(palette, () => true)
  const unfinished = card()
  unfinished.setVisibility('hidden')
  later.add(unfinished)

  const report = new AssistantReportComponent([], 'completed', 0, palette, markdownTheme(palette), '', [earlier, later]).render(100).join('\n')
  assert.match(report, /Failed · BashError: EXIT: command failed/u)
  assert.match(report, /Unfinished · Bash/u)
})
