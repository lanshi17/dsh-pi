/**
 * Exit-boundary checkpoint: the app must not rely on the projection cache's
 * fire-and-forget disposal write, or a pinned `/title` is lost for the next
 * `/resume` listing.
 * @module dsh-pi/test/checkpoint
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import { checkpointSessionCache } from '../src/terminal/chat/session/checkpoint.ts'

const session = { id: 'main-session-1' } as unknown as Session

function contextWith(cache: unknown): Context {
  return {
    get: (name: string) => (name === 'sessionProjectionCache' ? cache : undefined),
  } as unknown as Context
}

test('the exit checkpoint writes the leaving session once', async () => {
  const written: unknown[] = []
  await checkpointSessionCache(contextWith({ write: async (value: unknown) => { written.push(value) } }), session, { warn() {} })
  assert.deepEqual(written, [session])
})

test('a failed checkpoint is logged, never thrown', async () => {
  const warnings: unknown[][] = []
  await checkpointSessionCache(
    contextWith({ write: async () => { throw new Error('disk full') } }),
    session,
    { warn: (...args) => { warnings.push(args) } },
  )
  assert.equal(warnings.length, 1)
  assert.match(String(warnings[0]?.[0]), /main-session-1.*disk full/u)
})

test('a profile without the projection cache is a no-op', async () => {
  const warnings: unknown[][] = []
  await checkpointSessionCache(contextWith(undefined), session, { warn: (...args) => { warnings.push(args) } })
  assert.equal(warnings.length, 0)
})
