/** Pointer input and selection over the fullscreen terminal. */
import { createRequire } from 'node:module'
import { CURSOR_MARKER, parseKittySequence, parseSgrMouse, sliceByColumn, visibleWidth } from '#omp-tui'
import { stripAnsi } from './text.ts'
import type { TuiPointerEvent } from '../extension/types.ts'
import { clipboardIsLocal } from './clipboard.js'

export type PointerReport = TuiPointerEvent

interface BunFfi {
  readonly FFIType: { readonly i32: unknown, readonly u64: unknown }
  dlopen(path: string, definitions: Record<string, { readonly args: readonly unknown[], readonly returns: unknown }>): {
    readonly symbols: Record<string, (...args: number[]) => number | bigint>
  }
}

/** SGR only carries Shift, Meta and Ctrl. Local macOS can also sample Command. */
function localCommandProbe(): (() => boolean) | undefined {
  if (process.platform !== 'darwin' || !clipboardIsLocal()) return undefined
  if ((process.versions as Record<string, string | undefined>).bun === undefined) return undefined
  try {
    const require = createRequire(import.meta.url)
    const ffi = require('bun:ffi') as BunFfi
    const library = ffi.dlopen('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics', {
      CGEventSourceFlagsState: { args: [ffi.FFIType.i32], returns: ffi.FFIType.u64 },
    })
    const flags = library.symbols['CGEventSourceFlagsState']
    if (typeof flags !== 'function') return undefined
    const commandMask = BigInt(1 << 20)
    return () => {
      const value = flags(0)
      return (typeof value === 'bigint' ? value : BigInt(value)) & commandMask ? true : false
    }
  } catch {
    return undefined
  }
}

/** Terminals reporting Kitty modifier events can forward Super even over SSH. */
export class CommandKey {
  private held = false

  constructor(private readonly probe = localCommandProbe()) {}

  observe(data: string): boolean {
    // Plain input or focus loss also ends a chord if a multiplexer lost the release.
    if (data === '\x1b[O' || !data.startsWith('\x1b')) this.held = false
    if (!data.startsWith('\x1b[574')) return false
    const key = parseKittySequence(data)
    if (key?.codepoint !== 57444 && key?.codepoint !== 57450) return false
    this.held = key.eventType !== 3
    return true
  }

  down(): boolean {
    return this.held || this.probe?.() === true
  }
}

/** pi-tui's stdin buffer emits one complete SGR or legacy X10 event per call. */
export function pointerReport(data: string, command?: CommandKey): PointerReport | undefined {
  if (!data.startsWith('\x1b[')) return undefined
  const sgr = data.startsWith('\x1b[<') ? parseSgrMouse(data) : null
  if (!sgr && !(data.startsWith('\x1b[M') && data.length === 6)) return undefined
  const button = sgr?.button ?? data.charCodeAt(3) - 32
  const column = sgr?.col ?? data.charCodeAt(4) - 33
  const row = sgr?.row ?? data.charCodeAt(5) - 33
  const base = button & ~28 // Shift, Alt and Ctrl
  let action: PointerReport['action'] = 'other'
  if (sgr?.release) {
    if (base === 0 || base === 3 || base === 32) action = 'release'
  } else if (base === 3) action = 'release'
  // Some reports retain the motion bit during a held wheel gesture.
  // Leave horizontal trackpad drift (66/67) alone.
  else if ((base & ~32) === 64) action = 'up'
  else if ((base & ~32) === 65) action = 'down'
  else if (button === 8 || button === 16 || (button === 0 && command?.down())) {
    return { action: 'press', row, column, modifier: button === 8 ? 'meta' : button === 16 ? 'ctrl' : 'super' }
  } else if (button === 0) action = 'press'
  else if (base === 32) action = 'drag'
  return { action, row, column }
}

/** Rows index either the composited screen or the entire scrollable transcript. */
interface Cell { row: number, column: number }

function before(a: Cell, b: Cell): boolean {
  return a.row < b.row || (a.row === b.row && a.column < b.column)
}

/** Use the same grapheme boundaries for painting and copying, even for a
 * pointer on the second cell of a wide glyph. */
