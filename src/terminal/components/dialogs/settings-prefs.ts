/**
 * `/settings` in the OMP prefs-window idiom: a full-height frame with section
 * sidebar (or inline section headings on narrower terminals), search banner,
 * label/value rows, description rows for the highlighted setting and a footer.
 *
 * @module dsh-pi/terminal/components/settings-prefs
 */

import { Key, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from '#omp-tui'
import { rankSearch } from '../../core/search-rank.ts'
import { displayText } from '../../core/text.ts'
import type { Palette } from '../../core/theme.ts'
import { DialogCursor, DialogInput } from './dialog-cursor.ts'

/** One selectable settings row. */
export interface SettingsPrefsEntry {
  readonly id: string
  readonly section: string
  readonly label: string
  readonly value: string
  readonly hint: string
  readonly activate: () => void | Promise<void>
}

/** Localized copy of the settings window. */
export interface SettingsPrefsStrings {
  readonly title: string
  readonly searchPlaceholder: string
  readonly count: (shown: number, total: number) => string
  readonly noMatch: string
  readonly footer: string
  readonly footerSearch: string
}

/** Collaborators the settings window needs. */
export interface SettingsPrefsDeps {
  readonly palette: Palette
  readonly strings: SettingsPrefsStrings
  readonly entries: readonly SettingsPrefsEntry[]
  readonly activate: (entry: SettingsPrefsEntry) => void | Promise<void>
  readonly cancel: () => void
  readonly availableRows?: () => number
}

/** Fullscreen OMP-style prefs window used by `/settings`. */
export class SettingsPrefsDialog implements Component {
  private readonly cursor = new DialogCursor()
  private readonly filter = new DialogInput(this.cursor)
  private entries: readonly SettingsPrefsEntry[]
  private strings: SettingsPrefsStrings
  private selectedId: string | undefined
  private searchOpen = false

  constructor(private readonly deps: SettingsPrefsDeps) {
    this.filter.prompt = ''
    this.entries = deps.entries
    this.strings = deps.strings
    this.selectedId = deps.entries[0]?.id
  }

  /** Refresh localized labels without rebuilding the dialog. */
  setStrings(strings: SettingsPrefsStrings): void {
    this.strings = strings
  }

  /** Replace the rows after a toggle while keeping the highlighted setting. */
  setEntries(entries: readonly SettingsPrefsEntry[]): void {
    this.entries = entries
    if (this.selectedId === undefined || !entries.some(entry => entry.id === this.selectedId)) {
      this.selectedId = entries[0]?.id
    }
  }

  private visibleEntries(): SettingsPrefsEntry[] {
    const query = this.filter.getValue().trim()
    if (query === '') return [...this.entries]
    return rankSearch(this.entries, query, entry => [
      { text: entry.label, penalty: 0 },
      { text: entry.value, penalty: 40 },
      { text: entry.section, penalty: 80 },
      { text: entry.hint, penalty: 120 },
    ])
  }

  private selected(entries = this.visibleEntries()): SettingsPrefsEntry | undefined {
    return entries.find(entry => entry.id === this.selectedId) ?? entries[0]
  }

  private resetSelection(): void {
    this.selectedId = this.visibleEntries()[0]?.id
  }

  private move(delta: -1 | 1): void {
    const entries = this.visibleEntries()
    if (entries.length === 0) return
    const selected = this.selected(entries)
    const index = Math.max(0, entries.findIndex(entry => entry === selected))
    const next = entries[(index + delta + entries.length) % entries.length]
    if (next !== undefined) this.selectedId = next.id
  }

  private jumpSection(direction: 1 | -1): void {
    const entries = this.visibleEntries()
    const selected = this.selected(entries)
    const sections = [...new Set(entries.map(entry => entry.section))]
    if (selected === undefined || sections.length < 2) return
    const sectionIndex = sections.indexOf(selected.section)
    const nextSection = sections[(sectionIndex + direction + sections.length) % sections.length]
    const next = entries.find(entry => entry.section === nextSection)
    if (next !== undefined) this.selectedId = next.id
  }

  private startSearch(data?: string): void {
    this.searchOpen = true
    this.filter.setValue('')
    if (data !== undefined) this.filter.handleInput(data)
    this.resetSelection()
  }

  private clearSearch(): void {
    this.filter.setValue('')
    this.searchOpen = false
    this.resetSelection()
  }

  invalidate(): void {
    this.filter.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  handleInput(data: string): void {
    const searching = this.searchOpen || this.filter.getValue() !== ''
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c'))) {
      if (searching) this.clearSearch()
      else this.deps.cancel()
      this.invalidate()
      return
    }
    if (matchesKey(data, Key.up)) this.move(-1)
    else if (matchesKey(data, Key.down)) this.move(1)
    else if (matchesKey(data, Key.home)) this.selectedId = this.visibleEntries()[0]?.id
    else if (matchesKey(data, Key.end)) this.selectedId = this.visibleEntries().at(-1)?.id
    else if (matchesKey(data, Key.pageUp)) for (let step = 0; step < 8; step += 1) this.move(-1)
    else if (matchesKey(data, Key.pageDown)) for (let step = 0; step < 8; step += 1) this.move(1)
    else if (matchesKey(data, Key.tab)) this.jumpSection(1)
    else if (matchesKey(data, Key.shift(Key.tab))) this.jumpSection(-1)
    else if (matchesKey(data, Key.enter)) {
      const entry = this.selected()
      if (entry !== undefined) void this.deps.activate(entry)
    } else if (!searching) {
      if (data === 'q') {
        this.deps.cancel()
        return
      }
      if (data === '/') {
        this.startSearch()
      } else if (data.length === 1 && data >= ' ' && data !== '\x7f') {
        this.startSearch(data)
      }
    } else {
      const previous = this.filter.getValue()
      this.filter.focused = true
      this.filter.handleInput(data)
      if (this.filter.getValue() !== previous) this.resetSelection()
    }
    this.invalidate()
  }

  private frameTop(title: string, width: number): string {
    const inner = Math.max(0, width - 2)
    const label = ` ${truncateToWidth(displayText(title), Math.max(0, inner - 2))} `
    const fill = Math.max(0, inner - visibleWidth(label))
    return this.deps.palette.accent(`╭${label}${'─'.repeat(fill)}╮`)
  }

  private frameRow(content: string, width: number): string {
    const inner = Math.max(0, width - 4)
    const fitted = truncateToWidth(content, inner, '')
    return `${this.deps.palette.accent('│')} ${fitted}${' '.repeat(Math.max(0, inner - visibleWidth(fitted)))} ${this.deps.palette.accent('│')}`
  }

  private frameRule(width: number): string {
    return this.deps.palette.accent(`├${'─'.repeat(Math.max(0, width - 2))}┤`)
  }

  private frameBottom(width: number): string {
    return this.deps.palette.accent(`╰${'─'.repeat(Math.max(0, width - 2))}╯`)
  }

  private rowText(entry: SettingsPrefsEntry, selected: boolean, labelWidth: number, width: number, dimmed: boolean): string {
    const pointer = selected ? `${this.deps.palette.accent('❯')} ` : '  '
    const plainLabel = displayText(entry.label)
    const pad = ' '.repeat(Math.max(0, labelWidth - visibleWidth(plainLabel)))
    const value = displayText(entry.value)
    const label = selected
      ? this.deps.palette.accent(plainLabel)
      : dimmed ? this.deps.palette.dim(plainLabel) : plainLabel
    const paintedValue = selected
      ? this.deps.palette.accent(value)
      : dimmed ? this.deps.palette.dim(value) : this.deps.palette.dim(value)
    const gap = '  '
    return truncateToWidth(`${pointer}${label}${pad}${gap}${paintedValue}`, width)
  }

  private renderContent(inner: number, rows: number, searching: boolean): string[] {
    const entries = this.visibleEntries()
    const selected = this.selected(entries)
    if (entries.length === 0) {
      const noMatch = truncateToWidth(this.deps.palette.dim(`  ${this.strings.noMatch}`), inner)
      return [noMatch, ...Array.from({ length: Math.max(0, rows - 1) }, () => '')]
    }
    const descriptionRows = rows >= 6 ? 4 : 0
    const listRows = Math.max(1, rows - descriptionRows)
    const sections = [...new Set(this.entries.map(entry => entry.section))]
    const maxSection = Math.max(0, ...sections.map(section => visibleWidth(section)))
    const sidebarWidth = Math.min(22, maxSection) + 4
    const paneWidth = inner - sidebarWidth - 2
    const split = !searching && sections.length >= 2 && paneWidth >= 58
    let listLines: string[] = []
    if (split) {
      const selectedSection = selected?.section
      const labelWidth = Math.min(30, Math.max(0, ...entries.map(entry => visibleWidth(entry.label))))
      const entryIndex = Math.max(0, entries.findIndex(entry => entry === selected))
      const start = Math.max(0, Math.min(entryIndex - Math.floor(listRows / 2), Math.max(0, entries.length - listRows)))
      const visible = entries.slice(start, start + listRows)
      const sideLines = sections.map((section) => {
        const active = section === selectedSection
        const label = truncateToWidth(section, Math.max(0, sidebarWidth - 2))
        const pointer = active ? `${this.deps.palette.accent('❯')} ` : '  '
        const styled = active
          ? this.deps.palette.accent(label)
          : this.deps.palette.dim(label)
        const line = `${pointer}${styled}`
        return `${line}${' '.repeat(Math.max(0, sidebarWidth - visibleWidth(line)))}`
      })
      for (let index = 0; index < listRows; index += 1) {
        const entry = visible[index]
        const side = sideLines[index] ?? ' '.repeat(sidebarWidth)
        const pane = entry === undefined
          ? ''
          : this.rowText(
            entry,
            entry === selected,
            labelWidth,
            Math.max(1, paneWidth - 2),
            entry.section !== selectedSection,
          )
        listLines.push(truncateToWidth(`${side}${this.deps.palette.dim('│ ')}${pane}`, inner))
      }
    } else {
      const labelWidth = Math.min(30, Math.max(0, ...entries.map(entry => visibleWidth(entry.label))))
      const display: Array<{ readonly kind: 'heading'; readonly section: string } | { readonly kind: 'entry'; readonly entry: SettingsPrefsEntry }> = []
      if (searching) {
        for (const entry of entries) display.push({ kind: 'entry', entry })
      } else {
        let last: string | undefined
        for (const entry of entries) {
          if (entry.section !== last) {
            last = entry.section
            display.push({ kind: 'heading', section: entry.section })
          }
          display.push({ kind: 'entry', entry })
        }
      }
      const selectedDisplayIndex = Math.max(0, display.findIndex(row => row.kind === 'entry' && row.entry === selected))
      const start = Math.max(0, Math.min(selectedDisplayIndex - Math.floor(listRows / 2), Math.max(0, display.length - listRows)))
      for (let index = start; index < start + listRows; index += 1) {
        const row = display[index]
        if (row === undefined) {
          listLines.push('')
        } else if (row.kind === 'heading') {
          listLines.push(truncateToWidth(this.deps.palette.dim(row.section), inner))
        } else {
          listLines.push(this.rowText(row.entry, row.entry === selected, labelWidth, inner, false))
        }
      }
    }
    while (listLines.length < listRows) listLines.push('')
    if (descriptionRows === 0) return listLines
    const hintWidth = split ? Math.max(1, paneWidth - 2) : inner
    const hintLines = selected === undefined
      ? []
      : wrapTextWithAnsi(this.deps.palette.dim(`  ${selected.hint}`), hintWidth)
    const description = ['', ...hintLines.slice(0, Math.max(0, descriptionRows - 2)), ...Array.from({ length: Math.max(0, descriptionRows - 1 - Math.min(hintLines.length, Math.max(0, descriptionRows - 2))) }, () => '')]
    return [...listLines, ...description]
  }

  render(width: number): string[] {
    const inner = Math.max(1, width - 4)
    const viewport = this.deps.availableRows?.() ?? 24
    const height = Math.max(7, Number.isFinite(viewport) ? Math.max(7, Math.floor(viewport)) : 24)
    const searching = this.searchOpen || this.filter.getValue() !== ''
    const query = this.filter.getValue()
    const totalMatches = this.visibleEntries().length
    const searchRow = (() => {
      if (!searching) return undefined
      const count = this.strings.count(totalMatches, this.entries.length)
      const prefix = this.deps.palette.accent('⌕ ')
      const suffix = ` ${this.deps.palette.dim(count)}`
      if (query === '') {
        return truncateToWidth(`${prefix}${this.deps.palette.dim(this.strings.searchPlaceholder)}${suffix}`, inner)
      }
      this.filter.focused = true
      const room = Math.max(1, inner - visibleWidth(prefix) - visibleWidth(suffix))
      const field = this.filter.render(room).join('')
      return truncateToWidth(`${prefix}${field}${suffix}`, inner)
    })()
    const fixed = 5 + (searchRow === undefined ? 0 : 1)
    const contentRows = Math.max(1, height - fixed)
    const content = this.renderContent(inner, contentRows, searching && query !== '')
    const footer = truncateToWidth(
      this.deps.palette.dim(searching ? this.strings.footerSearch : this.strings.footer),
      inner,
    )
    const lines: string[] = [this.frameTop(this.strings.title, width), this.frameRule(width)]
    if (searchRow !== undefined) lines.push(this.frameRow(searchRow, width))
    for (const line of content.slice(0, contentRows)) lines.push(this.frameRow(line, width))
    lines.push(this.frameRule(width))
    lines.push(this.frameRow(footer, width))
    lines.push(this.frameBottom(width))
    // `availableRows` is authoritative for full-page overlays; keep the exact height
    // even if a caller supplies a very short viewport.
    while (lines.length < height) lines.push(this.frameRow('', width))
    return lines.slice(0, height)
  }
}
