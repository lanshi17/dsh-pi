/** DeepSeek Anthropic Messages accounting at the DSH adapter boundary. */
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import { parseServerToolUse, usageCount, usageSection, type ServerToolUseCounts } from '../../shared/providers/usage.js'

/** Cumulative server-side tool counts travel with the durable assistant usage. */
export type AnthropicServerToolUse = ServerToolUseCounts

export interface AnthropicUsage extends TokenUsage {
  serverToolUse?: AnthropicServerToolUse
}

/**
 * Messages reports uncached input separately from cache reads/writes; DSH keeps
 * the same disjoint buckets. `message_start` may carry initial step counters,
 * while the final `message_delta` carries the complete authoritative usage.
 */
export function parseAnthropicUsage(raw: Record<string, unknown>): AnthropicUsage {
  const input = usageCount(raw.input_tokens)
  const output = usageCount(raw.output_tokens)
  const cached = usageCount(raw.cache_read_input_tokens)
  const created = usageCount(raw.cache_creation_input_tokens)
  const thinking = usageCount(usageSection(raw.output_tokens_details)?.thinking_tokens)
  const server = usageSection(raw.server_tool_use)
  const usage: AnthropicUsage = { inputTokens: input ?? 0, outputTokens: output ?? 0 }
  if (cached !== undefined) usage.cacheReadTokens = cached
  if (created !== undefined) usage.cacheWriteTokens = created
  if (thinking !== undefined && thinking <= usage.outputTokens) usage.reasoningTokens = thinking
  if (input !== undefined && output !== undefined) {
    const sum = input + output + (cached ?? 0) + (created ?? 0)
    if (Number.isSafeInteger(sum)) usage.totalTokens = sum
  }
  if (server !== undefined) {
    usage.serverToolUse = parseServerToolUse(server, { includeWebAliases: true })
  }
  return usage
}
