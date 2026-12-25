import type { Component, HistoryBatch, TerminalFramePlan, TerminalFrameProvider, ViewportSize } from '#omp-tui'

/** OMP owns terminal output. Offer the rows above the inline viewport once,
 * retaining a batch until the writer acknowledges it, even on a second paint. */
export class InlineFrames implements TerminalFrameProvider {
  private committed = 0
  private nextId = 1
  private pending?: HistoryBatch

  constructor(private readonly document: Pick<Component, 'render'>) {}

  renderFrame({ columns, rows }: ViewportSize): TerminalFramePlan {
    const lines = this.document.render(columns)
    const end = Math.max(0, lines.length - rows)
    if (!this.pending && end > this.committed) {
      this.pending = { id: this.nextId++, rows: lines.slice(this.committed, end) }
    }
    return { viewport: lines.slice(end), history: this.pending }
  }

  acknowledgeHistory(id: number): void {
    if (this.pending?.id !== id) return
    this.committed += this.pending.rows.length
    this.pending = undefined
  }

  beginHistoryReplay(): void {
    this.pending = undefined
    this.committed = 0
  }
}
