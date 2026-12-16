/** Pointer input and selection over the fullscreen transcript. */
import { sliceByColumn, visibleWidth } from '@earendil-works/pi-tui'
import { stripAnsi } from '../components/text.ts'

export interface PointerReport {
  readonly action: 'press' | 'drag' | 'release' | 'up' | 'down' | 'other'
  readonly row: number
  readonly column: number
}

/** pi-tui's stdin buffer emits one complete SGR or legacy X10 event per call. */
export function pointerReport(data: string): PointerReport | undefined {
  if (!data.startsWith('\x1b[')) return undefined
  const sgr = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/u.exec(data)
  if (!sgr && !(data.startsWith('\x1b[M') && data.length === 6)) return undefined
  const button = sgr ? Number(sgr[1]) : data.charCodeAt(3) - 32
  const column = sgr ? Number(sgr[2]) - 1 : data.charCodeAt(4) - 33
  const row = sgr ? Number(sgr[3]) - 1 : data.charCodeAt(5) - 33
  const base = button & ~28 // Shift, Alt and Ctrl
  let action: PointerReport['action'] = 'other'
  if (sgr?.[4] === 'm') {
    if (base === 0) action = 'release'
  } else if (base === 3) action = 'release'
  else if (base === 64) action = 'up'
  else if (base === 65) action = 'down'
  else if (button === 0) action = 'press'
  else if (base === 32) action = 'drag'
  return { action, row, column }
}

/** Rows are absolute in the rendered transcript, including off-screen rows. */
interface Cell { row: number, column: number }

function before(a: Cell, b: Cell): boolean {
  return a.row < b.row || (a.row === b.row && a.column < b.column)
}

/** Use the same grapheme boundaries for painting and copying, even for a
 * pointer on the second cell of a wide glyph. */
function selectedRow(line: string, row: number, start: Cell, end: Cell, paint: boolean): string {
  const from = row === start.row ? start.column : 0
  const to = row === end.row ? end.column + 1 : Infinity
  const prefix = from ? sliceByColumn(line, 0, from, true) : ''
  const left = visibleWidth(prefix)
  const selected = stripAnsi(left === 0 && to === Infinity ? line : sliceByColumn(line, left, to - left))
  if (!paint) return selected.trimEnd()
  if (!selected) return line
  const suffix = to === Infinity ? '' : sliceByColumn(line, to, Infinity)
  return `${prefix}\x1b[0;7m${selected}\x1b[0m${suffix}`
}

/** A held drag freezes the rendered rows, so streaming cannot change what
 * gets copied between press and release. Scrolling only moves the viewport. */
export class TranscriptSelection {
  private lines: string[] = []
  private width = 0
  private height = 0
  private top = 0
  private anchor?: Cell
  private focus?: Cell
  private timer?: NodeJS.Timeout
  private direction = 0
  private held = false

  constructor(private readonly host: {
    top(): number
    firstRow(): number
    scrollBy(rows: number): boolean
    render(): void
    copy(text: string): void
  }) {}

  clear(): boolean {
    if (!this.anchor) return false
    this.stopEdge()
    this.held = false
    this.anchor = this.focus = undefined
    return true
  }

  /** Reuse the last frame by reference during a drag, never copy the transcript. */
  frame(width: number, height: number, render: () => string[]): string[] {
    const top = this.host.top()
    if (width !== this.width || height !== this.height || top !== this.top) this.clear()
    this.width = width
    this.height = height
    this.top = top
    if (!this.held) {
      const lines = render()
      if (this.anchor && this.focus) {
        const start = Math.min(this.anchor.row, this.focus.row)
        const end = Math.max(this.anchor.row, this.focus.row)
        for (let i = start; i <= end; i++) {
          if (lines[i] !== this.lines[i]) { this.clear(); break }
        }
      }
      this.lines = lines
    }
    return this.lines
  }

  /** The viewport owns this slice, so painting cannot mutate the source. */
  paint(rows: string[], first: number): void {
    if (!this.anchor || !this.focus || this.anchor === this.focus) return
    const [start, end] = before(this.anchor, this.focus) ? [this.anchor, this.focus] : [this.focus, this.anchor]
    for (let row = Math.max(first, start.row); row <= Math.min(end.row, first + rows.length - 1); row++) {
      rows[row - first] = selectedRow(rows[row - first]!, row, start, end, true)
    }
  }

  private point(row: number, column: number): Cell {
    const offset = Math.min(this.height - 1, Math.max(0, row - this.top))
    return {
      row: Math.min(this.lines.length - 1, this.host.firstRow() + offset),
      column: Math.min(this.width - 1, Math.max(0, column)),
    }
  }

  private stopEdge(): void {
    clearInterval(this.timer)
    this.timer = undefined
    this.direction = 0
  }

  private edge(row: number): void {
    const direction = row <= this.top ? -1 : row >= this.top + this.height - 1 ? 1 : 0
    if (direction === this.direction) return
    this.stopEdge()
    if (!direction || this.height < 2) return
    this.direction = direction
    this.timer = setInterval(() => {
      if (!this.host.scrollBy(direction)) return this.stopEdge()
      this.focus = this.point(row, this.focus!.column)
      this.host.render()
    }, 60)
    this.timer.unref()
  }

  handle({ action, row, column }: PointerReport): void {
    if (action === 'up' || action === 'down') {
      const changed = this.host.scrollBy(action === 'up' ? -3 : 3)
      if (!changed) return
      if (this.held) {
        this.stopEdge()
        this.focus = this.point(row, column)
      } else this.clear()
    } else if (action === 'press') {
      this.clear()
      if (column >= 0 && column < this.width && row >= this.top && row < this.top + this.height
        && this.host.firstRow() + row - this.top < this.lines.length) {
        this.held = true
        this.anchor = this.focus = this.point(row, column)
      }
    } else if (this.held && action === 'drag') {
      this.focus = this.point(row, column)
      this.edge(row)
    } else if (this.held && action === 'release') {
      this.stopEdge()
      this.held = false
      const anchor = this.anchor!
      const focus = this.focus = this.point(row, column)
      if (anchor.row === focus.row && anchor.column === focus.column) this.clear()
      else {
        const [start, end] = before(anchor, focus) ? [anchor, focus] : [focus, anchor]
        const rows: string[] = []
        for (let i = start.row; i <= end.row; i++) rows.push(selectedRow(this.lines[i]!, i, start, end, false))
        const text = rows.join('\n').replace(/^\n+|\n+$/gu, '')
        if (text) this.host.copy(text)
      }
    } else return
    this.host.render()
  }
}
