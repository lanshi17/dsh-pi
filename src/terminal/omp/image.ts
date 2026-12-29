/**
 * Inline image component backed by OMP 19's terminal image store. Rows are
 * produced by the running driver (kitty/iTerm2/SIXEL) and fall back to the
 * filename/mime label when no protocol, blob, or paint owner is available.
 */
import { createHash } from 'node:crypto'
import { getOwner } from '@oh-my-pi/pi-tui'
import * as session from '@oh-my-pi/pi-tui/driver/session'
import { getImageDimensions, truncateToWidth } from './primitives.ts'
import { compatImages } from './image-store.ts'
import type { Component } from './types.ts'

export interface ImageTheme {
  fallbackColor: (text: string) => string
}

export interface ImageOptions {
  maxWidthCells?: number
  maxHeightCells?: number
  filename?: string
  sourcePath?: string
  imageKey?: string
  requestRender?: () => void
}

export class Image implements Component {
  private readonly dimensions: { widthPx: number; heightPx: number } | null
  private readonly key: string

  constructor(
    private readonly data: string,
    private readonly mime: string,
    private readonly theme: ImageTheme,
    private readonly options: ImageOptions = {},
  ) {
    this.dimensions = getImageDimensions(data, mime)
    this.key = options.imageKey
      ?? `dsh-pi:${createHash('sha256').update(data).digest('hex').slice(0, 40)}`
  }

  invalidate(): void {}

  private label(): string {
    const parts: string[] = []
    if (this.options.filename !== undefined && this.options.filename !== '') parts.push(this.options.filename)
    parts.push(`[${this.mime}]`)
    if (this.dimensions !== null) parts.push(`${String(this.dimensions.widthPx)}x${String(this.dimensions.heightPx)}`)
    return `[Image: ${parts.join(' ')}]`
  }

  render(width: number): readonly string[] {
    const maxWidth = Math.max(1, width)
    const rawLabel = this.label()
    const fallback = this.theme.fallbackColor(truncateToWidth(rawLabel, maxWidth, ''))
    const images = session.activeTerminalDriver()?.images ?? compatImages()
    if (this.dimensions === null || images === undefined || getOwner() === null) {
      return [fallback]
    }
    const maxColumns = Math.max(
      1,
      Math.min(maxWidth, this.options.maxWidthCells === undefined ? maxWidth : Math.floor(this.options.maxWidthCells)),
    )
    const request = {
      maxColumns,
      ...(this.options.maxHeightCells === undefined
        ? {}
        : { maxRows: Math.max(1, Math.floor(this.options.maxHeightCells)) }),
      fallback,
    }
    const result = images.rows(
      {
        key: this.key,
        data: this.data,
        mime: this.mime,
        widthPx: this.dimensions.widthPx,
        heightPx: this.dimensions.heightPx,
      },
      request,
    )
    return result.rows.length === 0 ? [fallback] : result.rows
  }
}