function selectedRow(line: string, row: number, start: Cell, end: Cell, width?: number, style?: string): string {
  line = line.replaceAll(CURSOR_MARKER, '')
  const from = row === start.row ? start.column : 0
  if (width === undefined && !from && row !== end.row) return stripAnsi(line).trimEnd()
  // pi-tui's native column slicer takes a finite cell count.
  const cells = visibleWidth(line)
  const to = row === end.row ? end.column + 1 : Math.max(cells, width ?? 0)
  const prefix = from ? sliceByColumn(line, 0, from, true) : ''
  const left = visibleWidth(prefix)
  const selected = stripAnsi(left === 0 && to >= cells ? line : sliceByColumn(line, left, to - left))
  if (width === undefined) return selected.trimEnd()
  // Empty cells participate in the selection, but never in the clipboard text.
  // A strict prefix also stops short when `from` bisects a wide glyph.
  const gap = left < from && !selected ? ' '.repeat(from - left) : ''
  const padding = Math.max(0, Math.min(width, to) - left - gap.length - visibleWidth(selected))
  const suffix = to >= cells ? '' : sliceByColumn(line, to, cells - to)
  // A full-row highlight can consume Pi's trailing OSC 8 hyperlink reset.
  const close = prefix.includes('\x1b]8;') ? '\x1b]8;;\x07' : ''
  return `${prefix}${close}${gap}\x1b[0;${style ?? '7'}m${selected}${' '.repeat(padding)}\x1b[0m${suffix}`
}

