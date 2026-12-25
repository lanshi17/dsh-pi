import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session } from '@deepseek-ai/dsh-session'
import { formatCompactTokens, formatTokenArrow } from '../src/terminal/core/tokens.ts'
import { runCompact, runShake } from '../src/terminal/chat/session/context-actions.ts'
import { createFakeContext } from './helpers.js'

test('compaction token notices use a compact arrow', () => {
  assert.equal(formatCompactTokens(999), '999')
  assert.equal(formatCompactTokens(9_500), '9.5K')
  assert.equal(formatCompactTokens(284_000), '284K')
  assert.equal(formatCompactTokens(375_016), '375K')
  assert.equal(formatCompactTokens(1_200_000), '1.2M')
  assert.equal(formatTokenArrow(284_000, 224_000), '284K → 224K tokens')
})

test('/compact is argument-free and dispatches to the host compaction service', async () => {
  const calls: string[][] = []
  let measure = 500
  const fake = createFakeContext({
    tokenMeter: { measure: () => ({ totalTokens: measure, surfaceTokens: measure }) },
    compaction: {
      compactNow: async (agent: unknown, signal: AbortSignal, commandId?: string) => {
        calls.push([String(agent), String(signal.aborted), commandId ?? ''])
        measure = 120
        return { summarySeq: 7 }
      },
    },
  })
  const session = {} as Session
  for (const rawInput of ['soft', 'remote focus on parser', 'shake', 'snapcompact', 'handoff', 'smolscan', 'focus words']) {
    const rejected = await runCompact(fake.ctx, session, rawInput, { agent: 'agent-1' })
    assert.equal(rejected.kind, 'error')
    assert.match(rejected.kind === 'error' ? rejected.text : '', /no arguments/u)
  }
  assert.deepEqual(calls, [])

  const result = await runCompact(fake.ctx, session, '', {
    agent: 'agent-1', commandId: 'cmd-1',
  })
  assert.equal(result.kind, 'success')
  assert.equal(result.kind === 'success' ? result.text : '', '500 → 120 tokens')
  assert.equal(result.kind === 'success' ? result.sourceEventSeq : undefined, 7)
  assert.deepEqual(calls, [['agent-1', 'false', 'cmd-1']])

  const bare = createFakeContext({ tokenMeter: { measure: () => ({ totalTokens: 10, surfaceTokens: 10 }) } })
  const missing = await runCompact(bare.ctx, session, '', { agent: 'agent-1' })
  assert.equal(missing.kind, 'error')
  assert.match(missing.kind === 'error' ? missing.text : '', /compaction service/u)
})

test('/shake rejects arguments and keeps its elision-only contract', async () => {
  const fake = createFakeContext()
  const session = {} as Session
  for (const rawInput of ['elide', 'images', 'thinking', 'anything']) {
    const result = await runShake(fake.ctx, session, rawInput)
    assert.equal(result.kind, 'error')
    assert.match(result.kind === 'error' ? result.text : '', /\/shake/u)
  }
})
