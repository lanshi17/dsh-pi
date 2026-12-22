/**
 * pi-tui transcript components: the startup banner, user/assistant messages,
 * per-step timing footer, streaming assistant buffer, tool cards, and the todo
 * panel. Each is a pure function of its inputs and the active palette.
 * @module dsh-pi/terminal/components/transcript
 */

import {
  Container,
  Image,
  Markdown,
  Spacer,
  Text,
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
  type Component,
  type MarkdownTheme,
} from '#omp-tui'
import { diffLines as compareLines } from 'diff'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {
  TerminalCallView,
  ToolCallView,
  ToolDefinition,
  ToolResult,
  ToolResultView,
} from '@deepseek-ai/dsh-tools'
import type { FileDiff } from '@deepseek-ai/dsh-tools'
import { preview, renderUnknownXml } from './xml-tool-output.ts'
import { actionHints } from '../chat/helpers.ts'
import { mathToUnicode } from '../chat/math.ts'
import { PLAN_MODE_LINE } from '../chat/plan-mode.ts'
import { markdownSegments, renderMermaid } from '../chat/mermaid.ts'
import { readLocalImage, splitImages } from '../chat/images.ts'
import { displayInlineText, displayText } from './text.ts'
import { gradientText, type Palette } from './theme.ts'
import { pluginVersion } from '../../version.js'
import { currentLocale, messages } from '../i18n.ts'
import type { JsonValue, TodoItem } from '../compat.ts'
import { contentText, type ParsedArguments } from './content.ts'
import { toolCallLabel, toolCallTone, type ToolLabelTone } from './tool-label.ts'
import { formatCompletionTime } from '../chat/timing.ts'

/** Concatenate the text of every block of one type, separated by blank lines. */
function textBlocks(content: readonly ContentBlock[]): string {
  return content
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('\n\n')
}

/** Render a value as terminal-safe text: strings escaped, other values as pretty JSON. */
function pretty(value: unknown): string {
  if (typeof value === 'string') return displayText(value)
  // JSON.stringify is typed to return string but yields undefined for e.g. symbols.
  const serialized = JSON.stringify(value, null, 2) as string | undefined
  return displayText(serialized ?? String(value))
}

interface RenderedDiff {
  lines: string[]
  added: number
  removed: number
  approximate: boolean
}

/**
 * A side's content lines under the terminator rule the Web DiffBlock also
 * applies: empty text is zero lines, a trailing newline terminates the last
 * line, and an interior blank line survives.
 */
function diffContentLines(text: string): string[] {
  if (text === '') return []
  const body = text.endsWith('\n') ? text.slice(0, -1) : text
  return body.split('\n')
}

/**
 * A file diff whose unchanged context stays neutral and does not affect exact
 * change totals. Comparisons beyond the edit-distance budget fall back to
 * whole-side rendering so a model-authored pending edit cannot stall the TUI.
 */
export function renderDiff(diff: Pick<FileDiff, 'oldText' | 'newText'>, maxDiffEditLength: number, palette: Palette): RenderedDiff {
  const lines: string[] = []
  let added = 0
  let removed = 0
  if (diff.oldText === null) {
    const newLines = diffContentLines(displayText(diff.newText))
    added = newLines.length
    for (const line of newLines) lines.push(palette.success(`+ ${line}`))
    return { lines, added, removed, approximate: false }
  }
  const changes = compareLines(diff.oldText, diff.newText, { maxEditLength: maxDiffEditLength })
  if (changes === undefined) {
    const oldLines = diffContentLines(displayText(diff.oldText))
    const newLines = diffContentLines(displayText(diff.newText))
    lines.push(palette.dim(`[exact line diff omitted: >${maxDiffEditLength} changed lines]`))
    removed = oldLines.length
    added = newLines.length
    for (const line of oldLines) lines.push(palette.error(`- ${line}`))
    for (const line of newLines) lines.push(palette.success(`+ ${line}`))
    return { lines, added, removed, approximate: true }
  }
  for (const change of changes) {
    const changedLines = diffContentLines(displayText(change.value))
    if (change.added) {
      added += changedLines.length
      for (const line of changedLines) lines.push(palette.success(`+ ${line}`))
    } else if (change.removed) {
      removed += changedLines.length
      for (const line of changedLines) lines.push(palette.error(`- ${line}`))
    } else {
      for (const line of changedLines) lines.push(palette.dim(`  ${line}`))
    }
  }
  return { lines, added, removed, approximate: false }
}

/**
 * A message's bold, underlined role header in the role color. The underline
 * bands each role without a background fill or per-line prefix, so it reads on
 * any theme and a body drag-select copies the message text verbatim.
 */
function messageHeader(label: string, color: (text: string) => string, palette: Palette): string {
  return palette.bold(palette.underline(color(displayText(label))))
}

/** Refresh labels on language changes without replaying turns or replacing message bodies. */
function localizedText(value: () => string): Component {
  const text = new Text(value(), 0, 0)
  return {
    invalidate: () => text.setText(value()),
    render: width => text.render(width),
  }
}

/**
 * The dsh-pi welcome mark: a `>` chevron dissolving into a `_` prompt
 * cursor, painted with the DeepSeek brand gradient. Terminal iconography,
 * not a letterform — the chevron-plus-cursor is what a terminal *is*.
 */
const DSH_LOGO = [
  '██          ',
  '  ████      ',
  '    ████    ',
  '  ████      ',
  '██    ██████',
] as const
const DSH_LOGO_WIDTH = 12
/** Two-line wordmark beside the mark. */
const DSH_WORDMARK = ['DeepSeek', 'Harness'] as const
const DSH_LOCKUP_GAP = 4
/** DeepSeek brand gradient stops (indigo → light blue, per BRAND_GRADIENT in theme.ts). */
const DSH_STOPS = [[77, 107, 254], [57, 130, 255], [36, 152, 255]] as const
const TIP_DAY = new Date().getDate() - 1

