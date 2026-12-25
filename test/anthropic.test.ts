import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { BlockAssembler, createToolResultMessage, createUserMessage, ReasoningEffortId, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { resolveConfig } from '../src/shared/config/config.js'
import type { Config } from '../src/shared/config/config.js'
import { registerAnthropic } from '../src/providers/anthropic/client.js'
import { parseAnthropicUsage } from '../src/providers/anthropic/usage.js'
import { createFakeContext } from './helpers.js'
import { providerSettingsValue } from '../src/terminal/chat/providers/provider-add.js'
import { mergeProviderDirectory, PROVIDER_PRESETS } from '../src/terminal/core/provider-presets.js'

const base = 'https://api.deepseek.com/anthropic'
const flash = 'deepseek-flash'
const pro = 'deepseek-v4-pro'
const user = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'work' }] })
const sse = (events: unknown[]) => events.map(event => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
const textEvents = [
  { type: 'message_start', message: { id: 'm1', type: 'message', role: 'assistant', model: flash, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, output_tokens: 1, cache_read_input_tokens: 30, cache_creation_input_tokens: 0 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { input_tokens: 12, output_tokens: 5, cache_read_input_tokens: 30, cache_creation_input_tokens: 0 } },
  { type: 'message_stop' },
]
const tool = (name: string) => ({ name, description: name, parameters: { type: 'object' } })

type Body = { model: string, messages: Record<string, unknown>[], system?: string, tools?: Record<string, unknown>[], thinking?: Record<string, unknown>, output_config?: Record<string, unknown>, safety_check?: Record<string, unknown>, title?: Record<string, unknown> }
type Hook = (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>

function fixture(t: TestContext, config: Config = {}) {
  const profile = { api: 'anthropic-messages', baseURL: base, apiKeyEnv: 'MY_KEY' }
  const fake = createFakeContext({
    settings: { describe: () => [{ ns: 'llm-pi-ai', value: { providers: { existing: profile } } }] },
    credentials: { resolve: async (name: string) => name === 'MY_KEY' ? { value: 'fixture' } : undefined },
    attachments: { async *readFileStream() { yield Buffer.from('%PDF-1.4') } },
  })
  registerAnthropic(fake.ctx, resolveConfig(config))
  const hook = [...fake.listeners.get('llm/stream')!][0] as Hook
  const requests: Body[] = []
  const uploaded: Request[] = []
  const replies: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const request = new Request(url, init)
    assert.equal(request.headers.get('x-api-key'), 'fixture')
    assert.ok(request.headers.has('user-agent'))
    if (url === `${base}/v1/files`) {
      uploaded.push(request)
      return Response.json({ id: 'file-api-1', type: 'file', size_bytes: 10, created_at: '2026-01-01T00:00:00+00:00', filename: 'report.pdf', mime_type: 'application/pdf' })
    }
    assert.equal(url, `${base}/v1/messages`)
    requests.push(await request.json() as Body)
    const reply = replies.shift() ?? sse(textEvents)
    return new Response(reply, { headers: { 'content-type': 'text/event-stream' } })
  })
  const options: GenerateOptions = { provider: 'existing', model: flash, messages: [user], tools: ['read', 'web_search', 'web_fetch'].map(tool) }
  async function run(expectedUsage = false) {
    const assembler = new BlockAssembler()
    for await (const chunk of hook(options, async function* () { yield { type: 'finish', reason: { kind: 'stop' } } })) assembler.push(chunk)
    const answer = { assembler, usage: expectedUsage ? assembler.usage : undefined }
    return answer
  }
  return { options, requests, uploaded, replies, run }
}

test('DeepSeek Anthropic preset writes the packaged endpoint and both models', () => {
  const choices = mergeProviderDirectory(PROVIDER_PRESETS, [])
  const preset = choices.find(row => row.id === 'deepseek-anthropic')
  assert.ok(preset !== undefined)
  const saved = providerSettingsValue({
    name: preset.id, api: preset.api, apiKeyEnv: preset.apiKeyEnv, baseURL: preset.baseUrl,
    model: preset.defaultModel!, presetModels: true,
  })
  assert.equal(saved.api, 'anthropic-messages')
  assert.equal(saved.baseURL, base)
  assert.deepEqual((saved.models as { id: string }[]).map(row => row.id), [pro, flash])
})

test('Anthropic Messages hook maps effort, headers, tools, usage and finish', async t => {
  const { requests, options, run } = fixture(t, { anthropicSafetyCheck: 'high', anthropicTitle: true, anthropicWebSearch: 'external' })
  options.reasoningEffort = ReasoningEffortId('high')
  const answer = await run(true)
  assert.equal(answer.assembler.finish.kind, 'stop')
  assert.deepEqual(answer.assembler.blocks(), [{ type: 'text', text: 'ok' }])
  assert.equal(answer.usage?.inputTokens, 12)
  assert.equal(answer.usage?.outputTokens, 5)
  assert.equal(answer.usage?.cacheReadTokens, 30)
  assert.equal(answer.usage?.cacheWriteTokens, 0)
  assert.equal(answer.usage?.totalTokens, 47)
  const body = requests[0]!
  assert.equal(body.model, flash)
  assert.deepEqual(body.thinking, { type: 'enabled' })
  assert.deepEqual(body.output_config, { effort: 'high' })
  assert.deepEqual(body.safety_check, { level: 'high' })
  assert.deepEqual(body.title, { enabled: true })
  assert.ok(!body.tools?.some(item => item.type === 'deepseek_web_search'))
  assert.ok(body.tools?.some(item => item.name === 'web_search' && item.type === undefined))
  assert.deepEqual(body.messages, [{ role: 'user', content: [{ type: 'text', text: 'work' }] }])
})

test('flash native web uses DeepSeek server tools and replay carries thinking and calls', async t => {
  const { requests, options, replies, run } = fixture(t, { anthropicWebSearch: 'native' })
  const toolTurn = sse([
    { type: 'message_start', message: { id: 'm1', usage: { input_tokens: 5, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: 'plan' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '!' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'server_tool_use', id: 'srv', name: 'deepseek_web_search', input: { action: 'search', queries: ['q'] }, caller: { type: 'direct' }, kind: 'search' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: { type: 'web_search_tool_result', tool_use_id: 'srv', content: [], kind: 'search' } },
    { type: 'content_block_stop', index: 2 },
    { type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 'call1', name: 'read', input: {} } },
    { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: '{"path":"a"}' } },
    { type: 'content_block_stop', index: 3 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { input_tokens: 5, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 1, tool_search: 1 } } },
    { type: 'message_stop' },
  ])
  replies.push(toolTurn)
  const first = await run()
  assert.equal(first.assembler.finish.kind, 'tool-calls')
  assert.deepEqual(first.assembler.blocks(), [
    { type: 'reasoning', text: 'plan!' },
    { type: 'tool-call', id: 'call1', name: 'read', arguments: '{"path":"a"}' },
  ])
  const body = requests[0]!
  const types = (body.tools ?? []).map(item => item.type ?? item.name)
  assert.ok(types.includes('deepseek_web_search'))
  assert.ok(types.includes('deepseek_read_url'))
  assert.ok(!body.tools?.some(item => item.name === 'web_search'))
  const assistant = first.assembler.message({
    provider: options.provider, model: flash,
    ...first.assembler.replayState === undefined ? {} : { replayState: first.assembler.replayState },
  })
  const result = createToolResultMessage({ callId: ToolCallId('call1'), content: [{ type: 'text', text: 'done' }], isError: false })
  options.messages = [user, assistant, result, createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'continue' }] })]
  await run()
  const replay = requests[1]!.messages[1]!
  assert.deepEqual(replay.content, [
    { type: 'thinking', thinking: 'plan!', signature: 'sig' },
    { type: 'server_tool_use', id: 'srv', name: 'deepseek_web_search', input: { action: 'search', queries: ['q'] }, caller: { type: 'direct' }, kind: 'search' },
    { type: 'web_search_tool_result', tool_use_id: 'srv', content: [], kind: 'search' },
    { type: 'tool_use', id: 'call1', name: 'read', input: { path: 'a' } },
  ])
})

