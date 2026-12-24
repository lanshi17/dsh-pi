/**
 * Single-line Input over OMP 19's input field widget and painter. Exposes the
 * OMP 18 shape dialogs use, including the inverse caret DialogInput blinks and
 * the hardware-cursor marker for IME placement.
 */
import type { KeyEvent } from '@oh-my-pi/pi-tui'
import { CURSOR_MARKER, decodePrintableKey, decodeRawKey, padding, parseKey, replaceTabs, sliceWithWidth, truncateToWidth, visibleWidth } from './primitives.ts'
import { FieldModel } from './field.ts'
import { paintCompatField } from './render-field.ts'
import { DEFAULT_EDITOR_THEME, editorThemeAdapter } from './theme.ts'
import type { Component, Focusable } from './types.ts'
import type { RawKeyEvent } from './primitives.ts'

function toSingleLine(text: string): string {
  return replaceTabs(text.replace(/\r\n?/gu, '').replace(/\n/gu, ''))
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f]/gu, '')
}

export class Input implements Component, Focusable {
  private readonly model: FieldModel
  private readonly adapter = editorThemeAdapter(DEFAULT_EDITOR_THEME)
  focused = false
  prompt = '> '
  mask = false
  placeholder: string | undefined
  cursorOverride: string | undefined
  private useTerminalCursor = false
  onSubmit?: (value: string) => void
  onEscape?: () => void

  constructor() {
    this.model = new FieldModel('input')
  }

  getValue(): string {
    return this.model.text
  }

  setValue(value: string, options: { cursor?: 'start' | 'end' } = {}): void {
    const cursor = options.cursor === 'start' ? 0 : value.length
    this.model.setText(value, cursor)
  }

  invalidate(): void {}

  setUseTerminalCursor(enabled: boolean): void {
    this.useTerminalCursor = enabled
  }

  getUseTerminalCursor(): boolean {
    return this.useTerminalCursor
  }

  capturesInput(data: string): boolean {
    return parseKey(data) === 'space'
  }

  private feedOne(key: KeyEvent | RawKeyEvent): boolean {
    if (key.id === 'enter' && key.text === undefined) {
      if (this.onSubmit === undefined) return false
      this.onSubmit(this.model.text)
      return true
    }
    if (key.id === 'escape' || key.id === 'ctrl+c') {
      if (this.onEscape === undefined) return false
      this.onEscape()
      return true
    }
    return this.model.feedKey(key)
  }

  handleInput(data: string): boolean {
    if (data === '') return false
    const paste = /^\x1b\[200~([\s\S]*?)\x1b\[201~([\s\S]*)$/u.exec(data)
    if (paste !== null) {
      this.model.feedPaste(toSingleLine(paste[1] ?? ''))
      if ((paste[2] ?? '') !== '') this.handleInput(paste[2] ?? '')
      return true
    }
    if (parseKey(data) === 'enter') {
      if (this.onSubmit === undefined) return false
      this.onSubmit(this.model.text)
      return true
    }
    if (parseKey(data) === 'escape' || parseKey(data) === 'ctrl+c') {
      if (this.onEscape === undefined) return false
      this.onEscape()
      return true
    }
    const raw = decodeRawKey(data)
    if (raw !== null) {
      const consumed = this.feedOne(raw)
      return consumed
    }
    if (decodePrintableKey(data) !== undefined) {
      const text = decodePrintableKey(data) ?? ''
      if (text !== '') {
        this.model.feedPaste(toSingleLine(text))
        return true
      }
    }
    if (!/[\x00-\x1f\x7f-\x9f]/u.test(data)) {
      this.model.feedPaste(toSingleLine(data))
      return true
    }
    return false
  }

  private renderMasked(width: number): string[] {
    const prompt = this.prompt
    const available = width - visibleWidth(prompt)
    if (available <= 0) return [truncateToWidth(prompt, width, '').padEnd(width, ' ')]
    const value = this.model.text
    const graphemes = [...value]
    const cursorChars = [...value.slice(0, this.model.cursor)].length
    let visibleValue = '•'.repeat(graphemes.length)
    if (cursorChars >= graphemes.length) visibleValue += ' '
    const before = [...visibleValue].slice(0, cursorChars).join('')
    const at = [...visibleValue][cursorChars] ?? ' '
    const after = [...visibleValue].slice(cursorChars + 1).join('')
    const cursorWidth = visibleWidth(at)
    const beforeWidth = visibleWidth(before)
    const remaining = Math.max(0, available - beforeWidth - cursorWidth)
    const afterClamped = sliceWithWidth(after, 0, remaining, true).text
    const cursorText = this.useTerminalCursor ? at : `\x1b[7m${at}\x1b[27m`
    const rendered = before + (this.focused ? CURSOR_MARKER : '') + cursorText + afterClamped
    return [prompt + rendered + padding(Math.max(0, available - visibleWidth(rendered)))]
  }

  render(width: number): readonly string[] {
    const safeWidth = Math.max(0, Math.trunc(width))
    if (this.mask) return this.renderMasked(safeWidth)
    this.model.setPrompt(this.prompt)
    this.model.setMaxLines(undefined)
    this.model.setTerm(this.useTerminalCursor
      ? { caret: 'none', caretEnd: 'none' }
      : { caret: 'block', caretEnd: 'block' })
    const painted = paintCompatField({
      node: this.model.node,
      width: safeWidth,
      theme: this.adapter,
      focused: this.focused,
      wrap: false,
      markCursor: true,
      placeMarkerBeforeStyle: true,
    })
    return painted.rows.length === 0 ? [padding(safeWidth)] : painted.rows
  }
}