/** Diagonal gradient across the mark; returns `r;g;b` for a truecolor SGR. */
function markColorAt(x: number, y: number): string {
  const spanX = Math.max(1, DSH_LOGO_WIDTH - 1)
  const spanY = Math.max(1, DSH_LOGO.length - 1)
  const position = (x / spanX + y / spanY) / 2
  const at = position * (DSH_STOPS.length - 1)
  const index = Math.min(DSH_STOPS.length - 2, Math.floor(at))
  const fraction = at - index
  const from = DSH_STOPS[index] as readonly [number, number, number]
  const to = DSH_STOPS[index + 1] as readonly [number, number, number]
  const channels = [0, 1, 2].map(channel => Math.round(
    (from[channel] as number) + ((to[channel] as number) - (from[channel] as number)) * fraction,
  ))
  return `${channels[0]};${channels[1]};${channels[2]}`
}

/** Paint one mark row cell by cell; spaces stay unpainted so they cost no SGR. */
function paintMarkRow(row: string, y: number, gradient: boolean, palette: Palette): string {
  if (!gradient) return palette.accent(row)
  let painted = ''
  for (const [x, cell] of [...row].entries()) {
    painted += cell === ' ' ? cell : `\x1b[38;2;${markColorAt(x, y)}m${cell}`
  }
  return `${painted}\x1b[39m`
}

/** Prefix one line with the padding that centers `visibleLength` cells. */
function centered(line: string, visibleLength: number, usable: number): string {
  return `${' '.repeat(Math.max(0, Math.floor((usable - visibleLength) / 2)))}${line}`
}

/**
 * The dsh-pi welcome card: the gradient prompt-chevron mark beside the
 * two-line DeepSeek Harness wordmark, the version under it, and one rotating tip.
 * A configured subtitle stands in for the tip until a session title exists.
 */
export class HeaderComponent implements Component {
  /** Columns of the banner currently revealed; `undefined` renders it whole. */
  private revealWidth: number | undefined

  constructor(
    private readonly subtitle: () => string | undefined,
    private readonly palette: Palette,
    private readonly gradient: boolean,
    private readonly compact: () => boolean,
    private readonly availableRows?: () => number,
  ) {}

  /**
   * Clip the banner to `width` columns (the sweep reveal); `undefined` restores it.
   * @param width - Revealed banner width in columns, or `undefined` for the whole banner.
   */
  setRevealWidth(width: number | undefined): void {
    this.revealWidth = width
  }

  invalidate(): void {}

  render(width: number): string[] {
    const usable = Math.max(0, width - 2)
    const subtitle = this.subtitle()
    const compact = this.compact() || width < 48
    const avail = compact ? 0 : this.availableRows?.()
    if (avail !== undefined && avail < 10) {
      const mark = this.palette.bold(this.palette.accent('>_'))
      const detail = subtitle === undefined ? `v${pluginVersion()}` : displayInlineText(subtitle)
      const full = DSH_WORDMARK.join(' ')
      const name = visibleWidth(full) + 6 + Math.min(20, visibleWidth(detail)) <= usable ? full : 'dsh'
      const label = `${mark} ${this.palette.bold(name)}`
      const room = usable - visibleWidth(label) - 3
      const extra = room < 2 || !detail ? '' : this.palette.dim(' · ') + truncateToWidth(detail, room)
      return [truncateToWidth(` ${label}${extra}`, width)]
    }
    const lines = this.lockup(usable)
    const { composer: { quick }, tips } = messages()
    const tip = tips[TIP_DAY % tips.length] ?? ''
    const detail = subtitle === undefined ? tip : displayText(subtitle)
    if (detail) {
      lines.push('')
      for (const line of wrapTextWithAnsi(detail, usable)) {
        lines.push(centered(this.palette.dim(line), visibleWidth(line), usable))
      }
    }
    if (subtitle === undefined && (avail === undefined || avail >= lines.length + 4)) {
      const actions = actionHints(usable, this.palette, [
        ['/model', quick.model], ['/resume', quick.resume], ['/help', quick.help],
      ])
      lines.push('', centered(actions, visibleWidth(actions), usable))
    }
    const padded = lines.map(line => ` ${line}`)
    const clip = this.revealWidth
    const rendered = clip === undefined ? padded : padded.map(line => truncateToWidth(line, clip, ''))
    if (avail !== undefined && avail > rendered.length + 4) {
      const topPad = Math.floor((avail - rendered.length) * 0.35)
      return [...Array.from({ length: topPad }, () => ''), ...rendered]
    }
    return rendered
  }

  /** The mark and wordmark block, centered. */
  private lockup(usable: number): string[] {
    const version = `v${pluginVersion()}`
    const marks = DSH_LOGO.map((row, y) => paintMarkRow(row, y, this.gradient, this.palette))
    const wordmarkWidth = Math.max(...DSH_WORDMARK.map(line => line.length))
    const words = DSH_WORDMARK.map(line => this.palette.bold(this.palette.text(line)))
    const right = ['', ...words, this.palette.dim(version), '']
    const gap = ' '.repeat(DSH_LOCKUP_GAP)
    const blockWidth = DSH_LOGO_WIDTH + DSH_LOCKUP_GAP + Math.max(wordmarkWidth, version.length)
    const pad = ' '.repeat(Math.max(0, Math.floor((usable - blockWidth) / 2)))
    return marks.map((row, y) => `${pad}${row}${gap}${right[y] ?? ''}`)
  }
}

/** Collapse runs of two or more visually blank lines produced by Markdown block spacing. */
export function collapseBlankLines(lines: readonly string[]): string[] {
  const result: string[] = []
  let prevBlank = false
  for (const line of lines) {
    const blank = visibleWidth(line.trim()) === 0
    if (blank && prevBlank) continue
    result.push(line)
    prevBlank = blank
  }
  return result
}

class CompactMarkdown implements Component {
  constructor(private readonly inner: Markdown) {}
  invalidate(): void { this.inner.invalidate() }
  render(width: number): string[] { return collapseBlankLines(this.inner.render(width)) }
}

