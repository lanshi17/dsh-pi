/**
 * Shared SSE line decoding, immediate tool allowlist, and server-tool usage helpers
 * for Anthropic Messages and OpenAI Responses provider adapters.
 * @module dsh-pi/provider-stream
 */

import {
  errorChain,
  isContextWindowExceededError,
  isQuotaExceededError,
  LlmError,
  type BuiltinLlmFailureCode,
  type LlmFailure,
} from '@deepseek-ai/dsh-llm'
import { isRecord } from './typesafe.js'

/** Upper bound on one buffered SSE line before aborting a runaway stream (16 MiB). */
export const MAX_SSE_LINE_CHARS = 16 * 1024 * 1024

const TIMEOUT_ERROR_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
])

const TRANSPORT_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'ERR_SOCKET_CLOSED',
  'ERR_SOCKET_TIMEOUT',
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT',
  'UND_ERR_CLOSED',
  'UND_ERR_ABORTED',
  'UND_ERR_INFO',
])

/** Parse an HTTP Retry-After header into a positive millisecond delay, when valid. */
export function parseRetryAfterMs(headers?: Headers): number | undefined {
  const retry = headers?.get('retry-after')?.trim()
  if (!retry) return undefined
  const delay = /^\d+(?:\.\d+)?$/u.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()
  return Number.isFinite(delay) && delay > 0 ? Math.round(delay) : undefined
}

/** Classify a provider HTTP error status into the canonical DSH retry taxonomy. */
export function classifyHttpFailure(
  status: number,
  message: string,
  detail = message,
  headers?: Headers,
): LlmFailure {
  let code: BuiltinLlmFailureCode
  if (status === 401 || status === 403) code = 'AUTH'
  else if (isQuotaExceededError(detail) || status === 402) code = 'QUOTA'
  else if (status === 429) code = 'RATE_LIMIT'
  else if (isContextWindowExceededError(detail)) code = 'CONTEXT_WINDOW_EXCEEDED'
  else if (status === 400 || status === 413 || status === 422) code = 'INVALID_REQUEST'
  else if (status === 408 || status === 504) code = 'TIMEOUT'
  else if (status >= 500) code = 'SERVER'
  else code = `HTTP_${status}`
  const providerRetryAfterMs = parseRetryAfterMs(headers)
  return {
    code,
    message,
    status,
    ...providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs },
  }
}

/** Classify an in-band provider error message/code, returning undefined when it carries no queue signal. */
export function classifyFailureDetail(detail: string): BuiltinLlmFailureCode | undefined {
  if (isQuotaExceededError(detail)) return 'QUOTA'
  if (/rate[\s_-]*limit|too[\s_-]+many[\s_-]+requests|\b429\b|限流/iu.test(detail)) return 'RATE_LIMIT'
  if (isContextWindowExceededError(detail)) return 'CONTEXT_WINDOW_EXCEEDED'
  if (/overload(?:ed)?|server[\s_-]+is[\s_-]+busy|system[\s_-]+busy|service[\s_-]+unavailable|temporarily[\s_-]+unavailable|queue(?:d|ing)?|capacity|繁忙|排队|过载/iu.test(detail)) return 'SERVER'
  return undefined
}

/** Classify a thrown provider/fetch/stream error while preserving the full cause chain. */
export function classifyProviderFailure(error: unknown, aborted = false): LlmFailure {
  if (aborted) {
    return {
      code: 'ABORTED',
      message: error instanceof Error ? errorChain(error) : String(error),
    }
  }
  if (error instanceof LlmError) return error.failure
  const baseMessage = errorChain(error)
  const withCode = (code: string): string => (code && !baseMessage.includes(code) ? `${baseMessage} (${code})` : baseMessage)
  let current: unknown = error
  for (let depth = 0; depth < 8 && typeof current === 'object' && current !== null; depth += 1) {
    const record = current as { readonly name?: unknown; readonly code?: unknown; readonly cause?: unknown }
    const name = typeof record.name === 'string' ? record.name : ''
    const code = typeof record.code === 'string' ? record.code : ''
    if (name === 'TimeoutError' || TIMEOUT_ERROR_CODES.has(code)) {
      return { code: 'TIMEOUT', message: withCode(code) }
    }
    if (TRANSPORT_ERROR_CODES.has(code) || code.startsWith('ERR_TLS_') || code.startsWith('UND_ERR_')) {
      return { code: 'TRANSPORT', message: withCode(code) }
    }
    current = record.cause
  }
  if (/\btime(?:d)?\s*out\b|timeout/iu.test(baseMessage)) return { code: 'TIMEOUT', message: baseMessage }
  if (
    /\b(?:fetch failed|connection error|socket disconnected|other side closed|premature close|terminated)\b/iu.test(baseMessage)
    || /\b(?:ECONN[A-Z]+|ENOTFOUND|EAI_AGAIN|EPIPE|TLS connection)\b/u.test(baseMessage)
  ) {
    return { code: 'TRANSPORT', message: baseMessage }
  }
  return { code: 'INVALID_RESPONSE', message: baseMessage }
}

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
  const decoded = response.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))
  const reader = decoded.getReader()
  let pending = ''
  let afterCR = false
  try {
    for (;;) {
      const { value: chunk, done } = await reader.read()
      if (done) break
      const newline = /\r\n?|\n/gu
      let start = afterCR && chunk.startsWith('\n') ? 1 : 0
      newline.lastIndex = start
      for (let match; (match = newline.exec(chunk));) {
        const line = pending + chunk.slice(start, match.index)
        if (line.length > MAX_SSE_LINE_CHARS) {
          throw new LlmError(`${apiLabel} SSE line exceeds ${MAX_SSE_LINE_CHARS} characters`, 'MALFORMED_RESPONSE')
        }
        yield line
        pending = ''
        start = newline.lastIndex
      }
      pending += chunk.slice(start)
      if (pending.length > MAX_SSE_LINE_CHARS) {
        throw new LlmError(`${apiLabel} SSE line exceeds ${MAX_SSE_LINE_CHARS} characters`, 'MALFORMED_RESPONSE')
      }
      afterCR = chunk.endsWith('\r')
    }
    if (pending) yield pending
    if (options.flushEmptyLineAtEof) yield ''
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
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
