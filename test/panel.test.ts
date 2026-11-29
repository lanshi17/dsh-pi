import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PanelSnapshotLike } from '../src/contracts.js'
import {
  activitySummary,
  buildHubLines,
  clampOffset,
  compactHubLabel,
  formatDuration,
  makePiHubPanel,
  scrollOffset,
  statusGlyph,
  statusTone,
  todoGlyph,
  todoTone,
  truncate,
  windowFor,
} from '../src/tui/panel.js'

const NOW = 1_000_000

function snapshot(): PanelSnapshotLike {
  return {
    sessionId: 's-1',
    cwd: '/work',
    lang: 'en',
    working: true,
    spinnerMode: 'working',
    version: 3,
    todos: [],
    backgroundJobs: [
      { id: 'bg-1', kind: 'bash', label: 'bun test', status: 'running', progress: '70%', startedAt: NOW - 65_000 },
      { id: 'bg-2', kind: 'bash', label: 'lint', status: 'completed', startedAt: NOW - 10_000 },
    ],
    subagents: [
      { agentId: 'agent-1', description: 'Map the auth flow', status: 'running', mode: 'scout', model: 'deepseek-v4', startedAt: NOW - 12_000 },
      { agentId: 'agent-2', description: 'Write the migration', status: 'completed', startedAt: NOW - 90_000, completedAt: NOW - 30_000 },
    ],
    attention: { approvals: 1, questions: 0 },
  }
}

test('Hub lines include the header, attention, agents, jobs and footer', () => {
  const text = buildHubLines(snapshot(), NOW, 80, () => 3).map(line => line.text).join('\n')
  assert.match(text, /π Pi Hub/u)
  assert.match(text, /working · 2 agents \(1 live\) · 2 jobs/u)
  assert.match(text, /1 item waiting for you/u)
  assert.match(text, /Agents \(2\)/u)
  assert.match(text, /● Map the auth flow · deepseek-v4 · 12s/u)
  assert.match(text, /✓ Write the migration · 1m/u)
  assert.match(text, /Jobs \(2\)/u)
  assert.match(text, /● bg-1 bun test · 70% · 1m/u)
  assert.match(text, /✓ bg-2 lint · 10s/u)
  assert.match(text, /rules 3 · \/agents · \/pi help/u)
  assert.ok(buildHubLines(snapshot(), NOW, 80, () => 3).some(line => line.divider === true))
})

test('Hub surfaces the live activity line', () => {
  const withActivity = {
    ...snapshot(),
    activity: {
      phase: 'tool',
      line: '⏵ read src/index.ts',
      label: 'read',
      detail: 'src/index.ts',
      phrase: 'reading',
      toolCount: 4,
      live: true,
      phaseStartedAt: NOW - 2_000,
      turnStartedAt: NOW - 9_000,
      updatedAt: NOW,
      lang: 'en',
    },
  }
  const lines = buildHubLines(withActivity, NOW, 80, () => 0)
  const activity = lines.find(line => line.text.includes('read src/index.ts'))
  assert.ok(activity)
  assert.equal(activity?.tone, 'accent')
  assert.match(activity?.text ?? '', /4 tools/u)
})

test('activitySummary derives a line and ignores idle or empty projections', () => {
  assert.equal(activitySummary(undefined), undefined)
  assert.equal(activitySummary({ phase: 'idle', line: 'ignored' }), undefined)
  assert.equal(activitySummary({ phase: 'thinking' }), undefined)
  const derived = activitySummary({ phase: 'thinking', label: 'grep', detail: 'panic' })
  assert.deepEqual(derived, { text: 'grep · panic', tone: 'warning' })
  const phrase = activitySummary({ phase: 'done', phrase: 'settled', toolCount: 1 })
  assert.deepEqual(phrase, { text: 'settled · 1 tool', tone: 'success' })
  assert.equal(activitySummary({ phase: 'tool', toolCount: -3 }), undefined)
})

test('Hub reports the memory count next to rules when the caller provides one', () => {
  const text = buildHubLines(snapshot(), NOW, 80, () => 3, () => 2).map(line => line.text).join('\n')
  assert.match(text, /rules 3 · memory 2 · \/agents · \/pi help/u)
  const withoutMemory = buildHubLines(snapshot(), NOW, 80, () => 3).map(line => line.text).join('\n')
  assert.match(withoutMemory, /rules 3 · \/agents · \/pi help/u)
})

test('Hub handles an empty session and compact labels', () => {
  const empty = { ...snapshot(), working: false, subagents: [], backgroundJobs: [], attention: { approvals: 0, questions: 0 } }
  const text = buildHubLines(empty, NOW, 80, () => 0).map(line => line.text).join('\n')
  assert.match(text, /No subagents or background jobs/u)
  assert.match(text, /idle · 0 agents · 0 jobs/u)
  assert.equal(compactHubLabel(snapshot(), () => 3), 'π 2 live · 3r')
})