/** Render markdown with mermaid diagrams and local images. */
function markdownBody(
  text: string,
  mdTheme: MarkdownTheme,
  color: (value: string) => string,
  cwd: string,
): Component[] {
  const children: Component[] = []
  for (const part of splitImages(text)) {
    if (part.kind === 'image' && part.ref !== undefined) {
      const loaded = cwd === '' ? undefined : readLocalImage(part.ref.path, cwd)
      if (loaded === undefined) {
        children.push(new Text(color(`[image: ${part.ref.alt === '' ? part.ref.path : part.ref.alt}]`), 0, 0))
      } else {
        children.push(new Image(loaded.base64, loaded.mime, { fallbackColor: color }, {
          filename: loaded.filename,
          maxWidthCells: 60,
          maxHeightCells: 20,
        }))
      }
      continue
    }
    for (const segment of markdownSegments(part.text)) {
      children.push(segment.kind === 'mermaid'
        ? new Text(renderMermaid(segment.text).join('\n'), 0, 0)
        : new CompactMarkdown(new Markdown(segment.text, 0, 0, mdTheme, { color })))
    }
  }
  return children
}

/**
 * A user or steering prompt in the transcript. An underlined accent role header
 * plus blank-line spacing separate it from surrounding blocks; body lines carry
 * no prefix or indent, so a terminal drag-select copies the prompt verbatim.
 */
export class UserMessageComponent extends Container {
  constructor(text: string, palette: Palette, mdTheme: MarkdownTheme, label?: string | (() => string), cwd = '') {
    super()
    this.addChild(localizedText(() => {
      const name = typeof label === 'function' ? label() : label ?? messages().transcript.you
      return messageHeader(name, palette.accent, palette)
    }))
    for (const child of markdownBody(mathToUnicode(displayText(text)), mdTheme, value => palette.text(value), cwd)) {
      this.addChild(child)
    }
    this.addChild(new Spacer(1))
  }
}

/**
 * A report rendered once a turn completes, never while its steps run.
 *
 * A turn can own several activity groups — a user message that lands mid-turn
 * closes the group before it — so the report collects result facts from every
 * group of the turn, in order.
 */
export class AssistantReportComponent extends Container {
  constructor(content: readonly ContentBlock[], outcome: string, completedAt: number, palette: Palette, mdTheme: MarkdownTheme, cwd: string, activities: readonly ToolActivityComponent[]) {
    super()
    const text = mathToUnicode(displayText(textBlocks(content).trim()))
    this.addChild(new Spacer(1))
    const completed = outcome === 'completed'
    this.addChild(localizedText(() => messageHeader(
      messages().transcript.result(outcome), completed ? palette.success : palette.warning, palette,
    )))
    for (const child of markdownBody(text, mdTheme, value => palette.text(value), cwd)) this.addChild(child)
    for (const activity of activities) activity.appendResultFacts(this)
    this.addChild(localizedText(() => {
      const t = messages().transcript
      return palette.dim(`${completed ? t.completed : t.ended} ${formatCompletionTime(completedAt)}`)
    }))
  }
}

export const ACTIVITY_INTENTS = {
  ttft: '…',
  thinking: '…',
  tools: '…',
  responding: '…',
  settled: '…',
} as const

/**
 * One activity group; compact rendering visits only the head and tail.
 *
 * A group normally spans a whole turn, but a user message that lands mid-turn
 * (a steering submission) seals the group before it: the rows already rendered
 * stay above that message, and the rest of the turn's tool cards open a fresh
 * group below it. A sealed group is history, so it drops the live phase line
 * instead of claiming to be executing anything.
 */
export class ToolActivityComponent implements Component {
  private readonly cards: ToolCardComponent[] = []
  private readonly omitted = new Map<string, { count: number; tone: ToolLabelTone }>()
  phase: keyof typeof ACTIVITY_INTENTS = 'ttft'
  /** Sealed by a mid-turn user message: no live phase line, no further cards. */
  sealed = false

  constructor(
    private readonly palette: Palette,
    private readonly compact: () => boolean,
    private readonly liveText?: () => string,
  ) {}

  add(card: ToolCardComponent): void {
    this.cards.push(card)
    const cardJoiningMiddle = this.cards.length > 4 ? this.cards.at(-3) : undefined
    if (cardJoiningMiddle !== undefined) {
      const label = cardJoiningMiddle.toolLabel
      const existing = this.omitted.get(label)
      if (existing === undefined) this.omitted.set(label, { count: 1, tone: cardJoiningMiddle.toolTone })
      else existing.count += 1
    }
  }

  invalidate(): void {
    for (const card of this.cards) card.invalidate()
  }

  /** Counted breakdown of the group's cards, for the compact summary line. */
  private summaryLine(width: number): string {
    const zh = currentLocale() === 'zh'
    const counts = new Map<string, { count: number; tone: ToolLabelTone }>()
    for (const card of this.cards) {
      const label = card.toolLabel
      const existing = counts.get(label)
      if (existing === undefined) counts.set(label, { count: 1, tone: card.toolTone })
      else existing.count += 1
    }
    const dim = (text: string): string => this.palette.dim(text)
    const breakdown = [...counts].flatMap(([label, { count, tone }], index) => [
      ...index === 0 ? [] : [dim(zh ? '、' : ', ')],
      dim(zh ? `${count} 次 ` : `${count} `),
      this.palette.bold(this.palette[tone](label)),
    ]).join('')
    const failed = this.cards.filter(card => card.isError).length
    const suffix = failed === 0 ? '' : zh ? ` · ${failed} 项失败` : ` · ${failed} failed`
    const total = this.cards.length
    const line = zh
      ? `${dim(`Agent · ${total} 项操作（`)}${breakdown}${dim(`）${suffix} · Ctrl+O 展开`)}`
      : `${dim(`Agent · ${total} action${total === 1 ? '' : 's'} (`)}${breakdown}${dim(`)${suffix} · Ctrl+O to expand`)}`
    return truncateToWidth(line, width)
  }

