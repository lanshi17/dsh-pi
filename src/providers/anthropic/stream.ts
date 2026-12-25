/** Anthropic Messages SSE/JSON translation into the DSH streaming protocol. */
import { isContextWindowExceededError, isQuotaExceededError, LlmError, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { BuiltinLlmFailureCode, ContentBlock, FinishReason, StreamChunk } from '@deepseek-ai/dsh-llm'
import { parseAnthropicUsage } from './usage.js'
import { sseLines } from '../stream.js'
import { isRecord } from '../../shared/contracts/guards.js'

type Wire = Record<string, unknown>

function objectValue(value: unknown, message = 'expected a JSON object'): Wire {
  if (!isRecord(value)) throw new LlmError(`Anthropic Messages: ${message}`, 'MALFORMED_RESPONSE')
  return value
}

function string(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new LlmError(`Anthropic Messages expected a string ${field}`, 'MALFORMED_RESPONSE')
  return value
}

function malformed(detail: string): never {
  throw new LlmError(`Anthropic Messages stream: ${detail}`, 'MALFORMED_RESPONSE')
}

export function providerError(raw: unknown, status?: number, headers?: Headers): LlmError {
  const envelope = isRecord(raw) ? raw : {}
  const error = isRecord(envelope.error) ? envelope.error : {}
  const message = typeof error.message === 'string'
    ? error.message
    : `DeepSeek Anthropic request failed (${status ?? 'stream error'})`
  const type = typeof error.type === 'string' ? error.type : ''
  const code = typeof error.code === 'string' ? error.code : ''
  const detail = `${type} ${code} ${message}`
  let failure: BuiltinLlmFailureCode
  if (status === 401 || status === 403 || ['authentication_error', 'permission_error'].includes(type)) failure = 'AUTH'
  else if (isQuotaExceededError(detail) || status === 402 || type === 'billing_error') failure = 'QUOTA'
  else if (status === 429 || type === 'rate_limit_error') failure = 'RATE_LIMIT'
  else if (isContextWindowExceededError(detail)) failure = 'CONTEXT_WINDOW_EXCEEDED'
  else if (status === 400 || status === 413 || status === 422 || type === 'invalid_request_error' || type === 'request_too_large') failure = 'INVALID_REQUEST'
  else if (status === 408 || status === 504 || type === 'timeout_error') failure = 'TIMEOUT'
  else if ((status !== undefined && status >= 500) || ['api_error', 'overloaded_error'].includes(type)) failure = 'SERVER'
  else failure = status === undefined ? 'SERVER' : `HTTP_${status}`
  const retry = headers?.get('retry-after')
  const delay = retry == null ? NaN : /^\d+(?:\.\d+)?$/u.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()
  return new LlmError(message, failure, {
    ...status === undefined ? {} : { status },
    ...Number.isFinite(delay) && delay > 0 ? { providerRetryAfterMs: delay } : {},
  })
}

interface Frame {
  event?: string
  data: string
}

async function* frames(body: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  let event: string | undefined
  const data: string[] = []
  for await (const line of sseLines(new Response(body), 'Anthropic API')) {
    if (line === '') {
      if (event !== undefined || data.length > 0) {
        yield { ...event === undefined ? {} : { event }, data: data.join('\n') }
        event = undefined
        data.length = 0
      }
      continue
    }
    if (line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    let value = colon < 0 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
}

async function* sseEvents(response: Response): AsyncGenerator<Wire> {
  if (!response.body) throw new Error('Missing Anthropic API response body')
  for await (const frame of frames(response.body)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(frame.data)
    } catch (_invalidSseJson) {
      throw new LlmError('Anthropic Messages SSE contains invalid JSON', 'MALFORMED_RESPONSE')
    }
    if (!isRecord(parsed)) throw new LlmError('Anthropic Messages SSE frame must be a JSON object', 'MALFORMED_RESPONSE')
    const type = parsed.type
    if (typeof type !== 'string') {
      if (isRecord(parsed.error)) throw providerError(parsed)
      throw new LlmError('Anthropic Messages SSE frame is missing its type', 'MALFORMED_RESPONSE')
    }
    if (frame.event !== undefined && frame.event !== type) {
      throw new LlmError('Anthropic Messages SSE event type mismatch', 'MALFORMED_RESPONSE')
    }
    yield parsed
  }
}

async function* jsonEvents(response: Response): AsyncGenerator<Wire> {
  const data = objectValue(await response.json(), 'invalid JSON response')
  if (data.type === 'error') {
    throw providerError(data, response.status)
  }
  if (data.type !== 'message' || !Array.isArray(data.content)) malformed('expected a message object')
  const usage = isRecord(data.usage) ? data.usage : {}
  yield { type: 'message_start', message: { id: data.id, type: 'message', role: 'assistant', model: data.model, content: [], usage } }
  for (const [index, block] of data.content.entries()) {
    if (!isRecord(block)) malformed('invalid content block')
    yield { type: 'content_block_start', index, content_block: block }
    yield { type: 'content_block_stop', index }
  }
  yield {
    type: 'message_delta',
    delta: {
      stop_reason: data.stop_reason,
      stop_sequence: data.stop_sequence,
      ...typeof data.title === 'string' ? { title: data.title } : {},
    },
    usage,
  }
  yield { type: 'message_stop' }
}

const TOKEN_FIELDS = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'] as const

function updateUsage(target: Wire, raw: unknown): void {
  const usage = objectValue(raw, 'invalid usage object')
  for (const field of TOKEN_FIELDS) {
    const value = usage[field]
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) malformed(`invalid ${field}`)
    target[field] = value
  }
  if (usage.output_tokens_details !== undefined) {
    const details = objectValue(usage.output_tokens_details, 'invalid output_tokens_details')
    const thinking = details.thinking_tokens
    if (thinking !== undefined && (typeof thinking !== 'number' || !Number.isSafeInteger(thinking) || thinking < 0)) {
      malformed('invalid thinking_tokens')
    }
    target.output_tokens_details = structuredClone(details)
  }
  if (usage.server_tool_use !== undefined) {
    const server = objectValue(usage.server_tool_use, 'invalid server_tool_use')
    for (const key of ['web_search_requests', 'web_fetch_requests', 'tool_search', 'tool_fetch', 'tool_image_search']) {
      const value = server[key]
      if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) malformed(`invalid ${key}`)
    }
    target.server_tool_use = structuredClone(server)
  }
}

