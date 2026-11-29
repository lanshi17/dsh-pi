/**
 * Pi Hub: a compact oh-my-pi-style roster of live subagents, background jobs
 * and pending attention for the current dsh-TUI session.
 *
 * @module dsh-pi/tui/panel
 */

import type * as ReactNamespace from 'react'
import type {
  LoggerLike,
  PanelCompactPropsLike,
  PanelPropsLike,
  PanelSnapshotLike,
  PanelsServiceLike,
} from '../contracts.js'

/** One rendered Hub row: text, or a horizontal rule between sections. */
export interface HubLine {
  readonly text: string
  readonly tone?: 'accent' | 'success' | 'warning' | 'error' | 'subtle'
  readonly bold?: boolean
  /** Render this row as a `Divider` instead of `Text`. */
  readonly divider?: boolean
}

/** Live handle for the registered panel. */
export interface HubPanelHandle {
  readonly id: string
  open(): boolean
  dispose(): void
}

/** Dependencies the panel reads on render. */
export interface HubPanelOptions {
  readonly countRules: () => number
  /** Total curated memory entries; omitted by older callers. */
  readonly countMemory?: () => number
}

const SUB_ID = 'hub'
const TITLE = 'Pi Hub'
/** Rows per roster before folding the rest into a count. */
const MAX_ROSTER_ROWS = 8
/** Todo rows before folding the rest into a count. */
const MAX_TODO_ROWS = 5

/**
 * Turn a curated dsh-TUI snapshot into Hub lines.
 * @param snapshot - the host's read-only session snapshot.
 * @param now - wall clock for live durations.
 * @param width - available terminal cells.
 * @param countRules - total active rules.
 * @param countMemory - total curated memory entries; when absent the footer
 *   omits the memory segment.
 * @returns lines ready for `Text`.
 */