  render(width: number): string[] {
    const zh = currentLocale() === 'zh'
    // Keep the same head and tail after settlement, including replay.
    if (this.phase === 'settled' && this.compact()) {
      if (!this.cards.length) {
        return this.sealed ? [] : [this.palette.dim(truncateToWidth(zh ? 'Agent · 无工具调用' : 'Agent · No tool actions', width))]
      }
      return [this.summaryLine(width), ...this.rowLines(width)]
    }
    if (this.sealed) {
      if (this.cards.length === 0) return []
      return this.rowLines(width)
    }
    const dim = (text: string): string => this.palette.dim(truncateToWidth(text, width))
    const prefix = 'Agent · '
    // The live row previews the newest streamed content; it never renders
    // wider than half the screen or than the tool log rows below it. A
    // truncated preview keeps the newest tail between symmetrical midline
    // ellipses.
    const preview = this.liveText?.()
    const text = preview === undefined ? '' : displayInlineText(preview.replace(/\s+/gu, ' ').trim())
    const rows = this.cards.length === 0 ? [] : this.rowLines(width)
    const lines: string[] = []
    if (text !== '') {
      let logWidth = 0
      for (const row of rows) logWidth = Math.max(logWidth, visibleWidth(row))
      const half = Math.floor(width / 2)
      const limit = logWidth > 0 ? Math.min(half, logWidth) : half
      const budget = limit - visibleWidth(prefix)
      const cells = visibleWidth(text)
      const ellipsis = '⋯'
      const contentBudget = budget - visibleWidth(ellipsis) * 2
      lines.push(dim(cells > budget && budget > 0
        ? contentBudget > 0
          ? `${prefix}${ellipsis}${sliceByColumn(text, cells - contentBudget, contentBudget, true)}${ellipsis}`
          : truncateToWidth(`${prefix}${text}`, limit)
        : truncateToWidth(`${prefix}${text}`, limit)))
    }
    if (this.cards.length === 0) return lines
    lines.push(dim(zh ? '工具执行' : 'Tool execution'))
    return [...lines, ...rows]
  }

  /** One row per card, folding the moving middle while the view is compact. */
  private rowLines(width: number): string[] {
    const dim = (text: string): string => this.palette.dim(truncateToWidth(text, width))
    const lines: string[] = []
    const folded = this.compact() && this.cards.length > 4
    for (let index = 0; index < this.cards.length; index++) {
      if (folded && index === 2) {
        const count = this.cards.length - 4
        const breakdown = [...this.omitted].flatMap(([label, { count: omitted, tone }], entryIndex) => [
          ...entryIndex === 0 ? [] : [this.palette.dim(', ')],
          this.palette.dim(`${omitted} `),
          this.palette.bold(this.palette[tone](label)),
        ]).join('')
        lines.push(truncateToWidth(
          `${dim(`… ${count} more ${count === 1 ? 'action' : 'actions'} (`)}${breakdown}${dim(') · Ctrl+O to expand')}`,
          width,
        ))
        index = this.cards.length - 2
      }
      lines.push(...this.cards[index]!.render(width))
    }
    return lines
  }

  appendResultFacts(report: Container): void {
    // Successes are not repeated here: the tool rows already scrolled by in
    // chronological order, so re-listing every modified file and command under
    // the report prints the same facts twice. Only outcomes the rows cannot
    // show at a glance — a failure inside an otherwise quiet tail, or a call
    // the turn abandoned mid-flight — are surfaced, in warning tone.
    for (const card of this.cards) {
      if (card.isError || !card.hasResult) {
        const issue = card.hasResult ? `Failed · ${card.errorLabel ?? card.title}` : `Unfinished · ${card.title}`
        report.addChild(new Text(this.palette.warning(displayInlineText(issue)), 0, 0))
      }
    }
  }
}

/**
 * A tool card's body split at the Markdown boundary. `prelude` rows are already
 * styled and render verbatim (a terminal `$` command, its cwd, a diff's hunks);
 * `lines` is the tool's own text. A generic card renders both as one Markdown
 * document under the dim body tone.
 */
interface CardBody {
  readonly prelude: readonly string[]
  readonly lines: readonly string[]
}

/**
 * Ctrl+O card-visibility cycle: `hidden` keeps one status row per call,
 * `collapsed` previews the first body lines, `expanded` shows everything.
 */
export type ToolCardVisibility = 'hidden' | 'collapsed' | 'expanded'

/** `/tool` status filter. */
export type ToolCardFilter = 'all' | 'running' | 'ok' | 'failed' | 'hidden'

/** The status fields a tool-card filter reads. */
export interface ToolCardStatus {
  readonly hasResult: boolean
  readonly isError: boolean
  /** Card title, when the caller has one. */
  readonly title?: string
  /** Failure cause, when the result failed. */
  readonly errorLabel?: string
  /** Tool name, when the caller has one. */
  readonly name?: string
  /** Current visibility, when the caller has one. */
  readonly visibility?: ToolCardVisibility
  /** Originating turn, when the caller has one. */
  readonly turn?: number
}

/**
 * Validate the structured part of a `/tool` query before opening the panel.
 * @param query - user query, possibly with a field prefix.
 * @returns a usage message, or `undefined` when the query is valid.
 */
export function validateToolCardQuery(query: string): string | undefined {
  const field = /^turn:(.*)$/iu.exec(query.trim())
  if (field === null) return undefined
  const value = (field[1] ?? '').trim()
  if (value === '') return 'turn: needs a number, e.g. /tool turn:3'
  if (!/^\d+$/u.test(value) || Number(value) < 1) {
    return `Invalid turn "${value}"; use a positive number, e.g. /tool turn:3`
  }
  return undefined
}

/**
 * Whether a tool card belongs to one status filter and (optionally) a query.
 * @param card - card status getters.
 * @param filter - requested status bucket.
 * @param query - case-insensitive title/name/failure/turn query; empty matches all.
 * @returns true when the card should be listed.
 */
export function matchesToolCardFilter(
  card: ToolCardStatus,
  filter: ToolCardFilter,
  query = '',
): boolean {
  if (filter === 'hidden' && card.visibility !== 'hidden') return false
  if (filter === 'running' && card.hasResult) return false
  if (filter === 'ok' && (!card.hasResult || card.isError)) return false
  if (filter === 'failed' && !card.isError) return false
  const field = /^(name|title|error|turn):(.*)$/iu.exec(query.trim())
  const needle = (field?.[2] ?? query).trim().toLowerCase()
  if (needle === '') return true
  const matches = (value: string | undefined): boolean =>
    (value ?? '').toLowerCase().includes(needle)
  switch (field?.[1]?.toLowerCase()) {
    case 'name': return matches(card.name)
    case 'title': return matches(card.title)
    case 'error': return matches(card.errorLabel)
    case 'turn': return card.turn !== undefined && String(card.turn) === needle
    default: return matches(card.title) || matches(card.name) || matches(card.errorLabel)
  }
}

/**
 * Transcript card with a width-keyed rendered-row cache. pi-tui re-renders
 * every component each frame and relies on per-component line caches (its own
 * `Text`/`Markdown` do this); a card that rebuilds rows inside `render(width)`
 * would re-wrap its output every frame
 * ([rationale](../../../../../.agents/notes/implemented/bug-fix/2026-08-03-tui-long-session-render-costs.md)).
 * Subclasses render through {@link renderLines} and call {@link dropLines}
 * from every state mutator; with `invalidate()` (pi-tui's tree-wide cascade)
 * also dropping, a state change always re-renders.
 */
abstract class CachedCardComponent implements Component {
  private cached: { width: number; lines: string[] } | undefined

