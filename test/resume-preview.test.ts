import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ResumePicker, summarizeResumeCandidate, type ResumeCandidate } from '../src/terminal/components/dialogs.ts'
import { createPalette } from '../src/terminal/components/theme.ts'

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

const candidates = [candidate('a', 'First session', 2), candidate('b', 'Second session', 1)]

function picker(rows = 30): { component: ResumePicker; requested: string[]; forces: boolean[] } {
  const requested: string[] = []
  const forces: boolean[] = []
  const component = new ResumePicker(
    candidates,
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
