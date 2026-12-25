/**
 * Provider wire-usage parsing helpers shared across adapters and terminal
 * accounting. Pure functions; no provider transport state.
 *
 * @module dsh-pi/shared/providers/usage
 */

import { isRecord } from '../contracts/guards.js'

/** Cumulative server-side tool counts attached to durable assistant usage. */
export interface ServerToolUseCounts {
  tool_search: number
  tool_fetch: number
  tool_image_search: number
}

/** Parse a non-negative integer usage counter (normalizing -0 to +0 for lossless logs). */
export function usageCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? Math.max(0, value) : undefined
}

/** Extract a plain-object sub-section from a wire usage payload. */
export function usageSection(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
}

/** Parse server_tool_use counters with optional Anthropic web_* alias fallback. */
export function parseServerToolUse(
  server: Record<string, unknown>,
  options: { readonly includeWebAliases?: boolean } = {},
): ServerToolUseCounts {
  return {
    tool_search: usageCount(server.tool_search) ?? (options.includeWebAliases ? usageCount(server.web_search_requests) : undefined) ?? 0,
    tool_fetch: usageCount(server.tool_fetch) ?? (options.includeWebAliases ? usageCount(server.web_fetch_requests) : undefined) ?? 0,
    tool_image_search: usageCount(server.tool_image_search) ?? 0,
  }
}