  /** Discard the cached rows so the next render recomputes them. */
  protected dropLines(): void {
    this.cached = undefined
  }

  invalidate(): void {
    this.cached = undefined
  }

  render(width: number): string[] {
    if (this.cached?.width !== width) this.cached = { width, lines: this.renderLines(width) }
    return this.cached.lines
  }

  /**
   * Render the card's rows for `width` without caching.
   * @param width - Render width the rows are wrapped to.
   * @returns The card's rows.
   */
  protected abstract renderLines(width: number): string[]
}

/** A tool call and its result, rendered as a collapsible status card. */
export class ToolCardComponent extends CachedCardComponent {
  private result: ToolResult | undefined
  private errorInfo: { name: string; code: string; reason?: string } | undefined
  private visibility: ToolCardVisibility = 'collapsed'
  private callView: ToolCallView
  private resultView: ToolResultView | undefined

  constructor(
    private readonly name: string,
    private parsed: ParsedArguments,
    private readonly definition: ToolDefinition | undefined,
    private readonly maxOutputLines: number,
    private readonly maxDiffEditLength: number,
    private readonly palette: Palette,
    private readonly mdTheme: MarkdownTheme,
  ) {
    super()
    this.callView = this.presentCall()
  }

  private presentCall(): ToolCallView {
    if (this.parsed.valid && this.definition?.presentCall) {
      try {
        const view = this.definition.presentCall(this.parsed.value)
        if (view !== undefined) return view
      } catch (error: unknown) {
        return { card: 'generic', title: displayText(this.name), rawInput: `Presenter failed: ${String(error)}` }
      }
    }
    return { card: 'generic', title: displayText(this.name), rawInput: this.parsed.value }
  }

  /**
   * Record the tool result and derive its result view.
   * @param event - The `tool/result` event payload.
   */
  updateResult(event: Extract<SessionEvent, { type: 'tool/result' }>['data']): void {
    this.dropLines()
    this.errorInfo = event.error
    const message = event.message
    this.result = {
      content: [...message.content],
      isError: message.isError === true,
      ...event.meta === undefined ? {} : { meta: event.meta },
    }
    if (this.parsed.valid && this.definition?.presentResult) {
      try {
        const view = this.definition.presentResult(this.parsed.value, this.result)
        if (view !== undefined) this.resultView = view
      } catch (error: unknown) {
        this.resultView = { card: 'generic', content: [{ type: 'text', text: `Presenter failed: ${String(error)}` }] }
      }
    }
    // Keep only the settled view's data. Pending call arguments, raw input and
    // the raw result text duplicated by a structured result view can be large;
    // retaining them for every historical card makes long sessions grow without
    // bound. Rendering, expansion and the tool picker only need the compact
    // fields below.
    const view = this.resultView
    const ownsContent = view !== undefined && (
      view.card === 'terminal' || view.card === 'diff'
      || ((view.card === 'generic' || view.card === 'read') && view.content !== undefined)
    )
    if (ownsContent) this.result = { content: [], isError: this.result.isError }
    else if (this.result.meta !== undefined) this.result = { content: this.result.content, isError: this.result.isError }
    this.parsed = { value: undefined, valid: false }
    if (this.callView.card === 'generic' && this.callView.rawInput !== undefined) {
      const { rawInput: _rawInput, ...head } = this.callView
      this.callView = head
    } else if (this.callView.card === 'diff' && view !== undefined) {
      this.callView = { ...this.callView, diffs: [] }
    }
  }

  /**
   * Set the card's visibility state.
   * @param visibility - Hidden, collapsed preview, or full body.
   */
  setVisibility(visibility: ToolCardVisibility): void {
    this.visibility = visibility
    this.dropLines()
  }

  /** Refined tag shown in the compact row, card header and activity summary. */
  get toolLabel(): string {
    return toolCallLabel(this.name)
  }

  /** Palette color role used to distinguish this tool's tag. */
  get toolTone(): ToolLabelTone {
    return toolCallTone(this.name)
  }

  get appliedDiffs(): readonly FileDiff[] {
    return !this.isError && this.resultView?.card === 'diff' ? this.resultView.diffs : []
  }

  get commandOutcome(): string | undefined {
    const view = this.resultView
    if (view?.card !== 'terminal') return undefined
    const status = view.signal !== undefined ? `signal ${view.signal}` : view.exitCode !== undefined ? `exit ${view.exitCode}` : undefined
    return status === undefined ? undefined : `${this.terminalPending()?.description || this.title} · ${status}`
  }

