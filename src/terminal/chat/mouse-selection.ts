/**
 * Fullscreen mouse text selection: maps terminal cells into the transcript
 * viewport, reconstructs plain text, and renders the drag range in reverse
 * video. The terminal cannot create a native selection while mouse reporting
 * is enabled, so the application owns the highlight and the clipboard write:
 * releasing a non-empty drag copies it, the way a terminal's own copy-on-select
 * would. A double-click selects the word under the pointer and a triple-click
 * the row, and dragging against the top or bottom edge scrolls the viewport to
 * extend the range.
 *
 * The whole gesture lives in {@link SelectionTracker}; the caller feeds it
 * decoded reports, copies the payload a finished drag returns, and drives the
 * edge-scroll ticks the tracker arms.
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

/** Modifier bits (shift 4, meta 8, ctrl 16) ORed into the button byte. */
const MOUSE_MODIFIERS = 4 | 8 | 16

/** Whether a mouse report is an unmodified left press that can start a selection. */
export function isSelectionPress(report: MouseReport): boolean {
  return !report.release
    && (report.button & MOUSE_MOTION) === 0
    && (report.button & MOUSE_MODIFIERS) === 0
    && (report.button & ~MOUSE_MODIFIERS) === MOUSE_LEFT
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

/** The plain text of one rendered line: no styling, no editor cursor marker. */
function plainLine(line: string): string {
  return stripAnsi(line.replaceAll(CURSOR_MARKER, ''))
}

/** Visible width of one rendered line in terminal cells. */
function visibleColumns(line: string): number {
  const plain = plainLine(line)
  return columnOffsets(plain)[plain.length] ?? 0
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
 * Multi-cell glyphs inside a partially covered run can clip at the boundary —
 * `paint` wraps whole slices of the source line, never cells, and the source
 * cannot be split inside a glyph.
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
  const plain = plainLine(text)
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

/** Characters that join adjacent words into one selectable token, after iTerm2. */
const WORD_JOINERS = '/-+*\\~_.='

/**
 * The word span covering one visible column in a rendered line.
 *
 * Word boundaries come from `Intl.Segmenter` so CJK and mixed-script text
 * break the way the clipboard's consumers expect; joiner characters merge the
 * runs either side, which is what makes a path or a `key=value` pair select as
 * one word.
 *
 * @param line - rendered line, ANSI styling included.
 * @param column - visible column the pointer is over.
 * @returns zero-based visible columns `[start, end)`, or `undefined` off the words.
 */
export function wordSpanAt(line: string, column: number): { start: number, end: number } | undefined {
  const plain = plainLine(line)
  const offsets = columnOffsets(plain)
  const width = offsets[plain.length] ?? 0
  if (column < 0 || column >= width) return undefined
  const at = indexAtColumn(plain, column)
  interface Run { from: number, to: number, joiner: boolean, word: boolean }
  const runs: Run[] = []
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
  for (const part of segmenter.segment(plain)) {
    const joiner = part.segment.length === 1 && WORD_JOINERS.includes(part.segment)
    const word = part.isWordLike === true || joiner
    const last = runs[runs.length - 1]
    if (last !== undefined && word && last.word && (last.joiner || joiner)) {
      last.to = part.index + part.segment.length
      last.joiner = joiner
    } else {
      runs.push({ from: part.index, to: part.index + part.segment.length, joiner, word })
    }
  }
  const hit = runs.find(run => run.word && at >= run.from && at < run.to)
  if (hit === undefined) return undefined
  return { start: offsets[hit.from] ?? 0, end: offsets[hit.to] ?? width }
}

/** The selection granularity a click count cycles through. */
type SelectionUnit = 'cell' | 'word' | 'row'

/** The visible frame a selection gesture reads from, refreshed on every render. */
export interface SelectionFrame {
  /** Rendered screen rows, first row = the top of the visible window. */
  readonly lines: readonly string[]
  /** Rows the full render scrolled past above the window's first row. */
  readonly offset: number
  readonly width: number
  readonly height: number
}

/**
 * What one report changed: `copy` carries the selected text on the release
 * that ends a non-empty drag, ready for the clipboard.
 */
export interface SelectionEffect {
  readonly copy?: string
}

/**
 * Tracks one selection gesture against the visible frame.
 *
 * Rows are screen rows of the frame's visible window throughout — endpoints
 * never outlive the frame they were taken in, and the caller drops the range
 * when the window geometry changes underneath it (resize, scroll, rebuild).
 * The word and row granularities store endpoints as *left edges*: `anchor` is
 * the endpoint the press fixed, `active` the end the drag moves, and each is
 * either a word/row start or end depending on the drag direction. Rendering
 * and copying read them through {@link orderedRange} unchanged, because the
 * stored columns already name cell boundaries in reading order.
 */
export class SelectionTracker {
  /** Highlight endpoints in frame rows, `undefined` while nothing is selected. */
  range: SelectionRange | undefined
  /** Whether the left button is still down on an active drag. */
  dragging = false

  #unit: SelectionUnit = 'cell'
  #lastClick: { row: number, column: number, at: number, count: number } | undefined
  #edge: { row: number, column: number, direction: -1 | 1 } | undefined
  #edgeTimer: NodeJS.Timeout | undefined

  constructor(
    /** Milliseconds between two clicks that still count as one gesture (double/triple). */
    private readonly clickWindowMs = 500,
  ) {}

  /** Drop everything, including a running edge scroll. */
  clear(): void {
    this.range = undefined
    this.dragging = false
    this.#unit = 'cell'
    this.#lastClick = undefined
    this.stopEdgeScroll()
  }

  /** Direction and pointer of the active edge scroll, for one tick. */
  get edge(): { row: number, column: number, direction: -1 | 1 } | undefined {
    return this.#edge
  }

  private stopEdgeScroll(): void {
    clearInterval(this.#edgeTimer)
    this.#edgeTimer = undefined
    this.#edge = undefined
  }

  /**
   * Re-anchor the focus end after the viewport scrolled under a held drag.
   * @param frame - current visible frame.
   */
  extendToEdge(frame: SelectionFrame): void {
    const edge = this.#edge
    if (edge === undefined || this.range === undefined) return
    this.extend({ row: edge.row, column: edge.column }, frame)
  }

  /**
   * Arm (or re-target) the auto-scroll a drag against the window edge drives.
   * A pointer inside the content rows stops it; the edge rows are the window's
   * first and last visible line.
   */
  private autoScroll(point: SelectionPoint, frame: SelectionFrame, onTick: () => void): void {
    const contentRows = frame.lines.length
    if (contentRows < 2 || (point.row > 0 && point.row < contentRows - 1)) {
      this.stopEdgeScroll()
      return
    }
    const direction: -1 | 1 = point.row <= 0 ? -1 : 1
    this.#edge = { row: point.row, column: point.column, direction }
    if (this.#edgeTimer !== undefined) return
    this.#edgeTimer = setInterval(onTick, 50)
    this.#edgeTimer.unref?.()
  }

  /**
   * Start a drag at one frame point.
   *
   * Rapid re-clicks on the same cell escalate the granularity: the second
   * click within the window selects the word, the third the whole row, and a
   * fourth starts over on the cell — the terminal-selection convention.
   *
   * @param point - press position in frame rows/columns.
   * @param frame - visible frame the press landed in.
   * @param now - clock reading in milliseconds.
   */
  press(point: SelectionPoint, frame: SelectionFrame, now: number): void {
    const line = frame.lines[point.row] ?? ''
    const last = this.#lastClick
    const count = last !== undefined
      && last.row === point.row
      && Math.abs(last.column - point.column) <= 1
      && now - last.at <= this.clickWindowMs
      ? (last.count % 3) + 1
      : 1
    this.#lastClick = { ...point, at: now, count }
    this.#unit = count === 2 ? 'word' : count === 3 ? 'row' : 'cell'
    this.dragging = true
    if (this.#unit === 'row') {
      this.range = {
        anchor: { row: point.row, column: 0 },
        active: { row: point.row, column: Math.max(0, visibleColumns(line) - 1) },
      }
      return
    }
    if (this.#unit === 'word') {
      const span = wordSpanAt(line, point.column)
      if (span !== undefined && span.end > span.start) {
        this.range = {
          anchor: { row: point.row, column: span.start },
          active: { row: point.row, column: span.end - 1 },
        }
        return
      }
    }
    this.range = { anchor: point, active: point }
  }

  /**
   * Move the focus end of an active drag, snapping to word or row boundaries
   * when the click count escalated the granularity. Crossing the anchor swaps
   * which end of the word (or row) the anchor pins, so the selection always
   * covers whole units in reading order.
   * @param point - pointer position in frame rows/columns.
   * @param frame - visible frame.
   */
  extend(point: SelectionPoint, frame: SelectionFrame): void {
    if (this.range === undefined) return
    const anchor = this.range.anchor
    const line = frame.lines[point.row] ?? ''
    if (this.#unit === 'row') {
      const width = Math.max(0, visibleColumns(line) - 1)
      const anchorWidth = Math.max(0, visibleColumns(frame.lines[anchor.row] ?? '') - 1)
      if (point.row < anchor.row) {
        this.range = {
          anchor: { row: anchor.row, column: anchorWidth },
          active: { row: point.row, column: 0 },
        }
      } else {
        this.range = {
          anchor: { row: anchor.row, column: 0 },
          active: { row: point.row, column: width },
        }
      }
      return
    }
    if (this.#unit === 'word') {
      const span = wordSpanAt(line, point.column)
      if (span !== undefined && span.end > span.start) {
        const before = point.row < anchor.row || (point.row === anchor.row && span.start < anchor.column)
        // Crossing the press word swaps which of its ends the anchor pins, the
        // way xterm reverses a drag: the whole press word stays covered while
        // the focus end snaps to the far edge of the word under the pointer.
        const anchorSpan = wordSpanAt(frame.lines[anchor.row] ?? '', anchor.column)
        const pinned = before
          ? (anchorSpan !== undefined && anchorSpan.end > anchorSpan.start ? anchorSpan.end - 1 : anchor.column)
          : (anchorSpan !== undefined ? anchorSpan.start : anchor.column)
        this.range = {
          anchor: { row: anchor.row, column: pinned },
          active: { row: point.row, column: before ? span.start : span.end - 1 },
        }
        return
      }
    }
    this.range = { anchor, active: point }
  }

  /**
   * Extract the plain text inside one range from the frame's rows.
   * @param frame - visible frame the range was taken in.
   * @param range - endpoints in frame rows.
   * @returns clipboard-ready text, empty when the range covers nothing.
   */
  textIn(frame: SelectionFrame, range: SelectionRange): string {
    return selectionText(
      frame.lines.map((text, row) => ({ row, text })),
      range,
    )
  }

  /**
   * Feed one decoded mouse report.
   *
   * Motion events only reach here while a button is held (DEC 1002 semantics),
   * so anything that is not press/release is drag tracking. A drag released
   * without moving is a click and selects nothing; any other release copies
   * the range through the returned effect and keeps the highlight on screen —
   * the visible evidence of what the clipboard now holds, cleared by the next
   * press, keystroke or scroll.
   *
   * @param report - one decoded mouse report.
   * @param frame - visible frame the report landed in.
   * @param now - clock reading in milliseconds.
   * @param onEdgeTick - callback the edge auto-scroll timer fires.
   * @returns the copy payload when a release completed a non-empty drag.
   */
  handle(report: MouseReport, frame: SelectionFrame, now: number, onEdgeTick: () => void): SelectionEffect {
    // Wide chars end a row before the nominal width, so a clamped column can
    // sit on padding past the last glyph — harmless: the span lookups fall
    // back to the row edge, which is what a click on empty space means.
    const row = Math.min(Math.max(0, report.y - 1), Math.max(0, frame.height - 1))
    const column = Math.min(Math.max(0, report.x - 1), Math.max(0, Number.isFinite(frame.width) ? frame.width - 1 : 0))
    const point = { row, column }
    if (isSelectionPress(report)) {
      this.stopEdgeScroll()
      this.press(point, frame, now)
      return {}
    }
    if (!this.dragging || this.range === undefined) return {}
    if (isSelectionRelease(report)) {
      this.dragging = false
      this.stopEdgeScroll()
      const range = this.range
      if (range.anchor.row === range.active.row && range.anchor.column === range.active.column) {
        this.range = undefined
        return {}
      }
      const copy = this.textIn(frame, range)
      return copy.trim() === '' ? {} : { copy }
    }
    if (isSelectionMotion(report)) {
      this.extend(point, frame)
      this.autoScroll(point, frame, onEdgeTick)
    }
    return {}
  }
}
