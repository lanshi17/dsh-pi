import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseResponsesUsage } from '../src/shared/providers/responses-usage.ts'

test('Responses splits cached input and keeps reasoning inside output', () => {
  const usage = parseResponsesUsage({
    input_tokens: 1_200, input_tokens_details: { cached_tokens: 900 },
    output_tokens: 150, output_tokens_details: { reasoning_tokens: 100 }, total_tokens: 1_350,
    server_tool_use: { tool_search: 4, tool_fetch: 3, tool_image_search: 2 },
  })
  assert.deepEqual(usage, {
    inputTokens: 300, cacheReadTokens: 900, outputTokens: 150, reasoningTokens: 100, totalTokens: 1_350,
    serverToolUse: { tool_search: 4, tool_fetch: 3, tool_image_search: 2 },
  })
})

test('fully cached prompts, partial server counts and absent details remain distinct', () => {
  assert.deepEqual(parseResponsesUsage({ input_tokens: 5, input_tokens_details: { cached_tokens: 5 }, output_tokens: 2, server_tool_use: { tool_fetch: 3 } }), {
    inputTokens: 0, cacheReadTokens: 5, outputTokens: 2, totalTokens: 7,
    serverToolUse: { tool_search: 0, tool_fetch: 3, tool_image_search: 0 },
  })
  assert.deepEqual(parseResponsesUsage({ input_tokens: 5, output_tokens: 0 }), { inputTokens: 5, outputTokens: 0, totalTokens: 5 })
  assert.deepEqual(parseResponsesUsage({ input_tokens: 5 }), { inputTokens: 5, outputTokens: 0 })
})

test('invalid details cannot create negative token buckets or inflate an inconsistent total', () => {
  assert.deepEqual(parseResponsesUsage({
    input_tokens: 5, input_tokens_details: { cached_tokens: 8 }, output_tokens: 2,
    output_tokens_details: { reasoning_tokens: 3 }, total_tokens: 10,
    server_tool_use: { tool_search: -1, tool_fetch: 0.5, tool_image_search: '3' },
  }), {
    inputTokens: 5, outputTokens: 2, serverToolUse: { tool_search: 0, tool_fetch: 0, tool_image_search: 0 },
  })
})