export function buildHubLines(
  snapshot: PanelSnapshotLike,
  now: number,
  width: number,
  countRules: () => number,
  countMemory?: () => number,
): HubLine[] {
  const max = Math.max(12, width - 2)
  const lines: HubLine[] = []
  const agents = snapshot.subagents
  const jobs = snapshot.backgroundJobs
  const live = agents.filter(agent => isLive(agent.status)).length
  const work = snapshot.working ? 'working' : 'idle'
  lines.push({ text: truncate('π Pi Hub', max), tone: 'accent', bold: true })
  lines.push({
    text: truncate(`${work} · ${String(agents.length)} agent${agents.length === 1 ? '' : 's'}${live === 0 ? '' : ` (${String(live)} live)`} · ${String(jobs.length)} job${jobs.length === 1 ? '' : 's'}`, max),
    tone: 'subtle',
  })
  const activity = activitySummary(snapshot.activity)
  if (activity !== undefined) {
    lines.push({ text: truncate(activity.text, max), tone: activity.tone })
  }
  const attention = snapshot.attention.approvals + snapshot.attention.questions
  if (attention > 0) {
    lines.push({
      text: truncate(`! ${String(attention)} item${attention === 1 ? '' : 's'} waiting for you`, max),
      tone: 'warning',
    })
  }
  if (snapshot.goal !== undefined) {
    const goal = snapshot.goal
    lines.push({ text: '', divider: true })
    lines.push({ text: truncate('Goal', max), tone: 'accent', bold: true })
    lines.push({ text: truncate(`  ${goal.objective}`, max), tone: 'subtle' })
    lines.push({
      text: truncate(`  ${goal.phase} · round ${String(goal.roundsStarted)}/${String(goal.maxGoalRounds)}`, max),
      tone: 'subtle',
    })
  }
  const todos = snapshot.todos.filter(todo => todo.content.trim() !== '')
  if (todos.length > 0) {
    const done = todos.filter(todo => todo.status === 'completed' || todo.status === 'done').length
    lines.push({ text: '', divider: true })
    lines.push({ text: truncate(`Todos ${String(done)}/${String(todos.length)}`, max), tone: 'accent', bold: true })
    for (const todo of todos.slice(0, MAX_TODO_ROWS)) {
      lines.push({
        text: truncate(`  ${todoGlyph(todo.status)} ${todo.content}`, max),
        tone: todoTone(todo.status),
      })
    }
    if (todos.length > MAX_TODO_ROWS) {
      lines.push({ text: truncate(`  … ${String(todos.length - MAX_TODO_ROWS)} more`, max), tone: 'subtle' })
    }
  }
  if (agents.length === 0 && jobs.length === 0 && todos.length === 0 && snapshot.goal === undefined) {
    lines.push({ text: 'No subagents or background jobs in this session.', tone: 'subtle' })
  }
  if (agents.length > 0) {
    const ordered = [...agents].sort(rosterOrder)
    const shown = ordered.slice(0, MAX_ROSTER_ROWS)
    lines.push({ text: '', divider: true })
    lines.push({ text: truncate(`Agents (${String(agents.length)})`, max), tone: 'accent', bold: true })
    for (const agent of shown) {
      const model = agent.model === undefined || agent.model === '' ? '' : ` · ${agent.model}`
      const age = formatDuration(agentDuration(agent, now))
      lines.push({
        text: truncate(`  ${statusGlyph(agent.status)} ${agent.description}${model} · ${age}`, max),
        tone: statusTone(agent.status),
      })
    }
    if (ordered.length > shown.length) {
      lines.push({ text: truncate(`  … ${String(ordered.length - shown.length)} more`, max), tone: 'subtle' })
    }
  }
  if (jobs.length > 0) {
    const ordered = [...jobs].sort(rosterOrder)
    const shown = ordered.slice(0, MAX_ROSTER_ROWS)
    lines.push({ text: '', divider: true })
    lines.push({ text: truncate(`Jobs (${String(jobs.length)})`, max), tone: 'accent', bold: true })
    for (const job of shown) {
      const detail = job.progress === undefined || job.progress === '' ? '' : ` · ${job.progress}`
      lines.push({
        text: truncate(`  ${statusGlyph(job.status)} ${job.id} ${job.label}${detail} · ${formatDuration(now - job.startedAt)}`, max),
        tone: statusTone(job.status),
      })
    }
    if (ordered.length > shown.length) {
      lines.push({ text: truncate(`  … ${String(ordered.length - shown.length)} more`, max), tone: 'subtle' })
    }
  }
  lines.push({ text: '', tone: 'subtle' })
  const memory = countMemory === undefined ? '' : ` · memory ${String(safeCount(countMemory))}`
  lines.push({ text: truncate(`rules ${String(safeCount(countRules))}${memory} · /agents · /pi help`, max), tone: 'subtle' })
  return lines
}

/**
 * Narrow dsh-TUI's working-activity projection to one Hub line.
 *
 * The host's `line` is already rendered for its own status row; use it when
 * present, otherwise compose the structured `label`/`detail`/`phrase` fields.
 * An idle projection adds nothing.
 * @param activity - the snapshot's activity record, when the host published one.
 * @returns the line text and tone, or undefined when there is nothing to show.
 */
export function activitySummary(
  activity: Readonly<Record<string, unknown>> | undefined,
): HubLine | undefined {
  if (activity === undefined) return undefined
  const phase = typeof activity.phase === 'string' ? activity.phase.trim() : ''
  if (phase === '' || phase === 'idle') return undefined
  const line = typeof activity.line === 'string' ? activity.line.trim() : ''
  const label = typeof activity.label === 'string' ? activity.label.trim() : ''
  const detail = typeof activity.detail === 'string' ? activity.detail.trim() : ''
  const phrase = typeof activity.phrase === 'string' ? activity.phrase.trim() : ''
  let text = line !== ''
    ? line
    : label !== '' && detail !== ''
      ? `${label} · ${detail}`
      : label !== '' ? label : phrase
  if (text === '') return undefined
  const count = typeof activity.toolCount === 'number' && Number.isFinite(activity.toolCount)
    ? Math.floor(activity.toolCount)
    : 0
  if (count > 0) text += ` · ${String(count)} tool${count === 1 ? '' : 's'}`
  return { text, tone: activityTone(phase) }
}

