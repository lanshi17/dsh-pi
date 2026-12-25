/** DeepSeek Responses wire fixtures through the real DSH block assembler. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BlockAssembler, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { responseChunks } from '../src/providers/responses/stream.ts'

function sse(...events: unknown[]): Response {
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

async function collect(response: Response) {
  const stream = responseChunks(response)
  const assembler = new BlockAssembler()
  const chunks: StreamChunk[] = []
  for (;;) {
    const next = await stream.next()
    if (next.done) return { chunks, blocks: assembler.blocks(), end: next.value }
    assembler.push(next.value)
    chunks.push(next.value)
  }
}

const reasoning = { type: 'reasoning', id: 'rs', content: [{ type: 'reasoning_text', text: '计算' }], summary: [] }
const message = { type: 'message', id: 'msg', role: 'assistant', content: [
  { type: 'output_text', text: '答案', annotations: [] }, { type: 'output_text', text: '42' },
] }
const search = { type: 'web_search_call', id: 'ws', status: 'completed', action: { type: 'search', query: 'q' } }
const discover = { type: 'tool_search_call', call_id: 'ts', execution: 'client', arguments: { query: 'read' } }
const read = { type: 'function_call', id: 'fc1', call_id: 'call1', name: 'read', arguments: '{"file":"a"}' }
const list = { type: 'function_call', id: 'fc2', call_id: 'call2', name: 'list', arguments: '{}' }
const patch = { type: 'custom_tool_call', id: 'cc', call_id: 'call3', name: 'apply_patch', input: 'a "quote"\n+\\file\n' }
const usage = { input_tokens: 5, output_tokens: 6, server_tool_use: { tool_search: 1 } }

test('split UTF-8 and CRLF, named and multiline SSE, part snapshots and terminal output yield each fragment once', async () => {
  const output = [reasoning, message]
  const wire = [
    ': keep-alive', '',
    'event: response.reasoning_text.delta', 'data: {"output_index":0,', 'data: "delta":"计"}', '',
    'data: {"type":"response.reasoning_text.done","output_index":0,"text":"计算"}', '',
    `data: ${JSON.stringify({ type: 'response.output_item.done', output_index: 0, item: reasoning })}`, '',
    'data: {"type":"response.content_part.added","output_index":1,"part":{"type":"output_text","text":""}}', '',
    'data: {"type":"response.output_text.delta","output_index":1,"delta":"答"}', '',
    'data: {"type":"response.output_text.done","output_index":1,"text":"答案"}', '',
    `data: ${JSON.stringify({ type: 'response.content_part.done', output_index: 1, part: message.content[0] })}`, '',
    `data: ${JSON.stringify({ type: 'response.content_part.done', output_index: 1, content_index: 1, part: message.content[1] })}`, '',
    `data: ${JSON.stringify({ type: 'response.completed', response: { output, usage } })}`,
  ].join('\r\n')
  const bytes = new TextEncoder().encode(wire)
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const result = await collect(new Response(stream))
  assert.deepEqual(result.chunks, [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: '计' },
    { type: 'reasoning-delta', index: 0, text: '算' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: '计算' } },
    { type: 'block-start', index: 1, blockType: 'text' },
    { type: 'text-delta', index: 1, text: '答' },
    { type: 'text-delta', index: 1, text: '案' },
    { type: 'block-end', index: 1, block: { type: 'text', text: '答案' } },
    { type: 'block-start', index: 2, blockType: 'text' },
    { type: 'text-delta', index: 2, text: '42' },
    { type: 'block-end', index: 2, block: { type: 'text', text: '42' } },
  ])
  assert.deepEqual(result.end, { status: 'completed', output, usage, blockCount: 3 })
})

test('interleaved functions and plain patch input keep call identity, argument deltas and native replay intact', async () => {
  const output = [search, read, list, patch, discover]
  const result = await collect(sse(
    { type: 'response.output_item.added', output_index: 0, item: search },
    { type: 'response.web_search_call.searching', output_index: 0 },
    { type: 'response.output_item.added', output_index: 1, item: { ...read, arguments: '' } },
    { type: 'response.output_item.added', output_index: 2, item: { ...list, arguments: '' } },
    { type: 'response.output_item.added', output_index: 3, item: { ...patch, input: '' } },
    { type: 'response.function_call_arguments.delta', output_index: 1, delta: '{"file":' },
    { type: 'response.custom_tool_call_input.delta', output_index: 3, delta: 'a "quote"\n' },
    { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{' },
    { type: 'response.function_call_arguments.done', output_index: 2, arguments: '{}' },
    { type: 'response.custom_tool_call_input.done', output_index: 3, input: patch.input },
    { type: 'response.function_call_arguments.delta', output_index: 1, delta: '"a"}' },
    ...output.map((item, output_index) => ({ type: 'response.output_item.done', output_index, item })),
    { type: 'response.completed', response: { usage } },
  ))
  assert.deepEqual(result.end, { status: 'completed', output, usage, blockCount: 3 })
  assert.deepEqual(result.blocks, [
    { type: 'tool-call', name: 'read', id: 'call1', arguments: read.arguments },
    { type: 'tool-call', name: 'list', id: 'call2', arguments: list.arguments },
    { type: 'tool-call', name: 'apply_patch', id: 'call3', arguments: JSON.stringify({ input: patch.input }) },
  ])
  for (const [index, block] of result.blocks.entries()) {
    assert.equal(block.type, 'tool-call')
    const fragments = result.chunks.filter(chunk => chunk.type === 'tool-call-delta').filter(chunk => chunk.index === index)
    assert.ok(fragments.every(chunk => chunk.id === block.id))
    assert.equal(fragments.map(chunk => chunk.argumentsDelta).join(''), block.arguments)
  }
  assert.deepEqual(result.chunks.filter(chunk => chunk.type === 'block-end').map(chunk => chunk.index), [1, 2, 0])
})

test('non-stream JSON, terminal-only SSE and item-only events deliver equivalent text, calls and raw search items', async () => {
  const response = { status: 'completed', output: [reasoning, search, message, discover, read, patch], usage }
  const json = await collect(Response.json(response))
  assert.deepEqual(json.end, { ...response, blockCount: 5 })
  assert.deepEqual(json.blocks, [
    { type: 'reasoning', text: '计算' }, { type: 'text', text: '答案' }, { type: 'text', text: '42' },
    { type: 'tool-call', name: 'read', id: 'call1', arguments: read.arguments },
    { type: 'tool-call', name: 'apply_patch', id: 'call3', arguments: JSON.stringify({ input: patch.input }) },
  ])
  assert.deepEqual(await collect(sse({ type: 'response.completed', response })), json)
  assert.deepEqual(await collect(sse(
    ...response.output.map((item, output_index) => ({ type: 'response.output_item.done', output_index, item })),
    { type: 'response.completed', response: { usage } },
  )), json)
})

test('argument fragments can precede the first complete item but never use item_id as call_id', async () => {
  const result = await collect(sse(
    { type: 'response.function_call_arguments.delta', output_index: 0, item_id: 'fc1', delta: '{"file":' },
    { type: 'response.completed', response: { output: [read] } },
  ))
  assert.deepEqual(result.blocks, [{ type: 'tool-call', name: 'read', id: 'call1', arguments: read.arguments }])
  await assert.rejects(collect(Response.json({ status: 'completed', output: [{ ...read, call_id: null }] })), /call_id/u)
})

test('an incomplete event closes a live text block and carries partial output and usage', async () => {
  const source = new TransformStream<Uint8Array, Uint8Array>()
  const writer = source.writable.getWriter()
  const stream = responseChunks(new Response(source.readable))
  const send = (event: unknown) => writer.write(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`))
  const first = stream.next()
  await send({ type: 'response.output_text.delta', output_index: 0, delta: 'partial' })
  assert.deepEqual((await first).value, { type: 'block-start', index: 0, blockType: 'text' })
  assert.deepEqual((await stream.next()).value, { type: 'text-delta', index: 0, text: 'partial' })
  const closing = stream.next()
  await send({ type: 'response.incomplete', response: { usage, incomplete_details: { reason: 'max_output_tokens' } } })
  assert.deepEqual((await closing).value, { type: 'block-end', index: 0, block: { type: 'text', text: 'partial' } })
  assert.deepEqual(await stream.next(), { done: true, value: { status: 'incomplete', incompleteReason: 'max_output_tokens', blockCount: 1, usage, output: [
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'partial' }] },
  ] } })
})

test('native failure, provider error and JSON error are never treated as successful completions', async () => {
  const failed = await collect(sse({ type: 'response.failed', response: { error: { message: 'timeout' }, output: [search], usage } }))
  assert.deepEqual(failed.end, { status: 'failed', output: [search], blockCount: 0, usage, error: 'timeout' })
  assert.deepEqual((await collect(sse({ type: 'error', message: 'invalid request' }))).end,
    { status: 'failed', output: [], blockCount: 0, error: 'invalid request' })
  assert.deepEqual((await collect(Response.json({ error: { code: 'rate_limit' } }, { status: 429 }))).end,
    { status: 'failed', output: [], blockCount: 0, error: 'rate_limit' })
})

test('discovery rounds append blocks without colliding in the host assembler', async () => {
  const assembler = new BlockAssembler()
  let offset = 0
  for (const output of [[reasoning, discover], [message], [read]]) {
    const stream = responseChunks(Response.json({ status: 'completed', output }), offset)
    for (;;) {
      const next = await stream.next()
      if (next.done) {
        offset += next.value.blockCount
        break
      }
      assembler.push(next.value)
    }
  }
  assert.deepEqual(assembler.blocks(), [
    { type: 'reasoning', text: '计算' }, { type: 'text', text: '答案' }, { type: 'text', text: '42' },
    { type: 'tool-call', name: 'read', id: 'call1', arguments: read.arguments },
  ])
})

test('truncated and malformed streams cannot finish a turn', async () => {
  await assert.rejects(collect(sse({ type: 'response.output_text.delta', delta: 'partial' })), /Unexpected EOF/u)
  await assert.rejects(collect(new Response('data: [DONE]\n\n')), /Unexpected EOF/u)
  await assert.rejects(collect(new Response('data: {bad json}\n\n')), SyntaxError)
  await assert.rejects(collect(new Response(null)), /body/u)
})
