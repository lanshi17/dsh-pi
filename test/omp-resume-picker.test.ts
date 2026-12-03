import assert from 'node:assert/strict'
import { test } from 'node:test'
// @ts-expect-error Frontend modules are JavaScript outside the TypeScript project.
import { clip, createResumePicker, decodeKey, visibleWidth } from '../omp/dsh-resume-picker.mjs'

interface Session {
  id: string
  title?: string
  cwd?: string
  updatedAt: number
}

const at = (iso: string): number => new Date(iso).getTime()

const SESSIONS: Session[] = [
  { id: 'aaaaaaaa-0001', title: 'Fix the parser', cwd: '/ws', updatedAt: at('2026-12-03T09:00:00') },
  { id: 'bbbbbbbb-0002', title: 'Write docs', cwd: '/ws', updatedAt: at('2026-12-03T08:00:00') },
  { id: 'cccccccc-0003', title: 'Other workspace work', cwd: '/other', updatedAt: at('2026-12-03T07:00:00') },
]

const style = {
  dim: (text: string) => text,
  accent: (text: string) => text,
  selected: (text: string) => text,
  warning: (text: string) => text,
  error: (text: string) => text,
}

interface Harness {
  readonly picker: { render(width: number): string[]; handleInput(data: string): void }
  readonly chosen: Session[]
  readonly previews: string[]
  readonly pins: boolean[]
  render(): string
}

function open(overrides: {
  sessions?: Session[]
  pinned?: string[]
  workspace?: string
  preview?: (id: string) => Promise<string[]>
} = {}): Harness {
  const chosen: Session[] = []
  const previews: string[] = []
  const pins: boolean[] = []
  const picker = createResumePicker({
    sessions: overrides.sessions ?? SESSIONS,
    workspace: overrides.workspace ?? '/ws',
    pinned: overrides.pinned ?? [],
    height: () => 40,
    loadPreview: overrides.preview ?? (async (id: string) => {
      previews.push(id)
      return [`You: hello from ${id}`, 'Assistant: hi']
    }),
    togglePin: (id: string) => {
      const next = !(overrides.pinned ?? []).includes(id)
      pins.push(next)
      return next
    },
    done: (session: Session | undefined) => { if (session !== undefined) chosen.push(session) },
    requestRender: () => {},
    style,
  }) as Harness['picker']
  return { picker, chosen, previews, pins, render: () => picker.render(80).join('\n') }
}

const key = (name: string): string => ({
  down: '\u001b[B', up: '\u001b[A', enter: '\r', escape: '\u001b', tab: '\t',
  backspace: '\u007f', 'ctrl+p': '\u0010', 'alt+p': '\u001bp',
}[name] as string)

test('rows are newest first and scoped to the workspace until Tab widens them', () => {
  const app = open()
  let screen = app.render()
  assert.match(screen, /Resume Session · 1\/2/u)
  assert.match(screen, /Fix the parser/u)
  assert.doesNotMatch(screen, /Other workspace work/u)
  app.picker.handleInput(key('tab'))
  screen = app.render()
  assert.match(screen, /all workspaces \(3\)/u)
  assert.match(screen, /Other workspace work/u)
  assert.match(screen, /\/other/u, 'the all-workspaces scope labels each row with its workspace')
})

test('typing filters by title and id, and Escape clears before it closes', () => {
  const app = open()
  for (const char of 'docs') app.picker.handleInput(char)
  let screen = app.render()
  assert.match(screen, /1\/1/u)
  assert.match(screen, /Write docs/u)
  assert.doesNotMatch(screen, /Fix the parser/u)
  for (let index = 0; index < 4; index += 1) app.picker.handleInput(key('backspace'))
  assert.match(app.render(), /1\/2/u)
  app.picker.handleInput('zz')
  assert.match(app.render(), /No session matches this search/u)
  app.picker.handleInput(key('escape'))
  assert.match(app.render(), /1\/2/u, 'the first Escape only clears the query')
  assert.equal(app.chosen.length, 0)
  app.picker.handleInput(key('escape'))
  assert.equal(app.chosen.length, 0, 'an empty query closes without choosing')
})

test('arrows move and wrap, and Enter chooses the highlighted row', () => {
  const app = open()
  app.picker.handleInput(key('down'))
  assert.match(app.render(), /Resume Session · 2\/2/u)
  app.picker.handleInput(key('down'))
  assert.match(app.render(), /Resume Session · 1\/2/u, 'the selection wraps')
  app.picker.handleInput(key('up'))
  app.picker.handleInput(key('enter'))
  assert.deepEqual(app.chosen.map(session => session.id), ['bbbbbbbb-0002'])
})

test('the preview pane loads the highlighted row, caches it, and reports the cache', async () => {
  const app = open()
  app.picker.handleInput(key('ctrl+p'))
  assert.match(app.render(), /loading preview…/u)
  await new Promise(resolve => setTimeout(resolve, 0))
  let screen = app.render()
  assert.match(screen, /You: hello from aaaaaaaa-0001/u)
  app.picker.handleInput(key('down'))
  app.picker.handleInput(key('up'))
  await new Promise(resolve => setTimeout(resolve, 0))
  screen = app.render()
  assert.match(screen, /You: hello from aaaaaaaa-0001/u)
  assert.deepEqual(app.previews, ['aaaaaaaa-0001', 'bbbbbbbb-0002'], 'each row loads once, then the cache answers')
  app.picker.handleInput(key('ctrl+p'))
  assert.doesNotMatch(app.render(), /Preview ·/u)
})

test('pinned rows lead the list and alt+p toggles the highlighted one', () => {
  const app = open({ pinned: ['bbbbbbbb-0002'] })
  let screen = app.render()
  assert.match(screen, /★ Write docs/u)
  assert.equal(screen.indexOf('Write docs') < screen.indexOf('Fix the parser'), true)
  app.picker.handleInput(key('alt+p'))
  assert.deepEqual(app.pins, [false])
  assert.doesNotMatch(app.render(), /★/u)
})

test('rows are clipped to the width they are rendered at', () => {
  const app = open()
  for (const line of app.picker.render(40)) {
    assert.ok(line.length <= 40, `row longer than the view: ${JSON.stringify(line)}`)
  }
  assert.equal(visibleWidth('\u001b[2mx\u001b[0m'), 1)
  assert.equal(visibleWidth('中文'), 4, 'CJK cells occupy two columns')
  assert.equal(clip('abcdef', 4), 'abc…')
  assert.equal(clip('中文标题', 5), '中文…')
  assert.equal(visibleWidth(clip('中文标题中文标题', 9)), 9)
})

test('key decoding covers classic and kitty forms', () => {
  assert.equal(decodeKey('\u001b[A'), 'up')
  assert.equal(decodeKey('\u001b[B'), 'down')
  assert.equal(decodeKey('\u001b[1;1A'), 'up')
  assert.equal(decodeKey('\r'), 'enter')
  assert.equal(decodeKey('\u001b[13u'), 'enter')
  assert.equal(decodeKey('\t'), 'tab')
  assert.equal(decodeKey('\u001b[9u'), 'tab')
  assert.equal(decodeKey('\u001b'), 'escape')
  assert.equal(decodeKey('\u001b[27u'), 'escape')
  assert.equal(decodeKey('\u0010'), 'ctrl+p')
  assert.equal(decodeKey('\u001bp'), 'alt+p')
  assert.equal(decodeKey('x'), 'text:x')
  assert.equal(decodeKey('docs'), 'text:docs')
  assert.equal(decodeKey('\u001b[Z'), undefined)
})