/**
 * Map an activity phase to a theme tone.
 * @param phase - `waiting`, `thinking`, `tool` or `done`.
 * @returns a semantic theme key.
 */
function activityTone(phase: string): HubLine['tone'] {
  switch (phase) {
    case 'tool':
      return 'accent'
    case 'waiting':
    case 'thinking':
      return 'warning'
    case 'done':
      return 'success'
    default:
      return 'subtle'
  }
}

/**
 * Compact one-line summary for the optional panel row.
 * @param snapshot - the host's snapshot.
 * @param countRules - total active rules.
 * @returns a short label.
 */
export function compactHubLabel(snapshot: PanelSnapshotLike, countRules: () => number): string {
  const agents = snapshot.subagents.filter(agent => isLive(agent.status)).length
  const jobs = snapshot.backgroundJobs.filter(job => isLive(job.status)).length
  const busy = agents + jobs
  return `π ${busy === 0 ? 'idle' : `${String(busy)} live`} · ${String(safeCount(countRules))}r`
}

/**
 * Map a todo status to one glyph.
 * @param status - host todo status.
 * @returns a single-cell glyph.
 */
export function todoGlyph(status: string): string {
  switch (status) {
    case 'completed':
    case 'done':
      return '✓'
    case 'in_progress':
    case 'in-progress':
    case 'running':
      return '●'
    case 'cancelled':
    case 'canceled':
      return '–'
    default:
      return '○'
  }
}

/**
 * Map a todo status to a theme tone.
 * @param status - host todo status.
 * @returns a semantic theme key.
 */
export function todoTone(status: string): HubLine['tone'] {
  switch (status) {
    case 'completed':
    case 'done':
      return 'success'
    case 'in_progress':
    case 'in-progress':
    case 'running':
      return 'warning'
    default:
      return 'subtle'
  }
}

/**
 * Map a tool-ish status string to one glyph.
 * @param status - host status.
 * @returns a single-cell glyph.
 */
export function statusGlyph(status: string): string {
  switch (status) {
    case 'completed':
    case 'done':
      return '✓'
    case 'failed':
    case 'error':
    case 'killed':
      return '✗'
    case 'running':
    case 'working':
    case 'active':
    case 'stopping':
      return '●'
    case 'parked':
      return '◌'
    default:
      return '○'
  }
}

/**
 * Map a status to a theme tone.
 * @param status - host status.
 * @returns a semantic theme key.
 */
export function statusTone(status: string): HubLine['tone'] {
  switch (status) {
    case 'completed':
    case 'done':
      return 'success'
    case 'failed':
    case 'error':
    case 'killed':
      return 'error'
    case 'running':
    case 'working':
    case 'active':
    case 'stopping':
      return 'warning'
    default:
      return 'subtle'
  }
}

/**
 * Format a millisecond span for a roster row.
 * @param milliseconds - elapsed time, clamped at zero.
 * @returns `12s`, `4m`, `2h`.
 */
export function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  if (seconds < 60) return `${String(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${String(minutes)}m`
  const hours = Math.floor(minutes / 60)
  return `${String(hours)}h`
}

/**
 * Truncate to terminal cells, with an ellipsis.
 * @param text - source text.
 * @param cells - maximum display cells.
 * @returns the original text or a clipped one.
 */
export function truncate(text: string, cells: number): string {
  if (cells <= 0) return ''
  if (displayWidth(text) <= cells) return text
  let out = ''
  let used = 0
  for (const glyph of text) {
    const width = displayWidth(glyph)
    if (used + width > cells - 1) break
    out += glyph
    used += width
  }
  return `${out}…`
}

/**
 * Create the Hub panel component.
 * @param options - live rule counter.
 * @returns a dsh-TUI panel component.
 */
