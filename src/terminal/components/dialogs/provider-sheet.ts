/**
 * OMP-style provider picker sheet for bare `/provider`: a framed searchable
 * list of provider routes and mounted provider services, with status details
 * in the label column and keyboard hints in the footer.
 *
 * @module dsh-pi/terminal/components/provider-sheet
 */

import { Key, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from '#omp-tui'
import { displayText } from '../../core/text.ts'
import type { Palette } from '../../core/theme.ts'
import { DialogCursor, DialogInput } from './dialog-cursor.ts'
import { renderDialog } from './dialogs.ts'
import { rankSearch } from '../../core/search-rank.ts'

/** Visual tone of one provider row's status detail. */
export type ProviderSheetTone = 'accent' | 'dim' | 'success' | 'warning' | 'error'

/** One selectable provider or management surface entry. */
export interface ProviderSheetItem {
  readonly id: string
  readonly section?: string
  readonly label: string
  readonly detail: string
  readonly tone?: ProviderSheetTone
  readonly disabled?: boolean
  readonly activate?: () => void
}

/** Localized labels the provider sheet displays. */
export interface ProviderSheetStrings {
  readonly title: string
  readonly searchHint: string
  readonly searchLabel: string
  readonly noMatch: string
  readonly footer: string
}

/** Collaborators one provider picker sheet needs. */
export interface ProviderSheetDeps {
  readonly palette: Palette
  readonly strings: ProviderSheetStrings
  readonly items: readonly ProviderSheetItem[]
  readonly choose: (item: ProviderSheetItem) => void
  readonly cancel: () => void
  readonly availableRows?: () => number
  /** Initially highlighted item, when the caller has a current/default one. */
  readonly initialId?: string
}

/** Searchable provider sheet styled after OMP's provider picker. */
export class ProviderSheet implements Component {
  private readonly cursor = new DialogCursor()
  private readonly filter = new DialogInput(this.cursor)
  private selectedId: string | undefined

  constructor(private readonly deps: ProviderSheetDeps) {
    this.filter.prompt = ''
    const preferred = deps.initialId === undefined
      ? undefined
      : this.selectable().find(item => item.id === deps.initialId)
    this.selectedId = preferred?.id ?? this.selectable()[0]?.id
  }

  private filtered(): ProviderSheetItem[] {
    const query = this.filter.getValue().trim()
    if (query === '') return [...this.deps.items]
    return rankSearch(this.deps.items, query, item => [
      { text: item.label, penalty: 0 },
      { text: item.id, penalty: 20 },
      { text: item.section ?? '', penalty: 60 },
      { text: item.detail, penalty: 100 },
    ])
  }

  private selectable(): ProviderSheetItem[] {
    return this.filtered().filter(item => item.disabled !== true && item.activate !== undefined)
  }

  private selected(): ProviderSheetItem | undefined {
    const selectable = this.selectable()
    return selectable.find(item => item.id === this.selectedId) ?? selectable[0]
  }

  private resetSelection(): void {
    this.selectedId = this.selectable()[0]?.id
  }

  private move(delta: -1 | 1): void {
    const selectable = this.selectable()
    if (selectable.length === 0) return
    const current = this.selected()
    const index = Math.max(0, selectable.findIndex(item => item === current))
    const next = selectable[(index + delta + selectable.length) % selectable.length]
    if (next !== undefined) this.selectedId = next.id
  }

  invalidate(): void {
    this.filter.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c'))) {
      if (this.filter.getValue() !== '') {
        this.filter.setValue('')
        this.resetSelection()
      } else {
        this.deps.cancel()
      }
    } else if (matchesKey(data, Key.up)) {
      this.move(-1)
    } else if (matchesKey(data, Key.down)) {
      this.move(1)
    } else if (matchesKey(data, Key.enter)) {
      const item = this.selected()
      if (item !== undefined) this.deps.choose(item)
    } else if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
      const delta = matchesKey(data, Key.pageUp) ? -1 : 1
      for (let step = 0; step < 5; step += 1) this.move(delta)
    } else {
      const previous = this.filter.getValue()
      this.filter.focused = true
      this.filter.handleInput(data)
      if (this.filter.getValue() !== previous) this.resetSelection()
    }
    this.invalidate()
  }

  private row(item: ProviderSheetItem, selected: boolean, width: number): string {
    const pointer = selected ? `${this.deps.palette.accent(this.cursor.glyph('❯'))} ` : '  '
    const label = displayText(item.label)
    const detail = displayText(item.detail)
    const labelColor = item.disabled === true
      ? this.deps.palette.dim(label)
      : selected ? this.deps.palette.accent(label) : label
    const paintedDetail = item.tone === undefined ? detail : this.deps.palette[item.tone](detail)
    const line = `${pointer}${labelColor}${detail === '' ? '' : `  ${paintedDetail}`}`
    return truncateToWidth(line, width)
  }

  render(width: number): string[] {
    const inner = Math.max(1, width - 4)
    const visibleItems = this.filtered()
    const selected = this.selected()
    if (selected !== undefined) this.selectedId = selected.id
    const budget = Math.max(5, Math.min(22, this.deps.availableRows?.() ?? 22))
    const bodyBudget = Math.max(1, budget - 2)
    const footerLines = wrapTextWithAnsi(this.deps.palette.dim(this.deps.strings.footer), inner)
    const query = this.filter.getValue()
    type DisplayRow =
      | { readonly kind: 'section'; readonly label: string }
      | { readonly kind: 'item'; readonly item: ProviderSheetItem }
    const display: DisplayRow[] = []
    let lastSection: string | undefined
    for (const item of visibleItems) {
      if (item.section !== undefined && item.section !== lastSection) {
        lastSection = item.section
        display.push({ kind: 'section', label: item.section })
      }
      display.push({ kind: 'item', item })
    }
    const selectedRow = selected === undefined
      ? -1
      : display.findIndex(row => row.kind === 'item' && row.item === selected)
    const showFooter = bodyBudget - footerLines.length >= 3
    const footerCost = showFooter ? footerLines.length : 0
    const searchable = query !== '' || display.length > Math.max(1, bodyBudget - footerCost)
    const searchCost = searchable ? 1 : 0
    const availableForList = Math.max(1, bodyBudget - footerCost - searchCost)
    const overflow = display.length > availableForList
    const listRows = Math.max(1, availableForList - (overflow ? 1 : 0))
    const start = selectedRow < 0
      ? 0
      : Math.max(0, Math.min(selectedRow - Math.floor(listRows / 2), Math.max(0, display.length - listRows)))
    const end = Math.min(display.length, start + listRows)
    const body: string[] = []
    if (searchable) {
      this.filter.focused = true
      if (query === '') {
        body.push(truncateToWidth(this.deps.palette.dim(this.deps.strings.searchHint), inner))
      } else {
        const prompt = this.deps.palette.dim(this.deps.strings.searchLabel)
        const field = this.filter.render(Math.max(1, inner - visibleWidth(prompt))).join('')
        body.push(truncateToWidth(`${prompt}${field}`, inner))
      }
    }
    if (visibleItems.length === 0) {
      body.push(truncateToWidth(this.deps.palette.dim(`  ${this.deps.strings.noMatch}`), inner))
    } else {
      const thumbSize = Math.max(1, Math.floor(listRows * listRows / Math.max(1, display.length)))
      const thumbStart = Math.floor(start / Math.max(1, display.length) * listRows)
      for (let index = start; index < end; index += 1) {
        const entry = display[index]!
        const rowWidth = Math.max(1, inner - (overflow ? 1 : 0))
        const text = entry.kind === 'section'
          ? truncateToWidth(this.deps.palette.dim(entry.label), rowWidth)
          : this.row(entry.item, entry.item === selected, rowWidth)
        const bar = overflow
          ? (index - start >= thumbStart && index - start < thumbStart + thumbSize
            ? this.deps.palette.accent('█')
            : this.deps.palette.dim('│'))
          : ''
        body.push(`${text}${bar}`)
      }
    }
    if (showFooter) body.push(...footerLines)
    return renderDialog(this.deps.strings.title, body.slice(0, bodyBudget), width, this.deps.palette)
  }
}
