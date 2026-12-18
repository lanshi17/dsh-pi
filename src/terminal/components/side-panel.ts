/**
 * Persistent right-hand side panel and the split that hosts it beside the
 * transcript. The panel is a fixed-width column of live session facts; the
 * split keeps the transcript's own row budget so the editor and footer stay
 * pinned.
 * @module dsh-pi/terminal/components/side-panel
 */

import { Ellipsis, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from '#omp-tui'
import type { TranscriptViewport } from './transcript-viewport.ts'

/** A live column of text lines, recomputed on every render. */
export class SidePanel implements Component {
  constructor(
    private readonly lines: (width: number, height: number) => readonly string[],
    private readonly rows: () => number,
  ) {}

  invalidate(): void {}

  render(width: number, height = Math.max(1, this.rows())): string[] {
    const usable = Math.max(1, width)
    const output: string[] = []
    for (const line of this.lines(usable, height)) {
      if (line === '') {
        output.push('')
        continue
      }
      const wrapped = wrapTextWithAnsi(line, usable)
      for (const row of wrapped) output.push(truncateToWidth(row, usable, Ellipsis.Omit))
      if (output.length >= height) break
    }
    while (output.length < height) output.push('')
    output.length = height
    return output
  }
}

/** Side-by-side transcript + panel; the transcript keeps the full-height budget. */
export class SplitTranscript implements Component {
  constructor(
    private readonly transcript: TranscriptViewport,
    private readonly panel: SidePanel,
    private readonly height: () => number,
    private readonly divider: (text: string) => string,
    private readonly open: () => boolean,
  ) {}

  invalidate(): void {
    this.transcript.invalidate()
    this.panel.invalidate()
  }

  /**
   * Panel width for a terminal width: ~30%, clamped to a readable band and
   * leaving room for the transcript, the divider and its gap.
   * @param width - terminal columns.
   * @returns panel columns.
   */
  panelWidth(width: number): number {
    const desired = Math.min(40, Math.max(24, Math.floor(width * 0.3)))
    return Math.max(8, Math.min(desired, width - 12))
  }

  render(width: number): readonly string[] {
    if (!this.open()) return this.transcript.render(width)
    const height = Math.max(1, this.height())
    // A second column would leave fewer than 36 cells for the conversation.
    // Stack a short summary below it, keeping the same follow/scroll anchor.
    if (width < 62) {
      const panelRows = Math.min(7, Math.max(1, Math.floor(height / 2)))
      const showDivider = height >= 5 && height - panelRows >= 2
      const budget = height - panelRows - (showDivider ? 1 : 0)
      const rows = budget === 0 ? [] : this.transcript.renderWindow(width, budget).slice(-budget)
      while (rows.length < budget) rows.push('')
      if (showDivider) rows.push(this.divider('─'.repeat(width)))
      return rows.concat(this.panel.render(width, panelRows))
    }
    const panelWidth = this.panelWidth(width)
    // left + '│' + ' ' + right must equal width exactly: pi-tui refuses a
    // rendered line wider than the terminal.
    const leftWidth = Math.max(1, width - panelWidth - 2)
    const left = this.transcript.renderWindow(leftWidth, height)
    const start = Math.max(0, left.length - height)
    const right = this.panel.render(panelWidth, height)
    const rows: string[] = []
    for (let index = 0; index < height; index += 1) {
      const line = truncateToWidth(left[start + index] ?? '', leftWidth, Ellipsis.Omit)
      const padding = ' '.repeat(Math.max(0, leftWidth - visibleWidth(line)))
      rows.push(`${line}${padding}${this.divider('│')} ${right[index] ?? ''}`)
    }
    return rows
  }
}
