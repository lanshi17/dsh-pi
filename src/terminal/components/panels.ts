/**
 * DSH Hub and DSH stats: read-only terminal panels over the live session.
 *
 * The host row exposes `/dsh hub` and `/dsh stats` as commands; this module is
 * the terminal half. Both panels are ordinary `ctx.tui` overlays, so they share
 * the modal queue with questions and `/model`, and they close with the terminal.
 *
 * @module dsh-pi/terminal/pi
 */

import type { Context } from '@deepseek-ai/cordis'
// The coordination events are types only, so this is a declaration merge, not a module load.
import type {} from '../../shared/contracts/events.js'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-tool-todo'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { Key, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from '#omp-tui'
import type { SessionTokenTotals } from '../core/tokens.ts'
import { formatTokens, usageLines } from '../core/tokens.ts'
import { latestTodos } from '../core/todo.ts'
import { planModeActive } from '../core/plan-mode.ts'
import { currentLocale, messages, panelName } from '../core/i18n.ts'
import { compactTargetLabel, renderDialog } from './dialogs/dialogs.ts'
import { DialogCursor } from './dialogs/dialog-cursor.ts'
import { displayText } from '../core/text.ts'
import type { Palette } from '../core/theme.ts'
import type {
  TuiComponent,
  TuiOverlayHost,
  TuiOverlayOptions,
  TuiOverlayRequest,
  TuiOverlaySession,
} from '../extension/types.ts'

import type { PanelRow } from '../../shared/contracts/contracts.js'
export type { PanelRow } from '../../shared/contracts/contracts.js'

