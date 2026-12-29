/**
 * Basic layout components matching the OMP 18 shapes dsh-pi builds on.
 */
import { replaceTabs, visibleWidth, wrapTextWithAnsi } from './primitives.ts'
import type { Component } from './types.ts'

/** A vertical rollup of child components. */
export class Container implements Component {
  children: Component[] = []
  focused?: boolean
  private cache: { width: number; lines: string[]; refs: readonly (readonly string[])[] } | undefined

  addChild(component: Component): void {
    this.children.push(component)
    this.cache = undefined
  }

  removeChild(component: Component): void {
    const index = this.children.indexOf(component)
    if (index === -1) return
    this.children.splice(index, 1)
    this.cache = undefined
  }

  clear(): void {
    this.children = []
    this.cache = undefined
  }

  invalidate(): void {
    this.cache = undefined
    for (const child of this.children) child.invalidate?.()
  }

  render(width: number): readonly string[] {
    const count = this.children.length
    const refs: (readonly string[])[] = []
    let same = this.cache !== undefined && this.cache.width === width && this.cache.refs.length === count
    for (let i = 0; i < count; i++) {
      const rows = this.children[i]!.render(width)
      refs.push(rows)
      if (same && this.cache!.refs[i] !== rows) same = false
    }
    if (same) return this.cache!.lines
    const lines: string[] = []
    for (const rows of refs) {
      for (const row of rows) lines.push(row)
    }
    this.cache = { width, lines, refs }
    return lines
  }
}

export interface BackgroundStyle {
  (text: string): string
}

/** Word-wrapped text block with the OMP 18 padding semantics. */
export class Text implements Component {
  private text: string
  private customBg: BackgroundStyle | undefined
  private styleFn: ((text: string) => string) | undefined

  constructor(
    text = '',
    private readonly paddingX = 1,
    private readonly paddingY = 1,
    customBg?: BackgroundStyle,
  ) {
    this.text = text
    this.customBg = customBg
  }

  getText(): string {
    return this.text
  }

  setText(text: string): boolean {
    if (text === this.text) return false
    this.text = text
    return true
  }

  setCustomBgFn(customBg?: BackgroundStyle): void {
    this.customBg = customBg
  }

  setStyleFn(styleFn?: (text: string) => string): void {
    this.styleFn = styleFn
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (this.text === '' || this.text.trim() === '') return []
    const normalized = replaceTabs(this.styleFn === undefined ? this.text : this.styleFn(this.text))
    const contentWidth = Math.max(1, width - this.paddingX * 2)
    const wrapped = wrapTextWithAnsi(normalized, contentWidth)
    const left = ' '.repeat(this.paddingX)
    const right = ' '.repeat(this.paddingX)
    const rows: string[] = []
    for (const line of wrapped) {
      const lineWithMargins = left + line + right
      const pad = Math.max(0, width - visibleWidth(lineWithMargins))
      const row = lineWithMargins + ' '.repeat(pad)
      rows.push(this.customBg === undefined ? row : this.customBg(row))
    }
    const blank = ' '.repeat(Math.max(0, width))
    const gap: string[] = []
    for (let i = 0; i < this.paddingY; i++) gap.push(this.customBg === undefined ? blank : this.customBg(blank))
    return [...gap, ...rows, ...gap]
  }
}

/** Blank vertical spacing. */
export class Spacer implements Component {
  private lines: number

  constructor(lines = 1) {
    this.lines = lines
  }

  setLines(lines: number): void {
    this.lines = lines
  }

  invalidate(): void {}

  render(_width: number): readonly string[] {
    const count = Math.max(0, Math.floor(this.lines))
    if (count === 0) return []
    return new Array<string>(count).fill('')
  }
}
