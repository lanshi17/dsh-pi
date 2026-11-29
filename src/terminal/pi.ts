/**
 * Pi Hub and Pi stats: read-only terminal panels over the live session.
 *
 * The host row exposes `/pi hub` and `/pi stats` as commands; this module is
 * the terminal half. Both panels are ordinary `ctx.tui` overlays, so they share
 * the modal queue with questions and `/model`, and they close with the terminal.
 *
 * @module dsh-pi/terminal/pi
 */

import type { Context } from '@deepseek-ai/cordis'
import '../events.js'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-tool-todo'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { Key, matchesKey, truncateToWidth } from '@earendil-works/pi-tui'
import type { SessionTokenTotals } from './chat/tokens.ts'
import { cacheHitRate, formatTokens } from './chat/tokens.ts'
import { compactTargetLabel } from './components/dialogs.ts'
import { displayText } from './components/text.ts'
import type { Palette } from './components/theme.ts'
import type { TuiOverlayManager } from './extension/overlay-manager.ts'
import type { TuiComponent, TuiOverlayHost } from './extension/types.ts'

/** One rendered panel row: text plus the palette role that paints it. */
interface PanelRow {
  readonly text: string
  readonly tone?: 'accent' | 'success' | 'warning' | 'error' | 'dim'
  readonly bold?: boolean
}

/** Collaborators the Pi panels read at open time. */
export interface PiPanelDeps {
  readonly ctx: Context
  readonly agent: Agent
  readonly overlayManager: TuiOverlayManager
  readonly palette: Palette
  readonly cwd: string
  readonly branch?: string
  readonly tokens: () => SessionTokenTotals
  readonly contextWindow: () => number | undefined
  readonly isDisposed: () => boolean
  readonly requestRender: () => void
}

/** Short session id for panel rows: the stable prefix plus a short suffix. */
export function shortSession(id: string): string {
  return id.length <= 22 ? id : `${id.slice(0, 14)}…${id.slice(-6)}`
}

/** Local wall-clock time for one epoch millisecond value. */
function clockTime(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return 'unknown'
  const date = new Date(value)
  const pad = (part: number): string => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** The latest durable todo snapshot in the log, if any. */
export function latestTodos(events: readonly SessionEvent[]): { content: string, status: string }[] {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'todo/write') continue
    const todos = event.data.todos
    return Array.isArray(todos) ? todos.map(todo => ({ content: todo.content, status: todo.status })) : []
  }
  return []
}

/** Count log events by broad kind for the stats card. */
export function eventCounts(events: readonly SessionEvent[]): {
  turns: number
  steps: number
  toolCalls: number
  assistant: number
} {
  let turns = 0
  let steps = 0
  let toolCalls = 0
  let assistant = 0
  for (const event of events) {
    if (event.type === 'turn/start') turns += 1
    else if (event.type === 'step/start') steps += 1
    else if (event.type === 'tool/call') toolCalls += 1
    else if (event.type === 'assistant/message') assistant += 1
  }
  return { turns, steps, toolCalls, assistant }
}

/** The current model and reasoning effort, when one is selected. */
function modelLabel(agent: Agent): string {
  const selection = agent.model.current()
  return selection === undefined ? 'model unset' : compactTargetLabel(selection)
}

/** Durable goal summary lines, if the session carries a goal. */
function goalRows(ctx: Context, agent: Agent): PanelRow[] {
  try {
    const goal = ctx.goals.get(agent)
    if (goal === undefined) return []
    const rounds = goal.maxGoalRounds > 0 ? ` · rounds ${String(goal.roundsStarted)}/${String(goal.maxGoalRounds)}` : ''
    return [{
      text: `Goal  ${displayText(goal.objective)} · ${goal.phase}${rounds}`,
      tone: goal.phase === 'blocked' ? 'error' : goal.phase === 'complete' ? 'success' : 'accent',
    }]
  } catch {
    return []
  }
}

/** Todo rows, folded to a handful. */
function todoRows(events: readonly SessionEvent[]): PanelRow[] {
  const todos = latestTodos(events)
  if (todos.length === 0) return []
  const rows: PanelRow[] = todos.slice(0, 6).map(todo => ({
    text: `  ${todo.status === 'completed' ? '[x]' : todo.status === 'in_progress' ? '[~]' : '[ ]'} ${displayText(todo.content)}`,
    tone: todo.status === 'completed' ? 'dim' : todo.status === 'in_progress' ? 'warning' : undefined,
  }))
  if (todos.length > 6) rows.push({ text: `  … ${String(todos.length - 6)} more`, tone: 'dim' })
  return rows
}