export function makePiHubPanel(options: HubPanelOptions): ReactNamespace.ComponentType<PanelPropsLike> {
  return function PiHubPanel(props: PanelPropsLike): ReactNamespace.ReactNode {
    const create = props.React.createElement as unknown as (
      type: unknown,
      config: Record<string, unknown> | null,
      ...children: unknown[]
    ) => unknown
    const now = props.ui.useAnimationTime(props.visible ? 1000 : null) || Date.now()
    let lines: HubLine[]
    try {
      lines = buildHubLines(props.host.snapshot(), now, props.width, options.countRules, options.countMemory)
    } catch {
      lines = [{ text: 'Pi Hub could not read the session snapshot.', tone: 'error' }]
    }

    // The panel owns its window: the host's key dispatcher feeds ↑/↓, PgUp/PgDn
    // and Home/End while the panel is focused, and the Box's wheel handler does
    // the same for the mouse. One row is reserved for the scroll indicator.
    const height = Math.max(3, Math.floor(props.height))
    const viewport = Math.max(3, height - 1)
    const [offset, setOffset] = props.React.useState(0)
    const offsetRef = props.React.useRef(0)
    const clamped = clampOffset(offset, lines.length, viewport)
    props.React.useEffect(() => {
      offsetRef.current = clamped
    }, [clamped])
    props.React.useEffect(() => {
      if (offset !== clamped) setOffset(clamped)
    }, [offset, clamped])
    props.React.useEffect(() => {
      if (!props.focused || !props.visible) return undefined
      return props.host.onKey(event => {
        const next = scrollOffset(event.key, offsetRef.current, lines.length, viewport)
        if (next === undefined) return
        event.preventDefault()
        offsetRef.current = next
        setOffset(next)
      })
    }, [props.host, props.focused, props.visible, lines.length, viewport])
    const window = windowFor(lines, clamped, viewport)
    const dividerWidth = Math.max(1, props.width - 2)
    const rows = window.lines.map((line, index) => line.divider === true
      ? create(props.ui.Divider, { key: String(window.start + index), width: dividerWidth, color: 'subtle' })
      : create(
        props.ui.Text,
        { key: String(window.start + index), color: line.tone, bold: line.bold === true },
        line.text,
      ))
    const scrollable = lines.length > viewport
    const wheel = (event: unknown): void => {
      const delta = typeof (event as { deltaY?: unknown }).deltaY === 'number' ? (event as { deltaY: number }).deltaY : 0
      if (delta === 0) return
      const next = clampOffset(offsetRef.current + (delta > 0 ? 3 : -3), lines.length, viewport)
      if (next === offsetRef.current) return
      offsetRef.current = next
      setOffset(next)
    }
    return create(
      props.ui.Box,
      { flexDirection: 'column', flexGrow: 1, paddingX: 1, onWheel: wheel },
      ...rows,
      scrollable
        ? create(
          props.ui.Text,
          { color: 'subtle', wrap: 'truncate-end' },
          `↑↓ ${String(window.start + 1)}-${String(window.end)}/${String(lines.length)}`,
        )
        : null,
    ) as ReactNamespace.ReactNode
  }
}

/** Clamp a scroll offset so the viewport stays inside `total` lines. */
export function clampOffset(offset: number, total: number, viewport: number): number {
  const max = Math.max(0, total - Math.max(1, viewport))
  if (!Number.isFinite(offset)) return 0
  return Math.min(Math.max(0, Math.floor(offset)), max)
}

/** Next offset for one key event; `undefined` means the key is not ours. */
export function scrollOffset(
  key: Readonly<Record<string, boolean>>,
  offset: number,
  total: number,
  viewport: number,
): number | undefined {
  const size = Math.max(1, viewport)
  const max = Math.max(0, total - size)
  if (key['upArrow'] === true) return clampOffset(offset - 1, total, size)
  if (key['downArrow'] === true) return clampOffset(offset + 1, total, size)
  if (key['pageUp'] === true) return clampOffset(offset - size, total, size)
  if (key['pageDown'] === true) return clampOffset(offset + size, total, size)
  if (key['home'] === true) return 0
  if (key['end'] === true) return max
  return undefined
}

/** Slice `lines` to the visible window. */
export function windowFor<T>(
  lines: readonly T[],
  offset: number,
  viewport: number,
): { readonly lines: readonly T[]; readonly start: number; readonly end: number } {
  const size = Math.max(1, viewport)
  const start = clampOffset(offset, lines.length, size)
  const end = Math.min(lines.length, start + size)
  return { lines: lines.slice(start, end), start, end }
}

