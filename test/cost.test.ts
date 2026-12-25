/**
 * `/cost` estimation: usage summing, price table parsing and the report.
 * @module dsh-pi/test/cost
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  costBreakdown,
  costReport,
  estimateCost,
  formatTokens,
  formatUsd,
  readPricing,
} from '../src/shared/runtime/cost.ts'

test('readPricing keeps valid entries and drops malformed ones', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-cost-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const file = join(dir, 'pricing.json')
  assert.deepEqual(readPricing(file), {})
  writeFileSync(file, '{not json')
  assert.deepEqual(readPricing(file), {})
  writeFileSync(file, JSON.stringify({
    'a/m': { input: 0.5, output: 2, cacheRead: 0.05 },
    'b/n': { input: 'x', output: 1 },
    'c/o': { input: 1 },
    bad: 3,
  }))
  assert.deepEqual(readPricing(file), { 'a/m': { input: 0.5, output: 2, cacheRead: 0.05 } })
})

test('estimateCost applies per-million prices and formats the report', () => {
  const price = { input: 0.5, output: 2, cacheRead: 0.05 }
  assert.equal(estimateCost({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, price), 0.5)
  assert.equal(estimateCost({ input: 0, output: 1_000_000, cacheRead: 0, cacheWrite: 0 }, price), 2)
  assert.equal(estimateCost({ input: 0, output: 0, cacheRead: 1_000_000, cacheWrite: 0 }, price), 0.05)
  assert.equal(formatUsd(0.01234), '$0.0123')
  assert.equal(formatUsd(2.5), '$2.50')
  assert.equal(formatTokens(1234567), '1,234,567')

  const report = costReport({ input: 1_000_000, output: 500_000, cacheRead: 0, cacheWrite: 0 }, price, 'a/m', '/tmp/pricing.json')
  assert.equal(report[0], '$1.50 estimated · a/m')
  assert.match(report.join('\n'), /input 1,000,000 × \$0\.5000\/M/u)
  assert.match(report.join('\n'), /output 500,000 × \$2\.00\/M/u)
  assert.match(report.join('\n'), /prices from \/tmp\/pricing\.json/u)

  const missing = costReport({ input: 10, output: 2, cacheRead: 0, cacheWrite: 0 }, undefined, 'a/m', '/tmp/pricing.json')
  assert.match(missing[0]!, /No price for a\/m in \/tmp\/pricing\.json/u)
  assert.match(missing[2]!, /Recorded tokens: input 10/u)
})

test('costBreakdown aggregates steps by turn', () => {
  const byStep = new Map<string, { inputTokens: number, outputTokens: number, cacheReadTokens?: number }>([
    ['1:1', { inputTokens: 1000, outputTokens: 500 }],
    ['1:2', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }],
    ['2:1', { inputTokens: 500, outputTokens: 250 }],
  ])
  const lines = costBreakdown(byStep, { input: 1, output: 2 })
  assert.equal(lines.length, 2)
  assert.match(lines[0]!, /^turn 1: \$0\.0020 · in 1,000 out 500$/u)
  assert.match(lines[1]!, /^turn 2: \$0\.0010 · in 500 out 250$/u)
})
