import assert from 'node:assert/strict'
import { test } from 'node:test'
// @ts-expect-error Frontend modules are JavaScript outside the TypeScript project.
import { createSupervisorPicker, filterSupervisorRows, supervisorRows } from '../omp/dsh-supervisor-picker.mjs'

interface Agent {
  key: string
  name: string
  url: string
  description?: string
  version?: string
  skills?: string[]
  streaming?: boolean
}

const AGENTS: Agent[] = [
  { key: 'reviewer', name: 'reviewer', url: 'http://127.0.0.1:8080/rpc', description: 'Reviews pull requests', version: '1.2.0', skills: ['Review'], streaming: true },
  { key: 'writer', name: 'writer', url: 'http://127.0.0.1:9090/rpc', description: 'Writes changelogs' },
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
  readonly chosen: unknown[]
  render(): string
}

function open(overrides: { agents?: Agent[]; task?: string; workers?: number } = {}): Harness {
  const chosen: unknown[] = []
  const picker = createSupervisorPicker({
    agents: overrides.agents ?? AGENTS,
    workers: overrides.workers ?? 3,
    task: overrides.task ?? '',
    height: () => 40,
    done: (value: unknown) => { chosen.push(value) },
    requestRender: () => {},
    style,
  }) as Harness['picker']
  return { picker, chosen, render: () => picker.render(80).join('\n') }
}

const key = (name: string): string => ({
  down: '\u001b[B', up: '\u001b[A', enter: '\r', escape: '\u001b', backspace: '\u007f',
}[name] as string)

test('rows put the local fan-out first and add the all-agents row only when useful', () => {
  assert.deepEqual(supervisorRows([]).map((row: { kind: string }) => row.kind), ['local'])
  assert.deepEqual(supervisorRows([AGENTS[0]]).map((row: { kind: string }) => row.kind), ['local', 'agent'])
  assert.deepEqual(supervisorRows(AGENTS).map((row: { kind: string }) => row.kind), ['local', 'agent', 'agent', 'all'])
})

test('filtering keeps the default reachable and matches agent fields', () => {
  const rows = supervisorRows(AGENTS)
  assert.equal(filterSupervisorRows(rows, '').length, 4)
  assert.deepEqual(filterSupervisorRows(rows, 'review').map((row: { kind: string }) => row.kind), ['local', 'agent', 'all'])
  assert.deepEqual(filterSupervisorRows(rows, '9090').map((row: { kind: string }) => row.kind), ['local', 'agent', 'all'])
  assert.deepEqual(filterSupervisorRows(rows, 'all').map((row: { kind: string }) => row.kind), ['local', 'all'])
  assert.deepEqual(filterSupervisorRows(rows, 'zzz').map((row: { kind: string }) => row.kind), ['local', 'all'])
})

test('arrows move, Enter runs the highlighted target, and skipping means local', () => {
  const app = open({ task: 'split the work' })
  assert.match(app.render(), /Supervisor · 2 A2A agents verified/u)
  assert.match(app.render(), /Task: split the work/u)
  assert.match(app.render(), /❯ Local DSH fan-out \(default\)/u)
  assert.match(app.render(), /3 concurrent subagents in this workspace/u)
  assert.match(app.render(), /reviewer — Reviews pull requests/u)
  assert.match(app.render(), /http:\/\/127\.0\.0\.1:8080\/rpc · v1\.2\.0 · skills: Review · streaming/u)
  app.picker.handleInput(key('down'))
  app.picker.handleInput(key('enter'))
  assert.deepEqual(app.chosen, [{ kind: 'agent', key: 'reviewer' }])

  const skipped = open()
  skipped.picker.handleInput(key('enter'))
  assert.deepEqual(skipped.chosen, [{ kind: 'local' }], 'Enter on the default row is the skip path')

  const all = open()
  all.picker.handleInput(key('up'))
  assert.match(all.render(), /❯ All A2A agents/u)
  all.picker.handleInput(key('enter'))
  assert.deepEqual(all.chosen, [{ kind: 'all' }])
})

test('typing filters, and Escape clears before it cancels', () => {
  const app = open()
  for (const char of 'writer') app.picker.handleInput(char)
  const screen = app.render()
  assert.match(screen, /⌕ writer/u)
  assert.match(screen, /writer — Writes changelogs/u)
  assert.doesNotMatch(screen, /reviewer —/u)
  app.picker.handleInput(key('escape'))
  assert.match(app.render(), /reviewer —/u, 'the first Escape only clears the filter')
  assert.equal(app.chosen.length, 0)
  app.picker.handleInput(key('escape'))
  assert.deepEqual(app.chosen, [undefined])
})

test('a machine with no A2A agents still offers the local fan-out', () => {
  const app = open({ agents: [] })
  assert.match(app.render(), /Supervisor · 0 A2A agents verified/u)
  assert.doesNotMatch(app.render(), /All A2A agents/u)
  app.picker.handleInput(key('down'))
  assert.match(app.render(), /❯ Local DSH fan-out/u)
  app.picker.handleInput(key('enter'))
  assert.deepEqual(app.chosen, [{ kind: 'local' }])
})

test('rows stay inside the rendered width', () => {
  const app = open({ agents: [{ key: 'x'.repeat(60), name: 'n', url: 'http://127.0.0.1:1/rpc', description: 'd'.repeat(80) }], workers: 5 })
  for (const line of app.picker.render(50)) assert.ok(line.length <= 50, JSON.stringify(line))
  assert.match(app.picker.render(50).join('\n'), /5 concurrent subagents/u)
})