/** Collaborators the Pi panels read at open time. */
export interface PiPanelDeps {
  readonly ctx: Context
  readonly agent: Agent
  readonly overlayManager: {
    open(request: TuiOverlayRequest, placement?: 'overlay'): TuiOverlaySession
  }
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

/** Format one aligned key/value row using visible display width (handles CJK cleanly). */
function fieldRow(label: string, value: string, width: number, tone?: PanelRow['tone']): PanelRow {
  const pad = ' '.repeat(Math.max(0, width - visibleWidth(label)) + 2)
  return { text: `${label}${pad}${value}`, ...tone === undefined ? {} : { tone } }
}

/** Assemble the DSH Hub rows. */
async function hubRows(deps: PiPanelDeps): Promise<PanelRow[]> {
  const { ctx, agent } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const events = agent.session.snapshotEvents()
  const agents = await agentRows(deps)
  const jobs = jobRows(ctx, agent)
  const statusText = agent.status === 'running' ? t('working', '运行中') : t('idle', '空闲')
  const livePart = agents.live === 0 ? '' : zh ? `（${String(agents.live)} 运行中）` : ` (${String(agents.live)} live)`
  const summary = zh
    ? `${statusText} · ${String(agents.count)} 个子代理${livePart} · ${String(jobs.count)} 个任务`
    : `${statusText} · ${String(agents.count)} agent(s)${livePart} · ${String(jobs.count)} job(s)`
  const labels = { session: t('Session', '会话'), mode: t('Mode', '模式') }
  const colWidth = Math.max(visibleWidth(labels.session), visibleWidth(labels.mode))
  const rows: PanelRow[] = [
    { text: summary, tone: 'dim' },
    fieldRow(labels.session, `${shortSession(String(agent.session.id))} · ${modelLabel(agent)}`, colWidth, 'dim'),
    fieldRow(labels.mode, planModeActive(events) ? t('plan (approval pending)', '规划模式（待审批）') : t('execute', '执行模式'), colWidth, 'dim'),
    ...goalRows(ctx, agent),
  ]
  rows.push({ text: '', selectable: false })
  rows.push(sectionRow(t('Agents', '子代理')))
  rows.push(...agents.rows.length === 0 ? [{ text: `  ${t('none', '无')}`, tone: 'dim' } as PanelRow] : agents.rows)
  rows.push(sectionRow(t('Jobs', '后台任务')))
  rows.push(...jobs.rows.length === 0 ? [{ text: `  ${t('none', '无')}`, tone: 'dim' } as PanelRow] : jobs.rows)
  const todos = todoRows(events)
  if (todos.length > 0) {
    rows.push(sectionRow(t('Plan', '计划')))
    rows.push(...todos)
  }
  return rows
}

/** Assemble the DSH stats rows. */
function statsRows(deps: PiPanelDeps): PanelRow[] {
  const { ctx, agent } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const events = agent.session.snapshotEvents()
  const counts = eventCounts(events)
  const totals = deps.tokens()
  const billed = totals.input + totals.cacheRead + totals.cacheWrite
  const contextWindow = deps.contextWindow()
  const contextUsed = ctx.tokenMeter.measure(agent.session).totalTokens
  const context = contextWindow === undefined
    ? `${formatTokens(contextUsed)} (${t('capacity unknown', '容量未知')})`
    : `${formatTokens(contextUsed)} / ${formatTokens(contextWindow)} (${String(Math.min(100, Math.round(contextUsed / contextWindow * 100)))}%)`
  const lastEvent = events.at(-1)
  const goal = goalRows(ctx, agent)[0]
  const todos = latestTodos(events)
  const done = todos.filter(todo => todo.status === 'completed').length
  const statusText = agent.status === 'running' ? t('running', '运行中') : t('idle', '空闲')
  const entries: { readonly label: string, readonly value: string, readonly tone?: PanelRow['tone'] }[] = [
    { label: t('Session', '会话'), value: shortSession(String(agent.session.id)), tone: 'dim' },
    { label: t('Agent', '代理'), value: `${statusText} · ${modelLabel(agent)}` },
    { label: t('Workspace', '工作区'), value: `${displayText(deps.cwd)}${deps.branch === undefined ? '' : ` (${displayText(deps.branch)})`}` },
  ]
  const usageEntries = usageLines(totals).map(line => {
    const match = /^(\S+)\s+(.+)$/u.exec(line)
    return match ? { label: match[1]!, value: match[2]! } : { label: '', value: line }
  })
  const tailEntries: { readonly label: string, readonly value: string, readonly tone?: PanelRow['tone'] }[] = [
    { label: t('Billed', '计费输入'), value: zh ? `${formatTokens(billed)} tokens` : `${formatTokens(billed)} prompt tokens` },
    { label: t('Context', '上下文'), value: context },
    {
      label: t('Events', '事件'),
      value: zh
        ? `${String(events.length)} · 轮次 ${String(counts.turns)} · 步骤 ${String(counts.steps)} · 工具 ${String(counts.toolCalls)} · 回复 ${String(counts.assistant)}`
        : `${String(events.length)} · turns ${String(counts.turns)} · steps ${String(counts.steps)} · tool calls ${String(counts.toolCalls)} · messages ${String(counts.assistant)}`,
    },
    { label: t('Created', '创建于'), value: clockTime(agent.session.header.createdAt) },
    { label: t('Last', '最近活跃'), value: clockTime(lastEvent?.time) },
    { label: t('Mode', '模式'), value: planModeActive(events) ? t('plan (approval pending)', '规划模式（待审批）') : t('execute', '执行模式'), tone: 'dim' },
    {
      label: t('Plan', '计划'),
      value: todos.length === 0 ? t('none', '无') : zh ? `${String(done)}/${String(todos.length)} 已完成` : `${String(done)}/${String(todos.length)} done`,
      tone: 'dim',
    },
  ]
  const all = [...entries, ...usageEntries, ...tailEntries]
  const colWidth = Math.max(...all.map(entry => visibleWidth(entry.label)))
  const rows: PanelRow[] = [
    ...entries.map(entry => fieldRow(entry.label, entry.value, colWidth, entry.tone)),
    ...usageEntries.map(entry => entry.label === '' ? { text: entry.value } : fieldRow(entry.label, entry.value, colWidth)),
    ...tailEntries.slice(0, 5).map(entry => fieldRow(entry.label, entry.value, colWidth, entry.tone)),
    ...goal === undefined ? [] : [goal],
    ...tailEntries.slice(5).map(entry => fieldRow(entry.label, entry.value, colWidth, entry.tone)),
  ]
  return rows
}

/** Actions an interactive panel row callback can perform. */
export interface PiPanelController {
  /** Selected row index at activation time. */
  readonly index: number
  /**
   * Move the selection to a row index, clamped forward to the next selectable row.
   * @param index - requested row index.
   */
  select(index: number): void
  /** Replace the rows in place, keeping the panel open. */
  setRows(rows: readonly PanelRow[]): void
  /** Replace the panel title in place. */
  setTitle(title: string): void
  /** Show or clear a one-line status message in the panel chrome. */
  notify(text: string, tone?: PanelRow['tone']): void
  /** Close the panel. */
  close(): void
}

/** Standard bold section heading row shared by every full-page panel. */
export function sectionRow(title: string): PanelRow {
  return { text: title, bold: true, selectable: false }
}

/** Standard muted helper row shared by every full-page panel. */
export function hintRow(text: string): PanelRow {
  return { text, tone: 'dim', selectable: false }
}

/** Standard accent row for the single primary action of a page or section. */
export function primaryRow(text: string): PanelRow {
  return { text, tone: 'accent' }
}

/** Optional interactive actions for a panel. */
export interface PiPanelActions {
  /**
   * Handle a key before the panel's built-in actions.
   * @param data - raw terminal input.
   * @param controller - selected-row controller.
   * @returns true when the key was consumed.
   */
  readonly onInput?: (data: string, controller: PiPanelController) => boolean
  /** Enter on the selected row. */
  readonly activate?: (controller: PiPanelController) => void
  /** Verb shown in the footer after `Enter`. */
  readonly actionLabel?: string
  /** `d`/Delete on the selected row. */
  readonly remove?: (controller: PiPanelController) => void
  /** `h` on the selected row. */
  readonly toggleHidden?: (controller: PiPanelController) => void
  /** `r` on the selected row. */
  readonly run?: (controller: PiPanelController) => void
  /** Initial selected row (for pickers with a current value). */
  readonly initialIndex?: number
  /** Override the footer hint when the custom actions need their own keys. */
  readonly footerHint?: string
  /** One-line page guidance shown in the status row until an action reports a result. */
  readonly initialStatus?: string
}

/** Overlay layout that covers the entire terminal viewport as a page. */
export const FULL_PAGE_OVERLAY: Readonly<TuiOverlayOptions> = Object.freeze({
  anchor: 'center',
  width: '100%',
  maxHeight: '100%',
  margin: 0,
})

/** Layout controls accepted by `PiPanel`; `page` renders borderless full-screen chrome. */
export interface PiPanelLayout extends TuiOverlayOptions {
  /** Force borderless page chrome; inferred when the overlay fills the viewport. */
  readonly page?: boolean
}

/**
 * Compute how many body rows fit inside a framed `PiPanel` without exceeding
 * pi-tui's overlay height clamp (`maxHeight` and vertical `margin`).
 */
export function panelViewportRows(
  termRows: number,
  options?: Pick<TuiOverlayOptions, 'maxHeight' | 'margin'>,
): number {
  const margin = options?.margin
  const top = typeof margin === 'number' ? Math.max(0, margin) : Math.max(0, margin?.top ?? 0)
  const bottom = typeof margin === 'number' ? Math.max(0, margin) : Math.max(0, margin?.bottom ?? 0)
  const availHeight = Math.max(1, termRows - top - bottom)
  let maxHeight: number | undefined
  const rawMax = options?.maxHeight
  if (typeof rawMax === 'number' && Number.isFinite(rawMax)) {
    maxHeight = Math.floor(rawMax)
  } else if (typeof rawMax === 'string') {
    const match = /^(\d+(?:\.\d+)?)%$/u.exec(rawMax.trim())
    if (match !== null) maxHeight = Math.floor(termRows * Number(match[1]) / 100)
  }
  const budget = maxHeight === undefined ? availHeight : Math.max(1, Math.min(maxHeight, availHeight))
  // 4 chrome rows: top border, blank separator, footer hint, bottom border.
  return Math.max(options === undefined ? 4 : 1, budget - 4)
}

/** One scrollable panel overlay. */
export class PiPanel implements TuiComponent {
  private offset = 0
  private selected = 0
  private lastLineCount = 0
  private rows: readonly PanelRow[]
  private readonly cursor: DialogCursor | undefined
  private status?: { readonly text: string; readonly tone?: PanelRow['tone'] }

