import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { settleTreeWork } from '../src/omp-bridge/tree-work.ts'

function fakeAgent(status: 'idle' | 'running', seq: number, whenIdle: () => Promise<void>): Agent {
  return { status, session: { seq }, whenIdle } as unknown as Agent
}

test('settling native tree work stops as soon as the request aborts', async () => {
  const controller = new AbortController()
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<boolean>()
  let idleCalls = 0
  const agent = fakeAgent('idle', 4, async () => { idleCalls++ })
  const pending = settleTreeWork(agent, {
    waitForTreeWork: async () => {
      started.resolve()
      return await release.promise
    },
  }, controller.signal)
  await started.promise
  controller.abort()
  assert.equal(await pending, false)
  assert.equal(idleCalls, 1)
  release.resolve(false)
})

test('settling native tree work rechecks the root until no child work remains', async () => {
  const agent = fakeAgent('idle', 7, async () => {})
  let waits = 0
  const settled = await settleTreeWork(agent, {
    waitForTreeWork: async () => {
      waits++
      return waits === 1
    },
  }, new AbortController().signal)
  assert.equal(settled, true)
  assert.equal(waits, 2)
})

test('settling native tree work does not wait when the request is already aborted', async () => {
  const controller = new AbortController()
  controller.abort()
  let waited = false
  const agent = fakeAgent('idle', 1, async () => {})
  const settled = await settleTreeWork(agent, {
    waitForTreeWork: async () => {
      waited = true
      return true
    },
  }, controller.signal)
  assert.equal(settled, false)
  assert.equal(waited, false)
})
