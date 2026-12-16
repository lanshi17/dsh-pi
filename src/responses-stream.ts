/** Stateless Responses wire events → DSH blocks. The adapter owns usage and finish. */
import { ToolCallId, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { isRecord } from './typesafe.js'

type Wire = Record<string, unknown>

/** Native output is needed on the next turn, including server-side and deferred searches. */
export interface ResponseEnd {
  status: 'completed' | 'failed' | 'incomplete'
  output: Wire[]
  /** Number of blocks emitted by this response, excluding preceding discovery rounds. */
  blockCount: number
  usage?: Wire
  error?: string
  incompleteReason?: string
}

/** Keep the unfinished line only. A CR at a chunk boundary may be half of a CRLF. */
async function* lines(response: Response): AsyncGenerator<string> {
  if (!response.body) throw new Error('Missing Responses API response body')
  let pending = ''
  let afterCR = false
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))) {
    const newline = /\r\n?|\n/gu
    let start = afterCR && chunk.startsWith('\n') ? 1 : 0
    newline.lastIndex = start
    for (let match; (match = newline.exec(chunk));) {
      yield pending + chunk.slice(start, match.index)
      pending = ''
      start = newline.lastIndex
    }
    pending += chunk.slice(start)
    afterCR = chunk.endsWith('\r')
  }
  if (pending) yield pending
  yield '' // Flush the last event even when the server omitted the blank line.
}

function parseObject(text: string): Wire {
  const value: unknown = JSON.parse(text)
  if (!isRecord(value)) throw new Error('Expected a Responses API object')
  return value
}

/** SSE event names can arrive in the event field, the JSON discriminator, or both. */
async function* events(response: Response): AsyncGenerator<Wire> {
  let name = ''
  let data = ''
  let json = response.headers.get('content-type')?.includes('json') === true
  for await (const line of lines(response)) {
    if (json || (!data && !name && line.trimStart().startsWith('{'))) {
      json = true
      data += line + '\n'
    } else if (line === '') {
      if (data) {
        if (data.trim() === '[DONE]') return
        const event = parseObject(data)
        if (name) event.type ??= name
        yield event
      }
      name = data = ''
    } else if (line.startsWith('event:')) {
      name = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      data += line.slice(5) + '\n'
    }
  }
  if (json) yield { response: parseObject(data) }
}

type Kind = 'reasoning_text' | 'output_text' | 'function_call' | 'custom_tool_call'
type Update = 'added' | 'delta' | 'done'

interface Block {
  kind: Kind
  output: number
  part: number
  index?: number
  value: string
  closed: boolean
}

function position(value: unknown): number {
  if (value === undefined) return 0
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid Responses API index')
  return value
}

/** One output item may contain multiple content parts; search items use no DSH index. */
class Output {
  private readonly items = new Map<number, Wire>()
  private readonly blocks = new Map<string, Block>()
  private blockCount = 0

  constructor(private readonly offset: number) {}

  *event(event: Wire): Generator<StreamChunk> {
    const output = position(event.output_index)
    const part = position(event.content_index)
    switch (event.type) {
      case 'response.output_item.added':
      case 'response.output_item.done':
        if (!isRecord(event.item)) throw new Error('Missing Responses API output item')
        yield* this.item(output, event.item, event.type === 'response.output_item.done' ? 'done' : 'added')
        break
      case 'response.content_part.added':
      case 'response.content_part.done':
        if (!isRecord(event.part)) throw new Error('Missing Responses API content part')
        yield* this.content(output, part, event.part, event.type === 'response.content_part.done' ? 'done' : 'added')
        break
      case 'response.reasoning_text.delta':
      case 'response.reasoning_text.done':
        yield* this.update(output, part, 'reasoning_text', event)
        break
      case 'response.output_text.delta':
      case 'response.output_text.done':
        yield* this.update(output, part, 'output_text', event)
        break
      case 'response.function_call_arguments.delta':
      case 'response.function_call_arguments.done':
        yield* this.update(output, 0, 'function_call', event)
        break
      case 'response.custom_tool_call_input.delta':
      case 'response.custom_tool_call_input.done':
        yield* this.update(output, 0, 'custom_tool_call', event)
        break
    }
  }

  private *item(output: number, item: Wire, mode: Update): Generator<StreamChunk> {
    this.items.set(output, item)
    if (item.type === 'function_call' || item.type === 'custom_tool_call') {
      yield* this.update(output, 0, item.type, item, mode)
    } else if ((item.type === 'message' || item.type === 'reasoning') && Array.isArray(item.content)) {
      for (const [part, value] of item.content.entries()) {
        if (isRecord(value)) yield* this.content(output, part, value, mode)
      }
    }
  }

  private *content(output: number, part: number, value: Wire, mode: Update): Generator<StreamChunk> {
    if (value.type === 'reasoning_text' || value.type === 'output_text') {
      yield* this.update(output, part, value.type, value, mode)
    }
  }

