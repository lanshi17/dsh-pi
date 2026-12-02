/**
 * `/context` panel rows: the route's window, the composition of the model
 * surface, and the messages that weigh the most. The token meter already
 * prices every surface node, so this module classifies those nodes instead of
 * estimating again; the report cannot disagree with the footer.
 *
 * @module dsh-pi/terminal/chat/context
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { TokenMeasurement } from '@deepseek-ai/dsh-token-meter'
import { displayInlineText } from '../components/text.ts'
import type { PanelRow } from '../pi.ts'
import type { SessionTokenTotals } from './tokens.ts'
import { cacheHitRate, formatTokens } from './tokens.ts'

/** Everything `/context` reads when it opens. */
export interface ContextReport {
  /** Current surface measurement from `ctx.tokenMeter.measure()`. */
  readonly measurement: TokenMeasurement
  /** The session log, used to name each measured node. */
  readonly events: readonly SessionEvent[]
  /** Route context window, when the adapter advertises one. */
  readonly window?: number
  /** Session usage totals for the cache and session rows. */
  readonly tokens: SessionTokenTotals
  /** Display label of the routed model. */
  readonly model: string
  /** Display label of the routed reasoning effort. */
  readonly effort: string
}

/** How many heaviest messages the detail section lists. */
export const CONTEXT_DETAIL_ROWS = 6

/** Longest preview kept for one heaviest message, in characters. */
export const CONTEXT_PREVIEW_CHARS = 72

/** Role shown for each message-producing event type. */
const ROLE_BY_TYPE: Record<string, string> = {
  'system/message': 'system',
  'developer/message': 'developer',
  'user/message': 'user',
  'assistant/message': 'assistant',
  'tool/result': 'tool',
}

/**
 * Panel title: the occupancy percent, or an explicit unknown.
 * @param report - values gathered at open time.
 * @returns the title rendered above the rows.
 */
export function contextTitle(report: ContextReport): string {
  const percent = occupancyPercent(report)
  return percent === undefined ? '⬢ Context · window unknown' : `⬢ Context · ${String(percent)}% used`
}

/**
 * Build the rows rendered by the `/context` panel.
 * @param report - values gathered at open time.
 * @returns labelled summary fields followed by the heaviest surface messages.
 */
export function contextRows(report: ContextReport): PanelRow[] {
  const nodes = report.measurement.nodes
  const surface = Math.max(0, Math.round(report.measurement.surfaceTokens))
  const used = usedTokens(report)
  const window = reportedWindow(report)
  const percent = occupancyPercent(report)
  const bySeq = new Map<number, SessionEvent>()
  for (const event of report.events) bySeq.set(event.seq, event)
  let system = 0
  for (const node of nodes) {
    if (bySeq.get(node.seq)?.type === 'system/message') system += Math.max(0, node.tokens)
  }
  system = Math.min(system, surface)
  const conversation = Math.max(0, surface - system)
  const fields: { readonly label: string, readonly value: string }[] = [
    { label: 'Window', value: window === undefined ? 'unknown (the route reports no capacity)' : `${formatTokens(window)} tokens` },
    { label: 'Used', value: `${formatTokens(used)}${percent === undefined ? '' : ` (${String(percent)}%)`}` },
    { label: 'Remaining', value: window === undefined ? 'unknown' : `${formatTokens(Math.max(0, window - used))} tokens` },
    { label: 'Surface', value: `${formatTokens(surface)} tokens · ${formatCount(nodes.length, 'message')}` },
    { label: 'Source', value: baselineLabel(report.measurement.baseline) },
    { label: 'System', value: `${formatTokens(system)}${shareOf(system, surface)}` },
    { label: 'Conversation', value: `${formatTokens(conversation)}${shareOf(conversation, surface)}` },
    { label: 'Cache', value: cacheLabel(report.tokens) },
    { label: 'Session', value: `input ${formatTokens(report.tokens.input)} · output ${formatTokens(report.tokens.output)}` },
    { label: 'Model', value: `${report.model} (effort ${report.effort})` },
  ]
  const labelWidth = Math.max(...fields.map(field => field.label.length))
  const rows: PanelRow[] = fields.map(field => ({ text: `${field.label.padEnd(labelWidth)}  ${field.value}` }))
  rows.push({ text: '', selectable: false })
  rows.push({
    text: `Heaviest messages · ${String(Math.min(CONTEXT_DETAIL_ROWS, nodes.length))} of ${String(nodes.length)}`,
    tone: 'accent',
    bold: true,
    selectable: false,
  })
  if (nodes.length === 0) {
    rows.push({ text: 'No messages on the surface yet.', tone: 'dim', selectable: false })
    return rows
  }
  const heaviest = [...nodes].sort((left, right) => right.tokens - left.tokens).slice(0, CONTEXT_DETAIL_ROWS)
  for (const node of heaviest) {
    const event = bySeq.get(node.seq)
    const role = event === undefined ? 'unknown' : ROLE_BY_TYPE[event.type] ?? event.type
    const turn = event === undefined ? undefined : eventTurn(event)
    const preview = event === undefined ? '' : eventPreview(event)
    const meta = [role, turn === undefined ? undefined : `turn ${String(turn)}`, `${formatTokens(Math.max(0, node.tokens))} tokens`]
      .filter((part): part is string => part !== undefined)
      .join(' · ')
    rows.push({ text: `${meta}${preview === '' ? '' : ` · ${preview}`}`, selectable: false })
  }
  return rows
}