  constructor(
    rows: readonly PanelRow[],
    private readonly palette: Palette,
    private readonly host: TuiOverlayHost,
    private title: string,
    private readonly actions?: PiPanelActions,
    private readonly layout?: PiPanelLayout,
  ) {
    this.rows = rows
    if (actions?.initialStatus !== undefined) {
      this.status = { text: actions.initialStatus, tone: 'dim' }
    }
    this.selected = actions?.initialIndex === undefined
      ? this.firstSelectable()
      : this.clampSelectable(actions.initialIndex)
    this.cursor = actions?.activate === undefined
      ? undefined
      : new DialogCursor({
          redraw: () => { this.host.invalidate() },
          signal: this.host.signal,
        })
  }

  private viewportRows(): number {
    const rows = panelViewportRows(this.host.viewport.rows, this.layout)
    // A full page always reserves the status row so messages never reflow the body.
    return this.isPageLayout() ? Math.max(1, rows - 1) : rows
  }

  /** Replace the title after an in-place mutation. */
  setTitle(title: string): void {
    this.title = title
    this.host.invalidate()
  }

  /** Show or clear the one-line status message in the panel chrome. */
  setStatus(text: string, tone?: PanelRow['tone']): void {
    if (text === '') delete this.status
    else this.status = { text, tone }
    this.host.invalidate()
  }

