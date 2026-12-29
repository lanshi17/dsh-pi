/**
 * Double-Enter gesture: two taps interrupt a running turn and flush the queue.
 * @module dsh-pi/test/double-enter
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DOUBLE_ENTER_SETTLE_MS,
  DoubleEnter,
  classifyDoubleEnterInput,
} from '../src/terminal/chat/composer/double-enter.ts'
import { DEFAULT_DOUBLE_ENTER_MS } from '../src/terminal/core/defaults.ts'
import { resolveTuiConfig } from '../src/terminal/core/config.ts'

function harness(options: { windowMs?: number, settleMs?: number } = {}) {
  let now = 0
  let nextId = 1
  const scheduled = new Map<number, { fn: () => void; ms: number }>()
  const fired: number[] = []
  const enter = new DoubleEnter(() => { fired.push(now) }, {
    windowMs: options.windowMs ?? DEFAULT_DOUBLE_ENTER_MS,
    settleMs: options.settleMs ?? DOUBLE_ENTER_SETTLE_MS,
    clock: () => now,
    timers: {
      schedule(fn, ms) {
        const id = nextId++
        scheduled.set(id, { fn, ms })
        return id
      },
      cancel(handle) {
        scheduled.delete(Number(handle))
      },
    },
  })
  return {
    enter,
    at(ms: number) { now = ms },
    scheduled,
    fired,
    fireDue() {
      for (const [id, entry] of [...scheduled]) {
        scheduled.delete(id)
        entry.fn()
      }
    },
  }
}

test('classifies plain Enter, Kitty release/repeat and terminal replies', () => {
  assert.deepEqual(classifyDoubleEnterInput('\r'), { kind: 'enter', event: 'press' })
  assert.deepEqual(classifyDoubleEnterInput('\n'), { kind: 'enter', event: 'press' })
  assert.deepEqual(classifyDoubleEnterInput('\x1b[13u'), { kind: 'enter', event: 'press' })
  assert.deepEqual(classifyDoubleEnterInput('\x1b[13;1:2u'), { kind: 'enter', event: 'repeat' })
  assert.deepEqual(classifyDoubleEnterInput('\x1b[13;1:3u'), { kind: 'enter', event: 'release' })
  assert.deepEqual(classifyDoubleEnterInput('a'), { kind: 'other' })
  assert.deepEqual(classifyDoubleEnterInput('\x1b[<64;10;5M'), { kind: 'terminal-report' })
})

test('two Enter taps within the window fire once after the quiet settle window', () => {
  const h = harness()
  assert.equal(h.enter.handle('\r'), false, 'the first Enter submits normally')
  h.at(60)
  assert.equal(h.enter.handle('\r'), true, 'the second Enter is consumed')
  assert.deepEqual(h.fired, [], 'the action waits for the settle window')
  assert.equal(h.scheduled.size, 1)
  assert.equal([...h.scheduled.values()][0]?.ms, DOUBLE_ENTER_SETTLE_MS)
  h.fireDue()
  assert.deepEqual(h.fired, [60])
  assert.equal(h.enter.handle('\r'), false, 'state resets after firing')
})

test('taps slower than the window are separate first presses', () => {
  const h = harness()
  assert.equal(h.enter.handle('\r'), false)
  h.at(DEFAULT_DOUBLE_ENTER_MS + 50)
  assert.equal(h.enter.handle('\r'), false)
  assert.equal(h.scheduled.size, 0)
  assert.deepEqual(h.fired, [])
  h.at(DEFAULT_DOUBLE_ENTER_MS + 100)
  assert.equal(h.enter.handle('\r'), true)
  h.fireDue()
  assert.deepEqual(h.fired, [DEFAULT_DOUBLE_ENTER_MS + 100])
})

test('another key or a Kitty release between taps resets or preserves correctly', () => {
  const h = harness()
  assert.equal(h.enter.handle('\r'), false)
  h.at(50)
  assert.equal(h.enter.handle('x'), false)
  h.at(100)
  assert.equal(h.enter.handle('\r'), false, 'typing after Enter disarms the first tap')
  assert.equal(h.scheduled.size, 0)

  h.at(500)
  assert.equal(h.enter.handle('\r'), false)
  h.at(540)
  assert.equal(h.enter.handle('\x1b[13;1:3u'), false, 'key-up is ignored, not a reset')
  h.at(560)
  assert.equal(h.enter.handle('\r'), true)
  assert.equal(h.enter.handle('\x1b[13;1:3u'), false, 'the confirming key-up does not cancel')
  assert.equal(h.scheduled.size, 1)
  h.fireDue()
  assert.deepEqual(h.fired, [560])
})

test('a third press or a held key repeat cancels the gesture until the key goes quiet', () => {
  const h = harness()
  assert.equal(h.enter.handle('\r'), false)
  h.at(300)
  assert.equal(h.enter.handle('\r'), true)
  h.at(333)
  assert.equal(h.enter.handle('\r'), true, 'the third press is swallowed and cancels the timer')
  assert.equal(h.scheduled.size, 0)
  h.at(366)
  assert.equal(h.enter.handle('\r'), true)
  h.fireDue()
  assert.deepEqual(h.fired, [], 'a held burst never fires')

  h.at(900)
  assert.equal(h.enter.handle('\r'), false, 'a fresh tap after the burst is quiet starts over')
  h.at(950)
  assert.equal(h.enter.handle('\r'), true)
  h.fireDue()
  assert.deepEqual(h.fired, [950])

  h.at(2_000)
  assert.equal(h.enter.handle('\r'), false)
  h.at(2_300)
  assert.equal(h.enter.handle('\x1b[13;1:2u'), false, 'a typed repeat is never a tap')
  assert.equal(h.scheduled.size, 0)
  h.at(2_350)
  assert.equal(h.enter.handle('\r'), true, 'repeat enters burst mode and swallows siblings')
  assert.equal(h.scheduled.size, 0)
})

test('terminal replies do not disturb an armed tap and zero disables the gesture', () => {
  const h = harness()
  assert.equal(h.enter.handle('\r'), false)
  assert.equal(h.enter.handle('\x1b[<64;10;5M'), false)
  h.at(60)
  assert.equal(h.enter.handle('\r'), true)
  h.fireDue()
  assert.deepEqual(h.fired, [60])

  const off = harness({ windowMs: 0 })
  assert.equal(off.enter.handle('\r'), false)
  off.at(10)
  assert.equal(off.enter.handle('\r'), false)
  assert.equal(off.scheduled.size, 0)
})

test('TUI config exposes the double-Enter window and Esc recall switch', () => {
  const defaults = resolveTuiConfig(undefined)
  assert.equal(defaults.doubleEnterMs, DEFAULT_DOUBLE_ENTER_MS)
  assert.equal(defaults.escRecallsQueue, true)
  const custom = resolveTuiConfig({ doubleEnterMs: 0, escRecallsQueue: false })
  assert.equal(custom.doubleEnterMs, 0)
  assert.equal(custom.escRecallsQueue, false)
})
