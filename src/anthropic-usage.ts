/** DeepSeek Anthropic Messages accounting at the DSH adapter boundary. */
import type { TokenUsage } from '@deepseek-ai/dsh-llm'

/** Cumulative server-side tool counts travel with the durable assistant usage. */
export interface AnthropicServerToolUse {
  tool_search: number
  tool_fetch: number
  tool_image_search: number
}

export interface AnthropicUsage extends TokenUsage {
  serverToolUse?: AnthropicServerToolUse
}

function details(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? Math.max(0, value) : undefined
}

/**
 * Messages reports uncached input separately from cache reads/writes; DSH keeps
 * the same disjoint buckets. `message_start` may carry initial step counters,
 * while the final `message_delta` carries the complete authoritative usage.
 */
export function parseAnthropicUsage(raw: Record<string, unknown>): AnthropicUsage {
  const input = count(raw.input_tokens)
  const output = count(raw.output_tokens)
  const cached = count(raw.cache_read_input_tokens)
  const created = count(raw.cache_creation_input_tokens)
  const thinking = count(details(raw.output_tokens_details)?.thinking_tokens)
  const server = details(raw.server_tool_use)
  const usage: AnthropicUsage = { inputTokens: input ?? 0, outputTokens: output ?? 0 }
  if (cached !== undefined) usage.cacheReadTokens = cached
  if (created !== undefined) usage.cacheWriteTokens = created
  if (thinking !== undefined && thinking <= usage.outputTokens) usage.reasoningTokens = thinking
  if (input !== undefined && output !== undefined) {
    const sum = input + output + (cached ?? 0) + (created ?? 0)
    if (Number.isSafeInteger(sum)) usage.totalTokens = sum
  }
  if (server !== undefined) {
    usage.serverToolUse = {
      tool_search: count(server.tool_search) ?? count(server.web_search_requests) ?? 0,
      tool_fetch: count(server.tool_fetch) ?? count(server.web_fetch_requests) ?? 0,
      tool_image_search: count(server.tool_image_search) ?? 0,
    }
  }
  return usage
}
