/**
 * Shared SSE line decoding, immediate tool allowlist, and server-tool usage helpers
 * for Anthropic Messages and OpenAI Responses provider adapters.
 * @module dsh-pi/provider-stream
 */

import { isRecord } from './typesafe.js'

/** Common file/web workflow tools kept directly callable without deferred discovery. */
export const IMMEDIATE_TOOLS: readonly string[] = [
  'read', 'read_image', 'edit', 'write', 'bash', 'run_code', 'apply_patch', 'web_search', 'web_fetch',
]

/** Cumulative server-side tool counts attached to durable assistant usage. */
export interface ServerToolUseCounts {
  tool_search: number
  tool_fetch: number
  tool_image_search: number
}

/** Stream UTF-8 SSE lines across chunk boundaries, handling CR/LF splits cleanly. */
export async function* sseLines(
  response: Response,
  apiLabel: string,
  options: { readonly flushEmptyLineAtEof?: boolean } = {},
): AsyncGenerator<string> {
  if (!response.body) throw new Error(`Missing ${apiLabel} response body`)
  let pending = ''
  let afterCR = false
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))) {
    const newline = /\r\n?|\n/gu
    let start = afterCR && chunk.startsWith('\n') ? 1 : 0
    newline.lastIndex = start
    for (let match; (match = newline.exec(chunk));) {
      yield pending + chunk.slice(start, match.index)
      pending = ''
      start = newline.lastIndex
    }
    pending += chunk.slice(start)
    afterCR = chunk.endsWith('\r')
  }
  if (pending) yield pending
  if (options.flushEmptyLineAtEof) yield ''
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
