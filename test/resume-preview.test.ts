import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import { ResumePicker, summarizeResumeCandidate, type ResumeCandidate } from '../src/terminal/components/dialogs/dialogs.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'

function candidate(id: string, title: string, index: number): ResumeCandidate {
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
  }
}

function candidates(): ResumeCandidate[] {
  return [candidate('a', 'First session', 2), candidate('b', 'Second session', 1)]
}

function picker(
  rows = 30,
  togglePin?: (selected: ResumeCandidate) => boolean | undefined,
): { component: ResumePicker; requested: string[]; forces: boolean[] } {
  const requested: string[] = []
  const forces: boolean[] = []
  const component = new ResumePicker(
    candidates(),
    8,
    '/workspace',
    () => rows,
    createPalette(false),
    () => {},
    () => {},
    (selected, force) => {
      requested.push(String(selected.record.header.id))
      forces.push(force === true)
    },
    'workspace',
    togglePin,
  )
  component.focused = true
  component.render(80)
  return { component, requested, forces }
}

test('ResumePicker preview toggles and shows the selected session tail', () => {
  const { component, requested } = picker()
  component.handleInput('\x10')
  assert.deepEqual(requested, ['a'], 'Ctrl+P requests the highlighted row')
  component.setPreview('a', ['You: first prompt', 'Assistant: first answer'])
  const text = component.render(80).join('\n')
  assert.match(text, /Preview · First session/u)
  assert.match(text, /You: first prompt/u)
  assert.match(text, /Ctrl\+P hide/u)
})

test('ResumePicker preview follows the selection and ignores stale reads', () => {
  const { component, requested } = picker()
  component.handleInput('\x10')
  component.setPreview('a', ['You: first'])
  component.handleInput('\x1b[B')
  assert.deepEqual(requested, ['a', 'b'])
  component.setPreview('a', ['You: stale'])
  assert.doesNotMatch(component.render(80).join('\n'), /stale/u, 'a late read for the old row is dropped')
  component.setPreview('b', ['Assistant: second'])
  const text = component.render(80).join('\n')
  assert.match(text, /Preview · Second session/u)
  assert.match(text, /Assistant: second/u)
})

test('ResumePicker preview hides again and needs a tall terminal', () => {
  const { component } = picker()
  component.handleInput('\x10')
  component.setPreview('a', ['You: first'])
  component.handleInput('\x10')
  assert.doesNotMatch(component.render(80).join('\n'), /Preview/u)

  const small = picker(18)
  small.component.handleInput('\x10')
  assert.deepEqual(small.requested, [])
  assert.match(small.component.render(80).join('\n'), /Preview needs a taller terminal/u)
})

test('ResumePicker explains an empty preview selection', () => {
  const component = new ResumePicker(
    [],
    8,
    '/workspace',
    () => 30,
    createPalette(false),
    () => {},
    () => {},
    () => { throw new Error('no candidate to preview') },
  )
  component.focused = true
  component.handleInput('\x10')
  assert.match(component.render(80).join('\n'), /No session selected/u)
})

test('ResumePicker pages older preview messages with PgUp/PgDn', () => {
  const { component } = picker()
  component.handleInput('\x10')
  const lines = Array.from({ length: 12 }, (_, index) => `line ${String(index)}`)
  component.setPreview('a', lines)
  const first = component.render(80).join('\n')
  assert.match(first, /line 7/u)
  assert.match(first, /8–12\/12/u)
  assert.doesNotMatch(first, /line 6/u)

  component.handleInput('\x1b[5~')
  const older = component.render(80).join('\n')
  assert.match(older, /line 2/u)
  assert.match(older, /3–7\/12/u)

  component.handleInput('\x1b[5~')
  const oldest = component.render(80).join('\n')
  assert.match(oldest, /line 0/u)
  assert.match(oldest, /1–5\/12/u)

  component.handleInput('\x1b[6~')
  const middle = component.render(80).join('\n')
  assert.match(middle, /line 5/u)
  assert.match(middle, /6–10\/12/u)
  assert.match(middle, /Ctrl\+E latest/u)

  component.handleInput('\x05')
  const latest = component.render(80).join('\n')
  assert.match(latest, /line 7/u)
  assert.match(latest, /8–12\/12/u)
  assert.doesNotMatch(latest, /Ctrl\+E latest/u)
})

test('ResumePicker shows the workspace in the preview heading in all scope', () => {
  const { component } = picker()
  component.handleInput('\t')
  component.handleInput('\x10')
  component.setPreview('a', ['You: hello'])
  assert.match(component.render(80).join('\n'), /Preview · First session · \/workspace/u)
})

