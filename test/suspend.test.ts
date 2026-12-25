/**
 * Suspend ordering: the terminal is released before the child runs and always
 * restored, including when the child throws.
 * @module dsh-pi/test/suspend
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withSuspendedUi, type SuspendHost } from '../src/terminal/chat/session/suspend.ts'

function host(events: string[], disposed = false): SuspendHost {
  return {
    isDisposed: () => disposed,
    drain: async () => { events.push('drain') },
    stop: () => { events.push('stop') },
    leave: () => { events.push('leave') },
    enter: () => { events.push('enter') },
    start: () => { events.push('start') },
    renderFull: () => { events.push('render-full') },
    focus: () => { events.push('focus') },
  }
}

test('withSuspendedUi releases before the child and restores after it', async () => {
  const events: string[] = []
  const result = await withSuspendedUi(host(events), () => {
    events.push('child')
    return 'ok'
  })
  assert.equal(result, 'ok')
  assert.deepEqual(events, ['drain', 'stop', 'leave', 'child', 'enter', 'start', 'render-full', 'focus'])
})

test('withSuspendedUi supports an async child', async () => {
  const events: string[] = []
  const result = await withSuspendedUi(host(events), async () => {
    await Promise.resolve()
    events.push('child')
    return 7
  })
  assert.equal(result, 7)
  assert.equal(events.at(-4), 'enter')
})

test('withSuspendedUi skips restoration while the terminal is disposing', async () => {
  const events: string[] = []
  await withSuspendedUi(host(events, true), () => { events.push('child') })
  assert.deepEqual(events, ['drain', 'stop', 'leave', 'child'])
})

test('withSuspendedUi restores the terminal when the child throws', async () => {
  const events: string[] = []
  await assert.rejects(withSuspendedUi(host(events), () => {
    events.push('child')
    throw new Error('editor exploded')
  }), /editor exploded/u)
  assert.deepEqual(events, ['drain', 'stop', 'leave', 'child', 'enter', 'start', 'render-full', 'focus'])
})
