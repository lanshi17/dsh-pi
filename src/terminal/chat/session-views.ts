/**
 * Read-only session views the terminal renders itself: the token summary
 * (`/tokens`), the event trace (`/trace`), the recap and AGENTS.md workflow
 * prompts, and the welcome tips (`/tips`). Pure helpers so the command
 * handlers stay one call each and the formatting is testable.
 * @module dsh-pi/terminal/chat/session-views
 */

import type { JobView } from '@deepseek-ai/dsh-jobs'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { PanelRow } from '../pi.ts'
import { cacheHitRate, formatTokens, type SessionTokenTotals } from './tokens.ts'

/** One event-shaped row of the trace panel. */
export interface TraceEntry {
  readonly seq: number
  readonly type: string
  readonly at: number
}

/** Context occupancy the summary reports; either side may be unknown. */
export interface TokenContext {
  readonly used?: number
  readonly window?: number
}

/**
 * Take the newest `limit` events as trace entries, oldest first.
 * @param events - session log, ascending by seq.
 * @param limit - maximum rows to keep from the tail.
 * @returns the tail of the log in display order.
 */
export function traceEntries(events: readonly SessionEvent[], limit = 200): TraceEntry[] {
  const start = Math.max(0, events.length - limit)
  return events.slice(start).map(event => ({ seq: event.seq, type: event.type, at: event.time }))
}

/** Local wall-clock label for one epoch millisecond value. */
export function clockLabel(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/**
 * Render trace entries as panel rows: seq, clock time and event type.
 * @param entries - entries in display order.
 * @returns selectable-free panel rows.
 */
export function traceRows(entries: readonly TraceEntry[]): PanelRow[] {
  return entries.map(entry => ({
    text: `${String(entry.seq).padStart(5)}  ${clockLabel(entry.at)}  ${entry.type}`,
    selectable: false,
  }))
}

/**
 * Render rewindable turns as an interactive timeline panel.
 * @param choices - user turns from {@link import('./session-family.ts').turnChoices}.
 * @param clock - time formatter.
 * @returns one selectable row per turn.
 */
export function timelineRows(
  choices: readonly { readonly turn: number; readonly at: number; readonly snippet: string }[],
  clock: (at: number) => string,
): PanelRow[] {
  return choices.map(choice => ({
    text: `turn ${choice.turn} · ${clock(choice.at)} · ${choice.snippet}`,
    selectable: true,
  }))
}

/** Panel tone for one job lifecycle state. */
const JOB_TONES: Record<string, PanelRow['tone']> = {
  running: 'accent',
  stopping: 'warning',
  completed: 'success',
  killed: 'warning',
  failed: 'error',
}

/**
 * Render background jobs as panel rows for `/jobs`.
 * @param jobs - registry projections for this session.
 * @param clock - start-time formatter.
 * @returns one row per job, in registration order.
 */
export function jobRows(jobs: readonly JobView[], clock: (at: number) => string): PanelRow[] {
  return jobs.map(job => ({
    text: `${job.status.padEnd(9)} ${job.label} · ${job.kind} · ${clock(job.startedAt)}`
      + `${job.progress === undefined ? '' : ` · ${job.progress}`}`
      + `${job.detail === undefined ? '' : ` · ${job.detail}`}`,
    tone: JOB_TONES[job.status] ?? 'dim',
    selectable: false,
  }))
}

/**
 * Compact token and context summary for `/tokens`.
 * @param totals - session token totals.
 * @param context - context occupancy, when the route resolves a window.
 * @returns the summary lines joined with newlines.
 */
export function tokenSummary(totals: SessionTokenTotals, context: TokenContext = {}): string {
  const hit = cacheHitRate(totals)
  const used = context.used === undefined ? 'unknown' : formatTokens(context.used)
  const occupancy = context.window === undefined || context.used === undefined
    ? `${used} (window unknown)`
    : `${used} / ${formatTokens(context.window)} (${Math.round(context.used / context.window * 100)}%)`
  return [
    `Tokens   input ${formatTokens(totals.input)} · output ${formatTokens(totals.output)}`,
    `Cache    read ${formatTokens(totals.cacheRead)} · write ${formatTokens(totals.cacheWrite)}${hit === undefined ? '' : ` · hit ${hit}%`}`,
    `Context  ${occupancy}`,
  ].join('\n')
}

/** Prompt for `/recap`: a summary turn over the conversation so far. */
export const RECAP_PROMPT = [
  'Recap this session so far.',
  '',
  'Cover, in this order: what we set out to do; decisions made and why; files changed and the checks already run with their results; open threads, risks, and the next concrete step.',
  'Read the transcript; verify every path you name. Do not edit files or run new commands.',
  'Keep it under 20 lines and end with the next step as one imperative sentence.',
].join('\n')

/** Prompt for `/init`: write the workspace's AGENTS.md. */
export const INIT_PROMPT = [
  'Create or update `AGENTS.md` at the workspace root.',
  '',
  'Read the repository first: `package.json` (or the equivalent manifest), the directory layout, existing docs, and the test/build scripts. Then write: project purpose, how to build and test (verify each command by reading the manifest, not by guessing), conventions an agent must follow, and known pitfalls.',
  'If `AGENTS.md` already exists, merge into it instead of overwriting. Keep it under 80 lines, do not paste large file listings, and do not touch other files.',
  'Finish by printing the path and a five-line summary.',
].join('\n')

/**
 * Render welcome tips as transcript lines for `/tips`.
 * @param tips - the rotating welcome tips.
 * @returns one bullet line per tip.
 */
export function tipLines(tips: readonly string[]): string[] {
  return tips.map(tip => `- ${tip}`)
}