test('ResumePicker Ctrl+R forces a fresh preview', () => {
  const { component, forces } = picker()
  component.handleInput('\x10')
  component.setPreview('a', ['You: old'])
  component.handleInput('\x12')
  assert.equal(forces.at(-1), true, 'refresh bypasses the controller cache')
  assert.match(component.render(80).join('\n'), /Loading preview/u)
  component.setPreview('a', ['You: new'])
  assert.match(component.render(80).join('\n'), /You: new/u)
})

test('ResumePicker renders a preview error inside the box', () => {
  const { component } = picker()
  component.handleInput('\x10')
  component.setPreview('a', [], 'Preview unavailable: session is corrupt')
  assert.match(component.render(80).join('\n'), /Preview unavailable: session is corrupt/u)
})

test('a live session is selectable only when the host can adopt it', () => {
  const record = {
    header: { id: 'main-session-live', cwd: '/workspace', createdAt: 1 },
    live: true,
    persisted: true,
  } as unknown as ResumeCandidate['record']
  const label = (cwd: string | undefined): string => cwd ?? 'unknown'
  const currentId = 'main-session-other' as never
  assert.equal(
    summarizeResumeCandidate(record, 'Live', 1, currentId, '/workspace', label).disabledReason,
    'session is already live in this runtime',
  )
  assert.equal(
    summarizeResumeCandidate(record, 'Live', 1, currentId, '/workspace', label, true).disabledReason,
    undefined,
    'an adopting host may move the channel onto a live session',
  )
})

test('ResumePicker marks pinned rows with a star', () => {
  const { component } = picker()
  const rows = candidates()
  component.setCandidates([{ ...rows[0]!, pinned: true }, rows[1]!])
  const text = component.render(80).join('\n')
  assert.match(text, /★ First session/u)
  assert.doesNotMatch(text, /★ Second session/u)
})

test('ResumePicker Alt+P pins the highlighted row and moves it to the top', () => {
  const seen: string[] = []
  const { component } = picker(30, (selected) => {
    seen.push(String(selected.record.header.id))
    return true
  })
  component.handleInput('\x1b[B')
  component.handleInput('\x1bp')
  assert.deepEqual(seen, ['b'])
  const lines = component.render(80).join('\n').split('\n')
  const pinned = lines.findIndex(line => line.includes('★ Second session'))
  const first = lines.findIndex(line => line.includes('First session'))
  assert.ok(pinned >= 0, 'the toggled row gains a star')
  assert.ok(pinned < first, 'pinned rows render first')
  assert.match(lines.join('\n'), /Alt\+P pin/u)
})

test('ResumePicker Alt+P unpins a pinned row', () => {
  const { component } = picker(30, () => false)
  const rows = candidates()
  component.setCandidates([{ ...rows[0]!, pinned: true }, rows[1]!])
  component.handleInput('\x1bp')
  const text = component.render(80).join('\n')
  assert.doesNotMatch(text, /★ First session/u)
})

test('ResumePicker explains when pinning is unavailable', () => {
  const { component } = picker(30, () => undefined)
  component.handleInput('\x1bp')
  assert.match(component.render(80).join('\n'), /Pinning is not available in this session/u)
})

test('the resume picker renders in Chinese', () => {
  try {
    setLocale('zh')
    const { component } = picker()
    let text = component.render(80).join('\n')
    assert.match(text, /恢复会话/u)
    assert.match(text, /输入以搜索/u)
    assert.match(text, /Enter 恢复/u)
    component.handleInput('\x10')
    component.setPreview('a', ['You: hello'])
    text = component.render(80).join('\n')
    assert.match(text, /预览 · First session/u)
    assert.match(text, /Ctrl\+P 隐藏/u)
  } finally {
    setLocale('en')
  }
})

test('ResumePicker shows a labeled search row and wraps its footer instead of clipping hints', () => {
  const { component } = picker()
  component.handleInput('First')
  const lines = component.render(60)
  const text = lines.join('\n')
  assert.match(text, /Search/u)
  assert.match(text, /1 of 2 sessions/u)
  assert.ok(lines.every(line => visibleWidth(line) <= 60), 'wrapped picker stays inside its viewport width')
  assert.match(text, /Esc/u)
  assert.match(text, /clear\/cancel/u)
})

test('ResumePicker uses the shared full-page chrome without a dialog frame', () => {
  const { component } = picker(30)
  const lines = component.render(80)
  assert.match(lines[0] ?? '', /^\s+⬢ Resume session \(1 of 2\)/u)
  assert.match(lines[1] ?? '', /^─{80}$/u)
  assert.doesNotMatch(lines.join('\n'), /[╭╮╰╯]/u)
  assert.match(lines.find(line => line.includes('❯')) ?? '', /❯ First session/u)
  component.handleInput('\x10')
  component.setPreview('a', ['You: hello'])
  const preview = component.render(80).join('\n')
  assert.doesNotMatch(preview, /[╭╮╰╯]/u)
  assert.match(preview, /Preview · First session/u)
  assert.match(preview, /You: hello/u)
})
