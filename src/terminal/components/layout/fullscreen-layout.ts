/** The visible fullscreen frame shared by pi-tui and the selection controller. */
import { Container, sliceWithWidth, TERMINAL, type Component, type TUI } from '#omp-tui'
import type { FullscreenSelection } from '../../core/mouse.ts'
import type { TuiComponent, TuiOverlayOptions, TuiPointerEvent } from '../../extension/types.ts'

type OverlayComponent = Component & Pick<TuiComponent, 'handlePointer'>

interface Dialog {
  component: OverlayComponent
  options: TuiOverlayOptions
  bounds?: { x: number, y: number, width: number, height: number, first: number }
}

function size(value: number | `${number}%` | undefined, total: number, fallback: number): number {
  if (value === undefined) return fallback
  return typeof value === 'number' ? value : Math.floor(total * Number.parseFloat(value) / 100)
}

/**
 * The extension manager presents one guarded dialog at a time. Compose it in
 * the same component as the other cells, so selection never needs access to
 * the renderer's private frame or a second render of an extension.
 */
export class FullscreenLayout extends Container {
  private dialog?: Dialog

  constructor(
    private readonly ui: Pick<TUI, 'getFocused' | 'setFocus'> & { terminal: { readonly rows: number } },
    private readonly selection: FullscreenSelection,
  ) {
    super()
  }

  showOverlay(component: OverlayComponent, options: TuiOverlayOptions = {}): { hide(): void } {
    const previous = this.ui.getFocused()
    const dialog = this.dialog = { component, options }
    this.selection.invalidateScreen()
    this.ui.setFocus(component)
    return {
      hide: () => {
        if (this.dialog !== dialog) return
        this.selection.invalidateScreen()
        this.dialog = undefined
        this.ui.setFocus(previous)
      },
    }
  }

  /** Use the painted rectangle, including any clipping of bottom-anchored rows. */
  routePointer(event: TuiPointerEvent): boolean {
    const dialog = this.dialog
    const bounds = dialog?.bounds
    if (!bounds || !dialog?.component.handlePointer) return false
    const column = event.column - bounds.x
    const row = event.row - bounds.y
    if (column < 0 || column >= bounds.width || row < 0 || row >= bounds.height) return false
    return dialog.component.handlePointer({ ...event, column, row: row + bounds.first })
  }

  override invalidate(): void {
    super.invalidate()
    this.dialog?.component.invalidate?.()
  }

  override render(width: number): readonly string[] {
    const height = this.ui.terminal.rows
    const base = super.render(width)
    if (!this.dialog) return this.selection.compose(base, width, height)
    const frame = base.slice(-height)
    while (frame.length < height) frame.push('')
    const dialog = this.dialog
    const { component, options } = dialog
    const { margin = 0, anchor = 'center' } = options
    const inset = (side: 'top' | 'bottom' | 'left' | 'right') =>
      Math.max(0, typeof margin === 'number' ? margin : margin[side] ?? 0)
    const left = Math.min(width - 1, inset('left'))
    const top = Math.min(height - 1, inset('top'))
    const availableWidth = Math.max(1, width - left - inset('right'))
    const availableHeight = Math.max(1, height - top - inset('bottom'))
    const columns = Math.min(availableWidth, Math.max(1, options.minWidth ?? 0, size(options.width, width, 80)))
    const limit = Math.min(availableHeight, Math.max(1, size(options.maxHeight, height, availableHeight)))
    const content = component.render(columns)
    if (this.dialog !== dialog) return this.selection.compose(base, width, height)
    const rows = anchor.startsWith('bottom') ? content.slice(-limit) : content.slice(0, limit)
    const dx = availableWidth - columns
    const dy = availableHeight - rows.length
    const x = left + (anchor.includes('left') ? 0 : anchor.includes('right') ? dx : Math.floor(dx / 2))
    const y = top + (anchor.startsWith('top') ? 0 : anchor.startsWith('bottom') ? dy : Math.floor(dy / 2))
    dialog.bounds = {
      x, y, width: columns, height: rows.length,
      first: anchor.startsWith('bottom') ? content.length - rows.length : 0,
    }
    // Close background hyperlinks and attributes at both dialog edges.
    const reset = '\x1b[0m\x1b]8;;\x07'
    for (const [i, line] of rows.entries()) {
      const background = frame[y + i]!
      const text = TERMINAL.isImageLine(background) ? '' : background
      const before = sliceWithWidth(text, 0, x, true)
      const body = sliceWithWidth(line, 0, columns, true)
      const after = sliceWithWidth(text, x + columns, width - x - columns, true)
      frame[y + i] = before.text + ' '.repeat(x - before.width) + reset
        + body.text + ' '.repeat(columns - body.width) + reset + after.text
    }
    return this.selection.compose(frame, width, height)
  }
}
