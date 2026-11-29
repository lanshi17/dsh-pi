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

/** One rendered Hub line. */
export interface HubLine {
  readonly text: string
  readonly tone?: 'accent' | 'success' | 'warning' | 'error' | 'subtle'
  readonly bold?: boolean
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
}

const SUB_ID = 'hub'
const TITLE = 'Pi Hub'

/**
 * Turn a curated dsh-TUI snapshot into Hub lines.
 * @param snapshot - the host's read-only session snapshot.
 * @param now - wall clock for live durations.
 * @param width - available terminal cells.
 * @param countRules - total active rules.
 * @returns lines ready for `Text`.
 */
export function buildHubLines(
  snapshot: PanelSnapshotLike,
  now: number,
  width: number,
  countRules: () => number,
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
  const attention = snapshot.attention.approvals + snapshot.attention.questions
  if (attention > 0) {
    lines.push({
      text: truncate(`! ${String(attention)} item${attention === 1 ? '' : 's'} waiting for you`, max),
      tone: 'warning',
    })
  }
  if (agents.length === 0 && jobs.length === 0) {
    lines.push({ text: 'No subagents or background jobs in this session.', tone: 'subtle' })
  }
  if (agents.length > 0) {
    lines.push({ text: '', tone: 'subtle' })
    lines.push({ text: truncate(`Agents (${String(agents.length)})`, max), tone: 'accent', bold: true })
    for (const agent of agents) {
      const model = agent.model === undefined || agent.model === '' ? '' : ` · ${agent.model}`
      const age = formatDuration(agentDuration(agent, now))
      lines.push({
        text: truncate(`  ${statusGlyph(agent.status)} ${agent.description}${model} · ${age}`, max),
        tone: statusTone(agent.status),
      })
    }
  }
  if (jobs.length > 0) {
    lines.push({ text: '', tone: 'subtle' })
    lines.push({ text: truncate(`Jobs (${String(jobs.length)})`, max), tone: 'accent', bold: true })
    for (const job of jobs) {
      const detail = job.progress === undefined || job.progress === '' ? '' : ` · ${job.progress}`
      lines.push({
        text: truncate(`  ${statusGlyph(job.status)} ${job.id} ${job.label}${detail} · ${formatDuration(now - job.startedAt)}`, max),
        tone: statusTone(job.status),
      })
    }
  }
  lines.push({ text: '', tone: 'subtle' })
  lines.push({ text: truncate(`rules ${String(safeCount(countRules))} · /pi rules · /pi help`, max), tone: 'subtle' })
  return lines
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
      lines = buildHubLines(props.host.snapshot(), now, props.width, options.countRules)
    } catch {
      lines = [{ text: 'Pi Hub could not read the session snapshot.', tone: 'error' }]
    }
    return create(
      props.ui.Box,
      { flexDirection: 'column', flexGrow: 1, paddingX: 1 },
      lines.map((line, index) => create(
        props.ui.Text,
        { key: String(index), color: line.tone, bold: line.bold === true },
        line.text,
      )),
    ) as ReactNamespace.ReactNode
  }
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