  /** Replace rows after an in-place action such as a visibility toggle. */
  setRows(rows: readonly PanelRow[]): void {
    this.rows = rows
    this.selected = this.clampSelectable(this.selected)
    this.host.invalidate()
  }

  /** Move the selection to a row after replacing rows asynchronously. */
  selectRow(index: number): void {
    this.selected = this.clampSelectable(index)
    this.host.invalidate()
  }

  invalidate(): void {}

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor?.attach(redraw, signal)
  }

  /** Whether this overlay should render as a borderless page covering the viewport. */
  private isPageLayout(): boolean {
    const layout = this.layout
    if (layout?.page !== undefined) return layout.page
    if (layout?.width !== '100%' || layout.maxHeight !== '100%') return false
    const margin = layout.margin
    if (margin === undefined) return false
    if (typeof margin === 'number') return margin === 0
    return (margin.top ?? 0) === 0
      && (margin.right ?? 0) === 0
      && (margin.bottom ?? 0) === 0
      && (margin.left ?? 0) === 0
  }

  /** Fill one page line to the full terminal width without clipping ANSI colors. */
  private fillWidth(line: string, width: number, keepEllipsis = false): string {
    const clipped = truncateToWidth(line, width, keepEllipsis ? undefined : '')
    return `${clipped}${' '.repeat(Math.max(0, width - visibleWidth(clipped)))}`
  }

  /** Paint the current status message with a non-color glyph cue. */
  private paintStatus(): string {
    const status = this.status
    if (status === undefined) return ''
    const glyph = status.tone === 'success'
      ? '✓'
      : status.tone === 'error'
        ? '✗'
        : status.tone === 'warning'
          ? '!'
          : '•'
    const text = `${glyph} ${displayText(status.text)}`
    switch (status.tone) {
      case 'error': return this.palette.error(text)
      case 'warning': return this.palette.warning(text)
      case 'success': return this.palette.success(text)
      case 'accent': return this.palette.accent(text)
      case 'dim': return this.palette.dim(text)
      default: return text
    }
  }

