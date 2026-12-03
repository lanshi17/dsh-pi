import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTurnUsage, recordStepUsage } from '../src/omp-bridge/usage.js'
// @ts-expect-error Frontend modules are JavaScript outside the TypeScript project.
import { isTurnUsage, turnUsage } from '../omp/dsh-usage.mjs'

const step = (inputTokens: number, outputTokens: number, extra: Record<string, number> = {}) => ({
  inputTokens, outputTokens, ...extra,
})

test('a turn fold starts empty and adds disjoint buckets', () => {
  const totals = createTurnUsage()
  assert.deepEqual(totals, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 })
  recordStepUsage(totals, step(1000, 500))
  assert.deepEqual(totals, { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0, totalTokens: 1500, contextTokens: 1000 })
})

test('cache buckets are separate from input and a provider total is kept', () => {
  const totals = createTurnUsage()
  recordStepUsage(totals, step(10, 5, { cacheReadTokens: 90, cacheWriteTokens: 20, totalTokens: 125 }))
  assert.deepEqual(totals, { input: 10, output: 5, cacheRead: 90, cacheWrite: 20, totalTokens: 125, contextTokens: 120 })
})

test('a missing provider total is derived from the buckets', () => {
  const totals = createTurnUsage()
  recordStepUsage(totals, step(7, 3, { cacheReadTokens: 2 }))
  assert.equal(totals.totalTokens, 12)
})

test('a multi-step turn sums the billable buckets and keeps the newest prompt', () => {
  const totals = createTurnUsage()
  recordStepUsage(totals, step(1000, 500))
  recordStepUsage(totals, step(1600, 120, { cacheReadTokens: 400 }))
  assert.equal(totals.input, 2600)
  assert.equal(totals.output, 620)
  assert.equal(totals.cacheRead, 400)
  assert.equal(totals.totalTokens, 3620)
  // Occupied context is what the model last saw, not the sum of both prompts.
  assert.equal(totals.contextTokens, 2000)
})

test('a step without prompt accounting keeps the previous occupancy', () => {
  const totals = createTurnUsage()
  recordStepUsage(totals, step(900, 100))
  recordStepUsage(totals, step(0, 40))
  assert.equal(totals.contextTokens, 900)
  assert.equal(totals.input, 900)
  assert.equal(totals.output, 140)
})

test('the frontend projection keeps the cost object and drops an absent context', () => {
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  const packet = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, totalTokens: 10 }
  assert.deepEqual(turnUsage(packet, cost), { ...packet, cost })
  assert.equal('contextTokens' in turnUsage(packet, cost), false)
  assert.deepEqual(turnUsage({ ...packet, contextTokens: 5 }, cost), { ...packet, contextTokens: 5, cost })
})

test('a turn without usage projects nothing instead of zeroes', () => {
  assert.equal(turnUsage(undefined, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }), undefined)
  assert.equal(turnUsage(null, {}), undefined)
})

test('the transport accepts complete counts and rejects malformed ones', () => {
  const valid = { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0, totalTokens: 1500 }
  assert.equal(isTurnUsage(valid), true)
  assert.equal(isTurnUsage({ ...valid, contextTokens: 1000 }), true)
  for (const bad of [
    null,
    { ...valid, input: -1 },
    { ...valid, output: Number.NaN },
    { ...valid, cacheRead: '0' },
    { ...valid, totalTokens: Number.POSITIVE_INFINITY },
    { ...valid, contextTokens: 0 },
    {},
  ]) {
    assert.equal(isTurnUsage(bad), false, JSON.stringify(bad))
  }
})
