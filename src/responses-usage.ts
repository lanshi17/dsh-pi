/** DeepSeek Responses accounting at the DSH adapter boundary. */
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import { parseServerToolUse, usageCount, usageSection, type ServerToolUseCounts } from './provider-stream.js'

/** Server-side calls travel with the durable assistant usage, separate from local tools. */
export interface ResponsesUsage extends TokenUsage {
  serverToolUse?: ServerToolUseCounts
}

/** Responses includes cache hits in input and reasoning in output. Only input is split in DSH. */
export function parseResponsesUsage(raw: Record<string, unknown>): ResponsesUsage {
  const input = usageCount(raw.input_tokens)
  const output = usageCount(raw.output_tokens)
  const total = usageCount(raw.total_tokens)
  const cached = usageCount(usageSection(raw.input_tokens_details)?.cached_tokens)
  const reasoning = usageCount(usageSection(raw.output_tokens_details)?.reasoning_tokens)
  const server = usageSection(raw.server_tool_use)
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
    usage.serverToolUse = parseServerToolUse(server)
  }
  return usage
}
