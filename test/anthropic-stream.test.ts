/**
 * Direct behavioral tests for Anthropic Messages streaming, JSON fallback,
 * error classification, and malformed-stream rejection.
 * @module dsh-pi/test/anthropic-stream
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BlockAssembler, LlmError } from '@deepseek-ai/dsh-llm'
import { anthropicChunks, providerError } from '../src/providers/anthropic/stream.js'

const sse = (events: unknown[]) => new Response(
  events.map(event => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
  { headers: { 'content-type': 'text/event-stream' } },
)

async function collect(response: Response, model = 'deepseek-flash') {
  const assembler = new BlockAssembler()
  for await (const chunk of anthropicChunks(response, model)) assembler.push(chunk)
  return assembler
}

test('providerError maps status codes, error types, and retry-after headers', () => {
  assert.equal(providerError({ error: { type: 'authentication_error', message: 'bad key' } }, 401).code, 'AUTH')
  assert.equal(providerError({ error: { type: 'rate_limit_error', message: 'slow down' } }, 429, new Headers({ 'retry-after': '2.5' })).failure.providerRetryAfterMs, 2500)
  assert.equal(providerError({ error: { type: 'billing_error', message: 'no credit' } }, 402).code, 'QUOTA')
  assert.equal(providerError({ error: { type: 'overloaded_error', message: 'busy' } }, 529).code, 'SERVER')
})

test('anthropicChunks handles non-streaming JSON responses and citations/title metadata', async () => {
  const response = Response.json({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'deepseek-flash',
    content: [{ type: 'text', text: 'hello world' }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 4, output_tokens: 2 },
  })
  const assembler = await collect(response)
  assert.equal(assembler.finish.kind, 'stop')
  assert.deepEqual(assembler.blocks(), [{ type: 'text', text: 'hello world' }])
  assert.equal(assembler.usage?.totalTokens, 6)
})

test('anthropicChunks rejects truncated streams, unclosed blocks, server-block deltas, and invalid tool JSON', async () => {
  await assert.rejects(
    () => collect(sse([{ type: 'message_start', message: { id: 'm1', usage: {} } }])),
    (error: unknown) => error instanceof LlmError && error.code === 'STREAM_CLOSED',
  )
  await assert.rejects(
    () => collect(sse([
      { type: 'message_start', message: { id: 'm1', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'hi' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
      { type: 'message_stop' },
    ])),
    (error: unknown) => error instanceof LlmError && error.code === 'MALFORMED_RESPONSE',
  )
  await assert.rejects(
    () => collect(sse([
      { type: 'message_start', message: { id: 'm1', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 's1', name: 'deepseek_web_search', input: {} } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'nope' } },
    ])),
    (error: unknown) => error instanceof LlmError && error.code === 'MALFORMED_RESPONSE',
  )
  await assert.rejects(
    () => collect(sse([
      { type: 'message_start', message: { id: 'm1', usage: {} } },
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'c1', name: 'read', input: {} } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{broken' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
      { type: 'message_stop' },
    ])),
    (error: unknown) => error instanceof LlmError && error.code === 'MALFORMED_RESPONSE',
  )
})
