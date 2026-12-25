import { Key, decodePrintableKey, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from '#omp-tui'
import { DialogCursor } from './dialog-cursor.js'
import { renderDialog } from './dialogs.js'
import { BRACKETED_PASTE_END, BRACKETED_PASTE_START, displayInlineText } from '../../core/text.js'
import { createPalette, type Palette } from '../../core/theme.js'

const defaultPalette = createPalette(false)

/** One saved session secret shown as a reusable choice in the password prompt. */
export interface SavedPasswordChoice {
  readonly ref: string
  readonly label: string
}

/** Masked prompt for a password requested by a running shell command. */
export class PasswordPrompt implements Component {
  private readonly cursor = new DialogCursor()
  #value = ''
  #paste: string | undefined
  private invalid = false
  private selected = -1

  constructor(
    private readonly label: string,
    private readonly submit: (value: string) => void,
    private readonly cancel: () => void,
    private readonly zh: boolean,
    private readonly palette: Palette = defaultPalette,
    private readonly saved: readonly SavedPasswordChoice[] = [],
    private readonly resolveSaved?: (ref: string) => string | undefined,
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
      const pasted = this.#paste.slice(0, end).replace(/[\r\n]+$/u, '')
      const remaining = this.#paste.slice(end + BRACKETED_PASTE_END.length)
      this.#paste = undefined
      this.selected = -1
      this.invalid = /\p{Cc}/u.test(pasted) || pasted === ''
      if (this.invalid) this.#value = ''
      else this.#value += pasted
      if (remaining) this.handleInput(remaining)
      return
    }
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c'))) {
      this.#value = ''
      this.selected = -1
      this.cancel()
    } else if (matchesKey(data, Key.enter) || data === '\n') {
      if (this.selected >= 0) {
        const choice = this.saved[this.selected]
        const value = choice === undefined ? undefined : this.resolveSaved?.(choice.ref)
        if (value === undefined || value === '') {
          this.invalid = true
          return
        }
        this.#value = ''
        this.selected = -1
        this.invalid = false
        this.submit(value)
        return
      }
      const value = this.#value
      this.#value = ''
      this.invalid = value === ''
      if (value !== '') this.submit(value)
    } else if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
      if (this.saved.length === 0) return
      this.invalid = false
      const delta = matchesKey(data, Key.up) ? -1 : 1
      let next = this.selected + delta
      if (next < -1) next = this.saved.length - 1
      else if (next >= this.saved.length) next = -1
      this.selected = next
    } else if (matchesKey(data, Key.backspace)) {
      this.selected = -1
      this.#value = this.#value.replace(/.$/u, '')
    } else {
      const text = decodePrintableKey(data) ?? data
      if (/\p{Cc}/u.test(text)) return
      this.selected = -1
      this.invalid = false
      this.#value += text
    }
  }

  render(width: number): string[] {
    const title = this.zh ? '需要输入密码' : 'Password required'
    const hasSaved = this.saved.length > 0
    const hint = hasSaved
      ? this.zh ? 'Enter 发送 · ↑/↓ 选择已保存密钥 · Esc 取消' : 'Enter send · ↑/↓ saved secret · Esc cancel'
      : this.zh ? 'Enter 发送 · Esc 取消' : 'Enter send · Esc cancel'
    const error = this.zh ? '请输入非空密码' : 'Enter a non-empty password'
    const inner = Math.max(1, width - 4)
    const mask = '*'.repeat(Math.max(0, Math.min(this.#value.length, width - 7)))
    const savedLines: string[] = []
    if (hasSaved) {
      const limit = 5
      let start = 0
      if (this.selected >= limit) start = this.selected - limit + 1
      start = Math.max(0, Math.min(start, Math.max(0, this.saved.length - limit)))
      savedLines.push(this.palette.dim(this.zh ? '已保存密钥' : 'Saved secrets'))
      for (let offset = 0; offset < Math.min(limit, this.saved.length); offset += 1) {
        const index = start + offset
        const choice = this.saved[index]
        if (choice === undefined) break
        const marker = index === this.selected ? this.palette.accent(`${this.cursor.glyph('❯')} `) : '  '
        savedLines.push(...wrapTextWithAnsi(`${marker}${displayInlineText(choice.label)}`, inner))
      }
    }
    const body = [
      ...wrapTextWithAnsi(`${this.palette.dim(this.zh ? '提示' : 'Prompt')}  ${displayInlineText(this.label)}`, inner),
      ...savedLines,
      `${this.selected < 0 ? `${this.cursor.glyph('❯')} ` : '  '}${mask}${this.cursor.glyph('▏')}`,
      ...wrapTextWithAnsi(this.invalid ? this.palette.error(error) : this.palette.dim(hint), inner),
    ]
    if (width < visibleWidth(title) + 4) return body.map(line => truncateToWidth(line, width, ''))
    return renderDialog(title, body, width, this.palette)
  }
}
