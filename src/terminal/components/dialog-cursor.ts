/**
 * Slow blink state shared by dialog cursors: selection markers and soft input
 * carets. One phase stays visible and the next hides the glyph in a same-width
 * blank cell, so rows never shift while the dialog repaints.
 * @module dsh-pi/terminal/components/dialog-cursor
 */

import { Input, visibleWidth } from '#omp-tui'

/** One visible or hidden phase of the slow dialog cursor blink. */
export const DIALOG_CURSOR_BLINK_PHASE_MS = 550

/** Host binding for a dialog cursor's repaint and lifetime. */
export interface DialogCursorOptions {
  /** Repaint the owning surface once per blink phase. */
  readonly redraw?: () => void
  /** Aborting stops the blink timer when the dialog closes. */
  readonly signal?: AbortSignal
}

/** Blink state for cursors rendered inside modal dialogs. */
export class DialogCursor {
  #visible = true
  #timer: ReturnType<typeof setInterval> | undefined
  #redraw: (() => void) | undefined
  #signal: AbortSignal | undefined
  #onAbort = (): void => { this.dispose() }

  constructor(options: DialogCursorOptions = {}) {
    this.#redraw = options.redraw
    this.attachSignal(options.signal)
    if (options.signal?.aborted === true) return
    this.#start()
  }

  /** Whether the current phase paints the cursor glyph. */
  get visible(): boolean {
    return this.#visible
  }

  /** Paint the glyph when visible, otherwise a blank of the same display width. */
  glyph(symbol: string): string {
    return this.#visible ? symbol : ' '.repeat(visibleWidth(symbol))
  }

  /**
   * Bind the host repaint callback and modal lifetime. The overlay manager
   * calls this when a dialog becomes active, so every dialog repaints without
   * each construction site threading a render callback through its options.
   */
  attach(redraw: () => void, signal: AbortSignal): void {
    this.#redraw = redraw
    this.attachSignal(signal)
  }

  /** Stop the timer and release the signal listener. */
  dispose(): void {
    if (this.#timer !== undefined) {
      clearInterval(this.#timer)
      this.#timer = undefined
    }
    this.#signal?.removeEventListener('abort', this.#onAbort)
    this.#signal = undefined
  }

  private attachSignal(signal: AbortSignal | undefined): void {
    if (signal === this.#signal) return
    this.#signal?.removeEventListener('abort', this.#onAbort)
    this.#signal = signal
    if (signal === undefined) return
    if (signal.aborted) {
      this.dispose()
      return
    }
    signal.addEventListener('abort', this.#onAbort, { once: true })
  }

  #start(): void {
    this.#timer = setInterval(() => {
      this.#visible = !this.#visible
      this.#redraw?.()
    }, DIALOG_CURSOR_BLINK_PHASE_MS)
    const handle = this.#timer as { unref?: () => void }
    handle.unref?.()
  }
}

/**
 * Single-line input whose inverse-video caret shares the dialog's slow blink.
 * When hidden, the caret cell's styling is removed without changing the row's
 * text or width, so the character under the caret stays readable.
 */
export class DialogInput extends Input {
  constructor(private readonly cursor: DialogCursor) {
    super()
  }

  override render(width: number): string[] {
    const lines = [...super.render(width)]
    if (this.cursor.visible) return lines
    return lines.map(line => line.replace(/\x1b\[7m([^\x1b]*)\x1b\[27m/u, '$1'))
  }
}