test('Anthropic usage keeps uncached input separate and maps server tool counts', () => {
  assert.deepEqual(parseAnthropicUsage({
    input_tokens: 8, cache_read_input_tokens: 3, cache_creation_input_tokens: 0, output_tokens: 4,
    output_tokens_details: { thinking_tokens: 2 },
    server_tool_use: { web_search_requests: 2, web_fetch_requests: 1, tool_search: 1, tool_fetch: 1, tool_image_search: 0 },
  }), {
    inputTokens: 8, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 0, reasoningTokens: 2,
    totalTokens: 15, serverToolUse: { tool_search: 1, tool_fetch: 1, tool_image_search: 0 },
  })
})

test('Anthropic refusal reports used tokens before failing and document upload adds file beta', async t => {
  const { requests, uploaded, options, replies, run } = fixture(t)
  replies.push(sse([
    { type: 'message_start', message: { id: 'm1', usage: { input_tokens: 2, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'refusal', stop_sequence: null, stop_details: { type: 'refusal', explanation: 'blocked' } }, usage: { input_tokens: 2, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
    { type: 'message_stop' },
  ]))
  options.messages = [createUserMessage({ source: { kind: 'user' }, content: [
    { type: 'file', attachment: { name: 'report.pdf', bytes: 8, attachmentId: AttachmentId('sha256:' + '1'.repeat(64)) } },
    { type: 'text', text: 'summarize' },
  ] })]
  const failed = await run(true)
  assert.equal(failed.assembler.finish.kind, 'error')
  assert.equal(failed.assembler.finish.kind === 'error' ? failed.assembler.finish.failure.code : '', 'CONTENT_REFUSED')
  assert.equal(failed.usage?.inputTokens, 2)
  assert.equal(uploaded.length, 1)
  assert.equal(uploaded[0]!.headers.get('anthropic-beta'), 'files-api-2025-04-14')
  const request = requests[0]!
  assert.deepEqual(request.messages[0]!.content, [
    { type: 'document', source: { type: 'file', file_id: 'file-api-1' } },
    { type: 'text', text: 'summarize' },
  ])
})
