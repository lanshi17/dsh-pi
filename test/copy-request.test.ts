import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COPY_USAGE, parseCopyRequest } from '../src/terminal/chat/composer/copy-request.ts'

test('parseCopyRequest defaults to the latest answer and reads indices', () => {
  assert.deepEqual(parseCopyRequest(''), { kind: 'answer', position: 1 })
  assert.deepEqual(parseCopyRequest(' 2 '), { kind: 'answer', position: 2 })
  assert.deepEqual(parseCopyRequest('99999999999999999999'), { error: COPY_USAGE })
  assert.deepEqual(parseCopyRequest('0'), { error: COPY_USAGE })
  assert.deepEqual(parseCopyRequest('1.5'), { error: COPY_USAGE })
})

test('parseCopyRequest reads code selectors by position or language', () => {
  assert.deepEqual(parseCopyRequest('code'), { kind: 'code', selector: '' })
  assert.deepEqual(parseCopyRequest('CODE 2'), { kind: 'code', selector: '2' })
  assert.deepEqual(parseCopyRequest('code ts'), { kind: 'code', selector: 'ts' })
  assert.deepEqual(parseCopyRequest('code 0'), { error: COPY_USAGE })
  assert.deepEqual(parseCopyRequest('codex'), { error: COPY_USAGE })
})

test('the clipboard probe accepts only a standalone test argument', () => {
  assert.deepEqual(parseCopyRequest(' TEST '), { kind: 'test' })
  assert.deepEqual(parseCopyRequest('test extra'), { error: COPY_USAGE })
  assert.deepEqual(parseCopyRequest('code test'), { kind: 'code', selector: 'test' })
})