  render(width: number): string[] {
    const usable = Math.max(10, width)
    const innerWidth = Math.max(6, usable - 4)
    const viewport = this.viewportRows()
    const interactive = this.actions?.activate !== undefined
    const contentWidth = Math.max(4, innerWidth - (interactive ? 2 : 0))
    // Rows wrap to the panel width before scrolling: a long goal, session title
    // or search snippet stays readable instead of being cut at the right edge.
    const rowLines = this.rows.length === 0
      ? [[this.palette.dim(`  ${messages().panelHints.empty}`)]]
      : this.rows.map((row, rowIndex) => wrapTextWithAnsi(row.text, contentWidth)
        .map((line, lineIndex) => {
          const active = interactive && rowIndex === this.selected && this.isSelectable(rowIndex)
          const marker = !interactive
            ? ''
            : active && lineIndex === 0
              ? this.palette.accent(`${this.cursor?.glyph('❯') ?? '❯'} `)
              : '  '
          const painted = active
            ? this.palette.bold(this.paint(row, line))
            : this.paint(row, line)
          return `${marker}${painted}`
        }))
    const starts: number[] = []
    let total = 0
    for (const lines of rowLines) {
      starts.push(total)
      total += lines.length
    }
    this.lastLineCount = total
    if (interactive) {
      this.selected = this.clampSelectable(this.selected)
      const start = starts[this.selected] ?? 0
      const height = rowLines[this.selected]?.length ?? 1
      if (height >= viewport) this.offset = start
      else if (start < this.offset) this.offset = start
      else if (start + height > this.offset + viewport) this.offset = start + height - viewport
    }
    const maxOffset = Math.max(0, total - viewport)
    this.offset = Math.min(this.offset, maxOffset)
    const rows = rowLines.flat()
    const visible = rows.slice(this.offset, this.offset + viewport)
    const position = total <= viewport
      ? ''
      : ` ${String(this.offset + 1)}–${String(Math.min(total, this.offset + viewport))}/${String(total)}`
    const hints = messages().panelHints
    const actionLabel = localizeActionLabel(this.actions?.actionLabel ?? hints.view)
    // Keep the full footer while it fits, then drop paging and secondary action
    // hints before squeezing out Enter and Esc.
    const customHint = interactive && this.actions?.footerHint !== undefined ? this.actions.footerHint : undefined
    const hint = [
      ...(customHint === undefined
        ? []
        : [position === '' ? customHint : `${customHint} · ${position.trim()}`, customHint]),
      interactive
        ? `↑/↓ ${hints.select} · Enter ${actionLabel}${this.actionHints()}${position} · Home/End · Esc ${hints.close}`
        : `↑/↓ PgUp/PgDn Home/End${position} · Esc ${hints.close}`,
      interactive
        ? `↑/↓ · Enter ${actionLabel}${this.actionHints()}${position} · Esc ${hints.close}`
        : `↑/↓ · Esc ${hints.close}${position}`,
      interactive ? '↑/↓ · Enter · Esc' : '↑/↓ · Esc',
    ].find(candidate => visibleWidth(candidate) <= innerWidth)
    const footer = this.palette.dim(hint ?? (interactive ? '↑/↓ · Enter · Esc' : '↑/↓ · Esc'))
    const status = this.paintStatus()
    if (!this.isPageLayout()) {
      return renderDialog(this.title, [
        ...visible,
        status === '' ? '' : status,
        footer,
      ], usable, this.palette)
    }
    // A page owns the whole viewport: header, rule, padded body, status line,
    // rule and footer. Every line fills the terminal width so underlying
    // content never leaks through at the right edge.
    const title = this.fillWidth(`  ${this.palette.accent(this.palette.bold(this.title))}`, usable)
    const rule = this.palette.dim('─'.repeat(usable))
    const page = [title, rule]
    for (let index = 0; index < viewport; index += 1) {
      const body = visible[index]
      page.push(this.fillWidth(body === undefined ? '' : `  ${body}`, usable))
    }
    page.push(this.fillWidth(`  ${status}`, usable, true))
    page.push(rule)
    page.push(this.fillWidth(`  ${footer}`, usable))
    return page
  }