  /** Current card visibility, used by the `/tool` picker. */
  get visibilityState(): ToolCardVisibility {
    return this.visibility
  }

  /** Whether the tool result has landed. */
  get hasResult(): boolean {
    return this.result !== undefined
  }

  /**
   * Whether the landed result is an error. The empty result object this
   * renderer has before `tool/result` lands is an error-only carrier for the
   * IPC result handoff, so it may not satisfy `ToolResult`'s fields statically.
   */
  get isError(): boolean {
    return this.result?.isError === true
  }

  /** One-line failure cause (`name: code: reason`), when the result failed. */
  get errorLabel(): string | undefined {
    if (this.errorInfo === undefined) return undefined
    const parts = [this.errorInfo.name, this.errorInfo.code]
    if (this.errorInfo.reason !== undefined && this.errorInfo.reason !== '') parts.push(this.errorInfo.reason)
    const joined = parts.filter(part => part !== '').join(': ')
    return joined === '' ? undefined : joined
  }

  /** One-line card title: the settled result title, else the call title. */
  get title(): string {
    const view = this.resultView ?? this.callView
    if ('title' in view && typeof view.title === 'string') {
      const title = view.title.trim()
      if (title !== '' && title !== this.name && title !== displayText(this.name)) return view.title
    }
    return this.toolLabel
  }

  /**
   * Flip one card between its collapsed preview and full body. A hidden card
   * reopens expanded.
   * @returns the resulting visibility.
   */
  toggleExpanded(): ToolCardVisibility {
    this.setVisibility(this.visibility === 'expanded' ? 'collapsed' : 'expanded')
    return this.visibility
  }

  protected renderLines(width: number): string[] {
    // Hidden is the compact execution log: one status row per call, no output.
    if (this.visibility === 'hidden') {
      const pending = this.result === undefined
      const failed = this.result?.isError === true
      const statusColor = failed ? this.palette.error : this.palette.dim
      const terminal = this.terminalPending()
      const detail = terminal?.description || terminal?.title || this.bodyTitle() || this.name
      const tag = this.toolLabel
      const suffix = detail === this.name || detail === tag ? '' : ` · ${displayInlineText(detail)}`
      const glyph = statusColor(pending ? '○' : failed ? '×' : '●')
      const tagText = this.palette.bold(this.palette[this.toolTone](displayInlineText(tag)))
      return [truncateToWidth(`${glyph} ${tagText}${suffix === '' ? '' : statusColor(suffix)}`, width)]
    }
    const isError = this.result?.isError ?? false
    // Distinct shapes for pending / ok / error so status is never colour-only:
    // hollow ring while pending, filled dot on success, cross on failure.
    const glyph = this.result === undefined ? '○' : isError ? '×' : '●'
    const rawBody = this.renderBody()
    const view = this.resultView ?? this.callView
    // A generic card's own content, a read card's `content` fallback (the
    // envelope-stripped file text — the TUI has no dedicated read rendering, so a
    // read renders exactly as before the read card existed), or a search/web
    // card's fallback to the raw result content (neither the `search` nor the
    // `web` view carries a `content` copy), all render as one dim Markdown block
    // below, so links/lists/headings keep the unified dim styling rather than
    // reading as bare text. A search card thus stays byte-identical to the
    // pre-search-card generic fallback. Terminal and diff cards own their body
    // styling, so they are excluded (mirrors renderBody's post-terminal/diff fallback).
    const markdownContent = view.card === 'generic' || view.card === 'read'
      ? view.content ?? this.result?.content
      : view.card === 'search'
        ? this.result?.content
        : view.card === 'web'
          // A web resultView is only assigned alongside this.result (the result
          // handler sets both) and the pending callView is never a web card, so
          // the optional-chain undefined side is unreachable here.
          /* v8 ignore next */
          ? this.result?.content
          : undefined
    const zh = currentLocale() === 'zh'
    const moreLines = (count: number): string => zh
      ? `… 还有 ${count} 行（Ctrl+O 展开）`
      : `… +${count} lines (Ctrl+O to expand)`
    const unknownXml = this.definition === undefined && markdownContent !== undefined
      ? renderUnknownXml(
        displayText(contentText(markdownContent)),
        this.maxOutputLines,
        this.visibility === 'expanded',
        displayText,
        text => this.palette.dim(text),
        text => this.palette.dim(text),
        /* v8 ignore next -- renderUnknownXml calls the collapsed summary only when hidden XML children exceed this card's limit. */
        count => this.palette.dim(`  ${moreLines(count)}`),
      )
      : undefined
    // A generic card renders title and result as one Markdown document, so the
    // document's own block spacing is preserved, then dims every row — the whole
    // card body reads as one dim block under the status-colored header.
    const body = unknownXml ?? (markdownContent !== undefined && rawBody.lines.length > 0
      ? this.dimBody(rawBody, width)
      : [...rawBody.prelude, ...rawBody.lines])
    const visibleBody = unknownXml !== undefined || this.visibility === 'expanded'
      ? body
      : preview(body, this.maxOutputLines, count => this.palette.dim(moreLines(count)))
    // The header is a fixed `Tool / <tag>` frame: status color for the glyph,
    // prefix and description (warning pending / success ok / error), with the
    // refined tool tag highlighted in its own bold color role. Every tool-specific detail
    // (a read's path, a diff, command output) lives in the body below; the sole
    // header extra is a bash card's model-authored description, appended as a
    // `/ <desc>` segment. The body stays unprefixed so a drag-select copies only
    // the tool text; body lines pass through Text so overlong output wraps.
    const statusColor = this.result === undefined
      ? this.palette.warning
      : isError ? this.palette.error : this.palette.success
    // The header is a single card row: collapse an embedded newline in the
    // description to an inline escape so it cannot break onto extra rows and
    // collide with the body lines that follow.
    const desc = this.headerDescription()
    const tagText = this.palette.bold(this.palette[this.toolTone](displayText(this.toolLabel)))
    const suffix = desc === undefined ? '' : statusColor(` / ${displayInlineText(desc)}`)
    const header = truncateToWidth(
      `${statusColor(glyph)} ${statusColor('Tool /')} ${tagText}${suffix}`,
      Math.max(1, width - 2),
      '',
    )
    // The blank first row is the card's own paragraph gap (no external Spacer),
    // so the hidden state removes the gap together with the card.
    const lines: string[] = ['', statusColor(header)]
    if (visibleBody.length > 0) lines.push(...new Text(visibleBody.join('\n'), 0, 0).render(width))
    return lines
  }

