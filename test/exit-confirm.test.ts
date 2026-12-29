/**
 * The `Ctrl+C` exit guard: two taps leave, the wait between them is unbounded,
 * and one keystroke — a held key, a burst, or a key-up — never confirms itself.
 *
 * @module dsh-pi/test/exit-confirm
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  EXIT_CONFIRM_REPEAT_MS,
  EXIT_CONFIRM_SETTLE_MS,
  ExitConfirm,
  interruptEvent,
  isInterruptBurst,
  isTerminalReport,
  type ExitPress,
} from '../src/terminal/chat/session/exit-confirm.ts'

/** A state machine on a hand-driven clock. */
function guard(): { confirm: ExitConfirm; at: (ms: number) => void } {
  let clock = 0
  const confirm = new ExitConfirm(() => clock)
  return { confirm, at: (ms: number) => { clock = ms } }
}

/** One tap: key down at `start`, key up 60ms later, then the settle window. */
function tap(confirm: ExitConfirm, at: (ms: number) => void, start: number): ExitPress {
  at(start)
  const pressed = confirm.press('press')
  at(start + 60)
  assert.equal(confirm.press('release'), 'ignored', 'a key-up is never a press')
  at(start + 60 + EXIT_CONFIRM_SETTLE_MS)
  return pressed
}

test('the first tap arms and the second one leaves', () => {
  const { confirm, at } = guard()
  assert.equal(confirm.isArmed, false)
  assert.equal(tap(confirm, at, 0), 'arm')
  assert.equal(confirm.isArmed, true, 'the reminder row has something to show')
  assert.equal(tap(confirm, at, 1_000), 'confirm', 'the second tap is a real press')
  assert.equal(confirm.settle(), true, 'and it leaves once the settle window is quiet')
  assert.equal(confirm.isArmed, false)
  assert.equal(confirm.press(), 'arm', 'the next session-ending attempt starts over')
})

test('the confirming tap may come as late as the user likes', () => {
  const { confirm, at } = guard()
  assert.equal(confirm.press(), 'arm')
  at(60_000)
  assert.equal(confirm.press(), 'confirm', 'a minute later is still a confirmation')
  assert.equal(confirm.settle(), true)
})

test('a keystroke delivered twice in one burst never confirms itself', () => {
  const { confirm, at } = guard()
  assert.equal(confirm.press(), 'arm')
  at(EXIT_CONFIRM_REPEAT_MS - 1)
  assert.equal(confirm.press(), 'repeat')
  assert.equal(confirm.isArmed, true, 'the reminder stays up while the repeat arrives')
  at(EXIT_CONFIRM_REPEAT_MS * 2)
  assert.equal(confirm.press(), 'confirm')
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
  assert.equal(confirm.press(), 'confirm', 'a press after the burst pauses is a real one')
  assert.equal(confirm.settle(), true)
})

// The reported failure: the first autorepeat of a held key arrives after the
// keyboard's repeat delay — 250–660ms — which is slower than a hand taps.
test('a hold whose first repeat arrives after the repeat delay never leaves', () => {
  const { confirm, at } = guard()
  at(0)
  assert.equal(confirm.press(), 'arm')
  at(500)
  assert.equal(confirm.press(), 'confirm', 'the first repeat looks like a second press')
  at(533)
  assert.equal(confirm.press(), 'repeat', 'the next repeat gives the confirmation up')
  assert.equal(confirm.settle(), false, 'and no exit may fire while the key is still down')
  for (let ms = 566; ms <= 2_000; ms += 33) {
    at(ms)
    assert.notEqual(confirm.press(), 'confirm')
    assert.equal(confirm.isArmed, true, 'holding Ctrl+C only ever arms the exit')
  }
})

test('a held key that the terminal types as a repeat never confirms', () => {
  const { confirm, at } = guard()
  at(0)
  assert.equal(confirm.press(), 'arm')
  for (let ms = 500; ms <= 2_000; ms += 500) {
    at(ms)
    assert.equal(confirm.press('repeat'), 'repeat', 'an event-typed repeat is not a press')
  }
  assert.equal(confirm.settle(), false)
})

test('a key-up never arms, never confirms, and never drops a confirmation', () => {
  const { confirm, at } = guard()
  at(0)
  assert.equal(confirm.press('release'), 'ignored', 'a release alone arms nothing')
  assert.equal(confirm.isArmed, false)
  at(100)
  assert.equal(confirm.press(), 'arm')
  at(400)
  assert.equal(confirm.press(), 'confirm', 'the press takes the tap')
  at(700)
  assert.equal(confirm.press('release'), 'ignored', 'the key-up of the confirming tap')
  assert.equal(confirm.settle(), true, 'still leaves: the tap was complete')
})

test('a single tap held down past the burst window does not leave on its own', () => {
  const { confirm, at } = guard()
  at(0)
  assert.equal(confirm.press(), 'arm')
  // Kitty-protocol terminals report the key-up of that same press; legacy
  // terminals stay silent, which is what the settle window covers.
  at(400)
  assert.equal(confirm.press('release'), 'ignored')
  assert.equal(confirm.settle(), false)
})

test('a fast double tap leaves when the terminal reports key-ups', () => {
  const { confirm, at } = guard()
  at(0)
  assert.equal(confirm.press(), 'arm')
  at(60)
  assert.equal(confirm.press('release'), 'ignored')
  at(100)
  assert.equal(confirm.press(), 'confirm', 'two taps 100ms apart are still two taps')
  at(160)
  assert.equal(confirm.press('release'), 'ignored')
  assert.equal(confirm.settle(), true)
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
  assert.equal(confirm.press(), 'confirm')
  assert.equal(confirm.settle(), true)
})

test('a keystroke between the confirmation and the settle window calls the exit off', () => {
  const { confirm, at } = guard()
  assert.equal(confirm.press(), 'arm')
  at(1_000)
  assert.equal(confirm.press(), 'confirm')
  assert.equal(confirm.disarm(), true)
  assert.equal(confirm.settle(), false, 'the timer fires into nothing')
  assert.equal(confirm.isArmed, false, 'and the next Ctrl+C arms again')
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

test('the event type a chunk reports decides what the chunk means', () => {
  assert.equal(interruptEvent('\x03'), 'press', 'legacy key-down')
  assert.equal(interruptEvent('\x03\x03'), 'repeat', 'held key coalesced into one chunk')
  assert.equal(interruptEvent('\x1b[99;5u'), 'press', 'Kitty protocol key-down')
  assert.equal(interruptEvent('\x1b[99;5:2u'), 'repeat', 'Kitty protocol autorepeat')
  assert.equal(interruptEvent('\x1b[99;5:3u'), 'release', 'Kitty protocol key-up')
})