test('Hub shows the goal and todo progress', () => {
  const withPlan = {
    ...snapshot(),
    goal: { objective: 'Ship the Pi Hub goal row', phase: 'active', roundsStarted: 3, maxGoalRounds: 8 },
    todos: [
      { content: 'Map the panel snapshot', status: 'completed' },
      { content: 'Render the goal row', status: 'in_progress' },
      { content: 'Ship the tests', status: 'pending' },
    ],
  }
  const text = buildHubLines(withPlan, NOW, 80, () => 3).map(line => line.text).join('\n')
  assert.match(text, /Goal/u)
  assert.match(text, /Ship the Pi Hub goal row/u)
  assert.match(text, /active · round 3\/8/u)
  assert.match(text, /Todos 1\/3/u)
  assert.match(text, /✓ Map the panel snapshot/u)
  assert.match(text, /● Render the goal row/u)
  assert.match(text, /○ Ship the tests/u)
  assert.equal(todoGlyph('completed'), '✓')
  assert.equal(todoGlyph('in_progress'), '●')
  assert.equal(todoGlyph('pending'), '○')
  assert.equal(todoTone('completed'), 'success')
  assert.equal(todoTone('in_progress'), 'warning')
})

test('durations, glyphs and truncation are stable', () => {
  assert.equal(formatDuration(60_000), '1m')
  assert.equal(formatDuration(-1), '0s')
  assert.equal(statusGlyph('running'), '●')
  assert.equal(statusGlyph('completed'), '✓')
  assert.equal(statusGlyph('failed'), '✗')
  assert.equal(statusTone('running'), 'warning')
  assert.equal(statusTone('completed'), 'success')
  assert.equal(statusTone('failed'), 'error')
  assert.equal(truncate('abcdef', 4), 'abc…')
  assert.equal(truncate('你好世界', 5), '你好…')
})

test('Hub puts live rows first and folds long rosters', () => {
  const base = snapshot()
  const agents = [
    { agentId: 'done', description: 'Finished first', status: 'completed', startedAt: NOW - 90_000, completedAt: NOW - 60_000 },
    { agentId: 'live', description: 'Live second', status: 'running', startedAt: NOW - 10_000 },
    ...Array.from({ length: 9 }, (_, index) => ({
      agentId: `extra-${String(index)}`,
      description: `Extra ${String(index)}`,
      status: 'completed',
      startedAt: NOW - 50_000,
      completedAt: NOW - 40_000,
    })),
  ]
  const jobs = Array.from({ length: 10 }, (_, index) => ({
    id: `bg-${String(index)}`,
    kind: 'bash',
    label: `job ${String(index)}`,
    status: index === 0 ? 'running' : 'completed',
    startedAt: NOW - index * 1000,
  }))
  const text = buildHubLines({ ...base, subagents: agents, backgroundJobs: jobs }, NOW, 80, () => 0)
    .map(line => line.text)
    .join('\n')
  const agentSection = text.slice(text.indexOf('Agents ('), text.indexOf('Jobs ('))
  assert.match(agentSection, /● Live second/u)
  assert.ok(agentSection.indexOf('● Live second') < agentSection.indexOf('✓ Finished first'))
  assert.match(text, /… 3 more/u)
  assert.match(text, /… 2 more/u)
})

test('Hub renders section rules through the panel UI kit', () => {
  const calls: { type: unknown; props: Record<string, unknown>; children: unknown[] }[] = []
  const ReactFake = {
    createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) {
      calls.push({ type, props: props ?? {}, children })
      return null
    },
    useState<T>(initial: T): [T, (value: T) => void] {
      return [initial, () => {}]
    },
    useEffect() {},
    useRef<T>(initial: T): { current: T } {
      return { current: initial }
    },
  }
  const plan = {
    ...snapshot(),
    goal: { objective: 'Ship it', phase: 'active', roundsStarted: 1, maxGoalRounds: 4 },
    todos: [{ content: 'One', status: 'in_progress' }],
  }
  const component = makePiHubPanel({ countRules: () => 2 })
  const props = {
    React: ReactFake,
    ui: {
      Box: 'Box',
      Text: 'Text',
      Image: 'Image',
      ScrollBox: 'ScrollBox',
      Divider: 'Divider',
      Markdown: 'Markdown',
      CodeBlock: 'CodeBlock',
      useTerminalSize: () => ({ columns: 80, rows: 30 }),
      useAnimationTime: () => NOW,
      useTheme: () => ({}),
    },
    host: {
      snapshot: () => plan,
      focused: true,
      notify: () => {},
      clearBadge: () => {},
      toast: () => true,
      onKey: () => () => {},
      focus: () => true,
    },
    width: 80,
    height: 30,
    focused: true,
    visible: true,
    mode: 'split',
  }
  ;(component as unknown as (value: typeof props) => unknown)(props)
  const dividers = calls.filter(call => call.type === 'Divider')
  assert.ok(dividers.length >= 2)
  assert.equal(dividers[0]?.props.width, 78)
  const box = calls.find(call => call.type === 'Box')
  assert.equal(typeof box?.props.onWheel, 'function')
})