  /** The pending terminal call view, when this row is a terminal card. */
  private terminalPending(): TerminalCallView | undefined {
    return this.callView.card === 'terminal' ? this.callView : undefined
  }

  /**
   * The optional header `/ <desc>` segment: a bash (terminal) card's
   * model-authored description. Non-terminal tools contribute no header detail —
   * their presenter title moves into the body instead.
   */
  private headerDescription(): string | undefined {
    const description = this.terminalPending()?.description
    return description !== undefined && description !== '' ? description : undefined
  }

  /**
   * The presenter's title for a non-terminal card, shown as the first body line
   * (a read's `Read src/foo.ts`, a diff's `Edit files`) now that the header is a
   * fixed `Tool / <name>` frame. The result-state title replaces the pending one.
   */
  private bodyTitle(): string {
    return this.resultView?.title ?? this.callView.title
  }

  private renderBody(): CardBody {
    const view = this.resultView ?? this.callView
    if (view.card === 'terminal') {
      const pending = this.terminalPending()
      const prelude: string[] = []
      const lines: string[] = []
      // The command shows as a $-line here whenever it is not the header: either a
      // description headlines the row (the command still belongs somewhere) or the
      // tool call omits its optional runtime description (DSH 0.3.0-rc.4 allows that
      // for bash calls), so the command stays visible before and after it settles.
      // The command and cwd are each a single card row, so escape a multi-line
      // command inline (displayInlineText) — a real newline would break onto extra
      // rows and collide with the output below.
      const commandInBody = pending !== undefined
      if (commandInBody) prelude.push(this.palette.dim(`$ ${displayInlineText(pending.title)}`))
      if (pending?.cwd) prelude.push(this.palette.dim(displayInlineText(pending.cwd)))
      if (this.resultView?.card === 'terminal') {
        if (this.resultView.output) lines.push(...this.dimOutput(this.resultView.output))
        if (this.resultView.exitCode !== undefined) lines.push(this.palette.dim(`[exit ${this.resultView.exitCode}]`))
        if (this.resultView.signal !== undefined) {
          lines.push(this.palette.error(`[signal ${displayText(this.resultView.signal)}]`))
        }
      } else if (this.result !== undefined) {
        lines.push(...this.dimOutput(contentText(this.result.content)))
      }
      return { prelude: prelude.filter(Boolean), lines: lines.filter(Boolean) }
    }
    if (view.card === 'diff') {
      // The header no longer names the file, so each diff keeps its own path
      // header. A trailing footer summarizes the exact changed rows when the
      // bounded comparison succeeds (`+A -R · N file(s)`).
      const renderedDiffs = view.diffs.map(diff =>
        renderDiff(diff, this.maxDiffEditLength, this.palette),
      )
      const added = renderedDiffs.reduce((total, rendered) => total + rendered.added, 0)
      const removed = renderedDiffs.reduce((total, rendered) => total + rendered.removed, 0)
      const approximate = renderedDiffs.some(rendered => rendered.approximate)
      const hunks = renderedDiffs.flatMap((rendered, index) => {
        const path = this.palette.bold(displayText(view.diffs[index]!.path))
        return [...index > 0 ? [''] : [], path, ...rendered.lines]
      })
      const files = new Set(view.diffs.map(diff => diff.path)).size
      const footer = this.palette.dim(
        `└ +${added} -${removed} · ${files} file${files === 1 ? '' : 's'}${approximate ? ' · approximate' : ''}`,
      )
      // A diff's own `+`/`-` colors carry its meaning, so it renders verbatim
      // rather than under the dim result-output color.
      return { prelude: [...hunks, footer], lines: [] }
    }
    // A generic or read card carries its own envelope-stripped `content`; a
    // search or web card carries no `content` copy and falls back to the raw
    // result content here. (Mirrors the `markdownContent` selection in render();
    // a read card has no dedicated TUI rendering, so its `content` takes the same
    // body path, keeping read output as it was before the read card existed, and
    // a search card stays byte-identical to the pre-search-card fallback.)
    const content = (view.card === 'generic' || view.card === 'read' ? view.content : undefined) ?? this.result?.content
    const prelude: string[] = []
    const lines: string[] = []
    // The presenter title headlines the body now that the header is a fixed
    // `Tool / <tag>` frame (a terminal card keeps its command $-line instead).
    // Skip it when it only repeats the tool name (the fallback presenter for a
    // tool with no presentCall, or an unknown tool), which the header already shows.
    const bodyTitle = this.bodyTitle()
    if (bodyTitle !== displayText(this.name) && bodyTitle !== displayText(this.toolLabel)) {
      prelude.push(displayInlineText(bodyTitle))
    }
    if (content !== undefined) lines.push(...displayText(contentText(content)).split('\n'))
    const rawInput = this.result === undefined && this.callView.card === 'generic'
      ? this.callView.rawInput
      : undefined
    if (rawInput !== undefined) lines.push(...pretty(rawInput).split('\n'))
    // Blank-line trimming spans the whole body, so the title counts as a row:
    // interior blanks (a result's own paragraph break) survive while the body's
    // leading and trailing ones are dropped.
    const total = prelude.length + lines.length
    return {
      prelude,
      lines: lines.filter((line, index) => {
        const row = prelude.length + index
        return line.length > 0 || (row > 0 && row < total - 1)
      }),
    }
  }

