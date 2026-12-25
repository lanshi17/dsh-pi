/**
 * Fixed-height window over the rolling transcript. The terminal front door
 * mounts this instead of the bare chat container so history can be scrolled
 * inside the app; the editor, todo strip and footer stay pinned to the bottom.
 * @module dsh-pi/terminal/components/transcript-viewport
 */

import { Ellipsis, truncateToWidth, visibleWidth, type Component } from '#omp-tui'
import { messages } from '../../core/i18n.ts'
import { FullscreenSelection } from '../../core/mouse.ts'
import { skipAnsiSequence, stripAnsi } from '../../core/text.ts'
import type { Palette } from '../../core/theme.ts'

/** Scrolling state shared with the key/command handlers. */
export interface TranscriptScrollState {
  /**
   * Absolute first visible line while scrolled back, or `undefined` while
   * following the live bottom. An absolute anchor keeps the reader on the same
   * content as new output streams in below.
   */
  offsetFromTop: number | undefined
}

/** Create the initial, bottom-following scroll state. */
export function createTranscriptScrollState(): TranscriptScrollState {
  return { offsetFromTop: undefined }
}

/**
 * Render a window of a source component with exactly the rows the caller
 * budgets, padding short content at the bottom so the pinned UI below it does
 * not drift upward.
 */
/** Strip styling and collapse whitespace for line-level search. */
function plainLine(line: string): string {
  return stripAnsi(line).replace(/\s+/gu, ' ').trim()
}

/**
 * Underline one text fragment inside a rendered line without dropping its
 * existing SGR styling.
 *
 * ANSI sequences are skipped while mapping the plain match back to raw
 * offsets, so a highlighted word inside a colored Markdown run keeps the
 * surrounding color. A missing fragment falls back to underlining the whole
 * line, which is still a visible search hit.
 *
 * @param line - rendered line, possibly containing SGR/OSC sequences.
 * @param needle - plain text to underline.
 * @param underline - attribute wrapper; must compose with colors (SGR 4/24).
 * @returns the line with the fragment underlined.
 */
export function underlineTextInStyledLine(
  line: string,
  needle: string,
  underline: (text: string) => string,
  occurrence?: number,
): string {
  const target = needle.trim().toLowerCase()
  if (target === '') return underline(line)
  let plain = ''
  const rawIndex: number[] = []
  for (let index = 0; index < line.length;) {
    if (line[index] === '\x1b') {
      index = skipAnsiSequence(line, index)
      continue
    }
    rawIndex.push(index)
    plain += line[index]
    index += 1
  }
  rawIndex.push(line.length)
  const haystack = plain.toLowerCase()
  const ranges: { start: number; end: number }[] = []
  for (let from = 0; from < haystack.length;) {
    const at = haystack.indexOf(target, from)
    if (at < 0) break
    const start = rawIndex[at]
    const lastRaw = rawIndex[at + target.length - 1]
    if (start !== undefined && lastRaw !== undefined) {
      // Close before any ANSI reset that trails the last matched glyph, so a
      // color span's closing escape stays outside the underline.
      ranges.push({ start, end: lastRaw + ((line.codePointAt(lastRaw) ?? 0) > 0xffff ? 2 : 1) })
    }
    from = at + target.length
  }
  if (ranges.length === 0) return underline(line)
  if (occurrence !== undefined) {
    const range = ranges[occurrence]
    return range === undefined
      ? line
      : `${line.slice(0, range.start)}${underline(line.slice(range.start, range.end))}${line.slice(range.end)}`
  }
  let output = ''
  let cursor = 0
  for (const range of ranges) {
    output += line.slice(cursor, range.start) + underline(line.slice(range.start, range.end))
    cursor = range.end
  }
  return output + line.slice(cursor)
}

export class TranscriptViewport implements Component {
  private lastLineCount = 0
  private lastBudget = 0
  private lastStart = 0
  private lastWidth = 80
  private focusLine: number | undefined
  private focusOccurrence: number | undefined
  private focusText = ''
  readonly selection?: FullscreenSelection

  constructor(
    private readonly source: Component,
    private readonly budget: (width: number) => number,
    private readonly state: TranscriptScrollState,
    /** Decorate the absolute line containing a search hit. */
    private readonly mark?: (line: string, needle: string, occurrence?: number) => string,
    fullscreen?: { top(): number, render(): void, copy(text: string): void, highlight?(): string },
  ) {
    if (fullscreen) this.selection = new FullscreenSelection({
      ...fullscreen,
      // Mouse events can arrive faster than a frame. Use the pending scroll position.
      firstRow: () => this.state.offsetFromTop ?? Math.max(0, this.lastLineCount - this.lastBudget),
      scrollBy: rows => this.scrollBy(rows),
    })
  }