  handleInput(data: string): void {
    const viewport = this.viewportRows()
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c')) || data === 'q') {
      this.host.close()
      return
    }
    if (this.actions?.onInput !== undefined && this.actions.onInput(data, this.controller())) return
    if (this.actions?.activate !== undefined) {
      const page = Math.max(1, Math.floor(viewport / 2))
      if (matchesKey(data, Key.up)) this.selected = this.stepSelection(-1)
      else if (matchesKey(data, Key.down)) this.selected = this.stepSelection(1)
      else if (matchesKey(data, Key.pageUp)) this.selected = this.pageSelection(-page)
      else if (matchesKey(data, Key.pageDown)) this.selected = this.pageSelection(page)
      else if (matchesKey(data, Key.home)) this.selected = this.firstSelectable()
      else if (matchesKey(data, Key.end)) this.selected = this.lastSelectable()
      else if (matchesKey(data, Key.enter)) {
        if (this.isSelectable(this.selected)) this.actions.activate(this.controller())
        return
      }
      else if (this.actions.remove !== undefined
        && this.isSelectable(this.selected)
        && (data.toLowerCase() === 'd' || matchesKey(data, Key.delete))) {
        this.actions.remove(this.controller())
        return
      }
      else if (this.actions.toggleHidden !== undefined
        && this.isSelectable(this.selected)
        && data.toLowerCase() === 'h') {
        this.actions.toggleHidden(this.controller())
        return
      }
      else if (this.actions.run !== undefined
        && this.isSelectable(this.selected)
        && data.toLowerCase() === 'r') {
        this.actions.run(this.controller())
        return
      }
      this.host.invalidate()
      return
    }
    const maxOffset = Math.max(0, this.lastLineCount - viewport)
    if (matchesKey(data, Key.up)) this.offset = Math.max(0, this.offset - 1)
    else if (matchesKey(data, Key.down)) this.offset = Math.min(maxOffset, this.offset + 1)
    else if (matchesKey(data, Key.pageUp)) this.offset = Math.max(0, this.offset - viewport)
    else if (matchesKey(data, Key.pageDown)) this.offset = Math.min(maxOffset, this.offset + viewport)
    else if (matchesKey(data, Key.home)) this.offset = 0
    else if (matchesKey(data, Key.end)) this.offset = maxOffset
    this.host.invalidate()
  }

  private isSelectable(index: number): boolean {
    return this.rows[index]?.selectable !== false
  }

  private firstSelectable(): number {
    return this.rows.findIndex(row => row.selectable !== false)
  }

  private lastSelectable(): number {
    for (let index = this.rows.length - 1; index >= 0; index -= 1) {
      if (this.isSelectable(index)) return index
    }
    return 0
  }

  private clampSelectable(index: number): number {
    if (this.rows.length === 0) return 0
    const clamped = Math.min(Math.max(0, index), this.rows.length - 1)
    if (this.isSelectable(clamped)) return clamped
    const forward = this.stepFrom(clamped, 1)
    return forward === clamped ? this.stepFrom(clamped, -1) : forward
  }

  private stepFrom(index: number, direction: -1 | 1): number {
    for (let at = index + direction; at >= 0 && at < this.rows.length; at += direction) {
      if (this.isSelectable(at)) return at
    }
    return index
  }

  private stepSelection(direction: -1 | 1): number {
    return this.stepFrom(this.selected, direction)
  }

  private pageSelection(count: number): number {
    let next = this.selected
    for (let step = 0; step < count; step += 1) {
      const candidate = this.stepFrom(next, count < 0 ? -1 : 1)
      if (candidate === next) break
      next = candidate
    }
    return next
  }

  /** Footer fragment for the optional non-Enter actions. */
  private actionHints(): string {
    const hints = messages().panelHints
    const parts: string[] = []
    if (this.actions?.remove !== undefined) parts.push(hints.remove)
    if (this.actions?.toggleHidden !== undefined) parts.push(hints.toggleHidden)
    if (this.actions?.run !== undefined) parts.push(hints.run)
    return parts.length === 0 ? '' : ` · ${parts.join(' · ')}`
  }

  /** Snapshot of the mutable actions an interactive row callback can take. */
  private controller(): PiPanelController {
    return {
      index: this.selected,
      select: (index) => {
        this.selected = this.clampSelectable(index)
        this.host.invalidate()
      },
      setRows: rows => this.setRows(rows),
      setTitle: title => this.setTitle(title),
      notify: (text, tone) => this.setStatus(text, tone),
      close: () => this.host.close(),
    }
  }

  private paint(row: PanelRow, line: string): string {
    // Underline (SGR 4/24) is the one attribute that composes inside `dim`
    // without resetting it, so a search hit stays highlighted on dim rows too.
    const marked = row.highlight === undefined || row.highlight === ''
      ? line
      : underlineMatches(line, row.highlight, this.palette)
    const colored = row.tone === undefined
      ? marked
      : row.tone === 'dim' ? this.palette.dim(marked) : this.palette[row.tone](marked)
    return row.bold === true ? this.palette.bold(colored) : colored
  }
}