/**
 * Create the optional compact-row component.
 * @returns a compact panel component.
 */
export function makePiHubCompact(): ReactNamespace.ComponentType<PanelCompactPropsLike> {
  return function PiHubCompact(props: PanelCompactPropsLike): ReactNamespace.ReactNode {
    const create = props.React.createElement as unknown as (
      type: unknown,
      config: Record<string, unknown> | null,
      ...children: unknown[]
    ) => unknown
    const badge = props.badge
    const level = badge === null ? '' : badge.level === 'error' ? ' ✗' : badge.level === 'warning' ? ' !' : ' ●'
    const unread = badge === null || badge.unread <= 0 ? '' : ` ${String(badge.unread)}`
    return create(
      props.ui.Text,
      { color: badge?.level === 'error' ? 'error' : badge?.level === 'warning' ? 'warning' : 'accent' },
      truncate(`π${level}${unread}`, Math.max(1, props.width - 1)),
    ) as ReactNamespace.ReactNode
  }
}

/**
 * Register the Pi Hub panel.
 * @param service - `ctx.tuiPanels`.
 * @param options - live rule counter.
 * @param logger - host logger.
 * @returns the live handle, or undefined when the host refuses the panel.
 */
export function registerHubPanel(
  service: PanelsServiceLike,
  options: HubPanelOptions,
  logger: LoggerLike,
): HubPanelHandle | undefined {
  let dispose: (() => void) | undefined
  try {
    dispose = service.register({
      apiVersion: 1,
      id: SUB_ID,
      title: TITLE,
      icon: 'π',
      order: 30,
      minColumns: 24,
      component: makePiHubPanel(options),
      compact: { maxRows: 1, component: makePiHubCompact() },
    })
  } catch (error) {
    logger.warn?.(`dsh-pi: the Pi Hub panel was refused: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
  if (dispose === undefined) return undefined
  let id = 'dsh-pi:hub'
  try {
    const own = service.list().find(row => row.id.endsWith(`:${SUB_ID}`))
    if (own !== undefined) id = own.id
  } catch {
    // The prefixed id is a stable fallback on older hosts.
  }
  let disposed = false
  return {
    id,
    open: () => {
      if (disposed) return false
      try {
        return service.open(id)
      } catch (error) {
        logger.warn?.(`dsh-pi: could not open the Pi Hub: ${error instanceof Error ? error.message : String(error)}`)
        return false
      }
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      dispose()
    },
  }
}

function agentDuration(agent: { readonly startedAt: number; readonly completedAt?: number }, now: number): number {
  return (agent.completedAt ?? now) - agent.startedAt
}

/** Live rows first, then oldest first, so a long-running job stays visible. */
function rosterOrder(
  left: { readonly status: string; readonly startedAt: number },
  right: { readonly status: string; readonly startedAt: number },
): number {
  const liveOrder = Number(!isLive(left.status)) - Number(!isLive(right.status))
  return liveOrder !== 0 ? liveOrder : left.startedAt - right.startedAt
}

function isLive(status: string): boolean {
  return status === 'running' || status === 'working' || status === 'active' || status === 'stopping'
}

function safeCount(reader: () => number): number {
  try {
    const value = reader()
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  } catch {
    return 0
  }
}

function displayWidth(text: string): number {
  let width = 0
  for (const glyph of text) {
    const code = glyph.codePointAt(0) ?? 0
    width += isWide(code) ? 2 : 1
  }
  return width
}

function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f)
    || (code >= 0x2e80 && code <= 0xa4cf)
    || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0xfe10 && code <= 0xfe19)
    || (code >= 0xfe30 && code <= 0xfe6f)
    || (code >= 0xff00 && code <= 0xff60)
    || (code >= 0xffe0 && code <= 0xffe6)
    || (code >= 0x1f300 && code <= 0x1faff)
    || (code >= 0x20000 && code <= 0x3fffd)
  )
}