function indexOf(event: Wire): number {
  const index = event.index
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) malformed('invalid block index')
  return index
}

type TextContent = { type: 'text', text: string }
type ReasoningContent = { type: 'reasoning', text: string }
type ToolCallContent = { type: 'tool-call', id: ReturnType<typeof ToolCallId>, name: string, arguments: string }

interface EmittedBlock {
  readonly kind: 'emitted'
  readonly dshIndex: number
  readonly content: TextContent | ReasoningContent | ToolCallContent
  readonly raw: Wire
  rawJson: string
  closed: boolean
}

interface ServerBlock {
  readonly kind: 'server'
  readonly raw: Wire
  closed: boolean
}

type Block = EmittedBlock | ServerBlock

const SERVER_BLOCK_TYPES = new Set(['server_tool_use', 'web_search_tool_result', 'web_fetch_tool_result'])

function startBlock(native: Wire, allocateIndex: () => number): { readonly block: Block, readonly chunks: StreamChunk[] } {
  const type = native.type
  if (typeof type !== 'string') malformed('missing content block type')
  if (type === 'text') {
    const dshIndex = allocateIndex()
    const text = string(native.text, 'text')
    const raw: Wire = { type: 'text', text, ...Array.isArray(native.citations) ? { citations: structuredClone(native.citations) } : {} }
    const content: TextContent = { type: 'text', text }
    return {
      block: { kind: 'emitted', dshIndex, content, raw, rawJson: '', closed: false },
      chunks: [
        { type: 'block-start', index: dshIndex, blockType: 'text' },
        ...(text ? [{ type: 'text-delta' as const, index: dshIndex, text }] : []),
      ],
    }
  }
  if (type === 'thinking') {
    const dshIndex = allocateIndex()
    const thinking = string(native.thinking, 'thinking')
    const signature = native.signature === undefined ? undefined : string(native.signature, 'signature')
    const raw: Wire = { type: 'thinking', thinking, ...signature === undefined ? {} : { signature } }
    const content: ReasoningContent = { type: 'reasoning', text: thinking }
    return {
      block: { kind: 'emitted', dshIndex, content, raw, rawJson: '', closed: false },
      chunks: [
        { type: 'block-start', index: dshIndex, blockType: 'reasoning' },
        ...(thinking ? [{ type: 'reasoning-delta' as const, index: dshIndex, text: thinking }] : []),
      ],
    }
  }
  if (type === 'tool_use') {
    const dshIndex = allocateIndex()
    const id = string(native.id, 'tool_use.id')
    const name = string(native.name, 'tool_use.name')
    if (!id || !name) malformed('empty tool identity')
    const input = objectValue(native.input, 'tool_use.input must be an object')
    const content: ToolCallContent = { type: 'tool-call', id: ToolCallId(id), name, arguments: JSON.stringify(input) }
    const raw: Wire = { type: 'tool_use', id, name, input: structuredClone(input) }
    return {
      block: { kind: 'emitted', dshIndex, content, raw, rawJson: '', closed: false },
      chunks: [
        { type: 'block-start', index: dshIndex, blockType: 'tool-call' },
        { type: 'tool-call-delta', index: dshIndex, id: ToolCallId(id), name, argumentsDelta: '' },
      ],
    }
  }
  if (SERVER_BLOCK_TYPES.has(type)) {
    return {
      block: { kind: 'server', raw: structuredClone(native), closed: false },
      chunks: [],
    }
  }
  throw new LlmError(`Anthropic Messages does not support response block ${type}`, 'UNSUPPORTED_CONTENT')
}

