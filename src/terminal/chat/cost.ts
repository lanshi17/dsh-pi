/**
 * `/cost`: estimate this session's model spend from the durable usage chunks
 * and a user-supplied price table.
 *
 * DSH records provider usage per assistant chunk but ships no pricing source,
 * so dsh-pi keeps the money side explicit: `~/.dsh-pi/pricing.json` maps
 * `provider/model` to USD per million tokens. The command sums the logged
 * buckets and applies that table; without an entry it says which key is
 * missing instead of guessing.
 *
 * @module dsh-pi/terminal/chat/cost
 */

import { readFileSync } from 'node:fs'

/** Summed token buckets (the terminal's `SessionTokenTotals` satisfies this shape). */
export interface TokenTotals {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** USD per million tokens for one route. */
export interface PriceEntry {
  readonly input: number
  readonly output: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
}

/** Non-negative finite number, else 0. */
function amount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/**
 * Read the price table, ignoring malformed entries.
 * @param file - `~/.dsh-pi/pricing.json`.
 * @returns `provider/model` to entry; empty when the file is missing or invalid.
 */
export function readPricing(file: string): Record<string, PriceEntry> {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const table: Record<string, PriceEntry> = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    const record = value as Record<string, unknown>
    if (typeof record['input'] !== 'number' || typeof record['output'] !== 'number') continue
    table[key] = {
      input: record['input'],
      output: record['output'],
      ...typeof record['cacheRead'] === 'number' ? { cacheRead: record['cacheRead'] } : {},
      ...typeof record['cacheWrite'] === 'number' ? { cacheWrite: record['cacheWrite'] } : {},
    }
  }
  return table
}

/**
 * Estimated USD for one session under one route's prices.
 * @param totals - summed buckets.
 * @param price - USD per million tokens.
 * @returns the estimate in USD.
 */
export function estimateCost(totals: TokenTotals, price: PriceEntry): number {
  return (
    totals.input * price.input
    + totals.output * price.output
    + totals.cacheRead * (price.cacheRead ?? 0)
    + totals.cacheWrite * (price.cacheWrite ?? 0)
  ) / 1_000_000
}

/**
 * Render a USD amount at a readable precision.
 * @param value - USD amount.
 * @returns `$1.23` or `$0.0123`.
 */
export function formatUsd(value: number): string {
  return value >= 1 ? `$${value.toFixed(2)}` : `$${value.toFixed(4)}`
}

/**
 * Format one token count with thousands separators.
 * @param value - token count.
 * @returns the grouped digits.
 */
export function formatTokens(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

/**
 * Build the `/cost` report.
 * @param totals - summed buckets.
 * @param price - route prices, or undefined when the table has no entry.
 * @param route - `provider/model`.
 * @param pricingFile - the table path, named in the estimate line.
 * @returns report lines; the first line is the headline.
 */
export function costReport(
  totals: TokenTotals,
  price: PriceEntry | undefined,
  route: string,
  pricingFile: string,
): string[] {
  if (price === undefined) {
    return [
      `No price for ${route} in ${pricingFile}.`,
      'Add an entry like {"input": 0.5, "output": 2, "cacheRead": 0.05} (USD per million tokens).',
      `Recorded tokens: input ${formatTokens(totals.input)} · output ${formatTokens(totals.output)} · cache read ${formatTokens(totals.cacheRead)} · cache write ${formatTokens(totals.cacheWrite)}.`,
    ]
  }
  const lines = [
    `${formatUsd(estimateCost(totals, price))} estimated · ${route}`,
    `input ${formatTokens(totals.input)} × ${formatUsd(price.input)}/M`,
    `output ${formatTokens(totals.output)} × ${formatUsd(price.output)}/M`,
  ]
  if (price.cacheRead !== undefined) lines.push(`cache read ${formatTokens(totals.cacheRead)} × ${formatUsd(price.cacheRead)}/M`)
  if (price.cacheWrite !== undefined) lines.push(`cache write ${formatTokens(totals.cacheWrite)} × ${formatUsd(price.cacheWrite)}/M`)
  lines.push(`prices from ${pricingFile}`)
  return lines
}

/**
 * Per-turn cost lines from the terminal's step-keyed totals.
 * @param byStep - `turn:step` to usage map.
 * @param price - route prices.
 * @returns one line per turn, oldest first.
 */
export function costBreakdown(
  byStep: ReadonlyMap<string, { readonly inputTokens: number, readonly outputTokens: number, readonly cacheReadTokens?: number, readonly cacheWriteTokens?: number }>,
  price: PriceEntry,
): string[] {
  const turns = new Map<number, TokenTotals>()
  for (const [key, usage] of byStep) {
    const turn = Number(key.split(':')[0])
    if (!Number.isSafeInteger(turn)) continue
    const totals = turns.get(turn) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    totals.input += usage.inputTokens
    totals.output += usage.outputTokens
    totals.cacheRead += usage.cacheReadTokens ?? 0
    totals.cacheWrite += usage.cacheWriteTokens ?? 0
    turns.set(turn, totals)
  }
  return [...turns.entries()]
    .sort(([left], [right]) => left - right)
    .map(([turn, totals]) => `turn ${String(turn)}: ${formatUsd(estimateCost(totals, price))} · in ${formatTokens(totals.input)} out ${formatTokens(totals.output)}`)
}
