/**
 * Pending-message band above the composer: one dim row per user-authored
 * steering or follow-up message, plus the edit-key hint. The band disappears
 * when both inbox lists hold no user work.
 *
 * @module dsh-pi/terminal/components/queue
 */

import { truncateToWidth, visibleWidth, type Component } from '#omp-tui'
import type { InboxTarget } from '@deepseek-ai/dsh-agent'
import { messages } from '../../core/i18n.ts'
import { displayInlineText } from '../../core/text.ts'
import type { Palette } from '../../core/theme.ts'

/** One rendered pending message. */
export interface PendingQueueRow {
  readonly target: InboxTarget
  /** Single-line preview; empty falls back to the localized attachment label. */
  readonly text: string
}

/** Compact pending queue band; renders no rows when the queue is empty. */
export class PendingQueueComponent implements Component {
  constructor(
    private readonly rows: () => readonly PendingQueueRow[],
    private readonly palette: Palette,
  ) {}

  invalidate(): void {}

  render(width: number): string[] {
    const rows = this.rows()
    if (rows.length === 0) return []
    const t = messages().composer
    const lines: string[] = []
    for (const row of rows) {
      const label = row.target === 'next-step' ? t.queueSteering : t.queueNext
      const head = `${this.palette.accent('↳')} ${this.palette.dim(label)} `
      if (visibleWidth(head) >= width) {
        lines.push(truncateToWidth(head, width, ''))
        continue
      }
      const preview = row.text === '' ? t.queueAttachment : row.text
      const body = truncateToWidth(displayInlineText(preview), Math.max(1, width - visibleWidth(head)))
      lines.push(`${head}${this.palette.dim(body)}`)
    }
    lines.push(this.palette.dim(truncateToWidth(t.queueHint('Alt+Up'), width)))
    return lines
  }
}