  /**
   * A tool's own output text as dim rows — the card's result-output color, which
   * separates what the tool produced from the card's own framing. A blank row
   * stays the empty string so the terminal branch's blank-row filter still reads
   * it as blank instead of as an ANSI-wrapped value.
   */
  private dimOutput(text: string): string[] {
    return displayText(text).split('\n').map(line => line === '' ? line : this.palette.dim(line))
  }

  /**
   * Render a generic card's prelude and result as one Markdown document under the
   * dim body tone. Rendering both together preserves the document's own block
   * spacing (Markdown's blank row before a heading); dimming every row keeps the
   * card body one uniform tone, so only the status-colored header carries color.
   */
  private dimBody(body: CardBody, width: number): string[] {
    const rows = new Markdown([...body.prelude, ...body.lines].join('\n'), 0, 0, this.mdTheme, {
      color: value => this.palette.text(value),
    }).render(width)
    // A whitespace-only row carries no output to dim; leaving it unwrapped keeps
    // Markdown's padding out of the styled ranges.
    return rows.map(row => row.trim() === '' ? row : this.palette.dim(row))
  }
}

/**
 * Matches a lone reminder-frame tag on its own line, capturing the element name.
 * Producers emit the frame as whole lines (`workspace-context`, `dsh-tool-skill`),
 * so anchoring the whole line keeps a tag mentioned inside prose from matching.
 */
const REMINDER_FRAME_LINE = /^<(\/?)([a-zA-Z][\w:.-]*)>$/u

/**
 * Drop a producer's outer reminder frame, keeping the instruction body verbatim.
 * The card header already names the source, so the frame lines carry nothing.
 * Only a matched open/close pair on the first and last lines is removed, so a
 * body that merely starts with a tag-like line is left intact.
 * @param text - Complete model-facing context text.
 * @returns The body without its outer frame lines, trimmed of the blank lines they leave.
 */
function stripReminderFrame(text: string): string {
  // A frame needs an open line and a distinct close line, so anything shorter than
  // two lines is already frameless.
  const [first = '', ...rest] = text.split('\n')
  const last = rest.at(-1)
  if (last === undefined) return text
  const open = REMINDER_FRAME_LINE.exec(first.trim())
  const close = REMINDER_FRAME_LINE.exec(last.trim())
  if (open?.[1] !== '' || close?.[1] !== '/' || open[2] !== close[2]) return text
  return rest.slice(0, -1).join('\n').replace(/^\n+|\n+$/gu, '')
}

/**
 * Injected context (plugin/goal source, e.g. `workspace-context`), rendered as a
 * collapsible dim card that shares the tool-card `Ctrl+O` toggle. Its body is
 * shown on demand with its surrounding reminder frame stripped. Summary-only
 * cards use their producer's summary in place of the body.
 *
 * Injected context is prose, not markup, so this card does not parse it. The
 * `<system-reminder>` frame is a prompting convention no model is trained on
 * ([envelope rationale](../../../../../.agents/notes/implemented/simplification/2026-07-20-unwrap-injected-content-envelopes.md)),
 * and instruction bodies legitimately contain a raw `&` or angle-bracket
 * placeholders (`packages/<group>/<pkg>/`, `-t <name>`) that are prose rather than
 * elements. Tree-rendering such a payload depended on whether it happened to be
 * well-formed XML, which made both the fold and the frame-line suppression
 * content-dependent.
 */
export class ContextCardComponent extends CachedCardComponent {
  private expanded = false
  private hidden = false

  constructor(
    private readonly label: string,
    private readonly text: string,
    private readonly palette: Palette,
    private readonly summary?: string,
  ) {
    super()
  }

  /**
   * Expand or collapse the card body.
   * @param expanded - Whether the full body is shown.
   */
  setExpanded(expanded: boolean): void {
    this.expanded = expanded
    this.dropLines()
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden
    this.dropLines()
  }

  protected renderLines(width: number): string[] {
    if (this.hidden) return []
    const zh = currentLocale() === 'zh'
    const stripped = this.summary === undefined ? stripReminderFrame(this.text) : ''
    const suffix = this.summary !== undefined ? ` · ${displayText(this.summary)}`
      : !this.expanded && stripped !== '' ? (zh ? ' · Ctrl+O 展开' : ' · Ctrl+O to expand') : ''
    const prefix = zh ? '上下文' : 'Context'
    const header = this.palette.dim(truncateToWidth(`${prefix} · ${displayText(this.label)}${suffix}`, width))
    return !this.expanded || stripped === '' ? [header]
      : [header, ...new Text(this.palette.dim(displayText(stripped)), 0, 0).render(width)]
  }
}

/** The plan-mode strip rendered above the prompt while the host holds plan mode. */
export class PlanModeComponent implements Component {
  private active = false

  constructor(private readonly palette: Palette) {}

  /**
   * Show or hide the strip.
   * @param active - whether the session's newest `plan/mode` event is active.
   */
  update(active: boolean): void {
    this.active = active
  }

  invalidate(): void {}

  render(width: number): string[] {
    if (!this.active) return []
    return [truncateToWidth(this.palette.warning(PLAN_MODE_LINE), width, '')]
  }
}

/** The plan/todo panel rendered above the prompt. */
export class TodoComponent implements Component {
  private todos: readonly TodoItem[] = []

  constructor(private readonly palette: Palette) {}

  /**
   * Replace the rendered plan items.
   * @param todos - The current todo items.
   */
  update(todos: readonly TodoItem[]): void {
    this.todos = todos
  }

  invalidate(): void {}

  render(width: number): string[] {
    if (this.todos.length === 0) return []
    const lines: string[] = [this.palette.bold(this.palette.accent('Plan'))]
    for (const todo of this.todos) {
      const prefix = todo.status === 'completed'
        ? this.palette.success('✓')
        : todo.status === 'in_progress'
          ? this.palette.warning('●')
          : this.palette.dim('○')
      const content = displayText(todo.content)
      const text: string = todo.status === 'completed' ? this.palette.dim(content) : content
      lines.push(truncateToWidth(`  ${prefix} ${text}`, width, ''))
    }
    return ['', ...lines]
  }
}
