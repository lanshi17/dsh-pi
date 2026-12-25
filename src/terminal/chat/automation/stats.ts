/**
 * `/stats`: whole-session counts and wall time from the durable log.
 *
 * oh-my-pi's `/stats` launches a web dashboard; dsh-pi keeps the summary in a
 * panel: turns, steps, messages, tool calls, elapsed wall time and the token
 * buckets the footer already tracks. The numbers come from the log, so a
 * replay or a resumed session reports the same values.
 *
 * @module dsh-pi/terminal/chat/stats
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { PanelRow } from '../../components/panels.ts'
import { cacheHitRate, usageLines, type SessionTokenTotals, type UsageCounts } from '../../core/tokens.ts'

/** Aggregated session facts. */
export interface SessionStats extends Readonly<UsageCounts> {
  readonly turns: number
  readonly steps: number
  readonly userMessages: number
  readonly assistantMessages: number
  readonly toolCalls: number
  readonly durationMs: number
  readonly cacheHitRate?: number
}

/**
 * Compute the session summary.
 * @param events - durable session events in log order.
 * @param tokens - running token totals (same source as the footer).
 * @returns counts, duration and token buckets.
 */
export function computeStats(events: readonly SessionEvent[], tokens: SessionTokenTotals): SessionStats {
  const steps = new Set<string>()
  let turns = 0
  let userMessages = 0
  let assistantMessages = 0
  let toolCalls = 0
  let first = Number.POSITIVE_INFINITY
  let last = 0
  for (const event of events) {
    first = Math.min(first, event.time)
    last = Math.max(last, event.time)
    switch (event.type as string) {
      case 'turn/start':
        turns += 1
        break
      case 'user/message':
        userMessages += 1
        break
      case 'assistant/message': {
        assistantMessages += 1
        const data = (event as { readonly data?: { readonly turn?: unknown, readonly step?: unknown } }).data
        if (typeof data?.turn === 'number' && typeof data.step === 'number') steps.add(`${String(data.turn)}:${String(data.step)}`)
        break
      }
      case 'tool/result':
        toolCalls += 1
        break
      default:
        break
    }
  }
  return {
    turns,
    steps: steps.size,
    userMessages,
    assistantMessages,
    toolCalls,
    durationMs: Number.isFinite(first) && last > first ? last - first : 0,
    input: tokens.input,
    output: tokens.output,
    reasoning: tokens.reasoning,
    cacheRead: tokens.cacheRead,
    cacheWrite: tokens.cacheWrite,
    cacheHitRate: cacheHitRate(tokens),
    webSearch: tokens.webSearch,
    webFetch: tokens.webFetch,
    imageSearch: tokens.imageSearch,
  }
}

/** Format a wall time as `1m 02s` or `12s`. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return minutes === 0 ? `${String(seconds)}s` : `${String(minutes)}m ${String(seconds).padStart(2, '0')}s`
}

/**
 * Build the `/stats` rows.
 * @param stats - computed summary.
 * @returns one row per fact.
 */
export function statsRows(stats: SessionStats): PanelRow[] {
  return [
    { text: `turns       ${String(stats.turns)}`, selectable: false },
    { text: `steps       ${String(stats.steps)}`, selectable: false },
    { text: `messages    ${String(stats.userMessages)} user · ${String(stats.assistantMessages)} assistant`, selectable: false },
    { text: `tools       ${String(stats.toolCalls)} calls`, selectable: false },
    { text: `elapsed     ${formatDuration(stats.durationMs)}`, selectable: false },
    ...usageLines(stats).map(text => ({ text, selectable: false })),
  ]
}
