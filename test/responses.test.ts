import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { BlockAssembler, createToolResultMessage, createUserMessage, ReasoningEffortId, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { resolveConfig } from '../src/shared/config/config.js'
import type { Config } from '../src/shared/config/config.js'
import { registerResponses } from '../src/providers/responses/client.js'
import { createFakeContext } from './helpers.js'
import { sessionTokens, recordEventUsage, usageLines } from '../src/terminal/core/tokens.js'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { providerSettingsValue } from '../src/terminal/chat/providers/provider-add.js'
import { mergeProviderDirectory, PROVIDER_PRESETS } from '../src/terminal/core/provider-presets.js'

const baseURL = 'https://api.deepseek.com'
const flash = 'deepseek-flash'
const pro = 'deepseek-v4-pro'
const user = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'work' }] })
const message = { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'answer' }] }
const tool = (name: string) => ({ name, description: name, parameters: { type: 'object' } })
const usage = { input_tokens: 8, input_tokens_details: { cached_tokens: 3 }, output_tokens: 4, output_tokens_details: { reasoning_tokens: 2 } }

type Body = { model: string, input: Record<string, unknown>[], tools?: Record<string, unknown>[], reasoning?: { effort: string } }
type Hook = (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>

function fixture(t: TestContext, config: Config = {}) {
  const profile = { api: 'openai-responses', baseURL, apiKeyEnv: 'MY_KEY' }
  const fake = createFakeContext({
    settings: { describe: () => [{ ns: 'llm-pi-ai', value: { providers: { existing: profile } } }] },
    credentials: { resolve: async (name: string) => name === 'MY_KEY' ? { value: 'fixture' } : undefined },
    attachments: { async *readFileStream() { yield Buffer.from('%PDF-1.4') } },
  })
  registerResponses(fake.ctx, resolveConfig(config))
  const hook = [...fake.listeners.get('llm/stream')!][0] as Hook
  const requests: Body[] = []
  const uploaded: Request[] = []
  const replies: Record<string, unknown>[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const request = new Request(url, init)
    assert.equal(request.headers.get('authorization'), 'Bearer fixture')
    assert.ok(request.headers.has('user-agent'))
    if (url === `${baseURL}/files`) {
      uploaded.push(request)
      return Response.json({ id: 'file-api-1' })
    }
    assert.equal(url, `${baseURL}/responses`)
    requests.push(await request.json() as Body)
    const response = { status: 'completed', output: [message], usage, ...replies.shift() }
    return new Response(`event: response.${response.status}\ndata: ${JSON.stringify({ response })}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  })
  const options: GenerateOptions = { provider: 'existing', model: flash, messages: [user], tools: ['read', 'apply_patch', 'weather', 'web_search', 'web_fetch'].map(tool) }
  async function run() {
    const assembler = new BlockAssembler()
    for await (const chunk of hook(options, async function* () { yield { type: 'finish', reason: { kind: 'stop' } } })) assembler.push(chunk)
    return assembler
  }
  return { profile, options, requests, uploaded, replies, run }
}

test('existing DeepSeek picker writes openai-responses and both models, leaving inherited catalog edits intact', () => {
  const choices = mergeProviderDirectory(PROVIDER_PRESETS, [{ provider: 'deepseek', displayName: 'DeepSeek', defaultBaseURL: `${baseURL}/v1` }])
  const matches = choices.filter(row => row.label === 'DeepSeek')
  assert.equal(matches.length, 1)
  const preset = matches[0]!
  const saved = providerSettingsValue({ name: preset.id, api: preset.api, apiKeyEnv: preset.apiKeyEnv, baseURL: preset.baseUrl, model: preset.defaultModel!, presetModels: true })
  assert.equal(saved.api, 'openai-responses')
  assert.equal(saved.baseURL, baseURL)
  assert.deepEqual((saved.models as { id: string }[]).map(row => row.id), [pro, flash])
})

test('only recognized models on existing official Responses profiles use the extension', async t => {
  const { profile, options, requests, run } = fixture(t)
  for (const [api, endpoint, model] of [
    ['openai-completions', baseURL, pro], ['openai-responses', `${baseURL}.example`, pro],
    ['openai-responses', 'https://api.openai.com/v1', flash], ['openai-responses', baseURL, 'other'],
  ] as const) {
    Object.assign(profile, { api, baseURL: endpoint })
    options.model = model
    assert.equal((await run()).finish.kind, 'stop')
  }
  assert.equal(requests.length, 0)
})

test('Flash discovery resumes statelessly and real patch execution stays paired through DSH', async t => {
  const { requests, options, replies, run } = fixture(t)
  const discovery = { type: 'tool_search_call', execution: 'client', arguments: { query: 'weather' }, call_id: 'search' }
  const patch = { type: 'custom_tool_call', name: 'apply_patch', call_id: 'patch', input: '*** Begin Patch\n*** End Patch' }
  const reasoning = { type: 'reasoning', content: [{ type: 'reasoning_text', text: 'plan' }] }
  replies.push({ output: [reasoning, discovery] }, { output: [patch] })
  options.reasoningEffort = ReasoningEffortId('off')
  const answer = await run()
  assert.equal(answer.finish.kind, 'tool-calls')
  assert.deepEqual(answer.usage, { inputTokens: 10, outputTokens: 8, totalTokens: 24, cacheReadTokens: 6, reasoningTokens: 4 })
  const first = requests[0]!
  assert.equal(first.reasoning?.effort, 'none')
  assert.equal(first.tools?.some(item => item.name === 'weather'), false)
  assert.ok(first.tools?.some(item => item.type === 'tool_search' && item.execution === 'client'))
  assert.ok(first.tools?.some(item => item.type === 'custom' && item.name === 'apply_patch'))
  assert.ok(first.tools?.some(item => item.type === 'function' && item.name === 'web_search'))
  assert.deepEqual(requests[1]!.input.slice(-3), [reasoning, discovery, { type: 'tool_search_output', execution: 'client', call_id: 'search', tools: [{ type: 'function', ...tool('weather') }] }])
  options.messages.push(answer.message({ provider: options.provider, model: flash, replayState: answer.replayState }), createToolResultMessage({ callId: ToolCallId('patch'), content: [{ type: 'text', text: 'applied' }], isError: false }))
  await run()
  const again = requests[2]!
  assert.ok(!('previous_response_id' in again))
  assert.ok(again.input.some(item => item.type === 'tool_search_output'))
  assert.deepEqual(again.input.slice(-2), [patch, { type: 'custom_tool_call_output', call_id: 'patch', output: [{ type: 'input_text', text: 'applied' }] }])
})

test('web search items survive replay and account separately from local tools and reasoning', async t => {
  const { requests, options, replies, run } = fixture(t, { responsesWebSearch: 'native' })
  options.model = pro
  const call = { type: 'web_search_call', id: 'srv', status: 'completed', action: { type: 'search', query: 'example' } }
  replies.push({ output: [call, message], usage: { ...usage, server_tool_use: { tool_search: 2, tool_fetch: 3, tool_image_search: 1 } } })
  const answer = await run()
  assert.ok(requests[0]!.tools?.some(item => item.type === 'web_search'))
  assert.ok(!requests[0]!.tools?.some(item => item.type === 'tool_search' || item.name === 'web_search'))
  options.messages.push(answer.message({ provider: options.provider, model: pro, replayState: answer.replayState }), user)
  await run()
  assert.deepEqual(requests[1]!.input[1], call)
  const event = { type: 'assistant/message', data: { turn: 1, step: 1, usage: answer.usage, stream: [] } } as unknown as SessionEvent
  const live = sessionTokens({ snapshotEvents: () => [] } as unknown as Session)
  recordEventUsage(live, event)
  recordEventUsage(live, event)
  const restored = sessionTokens({ snapshotEvents: () => [JSON.parse(JSON.stringify(event))] } as unknown as Session)
  assert.deepEqual(usageLines(live), usageLines(restored))
  assert.deepEqual([restored.webSearch, restored.webFetch, restored.imageSearch, restored.reasoning, restored.cacheRead], [2, 3, 1, 2, 3])
})

test('Flash native web avoids mutually exclusive tools and respects the admitted catalog', async t => {
  const { requests, options, run } = fixture(t, { responsesWebSearch: 'native' })
  await run()
  const tools = requests[0]!.tools!
  assert.ok(tools.some(tool => tool.type === 'deepseek_web_search'))
  assert.ok(tools.some(tool => tool.type === 'deepseek_read_url'))
  assert.ok(!tools.some(tool => ['web_search', 'custom', 'tool_search'].includes(String(tool.type))))
  options.tools = []
  await run()
  assert.equal(requests[1]!.tools, undefined)
})

test('admitted documents reuse one file id in successive Responses requests', async t => {
  const { uploaded, options, requests, run } = fixture(t)
  options.messages = [createUserMessage({ source: { kind: 'user' }, content: [
    { type: 'file', attachment: { name: 'report.pdf', bytes: 8, attachmentId: AttachmentId('sha256:' + '1'.repeat(64)) } },
    { type: 'text', text: 'summarize' },
  ] })]
  const answer = await run()
  assert.equal(answer.finish.kind, 'stop')
  options.messages.push(answer.message({ provider: options.provider, model: flash, replayState: answer.replayState }), user)
  await run()
  assert.equal(uploaded.length, 1)
  for (const body of requests) assert.deepEqual(body.input[0]!.content, [{ type: 'input_file', file_id: 'file-api-1' }, { type: 'input_text', text: 'summarize' }])
})

test('failed and incomplete envelopes settle usage and do not execute partial tool calls', async t => {
  const { replies, run, options } = fixture(t)
  replies.push({ status: 'failed', error: { message: 'server failure' } }, { status: 'incomplete', output: [{ type: 'function_call', call_id: 'one', name: 'read', arguments: '{' }] })
  const failed = await run()
  assert.equal(failed.finish.kind, 'error')
  assert.equal(failed.usage?.reasoningTokens, 2)
  const limited = await run()
  assert.equal(limited.finish.kind, 'max-tokens')
  assert.deepEqual(limited.blocks(), [])
  replies.push({ status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output: [] })
  const refused = await run()
  assert.equal(refused.finish.kind, 'error')
  if (refused.finish.kind === 'error') assert.equal(refused.finish.failure.code, 'CONTENT_REFUSED')
  options.signal = AbortSignal.abort()
  assert.equal((await run()).finish.kind, 'aborted')
})

test('in-band upstream queue failures stay retryable server or rate-limit errors', async t => {
  const { replies, run } = fixture(t)
  replies.push({ status: 'failed', error: { message: 'server is busy, request queued' } })
  const queued = await run()
  assert.equal(queued.finish.kind, 'error')
  if (queued.finish.kind === 'error') assert.equal(queued.finish.failure.code, 'SERVER')

  replies.push({ status: 'failed', error: { code: 'rate_limit' } })
  const limited = await run()
  assert.equal(limited.finish.kind, 'error')
  if (limited.finish.kind === 'error') assert.equal(limited.finish.failure.code, 'RATE_LIMIT')

  replies.push({ status: 'failed', error: { code: 'overloaded_error' } })
  const overloaded = await run()
  assert.equal(overloaded.finish.kind, 'error')
  if (overloaded.finish.kind === 'error') assert.equal(overloaded.finish.failure.code, 'SERVER')
})