/** Dragging selects cells. Only the copy shortcut writes to the clipboard. */
export class FullscreenSelection {
  private screen: readonly string[] = []
  private screenWidth = 0
  private screenHeight = 0
  private scope: 'screen' | 'transcript' | 'scrolling' = 'screen'
  private lines: readonly string[] = []
  private width = 0
  private height = 0
  private top = 0
  private anchor?: Cell
  /** Absolute start survives a detour over pinned rows before scrolling. */
  private historyStart?: number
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
    highlight?(): string
  }) {}

  clear(): boolean {
    if (!this.anchor) return false
    this.stopEdge()
    this.held = false
    this.historyStart = undefined
    this.anchor = this.focus = undefined
    return true
  }

  get active(): boolean {
    return !!this.anchor && !!this.focus && (this.anchor.row !== this.focus.row || this.anchor.column !== this.focus.column)
  }

  /** Consume even an all-blank selection so Ctrl+C cannot interrupt a turn. */
  copy(): boolean {
    if (!this.active) return false
    const anchor = this.anchor!
    const focus = this.focus!
    const [start, end] = before(anchor, focus) ? [anchor, focus] : [focus, anchor]
    const source = this.scope === 'screen' ? this.screen : this.lines
    const rows: string[] = []
    for (let i = start.row; i <= end.row; i++) rows.push(selectedRow(source[i]!, i, start, end))
    const text = rows.join('\n').replace(/^\n+|\n+$/gu, '')
    this.clear()
    if (text) this.host.copy(text)
    this.host.render()
    return true
  }

  /** Never start a gesture on the previous dialog while a new frame is pending. */
  invalidateScreen(): void {
    this.clear()
    this.screen = []
  }

  /** Hit-test against the screen the user saw, even during a pending scroll. */
  rowAt(row: number): string | undefined {
    if (row < 0 || row >= this.screenHeight) return undefined
    return this.screen[row + Math.max(0, this.screen.length - this.screenHeight)]
  }

  compose(lines: readonly string[], width: number, height: number): readonly string[] {
    if (width !== this.screenWidth || height !== this.screenHeight || lines.length !== this.screen.length) this.clear()
    this.screenWidth = width
    this.screenHeight = height
    if (!this.anchor || this.scope === 'scrolling') this.screen = lines
    if (this.scope !== 'screen' || !this.active) return lines
    // Keep the selected rows stable until copy. The rest of the UI stays live.
    const painted = lines.slice()
    this.paintRows(painted, 0, this.screen, this.screenWidth)
    return painted
  }

  /** Reuse the last frame by reference during a drag, never copy the transcript. */
  frame(width: number, height: number, render: () => readonly string[]): readonly string[] {
    const top = this.host.top()
    if (width !== this.width || height !== this.height || top !== this.top) this.clear()
    this.width = width
    this.height = height
    this.top = top
    // Keep history coordinates and text together until Ctrl+C or deselection.
    if (!this.anchor || (this.scope === 'screen' && !this.held)) this.lines = render()
    return this.lines
  }

  /** The viewport owns this slice, so painting cannot mutate the source. */
  paint(rows: string[], first: number): void {
    if (this.scope !== 'screen' && this.active) this.paintRows(rows, first, this.lines, this.width)
  }

  private paintRows(rows: string[], first: number, source: readonly string[], width: number): void {
    const anchor = this.anchor!
    const focus = this.focus!
    const [start, end] = before(anchor, focus) ? [anchor, focus] : [focus, anchor]
    const style = this.host.highlight?.()
    for (let row = Math.max(first, start.row); row <= Math.min(end.row, first + rows.length - 1); row++) {
      rows[row - first] = selectedRow(source[row]!, row, start, end, width, style)
    }
  }

  private inTranscript(row: number, column: number): boolean {
    return column >= 0 && column < this.width && row >= this.top && row < this.top + this.height
      && this.host.firstRow() + row - this.top < this.lines.length
  }

  private point(row: number, column: number): Cell {
    // A drag can cross into pinned UI in either direction. Once scrolled,
    // keep absolute history coordinates even when the pointer overshoots.
    if (this.historyStart !== undefined && this.scope !== 'scrolling') {
      this.scope = this.inTranscript(row, column) ? 'transcript' : 'screen'
      this.anchor!.row = this.scope === 'screen'
        ? this.historyStart + this.top - this.host.firstRow() : this.historyStart
    }
    if (this.scope === 'screen') {
      return {
        row: Math.min(this.screen.length - 1, Math.max(0, row) + Math.max(0, this.screen.length - this.screenHeight)),
        column: Math.min(this.screenWidth - 1, Math.max(0, column)),
      }
    }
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

  private extendHistory(row: number, column: number): void {
    this.scope = 'scrolling'
    this.anchor!.row = this.historyStart!
    this.focus = this.point(row, column)
  }

  private edge(row: number): void {
    const direction = row <= this.top ? -1 : row >= this.top + this.height - 1 ? 1 : 0
    if (direction === this.direction) return
    this.stopEdge()
    if (!direction || this.height < 2) return
    this.direction = direction
    this.timer = setInterval(() => {
      if (!this.host.scrollBy(direction)) return this.stopEdge()
      this.extendHistory(row, this.focus!.column)
      this.host.render()
    }, 60)
    this.timer.unref()
  }

  handle({ action, row, column }: PointerReport, modal = false): void {
    if (action === 'up' || action === 'down') {
      if (modal || (this.held && this.historyStart === undefined)) return
      const changed = this.host.scrollBy(action === 'up' ? -3 : 3)
      if (!changed) return
      if (this.held) {
        this.stopEdge()
        this.extendHistory(row, column)
      } else this.clear()
    } else if (action === 'press') {
      this.clear()
      if (column >= 0 && column < this.screenWidth && row >= 0 && row < Math.min(this.screen.length, this.screenHeight)) {
        // In a short terminal Pi shows the last `rows` lines of an oversized frame.
        this.scope = !modal && this.screen.length <= this.screenHeight && this.inTranscript(row, column)
          ? 'transcript' : 'screen'
        this.held = true
        this.anchor = this.focus = this.point(row, column)
        if (this.scope === 'transcript') this.historyStart = this.anchor.row
      }
    } else if (this.held && action === 'drag') {
      this.focus = this.point(row, column)
      if (this.historyStart !== undefined && !modal) this.edge(row)
    } else if (this.held && action === 'release') {
      this.stopEdge()
      this.held = false
      this.focus = this.point(row, column)
      if (!this.active) this.clear()
    } else return
    this.host.render()
  }
}