function deltaChunk(block: Block, raw: unknown): StreamChunk | undefined {
  const delta = objectValue(raw, 'invalid content delta')
  if (block.kind === 'server') malformed(`unexpected delta ${String(delta.type)} for un-emitted block`)
  const { content, dshIndex } = block
  if (delta.type === 'text_delta' && content.type === 'text') {
    const text = string(delta.text, 'text_delta.text')
    content.text += text
    block.raw.text = content.text
    return { type: 'text-delta', index: dshIndex, text }
  }
  if (delta.type === 'citations_delta' && content.type === 'text') {
    const citation = objectValue(delta.citation, 'citations_delta.citation')
    const citations = Array.isArray(block.raw.citations) ? block.raw.citations : []
    citations.push(structuredClone(citation))
    block.raw.citations = citations
    return undefined
  }
  if (delta.type === 'thinking_delta' && content.type === 'reasoning') {
    const text = string(delta.thinking, 'thinking_delta.thinking')
    content.text += text
    block.raw.thinking = content.text
    return { type: 'reasoning-delta', index: dshIndex, text }
  }
  if (delta.type === 'signature_delta' && content.type === 'reasoning') {
    const signature = string(delta.signature, 'signature_delta.signature')
    block.raw.signature = (typeof block.raw.signature === 'string' ? block.raw.signature : '') + signature
    return undefined
  }
  if (delta.type === 'input_json_delta' && content.type === 'tool-call') {
    const partial = string(delta.partial_json, 'input_json_delta.partial_json')
    block.rawJson += partial
    return { type: 'tool-call-delta', index: dshIndex, id: content.id, argumentsDelta: partial }
  }
  return malformed(`unsupported delta ${String(delta.type)} for ${content.type}`)
}

function refusalMessage(details: unknown): string {
  const explanation = isRecord(details) && typeof details.explanation === 'string' ? details.explanation : ''
  return `DeepSeek refused to answer under its content safety review${explanation ? `: ${explanation}` : ''}`
}

function stopReason(raw: unknown): FinishReason {
  switch (raw) {
    case 'end_turn':
    case 'stop_sequence': return { kind: 'stop' }
    case 'tool_use': return { kind: 'tool-calls' }
    case 'max_tokens': return { kind: 'max-tokens' }
    default: return malformed(`unsupported stop reason ${String(raw)}`)
  }
}

function replayState(model: string, content: Wire[], title: string | undefined) {
  return {
    response: {
      kind: 'deepseek-anthropic',
      version: 1,
      model,
      content,
      ...title === undefined ? {} : { title },
    },
  }
}

interface StreamState {
  readonly blocks: Map<number, Block>
  readonly content: Wire[]
  readonly usage: Wire
  started: boolean
  settled: boolean
  reason?: FinishReason
  refusal?: string
  title?: string
  emitted: number
}

const STREAM_EVENT_TYPES = new Set([
  'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop',
])

function handleBlockStart(state: StreamState, event: Wire): StreamChunk[] {
  const wireIndex = indexOf(event)
  if (state.blocks.has(wireIndex) || state.settled) malformed('block starts after settlement or repeats an index')
  const native = objectValue(event.content_block, 'content_block_start without content_block')
  const startedBlock = startBlock(native, () => state.emitted++)
  state.blocks.set(wireIndex, startedBlock.block)
  state.content.push(startedBlock.block.raw)
  return startedBlock.chunks
}

