/**
 * Single-line Input over OMP 19's input field widget and painter. Exposes the
 * OMP 18 shape dialogs use, including the inverse caret DialogInput blinks and
 * the hardware-cursor marker for IME placement.
 */
import type { KeyEvent } from '@oh-my-pi/pi-tui'
import { CURSOR_MARKER, decodePrintableKey, decodeRawKey, padding, parseKey, replaceTabs, truncateToWidth, visibleWidth } from './primitives.ts'
import { FieldModel } from './field.ts'
import type { Component, Focusable } from './types.ts'
import type { RawKeyEvent } from './primitives.ts'

function toSingleLine(text: string): string {
  return replaceTabs(text.replace(/\r\n?/gu, '').replace(/\n/gu, ''))
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f]/gu, '')
}

export class Input implements Component, Focusable {
  private readonly model: FieldModel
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

  renderMaskedPreview(text: string, width: number): readonly string[] {
    return this.renderWindow(width, text, this.model.cursor)
  }

  private renderWindow(width: number, value: string, cursor: number, maskAll = false): string[] {
    const prompt = this.prompt
    const available = width - visibleWidth(prompt)
    if (available <= 0) return [truncateToWidth(prompt, width, '').padEnd(width, ' ')]
    const cells = [...value]
    const masked = maskAll ? cells.map(() => '•') : cells
    const cursorIndex = Math.min(masked.length, [...value.slice(0, cursor)].length)
    if (cursorIndex >= masked.length) masked.push(' ')
    const cursorCell = masked[cursorIndex] ?? ' '
    const cursorWidth = Math.max(1, visibleWidth(cursorCell))
    let beforeWidth = 0
    for (let index = 0; index < cursorIndex; index += 1) beforeWidth += visibleWidth(masked[index]!)
    let start = 0
    while (start < cursorIndex && beforeWidth + cursorWidth > available) {
      beforeWidth -= visibleWidth(masked[start]!)
      start += 1
    }
    const before = masked.slice(start, cursorIndex).join('')
    let remaining = Math.max(0, available - beforeWidth - cursorWidth)
    let after = ''
    for (let index = cursorIndex + 1; index < masked.length && remaining > 0; index += 1) {
      const cell = masked[index]!
      const width = visibleWidth(cell)
      if (width > remaining) break
      after += cell
      remaining -= width
    }
    const cursorText = this.useTerminalCursor ? cursorCell : `\x1b[7m${cursorCell}\x1b[27m`
    const rendered = before + (this.focused ? CURSOR_MARKER : '') + cursorText + after
    return [prompt + rendered + padding(Math.max(0, available - visibleWidth(rendered)))]
  }

  render(width: number): readonly string[] {
    const safeWidth = Math.max(0, Math.trunc(width))
    return this.renderWindow(safeWidth, this.model.text, this.model.cursor, this.mask)
  }
}
