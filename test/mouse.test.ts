/**
 * Mouse-report decoding: the wheel is the only mouse input the transcript
 * consumes, and every other report must still be recognised so a click cannot
 * be typed into the editor. Presses, releases and (never requested) motion are
 * all non-events: selecting text stays the terminal's job.
 *
 * @module dsh-pi/test/mouse
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isMouseReport, mouseWheelDirection } from '../src/terminal/chat/mouse.ts'

test('the wheel is decoded from SGR and legacy reports', () => {
  assert.equal(mouseWheelDirection('\x1b[<64;10;5M'), -1, 'SGR wheel up')
  assert.equal(mouseWheelDirection('\x1b[<65;10;5M'), 1, 'SGR wheel down')
  assert.equal(mouseWheelDirection('\x1b[<68;10;5M'), -1, 'shift+wheel up keeps the notch')
  assert.equal(mouseWheelDirection('\x1b[<81;10;5M'), 1, 'ctrl+wheel down keeps the notch')
  assert.equal(mouseWheelDirection(`\x1b[M${String.fromCharCode(32 + 64)}!!`), -1, 'X10 wheel up')
  assert.equal(mouseWheelDirection(`\x1b[M${String.fromCharCode(32 + 65)}!!`), 1, 'X10 wheel down')
})

test('non-wheel reports and typed text are not wheel notches', () => {
  assert.equal(mouseWheelDirection('\x1b[<0;10;5M'), undefined, 'left press')
  assert.equal(mouseWheelDirection('\x1b[<0;10;5m'), undefined, 'left release')
  assert.equal(mouseWheelDirection('\x1b[<35;10;5M'), undefined, 'motion')
  assert.equal(mouseWheelDirection('\x1b[<66;10;5M'), undefined, 'horizontal wheel')
  assert.equal(mouseWheelDirection('abc'), undefined)
  assert.equal(mouseWheelDirection('/model'), undefined)
})

test('every mouse report is recognised so it can be swallowed', () => {
  for (const report of ['\x1b[<0;10;5M', '\x1b[<0;10;5m', '\x1b[<64;10;5M', '\x1b[<35;10;5M']) {
    assert.equal(isMouseReport(report), true, report)
  }
  assert.equal(isMouseReport(`\x1b[M${String.fromCharCode(32)}!!`), true, 'legacy X10 report')
  assert.equal(isMouseReport('hello'), false)
  assert.equal(isMouseReport('\x1b[5~'), false, 'PageUp is a key, not a report')
  assert.equal(isMouseReport('\x1b[<64;10;5M\x1b[5~'), false, 'a mixed chunk stays on the key path')
})
