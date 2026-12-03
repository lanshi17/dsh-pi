import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readRequest } from '../src/omp-bridge/protocol.js'

test('bridge requests carry model and skill lookups without a turn', () => {
  assert.deepEqual(readRequest(JSON.stringify({ type: 'models', id: 'a' })), { type: 'models', id: 'a' })
  assert.deepEqual(readRequest(JSON.stringify({ type: 'skills', id: 'b' })), { type: 'skills', id: 'b' })
  assert.deepEqual(
    readRequest(JSON.stringify({ type: 'select-model', id: 'c', provider: 'fake', model: 'other-model' })),
    { type: 'select-model', id: 'c', provider: 'fake', model: 'other-model' },
  )
  assert.deepEqual(
    readRequest(JSON.stringify({ type: 'select-model', id: 'd', provider: 'fake', model: 'm', reasoningEffort: 'high' })),
    { type: 'select-model', id: 'd', provider: 'fake', model: 'm', reasoningEffort: 'high' },
  )
  assert.deepEqual(readRequest(JSON.stringify({ type: 'skill', id: 'e', name: 'proof-skill' })), { type: 'skill', id: 'e', name: 'proof-skill' })
})

test('bridge rejects malformed model and skill requests with a correlated error', () => {
  const invalid = [
    { type: 'select-model', id: 'x', provider: '', model: 'm' },
    { type: 'select-model', id: 'x', provider: 'p', model: '' },
    { type: 'select-model', id: 'x', provider: 'p', model: 'm', reasoningEffort: 1 },
    { type: 'skill', id: 'x', name: '../escape' },
    { type: 'skill', id: 'x', name: 'Not Snake Case' },
  ]
  for (const request of invalid) {
    const parsed = readRequest(JSON.stringify(request))
    assert.equal(parsed.type, 'error', JSON.stringify(request))
    assert.equal('id' in parsed ? parsed.id : undefined, 'x')
  }
  assert.equal(readRequest(JSON.stringify({ type: 'skill', id: 'x', name: 'ok-name' })).type, 'skill')
})

test('bridge requests carry a session listing without a turn', () => {
  assert.deepEqual(readRequest(JSON.stringify({ type: 'sessions', id: 'a' })), { type: 'sessions', id: 'a' })
  const anonymous = readRequest(JSON.stringify({ type: 'sessions' }))
  assert.equal(anonymous.type, 'error')
})
