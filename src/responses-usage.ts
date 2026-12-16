/** DeepSeek Responses accounting at the DSH adapter boundary. */
import type { TokenUsage } from '@deepseek-ai/dsh-llm'

/** Server-side calls travel with the durable assistant usage, separate from local tools. */
export interface ResponsesUsage extends TokenUsage {
  serverToolUse?: { tool_search: number, tool_fetch: number, tool_image_search: number }
}

function details(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function count(value: unknown): number | undefined {
  // DSH's lossless session log rejects negative zero.
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? Math.max(0, value) : undefined
}

/** Responses includes cache hits in input and reasoning in output. Only input is split in DSH. */
export function parseResponsesUsage(raw: Record<string, unknown>): ResponsesUsage {
  const input = count(raw.input_tokens)
  const output = count(raw.output_tokens)
  const total = count(raw.total_tokens)
  const cached = count(details(raw.input_tokens_details)?.cached_tokens)
  const reasoning = count(details(raw.output_tokens_details)?.reasoning_tokens)
  const server = details(raw.server_tool_use)
  const usage: ResponsesUsage = { inputTokens: input ?? 0, outputTokens: output ?? 0 }
  if (cached !== undefined && cached <= usage.inputTokens) {
    usage.inputTokens -= cached
    usage.cacheReadTokens = cached
  }
  if (reasoning !== undefined && reasoning <= usage.outputTokens) usage.reasoningTokens = reasoning
  if (input !== undefined && output !== undefined) {
    const sum = input + output
    if (Number.isSafeInteger(sum) && (total === undefined || total === sum)) usage.totalTokens = sum
  } else if (total !== undefined && total >= usage.inputTokens + usage.outputTokens) {
    usage.totalTokens = total
  }
  if (server !== undefined) {
    usage.serverToolUse = {
      tool_search: count(server.tool_search) ?? 0,
      tool_fetch: count(server.tool_fetch) ?? 0,
      tool_image_search: count(server.tool_image_search) ?? 0,
    }
  }
  return usage
}
