/**
 * Mouse-report decoding and the in-app selection engine: the wheel scrolls,
 * left drags paint a reverse-video range whose release copies the text, and
 * batched reports split into the individual events the drag tracker follows.
 *
 * @module dsh-pi/test/mouse
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isMouseReport, isMouseReportRun, mouseWheelDirection, splitMouseReports } from '../src/terminal/chat/mouse.ts'
import { paintSelection, selectionText, SelectionTracker, shiftSelection, wordSpanAt, type SelectionFrame } from '../src/terminal/chat/mouse-selection.ts'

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

test('a coalesced drag splits into individual reports in wire order', () => {
  const reports = splitMouseReports('\x1b[<0;5;3M\x1b[<32;8;3M\x1b[<32;12;4M\x1b[<0;12;4m')
  assert.equal(reports.length, 4)
  assert.deepEqual(reports[0], { button: 0, x: 5, y: 3, release: false })
  assert.deepEqual(reports[1], { button: 32, x: 8, y: 3, release: false })
  assert.deepEqual(reports[2], { button: 32, x: 12, y: 4, release: false })
  assert.deepEqual(reports[3], { button: 0, x: 12, y: 4, release: true })
  assert.equal(isMouseReportRun('\x1b[<0;5;3M\x1b[<32;8;3M'), true, 'a pure run is nothing but reports')
  assert.deepEqual(splitMouseReports('\x1b[<0;5;3Mx'), [], 'trailing garbage keeps the chunk on the key path')
  assert.deepEqual(splitMouseReports('a\x1b[<0;5;3M'), [], 'leading input keeps the chunk on the key path')
  assert.deepEqual(splitMouseReports('\x1b[M !!'), [], 'legacy X10 stays a single pure report')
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

test('word spans join paths and punctuation pairs into one token', () => {
  assert.deepEqual(wordSpanAt('run src/terminal/mouse.ts now', 10), { start: 4, end: 25 }, 'a path selects as one word')
  assert.deepEqual(wordSpanAt('run src/terminal/mouse.ts now', 4), { start: 4, end: 25 }, 'the first cell of the path hits the same span')
  assert.equal(wordSpanAt('run src/terminal/mouse.ts now', 0) !== undefined, true, 'a plain word still hits')
  assert.equal(wordSpanAt('ab   cd', 3), undefined, 'whitespace selects nothing')
  assert.equal(wordSpanAt('short', 40), undefined, 'past the end selects nothing')
})

const frameOf = (lines: string[]): SelectionFrame => ({ lines, offset: 0, width: 80, height: lines.length })
const press = (x: number, y: number) => ({ button: 0, x, y, release: false })
const drag = (x: number, y: number) => ({ button: 32, x, y, release: false })
const release = (x: number, y: number) => ({ button: 0, x, y, release: true })

test('a click without movement selects nothing and copies nothing', () => {
  const tracker = new SelectionTracker()
  const frame = frameOf(['alpha beta'])
  tracker.handle(press(3, 1), frame, 0, () => {})
  const effect = tracker.handle(release(3, 1), frame, 10, () => {})
  assert.equal(effect.copy, undefined)
  assert.equal(tracker.range, undefined)
})

test('releasing a drag copies the covered text and keeps the highlight', () => {
  const tracker = new SelectionTracker()
  const frame = frameOf(['alpha beta', 'gamma delta'])
  tracker.handle(press(1, 1), frame, 0, () => {})
  tracker.handle(drag(6, 2), frame, 30, () => {})
  const effect = tracker.handle(release(6, 2), frame, 60, () => {})
  assert.equal(effect.copy, 'alpha beta\ngamma')
  assert.notEqual(tracker.range, undefined, 'the highlight outlives the copy')
  assert.equal(tracker.dragging, false)
})

test('a double-click press selects the word under the pointer', () => {
  const tracker = new SelectionTracker()
  const frame = frameOf(['open src/chat/mouse.ts please'])
  tracker.handle(press(8, 1), frame, 0, () => {})
  tracker.handle(release(8, 1), frame, 50, () => {})
  tracker.handle(press(8, 1), frame, 200, () => {})
  assert.deepEqual(tracker.range, {
    anchor: { row: 0, column: 5 },
    active: { row: 0, column: 21 },
  }, 'the path highlights as one word')
  const effect = tracker.handle(release(8, 1), frame, 260, () => {})
  assert.equal(effect.copy, 'src/chat/mouse.ts')
})

test('a triple-click press selects the whole row edge-to-edge', () => {
  const tracker = new SelectionTracker()
  const frame = frameOf(['alpha beta tail'])
  for (const at of [0, 150, 300]) {
    tracker.handle(press(3, 1), frame, at, () => {})
    tracker.handle(release(3, 1), frame, at + 40, () => {})
  }
  tracker.handle(press(3, 1), frame, 450, () => {})
  // count resets after the third click cycle — press 4 starts at cell again.
  // Drive a genuine triple: three presses inside the window without intervening clicks elsewhere.
  tracker.clear()
  tracker.handle(press(3, 1), frame, 0, () => {})
  tracker.handle(release(3, 1), frame, 30, () => {})
  tracker.handle(press(3, 1), frame, 100, () => {})
  tracker.handle(release(3, 1), frame, 130, () => {})
  tracker.handle(press(3, 1), frame, 200, () => {})
  assert.deepEqual(tracker.range, {
    anchor: { row: 0, column: 0 },
    active: { row: 0, column: 14 },
  }, 'the row highlights edge-to-edge')
  const effect = tracker.handle(release(3, 1), frame, 240, () => {})
  assert.equal(effect.copy, 'alpha beta tail')
})

test('a modified left press never starts a selection', () => {
  const tracker = new SelectionTracker()
  const frame = frameOf(['alpha beta'])
  tracker.handle({ button: 4, x: 3, y: 1, release: false }, frame, 0, () => {})
  assert.equal(tracker.range, undefined, 'shift+press belongs to the terminal')
  assert.equal(tracker.dragging, false)
})

test('dragging a word selection back across its anchor swaps the pinned end', () => {
  const tracker = new SelectionTracker()
  const frame = frameOf(['beta gamma', 'alpha beta'])
  // Double-click "beta" on the bottom row, then drag up into the row above:
  // the whole press word stays covered and the focus snaps to word starts.
  tracker.handle(press(7, 2), frame, 0, () => {})
  tracker.handle(release(7, 2), frame, 30, () => {})
  tracker.handle(press(7, 2), frame, 120, () => {})
  assert.deepEqual(tracker.range, {
    anchor: { row: 1, column: 6 },
    active: { row: 1, column: 9 },
  }, 'the press word is the initial selection')
  tracker.handle(drag(2, 1), frame, 160, () => {})
  assert.deepEqual(tracker.range, {
    anchor: { row: 1, column: 9 },
    active: { row: 0, column: 0 },
  }, 'crossing upward pins the press word\'s end and covers whole words')
  const effect = tracker.handle(release(2, 1), frame, 200, () => {})
  assert.equal(effect.copy, 'beta gamma\nalpha beta')
})

test('a drag against the bottom edge arms the auto-scroll tick', () => {
  const tracker = new SelectionTracker()
  const frame = frameOf(['row0', 'row1', 'row2', 'row3'])
  tracker.handle(press(2, 1), frame, 0, () => {})
  tracker.handle(drag(3, 4), frame, 30, () => {})
  assert.notEqual(tracker.edge, undefined, 'the edge scroll is armed')
  assert.equal(tracker.edge?.direction, 1)
  tracker.handle(drag(3, 2), frame, 60, () => {})
  assert.equal(tracker.edge, undefined, 'leaving the edge stops the scroll')
  tracker.clear()
  assert.equal(tracker.edge, undefined)
})