  /** Each done event is a snapshot, not another delta. Emit at most its missing suffix. */
  private *update(output: number, part: number, kind: Kind, data: Wire, mode: Update = 'delta' in data ? 'delta' : 'done'): Generator<StreamChunk> {
    const key = `${output}:${part}`
    let block = this.blocks.get(key)
    if (block?.closed) return
    if (!block) {
      block = { output, part, kind, value: '', closed: false }
      this.blocks.set(key, block)
    }
    const custom = kind === 'custom_tool_call'
    const tool = custom || kind === 'function_call'
    const field = custom ? 'input' : tool ? 'arguments' : 'text'
    const value = mode === 'delta' ? data.delta : data[field]
    let delta = typeof value === 'string' ? value : ''
    if (mode !== 'delta') delta = delta.startsWith(block.value) ? delta.slice(block.value.length) : ''
    block.value += delta
    const first = block.index === undefined
    if (tool) {
      const item = this.items.get(output)
      // Argument events carry item_id, not the call_id required to pair a result. If
      // output_item.added was omitted, hold the fragments for the complete item.
      if (typeof item?.call_id !== 'string' || !item.call_id || typeof item.name !== 'string' || !item.name) return
      const id = ToolCallId(item.call_id)
      const name = item.name
      if (custom && name !== 'apply_patch') throw new Error(`Unsupported Responses API custom tool: ${name}`)
      const index = block.index ??= this.offset + this.blockCount++
      block.closed = mode === 'done'
      if (first) {
        delta = block.value
        yield { type: 'block-start', index, blockType: 'tool-call' }
      }
      // Custom input is plain text. Escape each fragment inside one JSON string for DSH.
      const argumentsDelta = custom
        ? (first ? '{"input":"' : '') + JSON.stringify(delta).slice(1, -1) + (block.closed ? '"}' : '')
        : delta
      if (first || argumentsDelta) yield { type: 'tool-call-delta', index, id, ...(first && { name }), argumentsDelta }
      if (block.closed) {
        const args = custom ? JSON.stringify({ input: block.value }) : block.value
        yield { type: 'block-end', index, block: { type: 'tool-call', id, name, arguments: args } }
      }
    } else {
      const index = block.index ??= this.offset + this.blockCount++
      block.closed = mode === 'done'
      const type = kind === 'reasoning_text' ? 'reasoning' : 'text'
      if (first) yield { type: 'block-start', index, blockType: type }
      if (delta) yield { type: type === 'reasoning' ? 'reasoning-delta' : 'text-delta', index, text: delta }
      if (block.closed) yield { type: 'block-end', index, block: { type, text: block.value } }
    }
  }

  *finish(response: Wire, status: ResponseEnd['status']): Generator<StreamChunk, ResponseEnd> {
    const native = Array.isArray(response.output) && response.output.length ? response.output : undefined
    if (native) {
      for (const [index, item] of native.entries()) {
        if (!isRecord(item)) throw new Error('Invalid Responses API output item')
        yield* this.item(index, item, 'done')
      }
    }
    for (const block of this.blocks.values()) {
      const { output, part, kind, value } = block
      if (!block.closed) yield* this.update(output, part, kind, {}, 'done')
      if (block.index === undefined && status === 'completed') throw new Error('Responses API tool call missing call_id or name')
      if (native) continue
      // If the terminal envelope omitted output, retain the accumulated wire values
      // instead of replaying an empty output_item.added skeleton.
      const item = this.items.get(output)
      if (kind === 'function_call' || kind === 'custom_tool_call') {
        if (item) item[kind === 'function_call' ? 'arguments' : 'input'] = value
      } else {
        const text: Wire = item ?? (kind === 'output_text' ? { type: 'message', role: 'assistant' } : { type: 'reasoning' })
        const content: unknown[] = Array.isArray(text.content) ? text.content : []
        const current = content[part]
        if (isRecord(current)) current.text = value
        else content[part] = { type: kind, text: value }
        text.content = content
        if (!item) this.items.set(output, text)
      }
    }
    const output = native ?? [...this.items.keys()].sort((a, b) => a - b).map(index => this.items.get(index)!)
    const end: ResponseEnd = { status, output, blockCount: this.blockCount }
    if (isRecord(response.usage)) end.usage = response.usage
    if (status === 'incomplete' && isRecord(response.incomplete_details) && typeof response.incomplete_details.reason === 'string') {
      end.incompleteReason = response.incomplete_details.reason
    }
    if (status === 'failed') {
      const error = isRecord(response.error) ? response.error : response
      const message = error.message ?? error.code ?? response.error
      end.error = typeof message === 'string' ? message : 'Responses API request failed'
    }
    return end
  }
}

/** Decode a single fetch response. EOF is not a successful terminal event. */
export async function* responseChunks(response: Response, offset = 0): AsyncGenerator<StreamChunk, ResponseEnd> {
  const output = new Output(offset)
  for await (const event of events(response)) {
    const body = isRecord(event.response) ? event.response : event
    switch (event.type) {
      case 'response.completed': return yield* output.finish(body, 'completed')
      case 'response.incomplete': return yield* output.finish(body, 'incomplete')
      case 'response.failed':
      case 'error': return yield* output.finish(body, 'failed')
      case undefined:
        if (body.error) return yield* output.finish(body, 'failed')
        if (body.status === 'completed' || body.status === 'failed' || body.status === 'incomplete') {
          return yield* output.finish(body, body.status)
        }
        throw new Error('Missing Responses API terminal status')
      default: yield* output.event(event)
    }
  }
  throw new Error('Unexpected EOF before a Responses API terminal event')
}
