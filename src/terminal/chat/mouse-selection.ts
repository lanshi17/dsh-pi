/**
 * Fullscreen mouse text selection: maps terminal cells into the transcript
 * viewport, reconstructs plain text, and renders the drag range in reverse
 * video. The terminal cannot create a native selection while mouse reporting
 * is enabled, so the application owns the highlight and the OSC 52 write.
 * @module dsh-pi/terminal/chat/mouse-selection
 */

import { CURSOR_MARKER, visibleWidth } from '@earendil-works/pi-tui'
import { skipAnsiSequence, stripAnsi } from '../components/text.ts'
import type { MouseReport } from './mouse.ts'
import { MOUSE_LEFT, MOUSE_MOTION } from './mouse.ts'

/** One terminal-cell point, zero-based internally. */
export interface SelectionPoint {
  readonly row: number
  readonly column: number
}

/** Current drag endpoints in visible screen rows. */
export interface SelectionRange {
  readonly anchor: SelectionPoint
  readonly active: SelectionPoint
}

/** Whether a mouse report is a left press that can start a selection. */
export function isSelectionPress(report: MouseReport): boolean {
  return !report.release && (report.button & 3) === MOUSE_LEFT && (report.button & MOUSE_MOTION) === 0
}

/** Whether a mouse report is drag motion relevant to an active selection. */
export function isSelectionMotion(report: MouseReport): boolean {
  return !report.release && (report.button & MOUSE_MOTION) !== 0
}

/** Whether a report completes the active left-button drag. */
export function isSelectionRelease(report: MouseReport): boolean {
  return report.release
}

/** Convert a 1-based terminal report to internal zero-based coordinates. */
export function selectionPoint(report: MouseReport): SelectionPoint {
  return { row: Math.max(0, report.y - 1), column: Math.max(0, report.x - 1) }
}

/** Move both drag endpoints by `delta` screen rows, for row-indexed painting. */
export function shiftSelection(range: SelectionRange, delta: number): SelectionRange {
  const move = (point: SelectionPoint): SelectionPoint => ({ ...point, row: point.row + delta })
  return { anchor: move(range.anchor), active: move(range.active) }
}

/** Order two endpoints in reading order. */
function orderedRange(range: SelectionRange): { start: SelectionPoint, end: SelectionPoint } {
  const before = range.anchor.row < range.active.row
    || (range.anchor.row === range.active.row && range.anchor.column <= range.active.column)
  return before
    ? { start: range.anchor, end: range.active }
    : { start: range.active, end: range.anchor }
}

/** Visible-column offsets in a rendered line, mapping string positions without counting ANSI bytes. */
function columnOffsets(line: string): number[] {
  const offsets: number[] = []
  let column = 0
  for (let index = 0; index < line.length;) {
    if (line[index] === '\x1b') {
      index = line.startsWith(CURSOR_MARKER, index) ? index + CURSOR_MARKER.length : skipAnsiSequence(line, index)
      continue
    }
    offsets[index] = column
    const point = line.codePointAt(index) ?? 0
    const glyph = line.slice(index, index + (point > 0xffff ? 2 : 1))
    column += visibleWidth(glyph)
    index += point > 0xffff ? 2 : 1
  }
  offsets[line.length] = column
  return offsets
}

/** String index nearest one visible column in a rendered line. */
function indexAtColumn(line: string, column: number): number {
  const offsets = columnOffsets(line)
  let best = 0
  let distance = Number.POSITIVE_INFINITY
  for (let index = 0; index < offsets.length; index += 1) {
    const value = offsets[index]
    if (value === undefined) continue
    const gap = Math.abs(value - column)
    if (gap < distance) {
      distance = gap
      best = index
    }
  }
  return best
}

/**
 * The visible columns one row contributes: from the anchor on the first
 * selected row, to the active column on the last, and edge-to-edge between.
 */
function rowSpan(row: number, start: SelectionPoint, end: SelectionPoint): { from: number, to: number } {
  return {
    from: row === start.row ? start.column : 0,
    to: row === end.row ? end.column + 1 : Number.POSITIVE_INFINITY,
  }
}

/**
 * Paint the selected visible columns of rendered rows in reverse video. The
 * highlighted run drops its own styling: an SGR reset inside it would end the
 * reverse video, so the highlight replaces the color instead of nesting in it.
 * pi-tui closes every rendered row, so the row needs no reset of its own.
 */
export function paintSelection(lines: readonly string[], range: SelectionRange, paint: (text: string) => string): string[] {
  const { start, end } = orderedRange(range)
  return lines.map((line, row) => {
    if (row < start.row || row > end.row) return line
    const span = rowSpan(row, start, end)
    if (span.to <= span.from) return line
    const begin = indexAtColumn(line, span.from)
    const finish = span.to === Number.POSITIVE_INFINITY ? line.length : indexAtColumn(line, span.to)
    if (finish <= begin) return line
    const selected = line.slice(begin, finish)
    const cursor = selected.indexOf(CURSOR_MARKER)
    const highlighted = cursor === -1 ? paint(stripAnsi(selected))
      : `${paint(stripAnsi(selected.slice(0, cursor)))}${CURSOR_MARKER}${paint(stripAnsi(selected.slice(cursor + CURSOR_MARKER.length)))}`
    return `${line.slice(0, begin)}${highlighted}${line.slice(finish)}`
  })
}

/** One selected source row in plain text, clipped by the horizontal endpoints. */
function clipPlainRow(text: string, row: number, start: SelectionPoint, end: SelectionPoint): string {
  const span = rowSpan(row, start, end)
  const plain = stripAnsi(text.replaceAll(CURSOR_MARKER, ''))
  const begin = indexAtColumn(plain, span.from)
  const finish = span.to === Number.POSITIVE_INFINITY ? plain.length : indexAtColumn(plain, span.to)
  return plain.slice(begin, finish).replace(/\s+$/u, '')
}

/**
 * Reconstruct the selected text from visible transcript rows.
 * @param rows - visible rows as `(screen row, rendered text)`.
 * @param range - drag endpoints in screen rows.
 * @returns plain text in reading order, trimmed of empty edge rows.
 */
export function selectionText(rows: readonly { row: number, text: string }[], range: SelectionRange): string {
  const { start, end } = orderedRange(range)
  const byRow = new Map(rows.map(row => [row.row, row.text] as const))
  const selected: string[] = []
  for (let row = start.row; row <= end.row; row += 1) {
    selected.push(clipPlainRow(byRow.get(row) ?? '', row, start, end))
  }
  while (selected.length > 0 && selected[0] === '') selected.shift()
  while (selected.length > 0 && selected[selected.length - 1] === '') selected.pop()
  return selected.join('\n')
}
