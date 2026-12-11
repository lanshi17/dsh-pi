/**
 * Mouse-report decoding: the wheel is the only mouse input the transcript
 * consumes, and every other report must still be recognised so a click cannot
 * be typed into the editor.
 *
 * @module dsh-pi/test/mouse
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isMouseReport, mouseWheelDirection } from '../src/terminal/chat/mouse.ts'
import { isSelectionMotion, isSelectionPress, isSelectionRelease, paintSelection, selectionPoint, selectionText, shiftSelection } from '../src/terminal/chat/mouse-selection.ts'

test('the wheel is decoded from SGR and legacy reports', () => {
  assert.equal(mouseWheelDirection('\x1b[<64;10;5M'), -1, 'SGR wheel up')
  assert.equal(mouseWheelDirection('\x1b[<65;10;5M'), 1, 'SGR wheel down')
  assert.equal(mouseWheelDirection('\x1b[<68;10;5M'), -1, 'shift+wheel up keeps the notch')
  assert.equal(mouseWheelDirection('\x1b[<81;10;5M'), 1, 'ctrl+wheel down keeps the notch')
  assert.equal(mouseWheelDirection(`\x1b[M${String.fromCharCode(32 + 64)}!!`), -1, 'X10 wheel up')
  assert.equal(mouseWheelDirection(`\x1b[M${String.fromCharCode(32 + 65)}!!`), 1, 'X10 wheel down')
  assert.deepEqual(selectionPoint({ button: 0, x: 3, y: 4, release: false }), { row: 3, column: 2 })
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

test('selection paint and text extraction follow reading order', () => {
  const rows = [
    { row: 2, text: 'alpha beta' },
    { row: 3, text: 'gamma delta' },
    { row: 4, text: 'epsilon' },
  ]
  const range = { anchor: { row: 4, column: 2 }, active: { row: 2, column: 6 } }
  assert.equal(selectionText(rows, range), 'beta\ngamma delta\neps')
  const painted = paintSelection(rows.map(row => row.text), { anchor: { row: 2, column: 2 }, active: { row: 0, column: 6 } }, text => `<${text}>`)
  assert.equal(painted[0], 'alpha <beta>')
  assert.equal(painted[1], '<gamma delta>')
  assert.equal(painted[2], '<eps>ilon')
})

test('a drag range moves into row-indexed painting without touching columns', () => {
  const range = { anchor: { row: 5, column: 2 }, active: { row: 7, column: 9 } }
  assert.deepEqual(shiftSelection(range, -4), {
    anchor: { row: 1, column: 2 },
    active: { row: 3, column: 9 },
  })
  // Paint is row-indexed, so a range reported in screen rows highlights the
  // same text the clipboard gets once both are moved by the chrome offset.
  const rows = ['zero', 'alpha beta', 'gamma delta', 'eps']
  const painted = paintSelection(rows, shiftSelection(range, -4), text => `<${text}>`)
  assert.equal(painted[1], 'al<pha beta>')
  assert.equal(painted[3], '<eps>')
})

test('selection strips styling from copied text and from the highlighted run', () => {
  const styled = '\x1b[2malpha\x1b[0m \x1b[32mbeta\x1b[0m'
  const rows = [{ row: 0, text: styled }]
  const range = { anchor: { row: 0, column: 6 }, active: { row: 0, column: 9 } }
  assert.equal(selectionText(rows, range), 'beta')
  // The surrounding rows keep their colors; the highlighted run carries none,
  // so the reverse video cannot be cut short by a nested reset.
  const [painted = ''] = paintSelection([styled], range, text => `<${text}>`)
  assert.ok(painted.startsWith('\x1b[2malpha\x1b[0m \x1b[32m'), painted)
  assert.ok(painted.endsWith('<beta>'), 'the highlighted run keeps no styling of its own')
  assert.ok(!painted.includes('<\x1b[32m'), 'the highlight is not cut short by a nested reset')
})

test('a selection across the editor cursor marker highlights and copies only visible text', () => {
  const line = 'draft\x1b_pi:c\x07copy'
  const range = { anchor: { row: 0, column: 0 }, active: { row: 0, column: 8 } }
  assert.equal(selectionText([{ row: 0, text: line }], range), 'draftcopy')
  assert.deepEqual(paintSelection([line], range, text => `<${text}>`), ['<draft>\x1b_pi:c\x07<copy>'])
})

test('selection reports distinguish press drag and release', () => {
  assert.equal(isSelectionPress({ button: 0, x: 1, y: 1, release: false }), true)
  assert.equal(isSelectionMotion({ button: 32, x: 1, y: 1, release: false }), true)
  assert.equal(isSelectionRelease({ button: 3, x: 1, y: 1, release: true }), true)
  assert.equal(isSelectionPress({ button: 1, x: 1, y: 1, release: false }), false)
})