/** Subagent roster rows for the Hub, with the live count it summarizes. */
async function agentRows(deps: PiPanelDeps): Promise<{ rows: PanelRow[], count: number, live: number }> {
  try {
    const entries = await deps.ctx.subagents.listDescendants(deps.agent.id)
    const live = entries.filter(entry => entry.kind === 'child' && entry.activity === 'running').length
    if (entries.length === 0) return { rows: [], count: 0, live: 0 }
    const rows: PanelRow[] = entries.slice(0, 8).map(entry => {
      if (entry.kind === 'diagnostic') {
        return { text: `  ✗ ${shortSession(String(entry.id))} · ${entry.reason}`, tone: 'error' as const }
      }
      const named = 'name' in entry ? entry.name : undefined
      const name = named ?? entry.label ?? shortSession(String(entry.id))
      const mode = entry.mode === 'continuable' ? 'conversation' : entry.mode
      return {
        text: `  ↳ ${displayText(name)} · ${entry.activity}${entry.mode === 'one-shot' ? '' : ` · ${mode}`}`,
        tone: entry.activity === 'running' ? 'success' as const : 'dim' as const,
      }
    })
    if (entries.length > 8) rows.push({ text: `  … ${String(entries.length - 8)} more`, tone: 'dim' })
    return { rows, count: entries.length, live }
  } catch (error) {
    return { rows: [{ text: `  subagents unavailable: ${errorChain(error)}`, tone: 'dim' }], count: 0, live: 0 }
  }
}

/** Background job rows for the Hub, with the count it summarizes. */
function jobRows(ctx: Context, agent: Agent): { rows: PanelRow[], count: number } {
  try {
    const jobs = ctx.jobs.list(agent.session.id)
    if (jobs.length === 0) return { rows: [], count: 0 }
    const rows: PanelRow[] = jobs.slice(0, 6).map(job => ({
      text: `  ⚙ ${displayText(job.label)} · ${job.status}${job.progress === undefined ? '' : ` · ${displayText(job.progress)}`}`,
      tone: job.status === 'running' ? 'success' : job.status === 'failed' ? 'error' : job.status === 'killed' ? 'warning' : 'dim',
    }))
    if (jobs.length > 6) rows.push({ text: `  … ${String(jobs.length - 6)} more`, tone: 'dim' })
    return { rows, count: jobs.length }
  } catch {
    return { rows: [], count: 0 }
  }
}

/** Assemble the Pi Hub rows. */
async function hubRows(deps: PiPanelDeps): Promise<PanelRow[]> {
  const { ctx, agent, palette } = deps
  const events = agent.session.snapshotEvents()
  const agents = await agentRows(deps)
  const jobs = jobRows(ctx, agent)
  const rows: PanelRow[] = [
    { text: '⬢ Pi Hub', tone: 'accent', bold: true },
    {
      text: `${agent.status === 'running' ? 'working' : 'idle'} · ${String(agents.count)} agent(s)`
        + `${agents.live === 0 ? '' : ` (${String(agents.live)} live)`} · ${String(jobs.count)} job(s)`,
      tone: 'dim',
    },
    { text: `Session  ${shortSession(String(agent.session.id))} · ${modelLabel(agent)}`, tone: 'dim' },
    ...goalRows(ctx, agent),
  ]
  rows.push({ text: 'Agents', tone: 'accent', bold: true })
  rows.push(...agents.rows.length === 0 ? [{ text: '  none', tone: 'dim' } as PanelRow] : agents.rows)
  rows.push({ text: 'Jobs', tone: 'accent', bold: true })
  rows.push(...jobs.rows.length === 0 ? [{ text: '  none', tone: 'dim' } as PanelRow] : jobs.rows)
  const todos = todoRows(events)
  if (todos.length > 0) {
    rows.push({ text: 'Plan', tone: 'accent', bold: true })
    rows.push(...todos)
  }
  return rows
}

