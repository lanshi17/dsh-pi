import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FIND_USAGE, parseFindRequest } from '../src/terminal/chat/workspace/find-request.ts'

test('parseFindRequest reads an optional role scope', () => {
  assert.deepEqual(parseFindRequest('token'), { query: 'token' })
  assert.deepEqual(parseFindRequest('--role tool'), { role: 'tool', query: '' })
  assert.deepEqual(parseFindRequest('--role assistant token meter'), { role: 'assistant', query: 'token meter' })
  assert.deepEqual(parseFindRequest('--role YOU'), { role: 'you', query: '' })
})

test('parseFindRequest rejects a missing or unknown role', () => {
  for (const input of ['--role', '--role ', '--role nope', '--role nope token']) {
    assert.deepEqual(parseFindRequest(input), { error: FIND_USAGE }, input)
  }
})
