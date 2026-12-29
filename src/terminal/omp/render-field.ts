/**
 * Shared paint bridge: render an OMP 19 editor/input node through paintField,
 * pad the block to the component width and insert the hardware-cursor marker
 * at the caret cell the OMP 18 components exposed to hosts.
 */
import { paintField } from '@oh-my-pi/pi-tui/term/painters/editor'
import type { PaintContext } from '@oh-my-pi/pi-tui/term/paint'
import type { Theme } from '@oh-my-pi/pi-tui/theme/contract'
import type { UiNode } from '@oh-my-pi/pi-tui'
import { CURSOR_MARKER, padding, sliceWithWidth, visibleWidth } from './primitives.ts'

export interface PaintedField {
  readonly rows: readonly string[]
  readonly cursor: { readonly row: number; readonly col: number } | null
}

export function paintCompatField(options: {
  readonly node: UiNode
  readonly width: number
  readonly theme: Theme
  readonly focused: boolean
  readonly wrap: boolean
  readonly pageRows?: number
  readonly markCursor?: boolean
  readonly placeMarkerBeforeStyle?: boolean
}): PaintedField {
  const width = Math.max(0, Math.trunc(options.width))
  if (width === 0) return { rows: [''], cursor: null }
  const cx: PaintContext = {
    width,
    height: undefined,
    theme: options.theme,
    paint: () => ({ rows: [] }),
    now: () => Date.now(),
    focused: () => options.focused,
    hovered: () => undefined,
    reduceMotion: true,
    spinnerInterval: 0,
    hyperlinks: false,
    textSizing: false,
    images: undefined,
  }
  void options.pageRows
  const block = paintField(options.node, cx, { wrap: options.wrap })
  const rows: string[] = []
  for (const row of block.rows) {
    const widthOfRow = visibleWidth(row)
    rows.push(row + padding(Math.max(0, width - widthOfRow)))
  }
  const cursor = block.cursor ?? null
  if (options.markCursor === true && options.focused && cursor !== null && rows.length > 0) {
    const rowIndex = Math.max(0, Math.min(rows.length - 1, cursor.row))
    const row = rows[rowIndex] ?? ''
    const rowWidth = visibleWidth(row)
    const col = Math.max(0, Math.min(rowWidth, cursor.col))
    const rawBefore = sliceWithWidth(row, 0, col, true).text
    const before = options.placeMarkerBeforeStyle === true
      ? rawBefore.replace(/(?:\x1b\[[0-9;]*m)+$/u, '')
      : rawBefore
    const after = sliceWithWidth(row, col, Math.max(0, rowWidth - col), false).text
    rows[rowIndex] = `${before}${CURSOR_MARKER}${after}`
    return { rows, cursor }
  }
  return { rows, cursor }
}
