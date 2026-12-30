/**
 * Goal-round compaction: idle compaction fires once after each admitted goal
 * round, only for an active armed goal with rounds left.
 * @module dsh-pi/test/goal-compaction
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { registerGoalRoundCompaction } from '../src/app/goal-compaction.ts'
import { builtinPlugin, activeBuiltinPlugins } from '../src/app/builtin-plugins.ts'
import { resolveConfig } from '../src/shared/config/config.ts'
import type { LoggerLike } from '../src/shared/contracts/contracts.ts'
import { createFakeContext } from './helpers.ts'

interface GoalFixture {
  readonly id: string
  readonly phase: string
  readonly activation: string
  readonly roundsStarted: number
  readonly maxGoalRounds: number
}

function fixture(initial: GoalFixture | undefined) {
  let goal = initial
  const compactions: { agent: unknown; signal: AbortSignal }[] = []
  const session = { id: 'session-goal' }
  const agent = { session, status: 'idle' } as unknown as Agent
  const fake = createFakeContext({
    goals: { get: () => goal },
    compaction: {
      compactNow(agent: Agent, signal: AbortSignal) {
        compactions.push({ agent, signal })
        return Promise.resolve(null)
      },
    },
  })
  const dispose = registerGoalRoundCompaction(fake.ctx, fake.ctx.logger as unknown as LoggerLike)
  return {
    fake,
    agent,
    session,
    compactions,
    setGoal(next: GoalFixture | undefined) {
      goal = next
    },
    idle() {
      fake.emit('agent/status', { agent, status: 'idle' })
    },
    dispose,
  }
}

const active: GoalFixture = {
  id: 'goal-1', phase: 'active', activation: 'armed', roundsStarted: 1, maxGoalRounds: 5,
}

test('goal round compaction runs once after each admitted active goal round', () => {
  const run = fixture(active)
  try {
    run.idle()
    assert.equal(run.compactions.length, 1)
    assert.equal(run.compactions[0]?.agent, run.agent)
    assert.ok(run.compactions[0]?.signal instanceof AbortSignal)

    run.idle()
    assert.equal(run.compactions.length, 1, 'the same round does not compact twice')

    run.setGoal({ ...active, roundsStarted: 2 })
    run.fake.emit('agent/status', { agent: run.agent, status: 'running' })
    assert.equal(run.compactions.length, 1, 'a running transition never compacts')
    run.idle()
    assert.equal(run.compactions.length, 2, 'the next round compacts again')
  } finally {
    run.dispose()
  }
})

test('goal round compaction skips finished, stopped, exhausted and missing goals', () => {
  const run = fixture(active)
  try {
    run.setGoal(undefined)
    run.idle()
    assert.equal(run.compactions.length, 0)

    for (const goal of [
      { ...active, id: 'goal-complete', phase: 'complete', activation: 'disarmed' },
      { ...active, id: 'goal-paused', phase: 'paused', activation: 'disarmed' },
      { ...active, id: 'goal-blocked', phase: 'blocked', activation: 'disarmed' },
      { ...active, id: 'goal-disarmed', phase: 'active', activation: 'disarmed' },
      { ...active, id: 'goal-exhausted', roundsStarted: 5, maxGoalRounds: 5 },
    ]) {
      run.setGoal(goal)
      run.idle()
    }
    assert.equal(run.compactions.length, 0)
  } finally {
    run.dispose()
  }
})

test('a missing compaction service degrades to a no-op and failures warn without throwing', async () => {
  const agent = { session: { id: 's' }, status: 'idle' } as unknown as Agent
  const noService = createFakeContext({ goals: { get: () => active } })
  const noServiceDispose = registerGoalRoundCompaction(noService.ctx, noService.ctx.logger as unknown as LoggerLike)
  try {
    noService.emit('agent/status', { agent, status: 'idle' })
    assert.equal(noService.warnings.length, 0)
  } finally {
    noServiceDispose()
  }

  const failing = createFakeContext({
    goals: { get: () => active },
    compaction: { compactNow: () => Promise.reject(new Error('summary failed')) },
  })
  const failingDispose = registerGoalRoundCompaction(failing.ctx, failing.ctx.logger as unknown as LoggerLike)
  try {
    failing.emit('agent/status', { agent, status: 'idle' })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.match(String(failing.warnings[0]?.[0]), /goal round compaction failed: summary failed/u)
  } finally {
    failingDispose()
  }
})

test('goal round compaction is a default-on built-in plugin with a config toggle', () => {
  assert.equal(resolveConfig({}).goalRoundCompaction, true)
  assert.equal(resolveConfig({ goalRoundCompaction: false }).goalRoundCompaction, false)
  assert.equal(builtinPlugin('goal-round-compaction')?.configKey, 'goalRoundCompaction')
  assert.equal(activeBuiltinPlugins(resolveConfig({})).has('goal-round-compaction'), true)
  assert.equal(
    activeBuiltinPlugins(resolveConfig({ goalRoundCompaction: false })).has('goal-round-compaction'),
    false,
  )
})
