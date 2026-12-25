import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatStatusDuration } from '../src/terminal/core/timing.ts'

test('formatStatusDuration renders whole seconds', () => {
  assert.equal(formatStatusDuration(0), '0s')
  assert.equal(formatStatusDuration(999), '0s')
  assert.equal(formatStatusDuration(1_000), '1s')
  assert.equal(formatStatusDuration(1_900), '1s')
  assert.equal(formatStatusDuration(59_999), '59s')
  assert.equal(formatStatusDuration(60_000), '1m00s')
  assert.equal(formatStatusDuration(123_400), '2m03s')
  assert.equal(formatStatusDuration(-500), '0s')
})
