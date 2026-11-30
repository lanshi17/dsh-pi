/**
 * Persistent right-hand side panel and the split that hosts it beside the
 * transcript. The panel is a fixed-width column of live session facts; the
 * split keeps the transcript's own row budget so the editor and footer stay
 * pinned.
 * @module dsh-pi/terminal/components/side-panel
 */

import { truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from '@earendil-works/pi-tui'
import type { Palette } from './theme.ts'
import type { TranscriptViewport } from './transcript-viewport.ts'

/** A live column of text lines, recomputed on every render. */
export class SidePanel implements Component {
  constructor(
    private readonly lines: () => readonly string[],
    private readonly rows: () => number,
    private readonly palette: Palette,
  ) {}

  invalidate(): void {}

  render(width: number): string[] {
    const height = Math.max(1, this.rows())
    const usable = Math.max(4, width)
    const output: string[] = []
    for (const line of this.lines()) {
      if (line === '') {
        output.push('')
        continue
      }
      const wrapped = wrapTextWithAnsi(line, usable)
      for (const row of wrapped) output.push(truncateToWidth(row, usable, ''))
      if (output.length >= height) break
    }
    while (output.length < height) output.push('')
    return output.slice(0, height).map(row => this.palette.dim(row))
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

  render(width: number): string[] {
    if (!this.open()) return this.transcript.render(width)
    const panelWidth = this.panelWidth(width)
    // left + '│' + ' ' + right must equal width exactly: pi-tui refuses a
    // rendered line wider than the terminal.
    const leftWidth = Math.max(1, width - panelWidth - 2)
    const height = Math.max(1, this.height())
    const left = this.transcript.renderWindow(leftWidth, height)
    const right = this.panel.render(panelWidth)
    const rows: string[] = []
    for (let index = 0; index < height; index += 1) {
      const line = truncateToWidth(left[index] ?? '', leftWidth, '')
      const padding = ' '.repeat(Math.max(0, leftWidth - visibleWidth(line)))
      rows.push(`${line}${padding}${this.divider('│')} ${right[index] ?? ''}`)
    }
    return rows
  }
}