function handleBlockUpdate(state: StreamState, event: Wire, isDelta: boolean): StreamChunk | undefined {
  const block = state.blocks.get(indexOf(event))
  if (block === undefined || block.closed) malformed('delta/stop without an open block')
  if (isDelta) return deltaChunk(block, event.delta)
  block.closed = true
  if (block.kind === 'server') return undefined
  if (block.content.type === 'tool-call' && block.rawJson.length > 0) block.content.arguments = block.rawJson
  return { type: 'block-end', index: block.dshIndex, block: { ...block.content } as ContentBlock }
}

function handleMessageDelta(state: StreamState, event: Wire): void {
  if (state.settled) malformed('message_delta after settlement')
  const delta = objectValue(event.delta, 'message_delta without delta')
  if (delta.stop_reason !== undefined && delta.stop_reason !== null) {
    if (delta.stop_reason === 'refusal') state.refusal = refusalMessage(delta.stop_details)
    else state.reason = stopReason(delta.stop_reason)
    state.settled = true
  }
  if (typeof delta.title === 'string') state.title = delta.title
  if (event.usage !== undefined) updateUsage(state.usage, event.usage)
}

function finalizeToolInputs(blocks: Iterable<Block>): void {
  for (const block of blocks) {
    if (block.kind !== 'emitted' || block.content.type !== 'tool-call') continue
    let parsedInput: unknown
    try {
      parsedInput = JSON.parse(block.content.arguments)
    } catch (_invalidProviderToolJson) {
      malformed('tool input is invalid JSON')
    }
    if (!isRecord(parsedInput)) malformed('tool input is not a JSON object')
    block.raw.input = parsedInput
  }
}

function* finishStream(state: StreamState, model: string): Generator<StreamChunk> {
  if ([...state.blocks.values()].some(block => !block.closed)) malformed('message_stop without settled blocks')
  if (state.refusal === undefined && state.reason === undefined) malformed('message_stop without stop reason')
  const parsed = parseAnthropicUsage(state.usage)
  if (state.refusal !== undefined) {
    yield { type: 'usage', usage: parsed }
    throw new LlmError(state.refusal, 'CONTENT_REFUSED')
  }
  const reason = state.reason
  if (reason === undefined) malformed('message_stop without stop reason')
  if (state.emitted === 0 && reason.kind === 'stop') throw new LlmError('Anthropic Messages returned no content', 'EMPTY_RESPONSE')
  if (reason.kind !== 'max-tokens') finalizeToolInputs(state.blocks.values())
  yield { type: 'usage', usage: parsed }
  yield { type: 'finish', reason, replayState: replayState(model, state.content, state.title) }
}

/** Translate one streaming or non-streaming Messages response into DSH chunks. */
export async function* anthropicChunks(response: Response, model: string): AsyncGenerator<StreamChunk> {
  const contentType = response.headers.get('content-type') ?? ''
  const events = contentType.includes('json') ? jsonEvents(response) : sseEvents(response)
  const state: StreamState = { blocks: new Map(), content: [], usage: {}, started: false, settled: false, emitted: 0 }

  for await (const event of events) {
    const type = event.type
    if (type === 'message_start') {
      if (state.started) malformed('duplicate message_start')
      const message = objectValue(event.message, 'message_start without a message object')
      if (message.usage !== undefined) updateUsage(state.usage, message.usage)
      state.started = true
      continue
    }
    if (type === 'ping') continue
    if (type === 'error') {
      if (event.usage !== undefined) {
        updateUsage(state.usage, event.usage)
        yield { type: 'usage', usage: parseAnthropicUsage(state.usage) }
      }
      throw providerError(event)
    }
    if (typeof type !== 'string' || !STREAM_EVENT_TYPES.has(type)) continue
    if (!state.started) malformed('event precedes message_start')
    if (type === 'content_block_start') {
      for (const chunk of handleBlockStart(state, event)) yield chunk
    } else if (type === 'content_block_delta' || type === 'content_block_stop') {
      const chunk = handleBlockUpdate(state, event, type === 'content_block_delta')
      if (chunk !== undefined) yield chunk
    } else if (type === 'message_delta') {
      handleMessageDelta(state, event)
    } else {
      yield* finishStream(state, model)
      return
    }
  }
  throw new LlmError('Anthropic Messages stream ended before message_stop', 'STREAM_CLOSED')
}