/** Whether the route advertised a usable capacity. */
function reportedWindow(report: ContextReport): number | undefined {
  const window = report.window
  if (window === undefined || !Number.isFinite(window) || window <= 0) return undefined
  return window
}

/** Current request-and-response pressure, clamped to a non-negative integer. */
function usedTokens(report: ContextReport): number {
  const used = report.measurement.totalTokens
  return Number.isFinite(used) ? Math.max(0, Math.round(used)) : 0
}

/** Occupancy percent, or `undefined` while the capacity is unknown. */
function occupancyPercent(report: ContextReport): number | undefined {
  const window = reportedWindow(report)
  if (window === undefined) return undefined
  return Math.round(usedTokens(report) / window * 100)
}

/** ` · 25%` for a part of a non-empty whole, otherwise nothing. */
function shareOf(part: number, whole: number): string {
  return whole <= 0 ? '' : ` · ${String(Math.round(part / whole * 100))}%`
}

/** Singular/plural count for one labelled quantity. */
function formatCount(value: number, noun: string): string {
  return `${String(value)} ${noun}${value === 1 ? '' : 's'}`
}

/** Human phrase for the measurement's anchor. */
function baselineLabel(baseline: TokenMeasurement['baseline']): string {
  if (baseline.kind === 'usage') return 'provider usage (reported by the route)'
  if (baseline.kind === 'estimated') return 'heuristic estimate (no provider usage yet)'
  return 'no baseline yet'
}

/** Cache-hit rate plus the disjoint cache buckets. */
function cacheLabel(totals: SessionTokenTotals): string {
  const hit = cacheHitRate(totals)
  const buckets = `${formatTokens(totals.cacheRead)} read · ${formatTokens(totals.cacheWrite)} write`
  return hit === undefined ? `n/a (${buckets})` : `${String(hit)}% hit (${buckets})`
}

/** Read one event's payload without assuming the union shape. */
function eventData(event: SessionEvent): Record<string, unknown> | undefined {
  const data = (event as { readonly data?: unknown }).data
  return typeof data === 'object' && data !== null ? data as Record<string, unknown> : undefined
}

/** Turn index carried by an assistant or tool event. */
function eventTurn(event: SessionEvent): number | undefined {
  const turn = eventData(event)?.['turn']
  return typeof turn === 'number' && Number.isSafeInteger(turn) ? turn : undefined
}

/** First text part of the event's message, collapsed to one inline line. */
function eventPreview(event: SessionEvent): string {
  const data = eventData(event)
  if (data === undefined) return ''
  const message = event.type === 'user/message' ? data : data['message']
  if (typeof message !== 'object' || message === null) return ''
  const content = (message as Record<string, unknown>)['content']
  if (!Array.isArray(content)) return ''
  for (const part of content) {
    if (typeof part !== 'object' || part === null) continue
    const record = part as Record<string, unknown>
    if (record['type'] !== 'text') continue
    const text = record['text']
    if (typeof text !== 'string') continue
    const collapsed = displayInlineText(text.replace(/\s+/gu, ' ').trim())
    if (collapsed === '') continue
    const characters = [...collapsed]
    return characters.length <= CONTEXT_PREVIEW_CHARS
      ? collapsed
      : `${characters.slice(0, CONTEXT_PREVIEW_CHARS - 1).join('')}…`
  }
  return ''
}
