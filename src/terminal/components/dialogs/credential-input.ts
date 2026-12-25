import { Key, decodePrintableKey, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from '#omp-tui'
import { DialogCursor } from './dialog-cursor.js'
import { renderDialog } from './dialogs.js'
import { BRACKETED_PASTE_END, BRACKETED_PASTE_START, displayInlineText } from '../../core/text.js'
import { createPalette, type Palette } from '../../core/theme.js'

const defaultPalette = createPalette(false)

/** Optional copy overrides for masked secret entry. */
export interface CredentialInputLabels {
  readonly title?: string
  readonly label?: string
  readonly hint?: string
  readonly error?: string
}

/** Append-only secret entry: no editor history, undo stack, kill ring or plaintext rendering. */
export class CredentialInput implements Component {
  private readonly cursor = new DialogCursor()
  #value = ''
  #paste: string | undefined
  private invalid = false

  constructor(
    private readonly ref: string,
    private readonly submit: (value: string) => void,
    private readonly cancel: () => void,
    private readonly zh: boolean,
    private readonly palette: Palette = defaultPalette,
    private readonly labels: CredentialInputLabels = {},
  ) {}

  invalidate(): void { /* Rendered from current input on every frame. */ }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  handleInput(data: string): void {
    if (this.#paste !== undefined || data.startsWith(BRACKETED_PASTE_START)) {
      this.#paste = this.#paste === undefined ? data.slice(BRACKETED_PASTE_START.length) : this.#paste + data
      const end = this.#paste.indexOf(BRACKETED_PASTE_END)
      if (end < 0) return
      const pasted = this.#paste.slice(0, end).trim()
      const remaining = this.#paste.slice(end + BRACKETED_PASTE_END.length)
      this.#paste = undefined
      // Never interpret clipboard control bytes as keystrokes or silently join multiple keys.
      this.invalid = /\p{Cc}/u.test(pasted)
      if (this.invalid) this.#value = ''
      else this.#value += pasted
      if (remaining) this.handleInput(remaining)
      return
    }
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c'))) {
      this.#value = ''
      this.cancel()
    } else if (matchesKey(data, Key.enter) || data === '\n') {
      const value = this.#value.trim()
      this.#value = ''
      this.invalid = !value
      if (value) this.submit(value)
    } else if (matchesKey(data, Key.backspace)) {
      this.#value = this.#value.replace(/.$/u, '')
    } else {
      const text = decodePrintableKey(data) ?? data
      if (/\p{Cc}/u.test(text)) return
      this.invalid = false
      this.#value += text
    }
  }

  render(width: number): string[] {
    const title = this.labels.title ?? (this.zh ? 'API 密钥' : 'API key')
    const hint = this.labels.hint ?? (this.zh ? 'Enter 保存 · Esc 取消' : 'Enter save · Esc cancel')
    const error = this.labels.error ?? (this.zh ? '请输入单行密钥' : 'Enter a non-empty, single-line key')
    const referenceLabel = this.labels.label ?? (this.zh ? '密钥引用' : 'Reference')
    const inner = Math.max(1, width - 4)
    const mask = '•'.repeat(Math.max(0, Math.min(this.#value.length, width - 7)))
    const body = [
      ...wrapTextWithAnsi(`${this.palette.dim(referenceLabel)}  ${displayInlineText(this.ref)}`, inner),
      `❯ ${mask}${this.cursor.glyph('▏')}`,
      ...wrapTextWithAnsi(this.invalid ? this.palette.error(error) : this.palette.dim(hint), inner),
    ]
    if (width < visibleWidth(title) + 4) return body.map(line => truncateToWidth(line, width, ''))
    return renderDialog(title, body, width, this.palette)
  }
}
