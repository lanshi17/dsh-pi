import assert from 'node:assert/strict'
import { sep } from 'node:path'
import { test } from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import { shortenCwd } from '../src/terminal/chat/helpers.ts'
import { ModelDialog, PromptContextComponent } from '../src/terminal/components/dialogs.ts'
import { createPalette } from '../src/terminal/components/theme.ts'
import { ContextCardComponent } from '../src/terminal/components/transcript.ts'
import { parseTuiPromptTemplate } from '../src/terminal/prompt.ts'

const palette = createPalette(false)

test('a narrow footer shortens the working path before clipping context or the queue', () => {
  const cwd = ['', 'workspace', 'a very long directory', 'project'].join(sep)
  const values: Record<string, string> = { cwd: `  ${cwd}`, model: 'flash', context: '  42% context', queued: '1 queued' }
  const footer = new PromptContextComponent(
    parseTuiPromptTemplate('${model}${cwd}${context}'),
    parseTuiPromptTemplate('${queued}'),
    name => values[name],
    width => width < 6 ? undefined : `  ${shortenCwd(cwd, width - 2)}`,
  )
  assert.match(footer.render(100).join(''), /a very long directory/u)
  const narrow = footer.render(40).join('')
  assert.match(narrow, /project.*42% context.*1 queued$/u)
  assert.equal(visibleWidth(narrow), 40)
  assert.match(footer.render(28).join(''), /^flash +42% context +1 queued$/u)
})

test('the default status row preserves a queue and context across narrow CJK layouts', () => {
  const cwd = '/workspace/projects/终端界面'
  const values: Record<string, string> = {
    model: 'sample-model', 'git/worktree': ' (main)', 'token_meter/cache_hit_rate': '  ↑120 ↓32',
    context: '  93% 上下文', queued: '2 queued',
  }
  const footer = new PromptContextComponent([], [], name => values[name],
    width => width < 6 ? undefined : `  ${shortenCwd(cwd, width - 2)}`,
    () => ({ usage: true, context: '93%' }))
  for (let width = 24; width <= 110; width++) {
    const line = footer.render(width).join('')
    assert.equal(visibleWidth(line), width)
    assert.match(line, /93%.*2 queued$/u)
  }
  assert.match(footer.render(38).join(''), /终端界面.*93%/u)
  assert.match(footer.render(100).join(''), /终端界面 \(main\).*↑120 ↓32.*93% 上下文/u)
})

test('the model picker shows a complete long route and keeps it selectable after filtering', () => {
  const choice = { provider: 'opencode-go', model: 'gemini-4-argon-contributor', modelName: 'Gemini 4 Argon Contributor' }
  let selected: string | undefined
  const dialog = new ModelDialog([choice], undefined, 8, palette, ({ choice: picked }) => { selected = picked.model }, () => {})
  dialog.handleInput('argon')
  const wide = dialog.render(110).join('\n')
  assert.ok(wide.includes(`${choice.provider}/${choice.model}`))
  const narrow = dialog.render(30)
  assert.ok(narrow.every(row => visibleWidth(row) <= 30))
  assert.match(narrow.join('\n'), /opencode-go\/gemini.*…/u)
  dialog.handleInput('\r')
  assert.equal(selected, choice.model)
})

test('a collapsed context card keeps its body available without flooding the transcript', () => {
  const card = new ContextCardComponent('catalog', '<system-reminder>\nOne skill\nAnother skill\n</system-reminder>', palette)
  const collapsed = card.render(80).join('\n')
  assert.match(collapsed, /^Context · catalog · Ctrl\+O to expand$/u)
  card.setExpanded(true)
  const expanded = card.render(80).map(row => row.trimEnd()).join('\n')
  assert.match(expanded, /One skill\nAnother skill/u)
  assert.doesNotMatch(expanded, /system-reminder/u)
  card.setExpanded(false)
  assert.equal(card.render(80).join('\n'), collapsed)
})
