/**
 * Running token accounting for the terminal footer. Usage is keyed per
 * turn/step so replayed or re-emitted usage replaces rather than double-counts.
 * @module dsh-pi/terminal/chat/tokens
 */

import { lastAssistantStreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm-retry'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { ResponsesUsage } from '../../shared/providers/responses-usage.ts'
import { messages } from './i18n.ts'

/** Input excludes cache hits and writes. Output includes reasoning. */
export interface UsageCounts {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  webSearch: number
  webFetch: number
  imageSearch: number
}

/** The latest sample in each attempt can be replaced without double-counting. */
export interface SessionTokenTotals extends UsageCounts {
  readonly byStep: Map<string, ResponsesUsage>
}

/**
 * Fold one step's usage into the running totals, replacing any prior usage
 * logged for the same turn/step.
 * @param totals - Running totals mutated in place.
 * @param turn - Turn index of the usage.
 * @param step - Step index of the usage.
 * @param usage - The step's token usage.
 */
export function recordTokenUsage(totals: SessionTokenTotals, turn: number, step: number, usage: ResponsesUsage): void {
  const key = `${turn}:${step}`
  const previous = totals.byStep.get(key)
  totals.byStep.set(key, usage)
  totals.input += usage.inputTokens - (previous?.inputTokens ?? 0)
  totals.output += usage.outputTokens - (previous?.outputTokens ?? 0)
  totals.reasoning += (usage.reasoningTokens ?? 0) - (previous?.reasoningTokens ?? 0)
  totals.cacheRead += (usage.cacheReadTokens ?? 0) - (previous?.cacheReadTokens ?? 0)
  totals.cacheWrite += (usage.cacheWriteTokens ?? 0) - (previous?.cacheWriteTokens ?? 0)
  const tools = usage.serverToolUse
  const prior = previous?.serverToolUse
  totals.webSearch += (tools?.tool_search ?? 0) - (prior?.tool_search ?? 0)
  totals.webFetch += (tools?.tool_fetch ?? 0) - (prior?.tool_fetch ?? 0)
  totals.imageSearch += (tools?.tool_image_search ?? 0) - (prior?.tool_image_search ?? 0)
}

/**
 * Fold a usage-bearing session event into the running totals.
 * @param totals - Running totals mutated in place.
 * @param event - Session event; ignored when it carries no usage.
 */
export function recordEventUsage(totals: SessionTokenTotals, event: SessionEvent): void {
  // DSH bills a retry separately, even when both attempts share a turn and step.
  if (event.type === 'llm/retry-started') {
    totals.byStep.delete(`${event.data.turn}:${event.data.step}`)
    return
  }
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return
  const settled = event.type === 'assistant/message' ? event.data.usage : undefined
  const usage = settled ?? lastAssistantStreamChunk(event.data.stream, 'usage')?.usage
  if (usage !== undefined) recordTokenUsage(totals, event.data.turn, event.data.step, usage)
}

/**
 * Share of billed input (prompt) tokens served from the provider cache, as an
 * integer percent, or `undefined` before any input is billed (avoids 0/0 and a
 * meaningless rate on an empty session).
 * @param totals - Running totals to measure.
 * @returns The cache hit rate percent, or `undefined` when no input is billed.
 */
export function cacheHitRate(totals: UsageCounts): number | undefined {
  const billedInput = totals.input + totals.cacheRead + totals.cacheWrite
  if (billedInput === 0) return undefined
  return Math.round((totals.cacheRead / billedInput) * 100)
}

/**
 * Fold every usage-bearing event in a session into fresh totals.
 * @param session - Session whose events supply usage.
 * @returns The accumulated token totals.
 */
export function sessionTokens(session: Session): SessionTokenTotals {
  const totals: SessionTokenTotals = {
    input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0,
    webSearch: 0, webFetch: 0, imageSearch: 0, byStep: new Map(),
  }
  for (const event of session.snapshotEvents()) {
    recordEventUsage(totals, event)
  }
  return totals
}

/**
 * Format a token count with a compact k/m suffix for the footer.
 * @param value - Token count.
 * @returns The compact display string.
 */
export function formatTokens(value: number): string {
  if (value < 1_000) return String(value)
  if (value < 10_000) return `${(value / 1_000).toFixed(1)}k`
  if (value < 1_000_000) return `${Math.round(value / 1_000)}k`
  return `${(value / 1_000_000).toFixed(1)}m`
}

/**
 * Format a token count with the compact uppercase suffix used in one-line
 * compaction notices (`284K`, `9.5K`, `1.2M`).
 * @param value - Token count.
 * @returns The compact display string with no trailing `.0`.
 */
export function formatCompactTokens(value: number): string {
  const n = Math.max(0, Math.round(value))
  if (n < 1_000) return String(n)
  if (n < 10_000) return `${trimOneDecimal(n / 1_000)}K`
  if (n < 1_000_000) return `${Math.round(n / 1_000)}K`
  if (n < 10_000_000) return `${trimOneDecimal(n / 1_000_000)}M`
  if (n < 1_000_000_000) return `${Math.round(n / 1_000_000)}M`
  if (n < 10_000_000_000) return `${trimOneDecimal(n / 1_000_000_000)}B`
  return `${Math.round(n / 1_000_000_000)}B`
}

function trimOneDecimal(value: number): string {
  const text = value.toFixed(1)
  return text.endsWith('.0') ? text.slice(0, -2) : text
}

/**
 * Format before → after compaction sizes as a direct arrow phrase.
 * @param before - Token count before compaction.
 * @param after - Token count after compaction.
 * @returns For example `284K → 224K tokens`.
 */
export function formatTokenArrow(before: number, after: number): string {
  return `${formatCompactTokens(before)} → ${formatCompactTokens(after)} tokens`
}

/** Shared by the session summary and both stats panels. */
export function usageLines(totals: UsageCounts): string[] {
  const t = messages().usage
  const hit = cacheHitRate(totals)
  return [
    t.tokens(formatTokens(totals.input), formatTokens(totals.output), formatTokens(totals.reasoning)),
    t.cache(formatTokens(totals.cacheRead), formatTokens(totals.cacheWrite), hit),
    t.server(totals.webSearch, totals.webFetch, totals.imageSearch),
  ]
}
