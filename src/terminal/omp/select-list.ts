/**
 * Selectable list rendered from OMP 19 primitives. Supports the dsh-pi
 * dialogs' column layout, wrapping slash-command descriptions, external
 * filtering, confirmation rows and the autocomplete keyboard contract.
 */
import {
  Ellipsis,
  Key,
  extractPrintableText,
  fuzzyMatch,
  getKeybindings,
  matchesKey,
  padding,
  replaceTabs,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from './primitives.ts'
import type {
  Component,
  SelectItem,
  SelectListLayoutOptions,
  SelectListTheme,
} from './types.ts'

const DEFAULT_PRIMARY_COLUMN_WIDTH = 32
const PRIMARY_COLUMN_GAP = 2
const MIN_DESCRIPTION_WIDTH = 10
const DEFAULT_CURSOR_SYMBOL = '>'

function sanitizeSingleLine(text: string): string {
  return replaceTabs(text)
    .replace(/[\r\n]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

function oneLine(text: string, width: number, ellipsis: Ellipsis | '' = Ellipsis.Omit): string {
  return truncateToWidth(text, Math.max(0, width), ellipsis)
}

function filterFuzzy(items: readonly SelectItem[], query: string): readonly SelectItem[] {
  const normalized = query.trim()
  if (normalized === '') return items
  const tokens = normalized.split(/\s+/u)
  const scored: { item: SelectItem; score: number; index: number }[] = []
  for (let index = 0; index < items.length; index++) {
    const item = items[index]!
    const primary = sanitizeSingleLine(item.label || item.value)
    const search = sanitizeSingleLine(item.searchText ?? `${primary} ${item.description ?? ''} ${item.value}`)
    let score = 0
    let ok = true
    for (const token of tokens) {
      const match = fuzzyMatch(token, `${search} ${primary}`)
      if (!match.matches) {
        ok = false
        break
      }
      score += match.score
    }
    if (ok) scored.push({ item, score, index })
  }
  scored.sort((a, b) => a.score - b.score || a.index - b.index)
  return scored.map(entry => entry.item)
}

interface ItemLayout {
  prefix: string
  iconCell: string
  truncatedValue: string
  spacing: string
  description?: string
  descriptionStart: number
  remainingWidth: number
}

export class SelectList implements Component {
  private items: readonly SelectItem[]
  private filtered: readonly SelectItem[]
  private maxVisible: number
  private selectedIndex = 0
  private pendingValue: string | undefined
  private query = ''
  private readonly theme: SelectListTheme
  private readonly layout: SelectListLayoutOptions

  onSelect?: (item: SelectItem) => void
  onCancel?: () => void
  onSelectionChange?: (item: SelectItem) => void
  focused = true

  constructor(
    items: readonly SelectItem[],
    maxVisible: number,
    theme: SelectListTheme,
    layout: SelectListLayoutOptions = {},
  ) {
    this.items = items
    this.maxVisible = Math.max(1, Math.trunc(maxVisible))
    this.theme = theme
    this.layout = layout
    this.filtered = this.applyFilter()
    this.selectedIndex = this.firstSelectableIndex()
  }

  private get searchPolicy(): 'overflow' | 'always' | 'never' {
    return this.layout.search ?? (this.layout.overflowSearch === false ? 'never' : 'overflow')
  }

  private canEditSearch(): boolean {
    return this.searchPolicy === 'always'
      || (this.searchPolicy === 'overflow' && this.items.length > this.maxVisible)
  }

  private firstSelectableIndex(): number {
    const index = this.filtered.findIndex(item => !item.disabled)
    return Math.max(0, index)
  }

  private applyFilter(): readonly SelectItem[] {
    if (this.query === '') return [...this.items]
    if (this.layout.filterItems !== undefined) return [...this.layout.filterItems(this.items, this.query)]
    return filterFuzzy(this.items, this.query)
  }

  private refilter(preserveValue?: string): void {
    const current = preserveValue ?? this.filtered[this.selectedIndex]?.value
    this.filtered = this.applyFilter()
    this.pendingValue = undefined
    const index = current === undefined ? -1 : this.filtered.findIndex(item => item.value === current)
    this.selectedIndex = index >= 0 ? index : this.firstSelectableIndex()
  }

  debugState(): Record<string, unknown> {
    const selected = this.getSelectedItem()
    return {
      itemCount: this.items.length,
      filteredItemCount: this.filtered.length,
      selectedIndex: this.selectedIndex,
      selectedItemId: selected?.value ?? null,
      selectedItemLabel: selected?.label ?? null,
      filterText: this.query,
      pendingItemId: this.pendingValue ?? null,
      maxVisible: this.maxVisible,
    }
  }

  setMaxVisible(rows: number): void {
    this.maxVisible = Math.max(1, Math.trunc(rows))
  }

  setFilter(filter: string): void {
    if (filter === this.query) return
    this.query = filter
    this.refilter()
  }

  getFilter(): string {
    return this.query
  }

  setItems(items: readonly SelectItem[]): void {
    const current = this.getSelectedItem()?.value
    this.items = items
    this.refilter(current)
  }

  setSelectedIndex(index: number): void {
    if (this.filtered.length === 0) {
      this.selectedIndex = 0
      return
    }
    const clamped = Math.max(0, Math.min(this.filtered.length - 1, Math.trunc(index)))
    if (clamped === this.selectedIndex) return
    this.selectedIndex = clamped
    this.pendingValue = undefined
    this.notifySelectionChange()
  }

  setSelectedValue(value: string): void {
    const index = this.filtered.findIndex(item => item.value === value)
    if (index >= 0) this.setSelectedIndex(index)
  }

  getSelectedItem(): SelectItem | null {
    return this.filtered[this.selectedIndex] ?? null
  }

  getItems(): readonly SelectItem[] {
    return this.filtered
  }

  invalidate(): void {}

  private notifySelectionChange(): void {
    const item = this.getSelectedItem()
    if (item !== null) this.onSelectionChange?.(item)
  }

  private move(delta: number, wrap = true): boolean {
    const count = this.filtered.length
    if (count === 0) return false
    const selectable = this.filtered.map((item, index) => (!item.disabled ? index : -1)).filter(index => index >= 0)
    if (selectable.length === 0) return false
    const currentPos = selectable.indexOf(this.selectedIndex)
    let nextPos = currentPos < 0 ? 0 : currentPos + delta
    if (wrap) {
      if (nextPos < 0) nextPos = selectable.length - 1
      if (nextPos >= selectable.length) nextPos = 0
    } else {
      nextPos = Math.max(0, Math.min(selectable.length - 1, nextPos))
    }
    const nextIndex = selectable[nextPos]!
    if (nextIndex === this.selectedIndex) return false
    this.selectedIndex = nextIndex
    this.pendingValue = undefined
    return true
  }

  private activateSelected(): void {
    const item = this.getSelectedItem()
    if (item === null || item.disabled) return
    if (item.confirmation !== undefined && this.pendingValue !== item.value) {
      this.pendingValue = item.value
      return
    }
    this.pendingValue = undefined
    this.onSelect?.(item)
  }

  private editSearch(data: string): boolean {
    if (matchesKey(data, Key.backspace)) {
      if (this.query === '') return false
      this.query = Array.from(this.query).slice(0, -1).join('')
      this.refilter()
      return true
    }
    if (matchesKey(data, Key.delete)) {
      if (this.query === '') return false
      this.query = ''
      this.refilter()
      return true
    }
    const printable = extractPrintableText(data)
    if (printable !== undefined && printable !== '') {
      this.query += printable
      this.refilter()
      return true
    }
    return false
  }

  handleInput(keyData: string): void {
    const kb = getKeybindings()
    if (kb.matches(keyData, 'tui.select.cancel')) {
      this.onCancel?.()
      return
    }
    if (this.extractSearchInput(keyData)) return
    const wrap = this.layout.wrapNavigation !== false
    let changed = false
    if (kb.matches(keyData, 'tui.select.up')) {
      changed = this.move(-1, wrap)
    } else if (kb.matches(keyData, 'tui.select.down')) {
      changed = this.move(1, wrap)
    } else if (kb.matches(keyData, 'tui.select.pageUp')) {
      changed = this.move(-this.maxVisible, false)
    } else if (kb.matches(keyData, 'tui.select.pageDown')) {
      changed = this.move(this.maxVisible, false)
    } else if (matchesKey(keyData, Key.home)) {
      changed = this.moveToBoundary('first')
    } else if (matchesKey(keyData, Key.end)) {
      changed = this.moveToBoundary('last')
    } else if (kb.matches(keyData, 'tui.select.confirm') || keyData === '\n' || keyData === '\r') {
      if (this.filtered.length > 0) this.activateSelected()
    } else if (this.layout.search === 'always' || this.canEditSearch()) {
      this.editSearch(keyData)
    }
    if (changed) this.notifySelectionChange()
  }

  private extractSearchInput(keyData: string): boolean {
    if (!this.canEditSearch()) return false
    if (extractPrintableText(keyData) === undefined) return false
    return this.editSearch(keyData)
  }

  private moveToBoundary(boundary: 'first' | 'last'): boolean {
    const indexes = this.filtered
      .map((item, index) => (!item.disabled ? index : -1))
      .filter(index => index >= 0)
    if (indexes.length === 0) return false
    const next = boundary === 'first' ? indexes[0]! : indexes[indexes.length - 1]!
    if (next === this.selectedIndex) return false
    this.selectedIndex = next
    this.pendingValue = undefined
    return true
  }

  setHoverIndex(_index: number | null): void {}

  handleWheel(delta: -1 | 1): void {
    this.move(delta, false)
  }

  clickItem(index: number): void {
    if (index < 0 || index >= this.filtered.length) return
    this.setSelectedIndex(index)
    this.activateSelected()
  }

  private entry(item: SelectItem): { label: string; description: string | undefined } {
    const sourceLabel = item.label || item.value
    return {
      label: sanitizeSingleLine(sourceLabel),
      description: item.description === undefined || item.description === '' ? undefined : sanitizeSingleLine(item.description),
    }
  }

  private primaryBounds(): { min: number; max: number } {
    const minRaw = this.layout.minPrimaryColumnWidth ?? this.layout.maxPrimaryColumnWidth ?? DEFAULT_PRIMARY_COLUMN_WIDTH
    const maxRaw = this.layout.maxPrimaryColumnWidth ?? this.layout.minPrimaryColumnWidth ?? DEFAULT_PRIMARY_COLUMN_WIDTH
    return {
      min: Math.max(1, Math.min(minRaw, maxRaw)),
      max: Math.max(1, Math.max(minRaw, maxRaw)),
    }
  }

  private primaryColumnWidth(): number {
    const bounds = this.primaryBounds()
    let widest = 0
    for (const item of this.filtered) {
      widest = Math.max(widest, visibleWidth(this.entry(item).label) + PRIMARY_COLUMN_GAP)
    }
    return Math.max(bounds.min, Math.min(bounds.max, widest))
  }

  private iconColumnWidth(): number {
    let widest = 0
    for (const item of this.filtered) {
      if (item.icon !== undefined && item.icon !== '') widest = Math.max(widest, visibleWidth(item.icon))
    }
    return widest
  }

  private truncatePrimary(item: SelectItem, label: string, selected: boolean, maxWidth: number, columnWidth: number): string {
    const bounded = Math.max(1, maxWidth)
    if (this.layout.truncatePrimary !== undefined) {
      return this.layout.truncatePrimary({ text: label, maxWidth: bounded, columnWidth, item, isSelected: selected })
    }
    return truncateToWidth(label, bounded, Ellipsis.Omit)
  }

  private buildLayout(item: SelectItem, selected: boolean, width: number, primaryColumnWidth: number, iconColumnWidth: number): ItemLayout {
    const cursor = this.theme.symbols?.cursor ?? DEFAULT_CURSOR_SYMBOL
    const prefix = selected ? `${cursor} ` : padding(visibleWidth(cursor) + 1)
    const iconWidth = item.icon !== undefined && item.icon !== '' ? visibleWidth(item.icon) : 0
    const iconCell = iconColumnWidth > 0
      ? `${item.icon ?? ''}${padding(iconColumnWidth - iconWidth + 1)}`
      : ''
    const prefixWidth = visibleWidth(prefix) + (iconColumnWidth > 0 ? iconColumnWidth + 1 : 0)
    const entry = this.entry(item)
    const description = entry.description

    if (description !== undefined && width > 40) {
      const effectivePrimary = Math.max(1, Math.min(primaryColumnWidth, width - prefixWidth - 4))
      const maxPrimary = Math.max(1, effectivePrimary - PRIMARY_COLUMN_GAP)
      const truncatedValue = this.truncatePrimary(item, entry.label, selected, maxPrimary, effectivePrimary)
      const truncatedWidth = visibleWidth(truncatedValue)
      const spacing = padding(Math.max(1, effectivePrimary - truncatedWidth))
      const descriptionStart = prefixWidth + truncatedWidth + spacing.length
      const remainingWidth = width - descriptionStart - 2
      if (remainingWidth > MIN_DESCRIPTION_WIDTH) {
        return { prefix, iconCell, truncatedValue, spacing, description, descriptionStart, remainingWidth }
      }
    }
    const fallbackMax = Math.max(1, width - prefixWidth - 2)
    const truncatedValue = this.truncatePrimary(item, entry.label, selected, fallbackMax, fallbackMax)
    return { prefix, iconCell, truncatedValue, spacing: '', descriptionStart: prefixWidth, remainingWidth: 0 }
  }

  private wrapDescription(description: string, width: number): string[] {
    const wrapped = wrapTextWithAnsi(description, Math.max(1, width))
    const rows = wrapped.length === 0 ? [''] : wrapped
    const cap = this.layout.maxDescriptionRows
    if (cap === undefined || cap < 1 || rows.length <= cap) return rows
    const kept = rows.slice(0, cap)
    kept[cap - 1] = truncateToWidth(`${kept[cap - 1] ?? ''} …`, width, Ellipsis.Unicode)
    return kept
  }

  private renderItem(item: SelectItem, selected: boolean, width: number, primaryColumnWidth: number, iconColumnWidth: number): string[] {
    const layout = this.buildLayout(item, selected, width, primaryColumnWidth, iconColumnWidth)
    const iconCell = layout.iconCell !== '' && !selected && this.theme.icon !== undefined
      ? this.theme.icon(layout.iconCell)
      : layout.iconCell
    if (layout.description !== undefined) {
      if (this.layout.wrapDescription === true) {
        const wrapped = this.wrapDescription(layout.description, layout.remainingWidth)
        const first = wrapped[0] ?? ''
        const indent = padding(layout.descriptionStart)
        if (selected) {
          return [
            this.theme.selectedText(`${layout.prefix}${iconCell}${layout.truncatedValue}${layout.spacing}${first}`),
            ...wrapped.slice(1).map(row => this.theme.selectedText(`${indent}${row}`)),
          ]
        }
        return [
          `${layout.prefix}${iconCell}${layout.truncatedValue}${this.theme.description(layout.spacing + first)}`,
          ...wrapped.slice(1).map(row => this.theme.description(`${indent}${row}`)),
        ]
      }
      const description = oneLine(layout.description, layout.remainingWidth, Ellipsis.Omit)
      if (selected) {
        return [this.theme.selectedText(`${layout.prefix}${iconCell}${layout.truncatedValue}${layout.spacing}${description}`)]
      }
      return [`${layout.prefix}${iconCell}${layout.truncatedValue}${this.theme.description(layout.spacing + description)}`]
    }
    if (selected) return [this.theme.selectedText(`${layout.prefix}${iconCell}${layout.truncatedValue}`)]
    return [`${layout.prefix}${iconCell}${layout.truncatedValue}`]
  }

  private renderStatusLine(width: number): string {
    const avail = Math.max(1, width - 2)
    const text = this.statusText()
    return this.theme.scrollInfo(oneLine(`  ${text}`.trimEnd(), avail, Ellipsis.Omit))
  }

  private statusText(): string {
    const pending = this.pendingValue === undefined
      ? undefined
      : this.filtered.find(item => item.value === this.pendingValue)
    if (this.layout.statusText !== undefined) {
      return this.layout.statusText({
        query: sanitizeSingleLine(this.query),
        selectedIndex: this.selectedIndex,
        visibleCount: this.filtered.length,
        totalCount: this.items.length,
        pendingItem: pending,
      }) ?? ''
    }
    if (pending?.confirmation !== undefined) return `  ${pending.confirmation}`
    if (this.query !== '') return `  Search: ${sanitizeSingleLine(this.query)}`
    if (this.canEditSearch()) return '  Type to search'
    return ''
  }

  private shouldRenderSearchStatus(): boolean {
    return this.pendingValue !== undefined
      || this.layout.statusText !== undefined
      || (this.searchPolicy !== 'never' && this.query.length > 0)
      || (this.canEditSearch() && this.items.length > this.maxVisible)
  }

  render(width: number): readonly string[] {
    const safeWidth = Math.max(1, width)
    const showSearchStatus = this.shouldRenderSearchStatus()
    if (this.filtered.length === 0) {
      const lines: string[] = []
      if (showSearchStatus) lines.push(this.renderStatusLine(safeWidth))
      const message = this.query.trim() !== ''
        ? (this.layout.noMatchText ?? 'No matching items')
        : (this.layout.emptyText ?? 'No items')
      lines.push(this.theme.noMatch(`  ${message}`))
      return lines
    }

    const primaryColumnWidth = this.primaryColumnWidth()
    const iconColumnWidth = this.iconColumnWidth()
    const overflow = this.filtered.length > this.maxVisible
    const contentWidth = Math.max(1, safeWidth - (overflow ? 1 : 0))

    let start = 0
    if (this.filtered.length > this.maxVisible) {
      start = Math.max(0, Math.min(this.selectedIndex - Math.floor((this.maxVisible - 1) / 2), this.filtered.length - this.maxVisible))
    }
    const end = Math.min(this.filtered.length, start + this.maxVisible)
    const rows: string[] = []
    for (let index = start; index < end && rows.length < this.maxVisible; index++) {
      const item = this.filtered[index]!
      const selected = index === this.selectedIndex
      const context = {
        item,
        index,
        width: contentWidth,
        selected,
        hovered: false,
        pendingConfirmation: this.pendingValue === item.value,
        theme: this.theme,
      }
      const itemRows = this.layout.renderItem !== undefined
        ? [...this.layout.renderItem(context)]
        : this.renderItem(item, selected, contentWidth, primaryColumnWidth, iconColumnWidth)
      for (const rawRow of itemRows) {
        if (rows.length >= this.maxVisible) break
        const fitted = rawRow.length > contentWidth ? truncateToWidth(rawRow, contentWidth, Ellipsis.Omit) : rawRow
        const disabledRow = this.layout.renderItem === undefined && item.disabled && !selected
          ? this.theme.description(fitted)
          : fitted
        const padded = disabledRow + padding(Math.max(0, contentWidth - visibleWidth(disabledRow)))
        rows.push(padded)
      }
    }

    if (overflow) {
      const thumbHeight = Math.max(1, Math.round(this.maxVisible * this.maxVisible / this.filtered.length))
      const maxStart = Math.max(1, this.filtered.length - this.maxVisible)
      const thumbStart = Math.min(this.maxVisible - thumbHeight, Math.round(start * (this.maxVisible - thumbHeight) / maxStart))
      for (let row = 0; row < rows.length; row++) {
        const inThumb = row >= thumbStart && row < thumbStart + thumbHeight
        const bar = inThumb ? this.theme.selectedPrefix('█') : this.theme.scrollInfo('│')
        rows[row] = `${rows[row] ?? padding(contentWidth)}${bar}`
      }
    }

    if (showSearchStatus) {
      if (this.layout.statusText === undefined && this.pendingValue === undefined && this.query.length > 0) {
        const avail = Math.max(1, safeWidth - 2)
        const label = truncateToWidth('  Search: ', avail, Ellipsis.Omit)
        const fieldWidth = Math.max(0, avail - visibleWidth(label))
        const query = fieldWidth > 0 ? truncateToWidth(this.query, fieldWidth, Ellipsis.Omit) : ''
        rows.push(this.theme.scrollInfo(label + query))
      } else {
        rows.push(this.renderStatusLine(safeWidth))
      }
    }
    return rows
  }
}