/** Assemble the Pi stats rows. */
function statsRows(deps: PiPanelDeps): PanelRow[] {
  const { ctx, agent, palette } = deps
  const events = agent.session.snapshotEvents()
  const counts = eventCounts(events)
  const totals = deps.tokens()
  const billed = totals.input + totals.cacheRead + totals.cacheWrite
  const rate = cacheHitRate(totals)
  const contextWindow = deps.contextWindow()
  const contextUsed = ctx.tokenMeter.measure(agent.session).totalTokens
  const context = contextWindow === undefined
    ? `${formatTokens(contextUsed)} (capacity unknown)`
    : `${formatTokens(contextUsed)} / ${formatTokens(contextWindow)} (${String(Math.min(100, Math.round(contextUsed / contextWindow * 100)))}%)`
  const lastEvent = events.at(-1)
  const goal = goalRows(ctx, agent)[0]
  const todos = latestTodos(events)
  const done = todos.filter(todo => todo.status === 'completed').length
  return [
    { text: '⬢ Pi stats', tone: 'accent', bold: true },
    { text: `Session   ${shortSession(String(agent.session.id))}`, tone: 'dim' },
    { text: `Agent     ${agent.status} · ${modelLabel(agent)}` },
    { text: `Workspace ${displayText(deps.cwd)}${deps.branch === undefined ? '' : ` (${displayText(deps.branch)})`}` },
    {
      text: `Tokens    ↑${formatTokens(totals.input)} ↓${formatTokens(totals.output)}`
        + ` · cache read ${formatTokens(totals.cacheRead)} · write ${formatTokens(totals.cacheWrite)}`
        + `${rate === undefined ? '' : ` · hit ${String(rate)}%`}`,
    },
    { text: `Billed    ${formatTokens(billed)} prompt tokens` },
    { text: `Context   ${context}` },
    { text: `Events    ${String(events.length)} · turns ${String(counts.turns)} · steps ${String(counts.steps)} · tool calls ${String(counts.toolCalls)} · messages ${String(counts.assistant)}` },
    { text: `Created   ${clockTime(agent.session.header.createdAt)}` },
    { text: `Last      ${clockTime(lastEvent?.time)}` },
    ...goal === undefined ? [] : [goal],
    { text: `Plan      ${todos.length === 0 ? 'none' : `${String(done)}/${String(todos.length)} done`}`, tone: 'dim' },
  ]
}

/** One scrollable panel overlay. */
class PiPanel implements TuiComponent {
  private offset = 0

  constructor(
    private readonly rows: readonly PanelRow[],
    private readonly palette: Palette,
    private readonly host: TuiOverlayHost,
    private readonly title: string,
  ) {}

  invalidate(): void {}

  render(width: number): string[] {
    const usable = Math.max(10, width)
    const viewport = Math.max(4, this.host.viewport.rows - 4)
    const maxOffset = Math.max(0, this.rows.length - viewport)
    this.offset = Math.min(this.offset, maxOffset)
    const visible = this.rows.slice(this.offset, this.offset + viewport)
    const body = visible.map(row => truncateToWidth(this.paint(row), usable, ''))
    const position = this.rows.length <= viewport
      ? ''
      : ` ${String(this.offset + 1)}–${String(Math.min(this.rows.length, this.offset + viewport))}/${String(this.rows.length)}`
    return [
      this.palette.bold(this.palette.accent(this.title)),
      '',
      ...body,
      '',
      this.palette.dim(`↑/↓ PgUp/PgDn Home/End${position} · Esc close`),
    ]
  }

  handleInput(data: string): void {
    const viewport = Math.max(4, this.host.viewport.rows - 4)
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c')) || data === 'q') {
      this.host.close()
      return
    }
    if (matchesKey(data, Key.up)) this.offset = Math.max(0, this.offset - 1)
    else if (matchesKey(data, Key.down)) this.offset = Math.min(Math.max(0, this.rows.length - viewport), this.offset + 1)
    else if (matchesKey(data, Key.pageUp)) this.offset = Math.max(0, this.offset - viewport)
    else if (matchesKey(data, Key.pageDown)) this.offset = Math.min(Math.max(0, this.rows.length - viewport), this.offset + viewport)
    else if (matchesKey(data, Key.home)) this.offset = 0
    else if (matchesKey(data, Key.end)) this.offset = Math.max(0, this.rows.length - viewport)
    this.host.invalidate()
  }

  private paint(row: PanelRow): string {
    const colored = row.tone === undefined
      ? row.text
      : row.tone === 'dim' ? this.palette.dim(row.text) : this.palette[row.tone](row.text)
    return row.bold === true ? this.palette.bold(colored) : colored
  }
}

/** Open one panel overlay, ignoring a second request while the terminal is closing. */
function openPanel(deps: PiPanelDeps, title: string, rows: readonly PanelRow[], options: Parameters<TuiOverlayManager['open']>[0]['options']): void {
  if (deps.isDisposed()) return
  deps.overlayManager.open({
    create: host => new PiPanel(rows, deps.palette, host, title),
    options: options ?? {},
  }, 'overlay')
  deps.requestRender()
}

/**
 * Open the Pi Hub panel: live agents, background jobs, goal and plan.
 * @param deps - live session collaborators.
 */
export async function openPiHub(deps: PiPanelDeps): Promise<void> {
  if (deps.isDisposed()) return
  const rows = await hubRows(deps)
  openPanel(deps, '⬢ Pi Hub', rows, { anchor: 'right-center', width: '54%', minWidth: 40, maxHeight: '86%', margin: 1 })
}

/**
 * Open the Pi stats panel: model, workspace, tokens, context and counters.
 * @param deps - live session collaborators.
 */
export function openPiStats(deps: PiPanelDeps): void {
  openPanel(deps, '⬢ Pi stats', statsRows(deps), { anchor: 'center', width: '76%', minWidth: 52, maxHeight: '90%', margin: 1 })
}
