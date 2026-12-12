/**
 * The `Ctrl+C` exit guard: two presses leave, the wait between them is
 * unbounded, and only the bytes of one keystroke are swallowed.
 *
 * @module dsh-pi/test/exit-confirm
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EXIT_CONFIRM_REPEAT_MS, ExitConfirm, isInterruptBurst, isTerminalReport } from '../src/terminal/chat/exit-confirm.ts'

/** A state machine on a hand-driven clock. */
function guard(): { confirm: ExitConfirm; at: (ms: number) => void; now: () => number } {
  let clock = 0
  const confirm = new ExitConfirm(() => clock)
  return { confirm, at: (ms: number) => { clock = ms }, now: () => clock }
}

test('the first press arms and the second one leaves', () => {
  const { confirm, at } = guard()
  assert.equal(confirm.isArmed, false)
  assert.equal(confirm.press(), 'arm')
  assert.equal(confirm.isArmed, true, 'the reminder row has something to show')
  at(10_000)
  assert.equal(confirm.press(), 'exit')
  assert.equal(confirm.isArmed, false)
  assert.equal(confirm.press(), 'arm', 'the next session-ending attempt starts over')
})

test('the confirming press may come as late as the user likes', () => {
  const { confirm, at } = guard()
  assert.equal(confirm.press(), 'arm')
  at(60_000)
  assert.equal(confirm.press(), 'exit', 'a minute later is still a confirmation')
})

test('a keystroke delivered twice in one burst never confirms itself', () => {
  const { confirm, at } = guard()
  assert.equal(confirm.press(), 'arm')
  at(EXIT_CONFIRM_REPEAT_MS - 1)
  assert.equal(confirm.press(), 'repeat')
  assert.equal(confirm.isArmed, true, 'the reminder stays up while the repeat arrives')
  at(EXIT_CONFIRM_REPEAT_MS * 2)
  assert.equal(confirm.press(), 'exit')
})

test('a burst faster than a hand can press keeps waiting', () => {
  const { confirm, at } = guard()
  assert.equal(confirm.press(), 'arm')
  for (let ms = 20; ms <= 100; ms += 20) {
    at(ms)
    assert.equal(confirm.press(), 'repeat')
  }
  assert.equal(confirm.isArmed, true)
  at(240)
  assert.equal(confirm.press(), 'exit', 'a press after the burst pauses is a real one')
})

test('any other keystroke disarms and needs a fresh arming', () => {
  const { confirm, at } = guard()
  assert.equal(confirm.press(), 'arm')
  assert.equal(confirm.disarm(), true)
  assert.equal(confirm.isArmed, false)
  assert.equal(confirm.disarm(), false, 'nothing armed, nothing to repaint')
  at(5_000)
  assert.equal(confirm.press(), 'arm')
  at(9_000)
  assert.equal(confirm.press(), 'exit')
})

test('a chunk of interrupt bytes is one keystroke, and terminal replies are not keystrokes', () => {
  assert.equal(isInterruptBurst('\x03'), true)
  assert.equal(isInterruptBurst('\x03\x03'), true)
  assert.equal(isInterruptBurst('\x03a'), false)
  assert.equal(isInterruptBurst('c'), false)

  assert.equal(isTerminalReport('\x1b[<64;10;5M'), true, 'wheel notch')
  assert.equal(isTerminalReport('\x1b[6;16;8t'), true, 'cell-size report')
  assert.equal(isTerminalReport('\x1b[?1;2c'), true, 'primary device attributes')
  assert.equal(isTerminalReport('\x1b[12;40R'), true, 'cursor-position reply')
  assert.equal(isTerminalReport('a'), false)
  assert.equal(isTerminalReport('\x03'), false)
})