test('Hub window helpers clamp, scroll, and slice', () => {
  assert.equal(clampOffset(-5, 100, 10), 0)
  assert.equal(clampOffset(95, 100, 10), 90)
  assert.equal(clampOffset(Number.NaN, 100, 10), 0)
  assert.equal(scrollOffset({ downArrow: true }, 0, 100, 10), 1)
  assert.equal(scrollOffset({ upArrow: true }, 0, 100, 10), 0)
  assert.equal(scrollOffset({ pageDown: true }, 0, 100, 10), 10)
  assert.equal(scrollOffset({ pageUp: true }, 95, 100, 10), 85)
  assert.equal(scrollOffset({ end: true }, 0, 100, 10), 90)
  assert.equal(scrollOffset({ home: true }, 90, 100, 10), 0)
  assert.equal(scrollOffset({}, 0, 100, 10), undefined)
  const lines = Array.from({ length: 100 }, (_, index) => index)
  assert.deepEqual(windowFor(lines, 95, 10), { lines: lines.slice(90), start: 90, end: 100 })
})

test('Hub shows a scroll indicator when the roster exceeds the viewport', () => {
  const calls: { type: unknown; props: Record<string, unknown>; children: unknown[] }[] = []
  const ReactFake = {
    createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) {
      calls.push({ type, props: props ?? {}, children })
      return null
    },
    useState<T>(initial: T): [T, (value: T) => void] {
      return [initial, () => {}]
    },
    useEffect() {},
    useRef<T>(initial: T): { current: T } {
      return { current: initial }
    },
  }
  const agents = Array.from({ length: 8 }, (_, index) => ({
    agentId: `a-${String(index)}`,
    description: `Agent ${String(index)}`,
    status: 'running',
    startedAt: NOW - index * 1000,
  }))
  const jobs = Array.from({ length: 8 }, (_, index) => ({
    id: `j-${String(index)}`,
    kind: 'bash',
    label: `Job ${String(index)}`,
    status: 'running',
    startedAt: NOW - index * 1000,
  }))
  const todos = Array.from({ length: 5 }, (_, index) => ({ content: `Todo ${String(index)}`, status: 'pending' }))
  const plan = {
    ...snapshot(),
    goal: { objective: 'Ship it', phase: 'active', roundsStarted: 1, maxGoalRounds: 4 },
    todos,
    subagents: agents,
    backgroundJobs: jobs,
  }
  const component = makePiHubPanel({ countRules: () => 2 })
  const props = {
    React: ReactFake,
    ui: {
      Box: 'Box',
      Text: 'Text',
      Image: 'Image',
      ScrollBox: 'ScrollBox',
      Divider: 'Divider',
      Markdown: 'Markdown',
      CodeBlock: 'CodeBlock',
      useTerminalSize: () => ({ columns: 80, rows: 30 }),
      useAnimationTime: () => NOW,
      useTheme: () => ({}),
    },
    host: {
      snapshot: () => plan,
      focused: false,
      notify: () => {},
      clearBadge: () => {},
      toast: () => true,
      onKey: () => () => {},
      focus: () => true,
    },
    width: 80,
    height: 30,
    focused: false,
    visible: true,
    mode: 'split',
  }
  ;(component as unknown as (value: typeof props) => unknown)(props)
  const indicator = calls.some(call => call.children.some(child => typeof child === 'string' && child.startsWith('↑↓ 1-29/')))
  assert.equal(indicator, true)
})

test('Hub handles arrow keys through the host key dispatcher', () => {
  const calls: { type: unknown; props: Record<string, unknown>; children: unknown[] }[] = []
  const listeners: ((event: { input: string; key: Record<string, boolean>; preventDefault(): void }) => void)[] = []
  const ReactFake = {
    createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) {
      calls.push({ type, props: props ?? {}, children })
      return null
    },
    useState<T>(initial: T): [T, (value: T) => void] {
      return [initial, () => {}]
    },
    useEffect(effect: () => void | (() => void)) {
      effect()
    },
    useRef<T>(initial: T): { current: T } {
      return { current: initial }
    },
  }
  const component = makePiHubPanel({ countRules: () => 0 })
  const props = {
    React: ReactFake,
    ui: {
      Box: 'Box',
      Text: 'Text',
      Image: 'Image',
      ScrollBox: 'ScrollBox',
      Divider: 'Divider',
      Markdown: 'Markdown',
      CodeBlock: 'CodeBlock',
      useTerminalSize: () => ({ columns: 80, rows: 30 }),
      useAnimationTime: () => NOW,
      useTheme: () => ({}),
    },
    host: {
      snapshot: () => snapshot(),
      focused: true,
      notify: () => {},
      clearBadge: () => {},
      toast: () => true,
      onKey: (listener: (typeof listeners)[number]) => {
        listeners.push(listener)
        return () => {}
      },
      focus: () => true,
    },
    width: 80,
    height: 30,
    focused: true,
    visible: true,
    mode: 'split',
  }
  ;(component as unknown as (value: typeof props) => unknown)(props)
  assert.equal(listeners.length, 1)
  let prevented = 0
  listeners[0]?.({ input: '', key: { downArrow: true }, preventDefault: () => { prevented += 1 } })
  assert.equal(prevented, 1)
})