  invalidate(): void {
    this.source.invalidate?.()
  }

  render(width: number): readonly string[] {
    return this.renderWindow(width, this.budget(width))
  }

  /**
   * Render an explicit window budget, for the side-panel split where the
   * transcript is narrower but keeps the full-width height budget.
   * @param width - transcript column width.
   * @param requestedBudget - exact rows to fill.
   * @returns windowed lines.
   */
  renderWindow(width: number, requestedBudget: number): readonly string[] {
    const budget = Math.max(1, requestedBudget)
    const lines = this.selection?.frame(width, budget, () => this.source.render(width)) ?? this.source.render(width)
    this.lastWidth = Math.max(10, width)
    this.lastLineCount = lines.length
    this.lastBudget = budget
    const maxStart = Math.max(0, lines.length - budget)
    if (this.state.offsetFromTop !== undefined && this.state.offsetFromTop >= maxStart) {
      this.state.offsetFromTop = undefined
    }
    this.lastStart = this.state.offsetFromTop ?? maxStart
    // Short sessions share fullscreen padding so the composer stays at the bottom.
    // Longer inline sessions feed every row to the terminal's native scrollback.
    if (!this.selection && !this.scrolled && lines.length >= budget) {
      if (!this.mark || this.focusLine === undefined || this.focusLine >= lines.length) return lines
      const marked = lines.slice()
      this.decorate(marked, 0)
      return marked
    }
    const visible = lines.slice(this.lastStart, this.lastStart + budget)
    this.decorate(visible, this.lastStart)
    this.selection?.paint(visible, this.lastStart)
    while (visible.length < budget) visible.push('')
    return visible
  }

  /** Whether the window is above the live bottom. */
  get scrolled(): boolean {
    return this.state.offsetFromTop !== undefined
  }

  /** Rows one PageUp/PageDown moves through. */
  pageSize(): number {
    return Math.max(1, this.lastBudget - 1)
  }

  /** Display rows between the visible window and the live bottom. */
  linesBelow(): number {
    if (this.state.offsetFromTop === undefined) return 0
    const maxStart = Math.max(0, this.lastLineCount - this.lastBudget)
    return Math.max(0, maxStart - this.state.offsetFromTop)
  }

  /**
   * Move the window by a signed line count.
   * @param lines - negative scrolls toward older output, positive toward the bottom.
   * @returns whether the position changed.
   */
  scrollBy(lines: number): boolean {
    const maxStart = Math.max(0, this.lastLineCount - this.lastBudget)
    const current = this.state.offsetFromTop ?? maxStart
    const next = Math.min(maxStart, Math.max(0, current + lines))
    if (next >= maxStart) {
      if (this.state.offsetFromTop === undefined) return false
      this.state.offsetFromTop = undefined
      return true
    }
    if (this.state.offsetFromTop === next) return false
    this.state.offsetFromTop = next
    return true
  }

  /** Anchor the window to the live bottom. */
  scrollToBottom(): boolean {
    if (this.state.offsetFromTop === undefined) return false
    this.state.offsetFromTop = undefined
    return true
  }

  /**
   * Scroll the window to the first rendered line containing a text fragment.
   *
   * ANSI styling is stripped and whitespace collapsed before matching, so a
   * snippet found in the session log still matches its Markdown rendering and a
   * phrase split across wrapped rows still matches. Missing text leaves the
   * window untouched.
   *
   * @param needle - plain text fragment to locate.
   * @returns whether a matching line was found.
   */
  scrollToText(needle: string, highlight = needle): boolean {
    const target = needle.replace(/\s+/gu, ' ').trim().toLowerCase()
    if (target === '') return false
    const lines = this.source.render(this.lastWidth)
    const starts: number[] = []
    let joined = ''
    for (const line of lines) {
      const plain = plainLine(line)
      starts.push(joined.length)
      joined += `${plain} `
    }
    const at = joined.toLowerCase().indexOf(target)
    if (at < 0) return false
    let lineIndex = 0
    while (lineIndex + 1 < starts.length && (starts[lineIndex + 1] ?? 0) <= at) lineIndex += 1
    const maxStart = Math.max(0, lines.length - Math.max(1, this.budget(this.lastWidth)))
    const next = Math.max(0, lineIndex)
    this.state.offsetFromTop = next >= maxStart ? undefined : next
    this.focusLine = lineIndex
    this.focusOccurrence = undefined
    this.focusText = highlight
    this.lastLineCount = lines.length
    this.lastStart = this.state.offsetFromTop ?? maxStart
    return true
  }

