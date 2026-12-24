/**
 * Structural API types kept for dsh-pi's terminal components. They mirror the
 * public surface OMP 18 exported, now implemented over OMP 19's terminal driver
 * and node painters.
 */
export type TerminalAppearance = 'dark' | 'light'

export interface Component {
  focused?: boolean
  invalidate?(): void
  render(width: number): readonly string[]
  handleInput?(data: string): void
  handlePointer?(event: unknown): boolean
  setUseTerminalCursor?(enabled: boolean): void
  setIgnoreTight?(ignore: boolean): void
}

export interface Focusable extends Component {
  focused: boolean
}

export interface BoxStyle {
  topLeft: string
  topRight: string
  bottomLeft: string
  bottomRight: string
  horizontal: string
  vertical: string
}

export interface BoxSymbols extends BoxStyle {
  teeDown: string
  teeUp: string
  teeLeft: string
  teeRight: string
  cross: string
}

export interface SymbolTheme {
  cursor: string
  inputCursor: string
  boxRound: BoxStyle
  boxSharp: BoxSymbols
  table: BoxSymbols
  quoteBorder: string
  hrChar: string
  colorSwatch?: string
  spinnerFrames: readonly string[]
}

export interface EditorTheme {
  symbols: SymbolTheme
  borderColor: (text: string) => string
  selectList?: SelectListTheme
  accentColor?: (text: string) => string
  surfaceColor?: (text: string) => string
  textColor?: (text: string) => string
  hintStyle?: (text: string) => string
}

export interface MarkdownTheme {
  symbols?: SymbolTheme
  resolveMermaidAscii?: (source: string, maxWidth?: number) => string | null
  resolveLink?: (href: string) => string | undefined
  heading: (text: string, depth?: number) => string
  link: (text: string) => string
  extensionLink?: (text: string) => string
  linkUrl: (text: string) => string
  code: (text: string) => string
  codeBlock: (text: string) => string
  codeBlockBorder: (text: string) => string
  quote: (text: string) => string
  quoteBorder: (text: string) => string
  hr: (text: string) => string
  listBullet: (text: string) => string
  bold: (text: string) => string
  italic: (text: string) => string
  strikethrough: (text: string) => string
  underline: (text: string) => string
  strong?: (text: string) => string
  emphasis?: (text: string) => string
  tableHeader?: (text: string) => string
  highlightCode?: (code: string, lang?: string) => string[]
}

export interface DefaultTextStyle {
  color?: (text: string) => string
  proseFg?: boolean
  bgColor?: (text: string) => string
  bold?: boolean
  italic?: boolean
  strikethrough?: boolean
  underline?: boolean
}

export interface SelectItem {
  value: string
  label: string
  description?: string
  icon?: string
  iconName?: string
  nativeDetail?: string
  hint?: string
  disabled?: boolean
  confirmation?: string
  searchText?: string
}

export interface SelectListTheme {
  selectedPrefix: (text: string) => string
  selectedText: (text: string) => string
  description: (text: string) => string
  scrollInfo: (text: string) => string
  noMatch: (text: string) => string
  symbols: SymbolTheme
  icon?: (text: string) => string
  hovered?: (text: string) => string
}

export interface SelectListTruncatePrimaryContext {
  text: string
  maxWidth: number
  columnWidth: number
  item: SelectItem
  isSelected: boolean
}

export interface SelectListRenderItemContext {
  item: SelectItem
  index: number
  width: number
  selected: boolean
  hovered: boolean
  pendingConfirmation: boolean
  theme: SelectListTheme
}

export interface SelectListStatusContext {
  query: string
  selectedIndex: number
  visibleCount: number
  totalCount: number
  pendingItem: SelectItem | undefined
}

export interface SelectListLayoutOptions {
  minPrimaryColumnWidth?: number
  maxPrimaryColumnWidth?: number
  truncatePrimary?: (context: SelectListTruncatePrimaryContext) => string
  overflowSearch?: boolean
  search?: 'overflow' | 'always' | 'never'
  filterItems?: (items: readonly SelectItem[], query: string) => readonly SelectItem[]
  renderItem?: (context: SelectListRenderItemContext) => readonly string[]
  measureItem?: (context: SelectListRenderItemContext) => number
  emptyText?: string
  noMatchText?: string
  statusText?: (context: SelectListStatusContext) => string | undefined
  wrapNavigation?: boolean
  wrapDescription?: boolean
  maxDescriptionRows?: number
}

export type {
  AutocompleteItem,
  AutocompleteProvider,
  SlashCommand,
} from '@oh-my-pi/pi-coding-agent/autocomplete/autocomplete'

import type { AutocompleteItem as CodingAutocompleteItem } from '@oh-my-pi/pi-coding-agent/autocomplete/autocomplete'

export interface AutocompleteSuggestions {
  items: CodingAutocompleteItem[]
  prefix: string
}

export type AutocompleteApplyResult = {
  lines: string[]
  cursorLine: number
  cursorCol: number
  onApplied?: () => void
}

export interface Terminal {
  readonly columns: number
  readonly rows: number
  write(data: string): void
  start(onInput: (data: string) => void, onResize: () => void, onDisconnect?: () => void): void
  stop(): void
  drainInput(maxMs?: number, idleMs?: number): Promise<void>
  setTitle(title: string): void
  onAppearanceChange(callback: (appearance: TerminalAppearance) => void): void
  refreshAppearance?(): void
}

export interface TUIStartOptions {
  readonly clearScrollback?: boolean
  readonly initialFocus?: Component
}

export type { HistoryBatch } from '@oh-my-pi/pi-tui/driver/contract'

import type { HistoryBatch as CodingHistoryBatch } from '@oh-my-pi/pi-tui/driver/contract'

export interface TerminalFramePlan {
  readonly viewport: readonly string[]
  readonly history?: CodingHistoryBatch
  readonly cursor?: { readonly row: number; readonly col: number } | null
  readonly fullscreen?: readonly string[]
}

export interface ViewportSize {
  readonly columns: number
  readonly rows: number
}

export interface TerminalFrameProvider {
  renderFrame(size: ViewportSize): TerminalFramePlan
  acknowledgeHistory(id: number): void
  beginHistoryReplay(): void
}

export interface TerminalPointerEvent {
  readonly action: string
  readonly row: number
  readonly column: number
  readonly modifier?: 'meta' | 'ctrl' | 'super'
}
