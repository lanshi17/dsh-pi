/**
 * Content-Length framing shared by LSP and DAP.
 * @module dsh-pi/test/jsonrpc
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createJsonRpcFrameReader, encodeJsonRpcFrame } from '../src/app/jsonrpc.ts'

test('encodeJsonRpcFrame writes a Content-Length header and JSON body', () => {
  const frame = encodeJsonRpcFrame({ jsonrpc: '2.0', id: 1, method: 'x' })
  const [header, body] = frame.split('\r\n\r\n')
  assert.match(header ?? '', /^Content-Length: \d+$/u)
  assert.equal(Number((header ?? '').slice('Content-Length: '.length)), Buffer.byteLength(body ?? '', 'utf8'))
  assert.deepEqual(JSON.parse(body ?? ''), { jsonrpc: '2.0', id: 1, method: 'x' })
})

test('the reader handles non-ASCII bodies sized in UTF-8 bytes', () => {
  const messages: unknown[] = []
  const read = createJsonRpcFrameReader(message => messages.push(message))
  const frame = encodeJsonRpcFrame({ path: '/tmp/中文路径.ts', text: 'héllo — 世界', id: 'é' })
  // Split inside a multi-byte character to verify byte-based reassembly.
  const bytes = Buffer.from(frame, 'utf8')
  read(bytes.subarray(0, 52))
  read(bytes.subarray(52))
  assert.deepEqual(messages, [{ path: '/tmp/中文路径.ts', text: 'héllo — 世界', id: 'é' }])
})

test('the reader reassembles split frames and handles several per chunk', () => {
  const messages: unknown[] = []
  const read = createJsonRpcFrameReader(message => messages.push(message))
  const a = encodeJsonRpcFrame({ id: 1 })
  const b = encodeJsonRpcFrame({ id: 2 })
  read(a.slice(0, 10))
  read(a.slice(10) + b)
  assert.deepEqual(messages, [{ id: 1 }, { id: 2 }])
})

test('the reader skips malformed frames without losing later ones', () => {
  const messages: unknown[] = []
  const read = createJsonRpcFrameReader(message => messages.push(message))
  read('Content-Length: 5\r\n\r\n{bad}')
  read(encodeJsonRpcFrame({ ok: true }))
  assert.deepEqual(messages, [{ ok: true }])
  read('No-Header\r\n\r\nignored')
  read(encodeJsonRpcFrame({ after: true }))
  assert.deepEqual(messages, [{ ok: true }, { after: true }])
})

test('the reader drops oversized frames safely without retaining runaway buffers', () => {
  const messages: unknown[] = []
  const read = createJsonRpcFrameReader(message => messages.push(message))
  read('Content-Length: 999999999\r\n\r\npartial')
  read(encodeJsonRpcFrame({ recovered: true }))
  assert.deepEqual(messages, [{ recovered: true }])
})