  /**
   * Move the highlight to the next or previous rendered line containing a
   * fragment, wrapping at the ends.
   *
   * @param needle - plain text fragment.
   * @param direction - `1` for the next line, `-1` for the previous.
   * @returns whether a matching line exists.
   */
  findNext(needle: string, direction: -1 | 1): boolean {
    const target = needle.replace(/\s+/gu, ' ').trim().toLowerCase()
    if (target === '') return false
    const lines = this.source.render(this.lastWidth)
    const positions: { line: number; occurrence: number }[] = []
    const starts: number[] = []
    let joined = ''
    for (const line of lines) {
      starts.push(joined.length)
      joined += `${plainLine(line)} `
    }
    const haystack = joined.toLowerCase()
    const perLine = new Map<number, number>()
    let lineIndex = 0
    for (let from = 0; from < haystack.length;) {
      const at = haystack.indexOf(target, from)
      if (at < 0) break
      while (lineIndex + 1 < starts.length && (starts[lineIndex + 1] ?? 0) <= at) lineIndex += 1
      const occurrence = perLine.get(lineIndex) ?? 0
      positions.push({ line: lineIndex, occurrence })
      perLine.set(lineIndex, occurrence + 1)
      from = at + target.length
    }
    if (positions.length === 0) return false
    const currentLine = this.focusLine
    const currentOccurrence = this.focusOccurrence
    let next: { line: number; occurrence: number } | undefined
    if (currentLine === undefined) {
      next = direction > 0 ? positions[0] : positions[positions.length - 1]
    } else if (direction > 0) {
      next = positions.find(position => position.line > currentLine
        || (position.line === currentLine
          && (currentOccurrence === undefined || position.occurrence > currentOccurrence)))
        ?? positions[0]
    } else {
      next = [...positions].reverse().find(position => position.line < currentLine
        || (position.line === currentLine
          && (currentOccurrence === undefined || position.occurrence < currentOccurrence)))
        ?? positions[positions.length - 1]
    }
    if (next === undefined) return false
    const budget = Math.max(1, this.budget(this.lastWidth))
    const maxStart = Math.max(0, lines.length - budget)
    this.focusLine = next.line
    this.focusOccurrence = next.occurrence
    this.focusText = needle
    this.state.offsetFromTop = next.line >= maxStart ? undefined : next.line
    this.lastLineCount = lines.length
    this.lastStart = this.state.offsetFromTop ?? maxStart
    return true
  }

  /** Drop the search-hit highlight without moving the window. */
  clearFocus(): void {
    this.focusLine = undefined
    this.focusOccurrence = undefined
    this.focusText = ''
  }

  /** Apply the optional highlight to one absolute source line. */
  private decorate(lines: string[], start: number): void {
    if (!this.mark || this.focusLine === undefined) return
    const index = this.focusLine - start
    if (index >= 0 && index < lines.length) lines[index] = this.mark(lines[index]!, this.focusText, this.focusOccurrence)
  }

  /** Jump to the oldest retained row. */
  scrollToTop(): boolean {
    if (this.lastLineCount <= this.lastBudget) return false
    if (this.state.offsetFromTop === 0) return false
    this.state.offsetFromTop = 0
    return true
  }
}

/** One-line indicator rendered under a scrolled transcript window. */
export class ScrollIndicator implements Component {
  constructor(
    private readonly viewport: TranscriptViewport,
    private readonly palette: Palette,
  ) {}

  invalidate(): void {}

  render(width: number): string[] {
    // In fullscreen this replaces the spacer. Keep the same height throughout a drag.
    if (!this.viewport.scrolled) return this.viewport.selection ? [''] : []
    const below = this.viewport.linesBelow()
    const t = messages().composer
    const key = 'Ctrl+End'
    const follow = `${this.palette.accent(key)} ${t.latest}`
    const count = below > 0 ? ` · ${t.below(below)}` : ''
    const state = `↑ ${t.scrolled}`
    for (const prefix of [`${state}${count} · `, `↑ ${below} · `, '']) {
      if (visibleWidth(prefix) + visibleWidth(follow) <= width) return [this.palette.dim(prefix) + follow]
    }
    return [truncateToWidth(this.palette.accent(key), width, Ellipsis.Omit)]
  }
}
