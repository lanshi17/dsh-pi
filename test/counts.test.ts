import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCountReader } from '../src/tui/counts.js'

function harness(ttlMs = 2_000): {
  reader: ReturnType<typeof createCountReader>
  calls: { rules: number; memory: number }
  clock: { value: number }
  cwd: { value: string }
} {
  const calls = { rules: 0, memory: 0 }
  const clock = { value: 1_000 }
  const cwd = { value: '/work' }
  const reader = createCountReader({
    cwd: () => cwd.value,
    loadRules: () => {
      calls.rules += 1
      return 3
    },
    loadMemory: () => {
      calls.memory += 1
      return 2
    },
    now: () => clock.value,
    ttlMs,
  })
  return { reader, calls, clock, cwd }
}

test('reuses one count pair inside the TTL', () => {
  const { reader, calls, clock } = harness()
  assert.equal(reader.countRules(), 3)
  assert.equal(reader.countMemory(), 2)
  assert.equal(calls.rules, 1)
  assert.equal(calls.memory, 1)
  clock.value += 500
  assert.equal(reader.countMemory(), 2)
  assert.equal(calls.memory, 1)
})

test('reloads after the TTL and on invalidate', () => {
  const { reader, calls, clock } = harness()
  reader.countRules()
  clock.value += 2_000
  reader.countRules()
  assert.equal(calls.rules, 2)
  reader.invalidate()
  reader.countRules()
  assert.equal(calls.rules, 3)
})

test('reloads when the directory changes', () => {
  const { reader, calls, cwd } = harness()
  reader.countRules()
  cwd.value = '/other'
  reader.countRules()
  assert.equal(calls.rules, 2)
})

test('a zero TTL disables reuse and loader failures read as zero', () => {
  const { reader, calls, clock } = harness(0)
  reader.countRules()
  clock.value += 1
  reader.countRules()
  assert.equal(calls.rules, 2)

  const broken = createCountReader({
    cwd: () => '/work',
    loadRules: () => {
      throw new Error('unreadable')
    },
    loadMemory: () => 4,
    now: () => 0,
  })
  assert.equal(broken.countRules(), 0)
  assert.equal(broken.countMemory(), 4)
})