/** Map common English panel action verbs to Chinese when the ZH locale is active. */
const ZH_ACTION_LABELS: Readonly<Record<string, string>> = {
  open: '打开',
  view: '查看',
  show: '查看',
  edit: '编辑',
  toggle: '切换',
  insert: '插入',
  apply: '应用',
  select: '选择',
}

function localizeActionLabel(label: string): string {
  if (currentLocale() !== 'zh') return label
  return ZH_ACTION_LABELS[label] ?? label
}

/** Underline every case-insensitive occurrence of `needle` in one plain line. */
function underlineMatches(line: string, needle: string, palette: Palette): string {
  const haystack = line.toLowerCase()
  const target = needle.toLowerCase()
  let output = ''
  let cursor = 0
  for (;;) {
    const at = haystack.indexOf(target, cursor)
    if (at < 0) break
    output += line.slice(cursor, at) + palette.underline(line.slice(at, at + target.length))
    cursor = at + target.length
  }
  return output + line.slice(cursor)
}

/** Open a scrollable read-only panel over the live session. */
export function openRowsPanel(
  deps: PiPanelDeps,
  title: string,
  rows: readonly PanelRow[],
  options: TuiOverlayRequest['options'] = FULL_PAGE_OVERLAY,
  actions?: PiPanelActions,
): void {
  openPanel(deps, title, rows, options, actions)
}

/** Open one panel overlay, ignoring a second request while the terminal is closing. */
function openPanel(
  deps: PiPanelDeps,
  title: string,
  rows: readonly PanelRow[],
  options: TuiOverlayRequest['options'],
  actions?: PiPanelActions,
): void {
  if (deps.isDisposed()) return
  const pageTitle = title.startsWith('⬢') ? title : `⬢ ${title}`
  deps.overlayManager.open({
    create: host => new PiPanel(rows, deps.palette, host, pageTitle, actions, options),
    options: options ?? {},
  }, 'overlay')
  deps.requestRender()
}

/**
 * Open the DSH Hub panel: live agents, background jobs, goal and plan.
 * @param deps - live session collaborators.
 */
export async function openPiHub(deps: PiPanelDeps): Promise<void> {
  if (deps.isDisposed()) return
  const rows = await hubRows(deps)
  openPanel(deps, `⬢ ${panelName('piHub')}`, rows, FULL_PAGE_OVERLAY)
}

/**
 * Open the DSH stats panel: model, workspace, tokens, context and counters.
 * @param deps - live session collaborators.
 */
export function openPiStats(deps: PiPanelDeps): void {
  openPanel(deps, `⬢ ${panelName('piStats')}`, statsRows(deps), FULL_PAGE_OVERLAY)
}
