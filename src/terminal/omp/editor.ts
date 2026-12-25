/**
 * Multiline editor over OMP 19's field widget/painter, with dsh-pi's history,
 * autocomplete menu and undo semantics. Modal editing is delegated to OMP 19's
 * pure VimState machine; this class only translates its commands into field
 * edits and renders through the shared paint bridge.
 */
import type { KeyEvent } from '@oh-my-pi/pi-tui'
import {
  VimState,
  diffInsertSession,
  nextGraphemeStart,
  prevGraphemeStart,
  stepGraphemes,
  type VimBuffer,
  type VimCommand,
  type VimInsertRecord,
  type VimMode,
  type VimPosition,
} from '@oh-my-pi/pi-coding-agent/ui/composer/vim'
import {
  CURSOR_MARKER,
  Key,
  decodeRawKey,
  getKeybindings,
  matchesKey,
  parseKey,
  replaceTabs,
} from './primitives.ts'
import { FieldModel } from './field.ts'
import { paintCompatField } from './render-field.ts'
import { SelectList } from './select-list.ts'
import { defaultSelectTheme, editorThemeAdapter, normalizeEditorTheme } from './theme.ts'
import type {
  AutocompleteItem,
  AutocompleteProvider,
  AutocompleteSuggestions,
  Component,
  EditorTheme,
  SelectListLayoutOptions,
  SelectListTheme,
} from './types.ts'

export interface EditorTextStyle {
  readonly color?: (text: string) => string
}

interface AutocompleteState {
  readonly list: SelectList
  readonly prefix: string
  readonly lines: readonly string[]
  readonly cursorLine: number
  readonly cursorColumn: number
}

interface VimRegister {
  readonly text: string
  readonly linewise: boolean
}

const AUTOCOMPLETE_LAYOUT: SelectListLayoutOptions = {
  overflowSearch: false,
}

const SLASH_LAYOUT: SelectListLayoutOptions = {
  minPrimaryColumnWidth: 12,
  maxPrimaryColumnWidth: 32,
  wrapDescription: true,
  maxDescriptionRows: 2,
  overflowSearch: false,
}

const NAV_KEYS: Readonly<Record<string, string | undefined>> = {
  up: 'k',
  down: 'j',
  left: 'h',
  right: 'l',
  home: '0',
  end: '$',
  backspace: 'h',
  delete: 'x',
  space: 'l',
}

const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function graphemes(text: string): string[] {
  return Array.from(GRAPHEME_SEGMENTER.segment(text), part => part.segment)
}

function sanitizeLoadedText(text: string): string {
  return replaceTabs(text.replace(/\r\n?/gu, '\n'))
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/gu, '')
}

function mergeKeyEvents(events: readonly KeyEvent[]): KeyEvent[] {
  const merged: KeyEvent[] = []
  let run = ''
  let runRaw = ''
  for (const event of events) {
    const printable = event.kind === 'press' && event.text !== undefined && event.text !== ''
      && !/^(?:ctrl|alt|super)\+/u.test(event.id)
    if (printable) {
      run += event.text ?? ''
      runRaw += event.raw
      continue
    }
    if (run !== '') {
      merged.push({ id: 'text', text: run, kind: 'press', raw: runRaw })
      run = ''
      runRaw = ''
    }
    merged.push(event)
  }
  if (run !== '') merged.push({ id: 'text', text: run, kind: 'press', raw: runRaw })
  return merged
}

/** Tokenize raw stdin bytes into OMP 19 key events, preserving escape sequences. */
export function decodeKeyStream(data: string): KeyEvent[] {
  const events: KeyEvent[] = []
  if (data === '') return events
  // Segment once instead of re-segmenting the remaining suffix per character;
  // a long text burst followed by Enter would otherwise be quadratic.
  const segments = Array.from(GRAPHEME_SEGMENTER.segment(data), part => ({ index: part.index, segment: part.segment }))
  let segmentIndex = 0
  let index = 0
  while (index < data.length) {
    while (segmentIndex < segments.length && segments[segmentIndex]!.index < index) segmentIndex += 1
    const rest = data[index] === '\x1b' ? data.slice(index) : ''
    if (rest.startsWith('\x1b')) {
      const csi = /^\x1b\[[0-9:;<=>?]*[ -/]*[@-~]/u.exec(rest)?.[0]
      if (csi !== undefined) {
        const decoded = decodeRawKey(csi)
        if (decoded !== null) events.push(decoded)
        index += csi.length
        continue
      }
      const ss3 = /^\x1bO[\x20-\x7e]/u.exec(rest)?.[0]
      if (ss3 !== undefined) {
        const decoded = decodeRawKey(ss3)
        if (decoded !== null) events.push(decoded)
        index += ss3.length
        continue
      }
      if (data.length === index + 1) {
        const decoded = decodeRawKey('\x1b') ?? { id: 'escape', raw: '\x1b', kind: 'press' as const }
        events.push(decoded)
        index += 1
        continue
      }
      let chars = ''
      for (const part of GRAPHEME_SEGMENTER.segment(rest.slice(1))) {
        chars = part.segment
        break
      }
      const alt = `\x1b${chars}`
      const decoded = decodeRawKey(alt)
      if (decoded !== null && decoded.id !== 'escape') {
        events.push(decoded)
      } else {
        events.push({ id: 'escape', raw: '\x1b', kind: 'press' })
        index += 1
        continue
      }
      index += 1 + chars.length
      continue
    }
    const code = data.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) {
      const single = data[index]!
      const decoded = decodeRawKey(single)
      if (decoded !== null) events.push(decoded)
      index += 1
      continue
    }
    const next = segments[segmentIndex]
    const segment = next !== undefined && next.index === index ? next.segment : data[index]!
    const decoded = decodeRawKey(segment)
    events.push(decoded ?? { id: segment, raw: segment, text: segment, kind: 'press' as const })
    index += segment.length
  }
  return events
}

export class Editor implements Component {
  private baseTheme: EditorTheme
  private adapter
  private readonly model: FieldModel
  private pageRows: () => number = () => 10
  private editorPaddingX = 0
  private maxHeight: number | undefined
  private useTerminalCursor = false
  private autocompleteMaxVisible = 10
  private autocompleteProvider: AutocompleteProvider | undefined
  private autocompleteState: AutocompleteState | undefined
  private autocompleteEnterAccepts = false
  private autocompleteRequestId = 0
  private autocompleteAbort: AbortController | undefined
  private autocompleteRefreshQueued = false
  private suppressAutocompleteRefresh = false
  private history: string[] = []
  private historyIndex = -1
  private vimState: VimState | null = null
  private vimAppliedMode: VimMode = 'insert'
  private vimInsertStart: { readonly text: string; readonly cursor: number } | null = null
  private vimInsertPending = false
  private vimReplaceLog: Array<{ readonly from: number; readonly inserted: string; readonly original: string }> = []
  private readonly registers = new Map<string, VimRegister>()
  private unnamedRegister: VimRegister | null = null

  borderColor: (text: string) => string
  focused = false
  disableSubmit = false
  /** Regex matching markers that edits replace or delete as one unit. */
  atomicTokenPattern: RegExp | undefined
  onSubmit?: (value: string) => void
  onChange?: (text: string) => void
  onAutocompleteUpdate?: () => void
  onVimModeChange?: (mode: VimMode) => void

  constructor(theme: EditorTheme) {
    this.baseTheme = normalizeEditorTheme(theme)
    this.adapter = editorThemeAdapter(this.baseTheme)
    this.borderColor = this.baseTheme.borderColor
    this.model = new FieldModel('editor', {
      onChange: textChanged => this.handleModelChange(textChanged),
      expandEdit: (from, to, text, current) => this.expandAtomicEdit(from, to, text, current),
      pageRows: () => this.pageRows(),
      captureUndo: () => this.captureUndoState(),
      restoreUndo: state => this.restoreUndoState(state),
    })
  }

  /** Component-owned state stored beside one undo snapshot. */
  protected captureUndoState(): unknown {
    return undefined
  }

  /** Restore component-owned state carried by an undo/redone snapshot. */
  protected restoreUndoState(_state: unknown): void {}

  private expandAtomicEdit(
    from: number,
    to: number,
    _text: string,
    current: string,
  ): { readonly from: number; readonly to: number } {
    const pattern = this.atomicTokenPattern
    if (pattern === undefined || from >= to) return { from, to }
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
    const matcher = new RegExp(pattern.source, flags)
    let start = from
    let end = to
    for (const match of current.matchAll(matcher)) {
      const matchStart = match.index ?? 0
      const matchEnd = matchStart + match[0].length
      if (start < matchEnd && end > matchStart) {
        start = Math.min(start, matchStart)
        end = Math.max(end, matchEnd)
      }
    }
    return { from: start, to: end }
  }

  private handleModelChange(textChanged: boolean): void {
    if (!textChanged) return
    if (!this.suppressAutocompleteRefresh) {
      if (this.autocompleteState !== undefined) {
        this.dismissAutocomplete(false)
      }
      this.scheduleAutocompleteRefresh()
    }
    this.onChange?.(this.model.text)
  }

  private scheduleAutocompleteRefresh(): void {
    if (this.autocompleteProvider === undefined || this.model.text === '') {
      this.cancelAutocompleteRequest()
      return
    }
    if (this.autocompleteRefreshQueued) return
    this.autocompleteRefreshQueued = true
    queueMicrotask(() => {
      this.autocompleteRefreshQueued = false
      void this.refreshAutocomplete()
    })
  }

  private cancelAutocompleteRequest(): void {
    this.autocompleteRequestId += 1
    this.autocompleteAbort?.abort()
    this.autocompleteAbort = undefined
  }

  private dismissAutocomplete(notify = true): void {
    this.cancelAutocompleteRequest()
    const had = this.autocompleteState !== undefined
    this.autocompleteState = undefined
    this.autocompleteEnterAccepts = false
    if (notify && had) this.onAutocompleteUpdate?.()
  }

  private async refreshAutocomplete(forceFile = false): Promise<void> {
    const provider = this.autocompleteProvider
    if (provider === undefined || this.model.text === '') return
    const requestId = ++this.autocompleteRequestId
    this.autocompleteAbort?.abort()
    const abort = new AbortController()
    this.autocompleteAbort = abort
    const lines = this.getLines()
    const cursor = this.getCursor()
    const apply = (suggestions: AutocompleteSuggestions | null): void => {
      if (requestId !== this.autocompleteRequestId) return
      if (suggestions === null || suggestions.items.length === 0) {
        const had = this.autocompleteState !== undefined
        this.autocompleteState = undefined
        this.autocompleteEnterAccepts = false
        if (had) this.onAutocompleteUpdate?.()
        return
      }
      const prefix = suggestions.prefix
      const layout = prefix.startsWith('/')
        ? SLASH_LAYOUT
        : prefix.startsWith('@')
          ? AUTOCOMPLETE_LAYOUT
          : AUTOCOMPLETE_LAYOUT
      const list = new SelectList(
        suggestions.items,
        this.autocompleteMaxVisible,
        this.resolveSelectTheme(),
        layout,
      )
      list.onSelect = item => {
        if (this.autocompleteState?.list !== list) return
        this.acceptAutocomplete(item, false)
      }
      list.onCancel = () => {
        if (this.autocompleteState?.list !== list) return
        this.dismissAutocomplete()
      }
      this.autocompleteState = {
        list,
        prefix,
        lines,
        cursorLine: cursor.line,
        cursorColumn: cursor.col,
      }
      this.autocompleteEnterAccepts = suggestions.items[0]?.descriptionMatch !== true
      this.onAutocompleteUpdate?.()
    }
    try {
      const force = forceFile && provider.getForceFileSuggestions !== undefined
      const result = force
        ? provider.getForceFileSuggestions!(lines, cursor.line, cursor.col, abort.signal)
        : provider.getSuggestions(
            lines,
            cursor.line,
            cursor.col,
            abort.signal,
            partial => {
              if (requestId !== this.autocompleteRequestId) return
              apply(partial)
            },
          )
      const resolved = await result
      if (!abort.signal.aborted) apply(resolved)
    } catch {
      if (!abort.signal.aborted && requestId === this.autocompleteRequestId) {
        const had = this.autocompleteState !== undefined
        this.autocompleteState = undefined
        this.autocompleteEnterAccepts = false
        if (had) this.onAutocompleteUpdate?.()
      }
    }
    if (requestId === this.autocompleteRequestId) this.autocompleteAbort = undefined
  }

  private resolveSelectTheme(): SelectListTheme {
    return this.baseTheme.selectList ?? defaultSelectTheme(this.baseTheme)
  }

  private applyCompletionResult(item: AutocompleteItem, prefix: string): boolean {
    const provider = this.autocompleteProvider
    if (provider === undefined) return false
    const lines = this.getLines()
    const cursor = this.getCursor()
    const result = provider.applyCompletion(lines, cursor.line, cursor.col, item, prefix)
    const text = result.lines.join('\n')
    const cursorOffset = this.offsetOfPosition(result.lines, result.cursorLine, result.cursorCol)
    this.suppressAutocompleteRefresh = true
    try {
      this.model.setText(text, cursorOffset)
    } finally {
      this.suppressAutocompleteRefresh = false
    }
    result.onApplied?.()
    this.historyIndex = -1
    return true
  }

  private acceptAutocomplete(item: AutocompleteItem, submitIfSlash: boolean): void {
    const state = this.autocompleteState
    if (state === undefined) return
    const slash = state.prefix.startsWith('/')
    this.dismissAutocomplete(false)
    this.applyCompletionResult(item, state.prefix)
    const shouldSubmit = submitIfSlash && slash && this.getText().trimStart().startsWith('/')
    this.onAutocompleteUpdate?.()
    if (shouldSubmit) this.submit()
  }

  isShowingAutocomplete(): boolean {
    return this.autocompleteState !== undefined && this.autocompleteState.list.getSelectedItem() !== null
  }

  setAutocompleteProvider(provider: AutocompleteProvider): void {
    this.autocompleteProvider = provider
    this.dismissAutocomplete(false)
  }

  setAutocompleteMaxVisible(visible: number): void {
    this.autocompleteMaxVisible = Math.max(1, Math.trunc(visible))
  }

  getAutocompleteMaxVisible(): number {
    return this.autocompleteMaxVisible
  }

  setMaxHeight(height: number | undefined): void {
    this.maxHeight = height === undefined ? undefined : Math.max(1, Math.trunc(height))
  }

  /** Page size reported to OMP's field widget (`rows - 2` on the terminal backend). */
  setPageRows(rows: number | (() => number)): void {
    this.pageRows = typeof rows === 'number' ? () => Math.max(1, Math.trunc(rows)) : () => Math.max(1, Math.trunc(rows()))
  }

  setPaddingX(padding: number): void {
    this.editorPaddingX = Math.max(0, Math.trunc(padding))
  }

  setBorderStyle(_style: string): void {}

  setTheme(theme: EditorTheme): void {
    const normalized = normalizeEditorTheme(theme)
    this.baseTheme = normalized
    this.adapter = editorThemeAdapter(normalized)
    this.borderColor = normalized.borderColor
  }

  setUseTerminalCursor(enabled: boolean): void {
    this.useTerminalCursor = enabled
  }

  getUseTerminalCursor(): boolean {
    return this.useTerminalCursor
  }

  getText(): string {
    return this.model.text
  }

  getLines(): string[] {
    return [...this.model.lines]
  }

  textEquals(text: string): boolean {
    return this.model.text === text
  }

  getCursor(): { readonly line: number; readonly col: number } {
    const cursor = this.model.cursor
    const lines = this.model.lines
    let offset = 0
    for (let line = 0; line < lines.length; line++) {
      const length = lines[line]?.length ?? 0
      if (cursor <= offset + length) return { line, col: cursor - offset }
      offset += length + 1
    }
    const last = Math.max(0, lines.length - 1)
    return { line: last, col: lines[last]?.length ?? 0 }
  }

  setText(text: string, options: { cursor?: 'start' | 'end' } = {}): void {
    this.dismissAutocomplete(false)
    this.historyIndex = -1
    this.vimInsertStart = null
    const normalized = sanitizeLoadedText(text)
    const cursor = options.cursor === 'start' ? 0 : undefined
    this.suppressAutocompleteRefresh = true
    try {
      this.model.setText(normalized, cursor)
    } finally {
      this.suppressAutocompleteRefresh = false
    }
    this.syncVimSelection()
  }

  insertText(text: string): void {
    this.historyIndex = -1
    this.model.insertText(text)
  }

  /** Paste text after bracket framing; hosts may override the conversion. */
  pasteText(rawText: string): void {
    const normalized = sanitizeLoadedText(rawText)
    if (normalized === '') return
    this.historyIndex = -1
    if (this.vimState !== null && this.vimState.mode === 'normal') {
      this.applyVimMode('insert')
    }
    this.model.feedPaste(normalized)
  }

  moveToMessageStart(): void {
    this.model.setCursor(0)
  }

  moveToLineEnd(): void {
    const text = this.model.text
    const cursor = this.model.cursor
    const nextNewline = text.indexOf('\n', cursor)
    this.model.setCursor(nextNewline === -1 ? text.length : nextNewline)
  }

  addToHistory(text: string): void {
    const trimmed = text.trim()
    if (trimmed === '') return
    if (this.history[0] === trimmed) return
    this.history.unshift(trimmed)
    if (this.history.length > 100) this.history.length = 100
    this.historyIndex = -1
  }

  getHistory(): readonly string[] {
    return this.history
  }

  submit(): void {
    if (this.disableSubmit) return
    const value = this.model.text.trim()
    this.dismissAutocomplete(false)
    this.historyIndex = -1
    if (this.vimState !== null && this.vimState.mode !== 'insert' && this.vimState.mode !== 'replace') {
      this.processVimEvent({ id: 'escape', raw: '\x1b', kind: 'press' })
    }
    this.vimInsertStart = null
    this.vimInsertPending = false
    this.vimReplaceLog = []
    this.suppressAutocompleteRefresh = true
    try {
      this.model.setText('', 0)
    } finally {
      this.suppressAutocompleteRefresh = false
    }
    this.cancelAutocompleteRequest()
    this.onAutocompleteUpdate?.()
    this.onSubmit?.(value)
  }

  invalidate(): void {}

  // ─── Vim state ────────────────────────────────────────────────────────────

  get vimMode(): VimMode {
    return this.vimState?.mode ?? 'insert'
  }

  get vimEnabled(): boolean {
    return this.vimState !== null
  }

  get vimPending(): string {
    return this.vimState?.pendingText ?? ''
  }

  get vimSelectedLines(): number {
    const selection = this.vimSelectionPositions()
    return selection === null ? 0 : selection.to.line - selection.from.line + 1
  }

  vimConsumesEscape(): boolean {
    const vim = this.vimState
    if (vim === null) return false
    return vim.mode !== 'normal' || vim.pending
  }

  setVimMode(enabled: boolean): void {
    if (enabled === (this.vimState !== null)) return
    this.model.endUndoGroup()
    this.vimInsertStart = null
    this.vimInsertPending = false
    this.vimReplaceLog = []
    this.vimState = enabled ? new VimState() : null
    this.vimAppliedMode = 'insert'
    if (this.vimState !== null) {
      this.vimState.mode = 'insert'
      this.vimState.slashCommands = true
    }
    this.model.clearSelection()
    this.model.setMode(undefined)
    this.model.setAnchor(null)
    this.invalidate()
  }

  private vimBuffer(): VimBuffer {
    const lines = this.getLines()
    const cursor = this.getCursor()
    return { lines, cursorLine: cursor.line, cursorCol: cursor.col }
  }

  private vimSelectionPositions(): { readonly from: VimPosition; readonly to: VimPosition } | null {
    const vim = this.vimState
    if (vim === null || !vim.visual || vim.anchor === null) return null
    const cursor = this.getCursor()
    const a = vim.anchor
    return a.line < cursor.line || (a.line === cursor.line && a.col <= cursor.col)
      ? { from: a, to: cursor }
      : { from: cursor, to: a }
  }

  private positionOffset(pos: VimPosition, lines = this.getLines()): number {
    const line = Math.max(0, Math.min(lines.length - 1, pos.line))
    let offset = 0
    for (let i = 0; i < line; i++) offset += (lines[i] ?? '').length + 1
    const text = lines[line] ?? ''
    return offset + Math.max(0, Math.min(text.length, pos.col))
  }

  private offsetOfPosition(lines: readonly string[], line: number, col: number): number {
    let offset = 0
    for (let i = 0; i < line && i < lines.length; i++) offset += (lines[i] ?? '').length + 1
    const text = lines[line] ?? ''
    return offset + Math.max(0, Math.min(text.length, col))
  }

  private syncVimSelection(): void {
    const vim = this.vimState
    if (vim === null) {
      this.model.setMode(undefined)
      this.model.setAnchor(null)
      return
    }
    if (vim.mode === 'insert') {
      this.model.setMode(undefined)
      this.model.setAnchor(null)
      return
    }
    this.model.setMode(vim.mode)
    if (vim.visual && vim.anchor !== null) {
      this.model.setAnchor(this.positionOffset(vim.anchor))
    } else {
      this.model.setAnchor(null)
    }
  }

  private recordVimInsert(): void {
    const vim = this.vimState
    const start = this.vimInsertStart
    this.vimInsertStart = null
    if (vim === null || start === null) return
    const record = diffInsertSession(start.text, start.cursor, this.model.text)
    if (record.text !== '' || record.deleteBefore > 0 || record.deleteAfter > 0) {
      vim.recordInsert(record, false)
    }
  }

  private applyVimMode(mode: VimMode, deferInsertStart = false): void {
    const vim = this.vimState
    if (vim === null) return
    const previous = this.vimAppliedMode
    if (previous === mode) return
    if ((previous === 'insert' || previous === 'replace') && mode !== 'insert' && mode !== 'replace') {
      this.recordVimInsert()
      this.model.endUndoGroup()
      this.vimInsertPending = false
      this.vimReplaceLog = []
    }
    this.vimAppliedMode = mode
    vim.mode = mode
    if (mode === 'insert' || mode === 'replace') {
      vim.anchor = null
      this.model.clearSelection()
      this.model.beginUndoGroup()
      this.vimReplaceLog = []
      if (deferInsertStart) {
        this.vimInsertStart = null
        this.vimInsertPending = true
      } else {
        this.vimInsertStart = { text: this.model.text, cursor: this.model.cursor }
        this.vimInsertPending = false
      }
    } else {
      this.vimReplaceLog = []
    }
    this.syncVimSelection()
    this.onVimModeChange?.(mode)
  }

  private applyVimCommands(commands: readonly VimCommand[]): void {
    for (const command of commands) {
      switch (command.kind) {
        case 'move':
          this.model.setCursor(this.positionOffset(command.to))
          break
        case 'mode':
          this.applyVimMode(command.mode, true)
          break
        case 'yank': {
          const range = command.linewise
            ? this.vimLineRange(command.from, command.to)
            : this.vimCharRange(command.from, command.to)
          const text = this.model.text.slice(range.from, range.to)
          if (text !== '' || command.linewise) this.writeVimRegister(command.register, text, command.linewise)
          break
        }
        case 'delete':
          this.vimDelete(command.from, command.to, command.linewise, command.insert, command.register)
          break
        case 'openLine':
          this.vimOpenLine(command.below)
          break
        case 'paste':
          this.vimPaste(command.after, command.count, command.cursorAfter, command.register)
          break
        case 'visualPut':
          this.vimVisualPut(command.from, command.to, command.linewise, command.keepRegister, command.register)
          break
        case 'undo':
          this.model.undo(command.count)
          break
        case 'redo':
          this.model.redo(command.count)
          break
        case 'replace':
          this.model.replaceRange(
            this.positionOffset(command.from),
            this.positionOffset(command.to),
            command.text,
          )
          break
        case 'case':
          this.vimChangeCase(command.from, command.to, command.mode)
          break
        case 'join':
          this.vimJoin(command.fromLine, command.lines, command.spaces)
          break
        case 'indent':
          this.vimIndent(command.fromLine, command.toLine, command.out)
          break
        case 'retype':
        case 'insertRepeat':
          if (command.kind === 'retype') {
            this.vimRepeat(command.record, command.times, command.newline, command.overwrite)
          } else {
            const record = this.vimState?.lastInsert
            if (record !== null && record !== undefined) {
              this.vimRepeat(record, command.times, command.newline, false)
            }
          }
          break
        case 'historySearch':
          this.vimHistorySearch()
          break
        case 'commandLine':
          if (this.model.text === '') this.model.insertText('/')
          break
        case 'historyStep':
          this.browseHistory(command.older, command.count)
          break
      }
    }
    if (this.vimInsertPending && (this.vimAppliedMode === 'insert' || this.vimAppliedMode === 'replace')) {
      this.vimInsertStart = { text: this.model.text, cursor: this.model.cursor }
      this.vimInsertPending = false
    }
    this.syncVimSelection()
  }

  private writeVimRegister(name: string | undefined, text: string, linewise: boolean): void {
    const entry: VimRegister = { text, linewise }
    const key = name ?? ''
    if (key !== '') {
      if (/^[A-Z]$/u.test(key)) {
        const lower = key.toLowerCase()
        const existing = this.registers.get(lower)
        this.registers.set(lower, {
          text: `${existing?.text ?? ''}${text}`,
          linewise: existing?.linewise ?? linewise,
        })
      } else {
        this.registers.set(key, entry)
      }
    }
    this.unnamedRegister = entry
  }

  private readVimRegister(name: string | undefined): VimRegister | undefined {
    if (name !== undefined && name !== '') {
      const named = this.registers.get(name.toLowerCase())
      if (named !== undefined) return named
    }
    return this.unnamedRegister ?? undefined
  }

  private vimCharRange(from: VimPosition, to: VimPosition): { from: number; to: number } {
    const fromOffset = this.positionOffset(from)
    const toOffset = this.positionOffset(to)
    return fromOffset <= toOffset ? { from: fromOffset, to: toOffset } : { from: toOffset, to: fromOffset }
  }

  private vimLineRange(from: VimPosition, to: VimPosition): { from: number; to: number } {
    const lines = this.getLines()
    const startLine = Math.max(0, Math.min(lines.length - 1, Math.min(from.line, to.line)))
    const endLine = Math.max(0, Math.min(lines.length - 1, Math.max(from.line, to.line)))
    const start = this.positionOffset({ line: startLine, col: 0 }, lines)
    const end = endLine + 1 < lines.length
      ? this.positionOffset({ line: endLine + 1, col: 0 }, lines)
      : this.model.text.length
    return { from: start, to: end }
  }

  private vimDelete(
    from: VimPosition,
    to: VimPosition,
    linewise: boolean,
    insert: boolean,
    register: string | undefined,
  ): void {
    const text = this.model.text
    if (linewise) {
      const lines = this.getLines()
      const startLine = Math.max(0, Math.min(lines.length - 1, Math.min(from.line, to.line)))
      const endLine = Math.max(0, Math.min(lines.length - 1, Math.max(from.line, to.line)))
      const range = this.vimLineRange(from, to)
      const adjustedStart = !insert && endLine === lines.length - 1 && startLine > 0
        ? range.from - 1
        : range.from
      const adjustedEnd = range.to
      const replacement = insert && endLine < lines.length - 1 ? '\n' : ''
      const removed = text.slice(adjustedStart, adjustedEnd)
      this.writeVimRegister(register, removed, true)
      this.model.replaceRange(adjustedStart, adjustedEnd, replacement, adjustedStart)
      this.vimPlaceLineCursor(startLine)
      return
    }
    const rawRange = this.vimCharRange(from, to)
    if (rawRange.from === rawRange.to) {
      this.model.setCursor(rawRange.from)
      return
    }
    const range = this.expandAtomicEdit(rawRange.from, rawRange.to, '', text)
    const removed = text.slice(range.from, range.to)
    this.writeVimRegister(register, removed, false)
    this.model.replaceRange(range.from, range.to, '', range.from)
  }

  private vimPlaceLineCursor(line: number): void {
    const lines = this.getLines()
    const target = Math.max(0, Math.min(lines.length - 1, line))
    const offset = this.positionOffset({ line: target, col: 0 }, lines)
    this.model.setCursor(offset)
  }

  private vimOpenLine(below: boolean): void {
    const lines = this.getLines()
    const cursor = this.getCursor()
    if (below) {
      const lineEnd = this.positionOffset({ line: cursor.line, col: (lines[cursor.line] ?? '').length }, lines)
      this.model.replaceRange(lineEnd, lineEnd, '\n', lineEnd + 1)
    } else {
      const lineStart = this.positionOffset({ line: cursor.line, col: 0 }, lines)
      this.model.replaceRange(lineStart, lineStart, '\n', lineStart)
    }
  }

  private vimPaste(after: boolean, count: number, cursorAfter: boolean, register: string | undefined): void {
    const entry = this.readVimRegister(register)
    if (entry === undefined || entry.text === '') return
    const repetitions = Math.max(1, count)
    if (entry.linewise) {
      const body = entry.text.endsWith('\n') ? entry.text.slice(0, -1) : entry.text
      const repeated = Array.from({ length: repetitions }, () => body).join('\n')
      const lines = this.getLines()
      const cursor = this.getCursor()
      if (after) {
        const lineEnd = this.positionOffset({ line: cursor.line, col: (lines[cursor.line] ?? '').length }, lines)
        this.model.replaceRange(lineEnd, lineEnd, `\n${repeated}`, lineEnd + 1)
      } else {
        const lineStart = this.positionOffset({ line: cursor.line, col: 0 }, lines)
        this.model.replaceRange(lineStart, lineStart, `${repeated}\n`, lineStart)
      }
      return
    }
    const text = entry.text.repeat(repetitions)
    const cursor = this.model.cursor
    const insertAt = after ? nextGraphemeStart(this.model.text, cursor) : cursor
    const target = cursorAfter ? insertAt + text.length : insertAt
    this.model.replaceRange(insertAt, insertAt, text, target)
  }

  private vimVisualPut(
    from: VimPosition,
    to: VimPosition,
    _linewise: boolean,
    keepRegister: boolean,
    register: string | undefined,
  ): void {
    const entry = this.readVimRegister(register)
    const range = this.vimCharRange(from, to)
    const text = entry?.text ?? ''
    const replacement = entry?.linewise === true ? text.replace(/\n$/u, '') : text
    this.model.replaceRange(range.from, range.to, replacement, range.from)
    if (!keepRegister && entry !== undefined) {
      this.unnamedRegister = null
    }
  }

  private vimChangeCase(from: VimPosition, to: VimPosition, mode: 'toggle' | 'lower' | 'upper'): void {
    const range = this.vimCharRange(from, to)
    const source = this.model.text.slice(range.from, range.to)
    const changed = mode === 'lower'
      ? source.toLowerCase()
      : mode === 'upper' ? source.toUpperCase() : graphemes(source).map(char => char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase()).join('')
    this.model.replaceRange(range.from, range.to, changed, range.from)
  }

  private vimJoin(fromLine: number, lineCount: number, spaces: boolean): void {
    const lines = this.getLines()
    if (fromLine < 0 || fromLine >= lines.length || lineCount < 2) return
    const endLine = Math.min(lines.length - 1, fromLine + lineCount - 1)
    const start = this.positionOffset({ line: fromLine, col: 0 }, lines)
    const end = endLine + 1 < lines.length
      ? this.positionOffset({ line: endLine + 1, col: 0 }, lines)
      : this.model.text.length
    let text = lines[fromLine] ?? ''
    let cursor = text.length
    for (let line = fromLine + 1; line <= endLine; line += 1) {
      const raw = lines[line] ?? ''
      const trim = spaces ? (/^[ \t]*/u.exec(raw)?.[0].length ?? 0) : 0
      const next = raw.slice(trim)
      cursor = text.length
      const gap = !spaces || text.length === 0 || next.length === 0 || /[ \t]$/u.test(text) || next.startsWith(')')
        ? ''
        : /[.!?]$/u.test(text) ? '  ' : ' '
      text += gap + next
    }
    this.model.replaceRange(start, end, text, start + cursor)
  }

  private vimIndent(fromLine: number, toLine: number, out: boolean): void {
    const lines = this.getLines()
    const startLine = Math.max(0, Math.min(lines.length - 1, Math.min(fromLine, toLine)))
    const endLine = Math.max(0, Math.min(lines.length - 1, Math.max(fromLine, toLine)))
    const start = this.positionOffset({ line: startLine, col: 0 }, lines)
    const end = endLine + 1 < lines.length ? this.positionOffset({ line: endLine + 1, col: 0 }, lines) : this.model.text.length
    const changedLines = lines.slice(startLine, endLine + 1).map((line) => {
      if (!out) return line.length === 0 ? line : `${line.startsWith('\t') ? '\t' : '  '}${line}`
      if (line.startsWith('\t')) return line.slice(1)
      const spaces = /^ */u.exec(line)?.[0].length ?? 0
      return line.slice(Math.min(2, spaces))
    })
    const changed = changedLines.join('\n')
    const suffix = endLine + 1 < lines.length ? '\n' : ''
    const first = changedLines[0] ?? ''
    const firstNonBlank = /^[ \t]*/u.exec(first)?.[0].length ?? 0
    this.model.replaceRange(start, end, changed + suffix, start + firstNonBlank)
  }

  private vimRepeat(record: VimInsertRecord, times: number, newline: boolean, overwrite: boolean): void {
    const timesCount = Math.max(1, times)
    const body = record.text
    if (body === '' && record.deleteBefore === 0 && record.deleteAfter === 0 && !newline) return
    for (let iteration = 0; iteration < timesCount; iteration++) {
      let cursor = this.model.cursor
      const text = this.model.text
      let from = cursor
      let to = cursor
      if (newline) {
        from = cursor
        to = cursor
        const insert = `\n${body}`
        this.model.replaceRange(from, to, insert, from + insert.length)
        continue
      }
      if (overwrite) {
        const limit = this.model.text.length
        to = Math.min(limit, cursor + body.length)
        from = cursor
      } else {
        from = stepGraphemes(text, cursor, record.deleteBefore, false)
        to = body === '' ? stepGraphemes(text, cursor, record.deleteAfter, true) : cursor
      }
      if (body !== '' || from !== to) {
        this.model.replaceRange(from, to, body, from + body.length)
      }
      cursor = from + body.length
      if (record.deleteAfter > 0 && body === '') {
        this.model.setCursor(stepGraphemes(this.model.text, cursor, record.deleteAfter, true))
      }
    }
  }

  private vimHistorySearch(): void {
    // No prompt-history search host is installed in dsh-pi; leave the draft.
  }

  /** Hook around prompt-history replacement for attachment/history owners. */
  protected beforeHistoryRecall(_older: boolean): void {}

  /** Hook after prompt-history replacement finishes. */
  protected afterHistoryRecall(): void {}

  private browseHistory(older: boolean, count = 1): boolean {
    const steps = Math.max(1, count)
    if (older) {
      if (this.history.length === 0) return false
      const next = Math.min(this.history.length - 1, this.historyIndex + steps)
      if (next < 0 || next === this.historyIndex && this.historyIndex === this.history.length - 1) return false
      this.historyIndex = next
      this.beforeHistoryRecall(true)
      this.setHistoryText(this.history[next] ?? '')
      this.afterHistoryRecall()
      this.historyIndex = next
      return true
    }
    if (this.historyIndex < 0) return false
    const next = this.historyIndex - steps
    if (next >= 0) {
      this.historyIndex = next
      this.beforeHistoryRecall(false)
      this.setHistoryText(this.history[next] ?? '')
      this.afterHistoryRecall()
      this.historyIndex = next
    } else {
      this.historyIndex = -1
      this.beforeHistoryRecall(false)
      this.setHistoryText('')
      this.afterHistoryRecall()
    }
    return true
  }

  private setHistoryText(text: string): void {
    this.dismissAutocomplete(false)
    this.suppressAutocompleteRefresh = true
    try {
      const normalized = sanitizeLoadedText(text)
      this.model.setText(normalized, undefined)
      if (this.vimState !== null && this.vimState.mode === 'normal' && normalized !== '') {
        this.model.setCursor(prevGraphemeStart(normalized, normalized.length))
      }
    } finally {
      this.suppressAutocompleteRefresh = false
    }
  }

  private cursorOnFirstLine(): boolean {
    return this.getCursor().line === 0
  }

  private cursorOnLastLine(): boolean {
    return this.getCursor().line === this.getLines().length - 1
  }

  // ─── Vim key processing ─────────────────────────────────────────────────────

  private runVimChar(keyChar: string): boolean {
    const vim = this.vimState
    if (vim === null) return false
    const beforePending = vim.pendingText
    const commands = vim.handleKey(keyChar, this.vimBuffer())
    if (commands === null) return false
    this.applyVimCommands(commands)
    if (beforePending !== vim.pendingText) this.invalidate()
    return true
  }

  private processVimEvent(event: KeyEvent): boolean {
    const vim = this.vimState
    if (vim === null) return false
    if (event.kind === 'release') return false
    if (event.id === 'escape' || event.id === 'ctrl+[') {
      return this.runVimChar('escape')
    }
    if (vim.mode === 'insert') return false
    if (vim.mode === 'replace') {
      if (event.id === 'backspace' || event.id === 'shift+backspace') {
        const previous = this.vimReplaceLog.pop()
        if (previous !== undefined) {
          const end = previous.from + previous.inserted.length
          this.model.replaceRange(previous.from, end, previous.original, previous.from)
          return true
        }
        if (this.model.cursor > 0) this.model.setCursor(prevGraphemeStart(this.model.text, this.model.cursor))
        return true
      }
      if (event.text !== undefined && event.text !== '' && !/^(?:ctrl|alt|super)\+/u.test(event.id)) {
        for (const char of graphemes(event.text)) {
          const text = this.model.text
          const cursor = this.model.cursor
          const end = cursor < text.length ? nextGraphemeStart(text, cursor) : cursor
          const original = text.slice(cursor, end)
          this.vimReplaceLog.push({ from: cursor, inserted: char, original })
          this.model.replaceRange(cursor, end, char, cursor + char.length)
        }
        return true
      }
      this.vimReplaceLog = []
    }
    const awaiting = /[fFtTr]$/u.test(vim.pendingText)
    if (awaiting && event.id === 'space') return this.runVimChar(' ')
    const mapped = NAV_KEYS[event.id]
    if (awaiting && mapped !== undefined) return this.runVimChar('escape')
    if (mapped !== undefined) return this.runVimChar(mapped)
    if (event.id === 'ctrl+r' && vim.mode === 'normal' && !awaiting) return this.runVimChar('ctrl+r')
    if (event.text === undefined || event.text === '' || /^(?:ctrl|alt|super)\+/u.test(event.id)) {
      if (vim.pending) return this.runVimChar('escape')
      return false
    }
    for (const char of graphemes(event.text)) {
      if (!this.runVimChar(char)) {
        // A command entered Insert part-way through a run of keys: the rest is typed.
        const rest = event.text.slice(event.text.indexOf(char) + char.length)
        if (rest !== '') this.model.insertText(rest)
        return true
      }
    }
    return true
  }

  // ─── Input handling ─────────────────────────────────────────────────────────

  private handleAutocompleteKey(data: string): boolean {
    const state = this.autocompleteState
    if (state === undefined) return false
    const keybindings = getKeybindings()
    if (keybindings.matches(data, 'tui.select.cancel') || data === '\x1b') {
      this.dismissAutocomplete()
      return true
    }
    if (
      keybindings.matches(data, 'tui.select.up')
      || keybindings.matches(data, 'tui.select.down')
      || keybindings.matches(data, 'tui.select.pageUp')
      || keybindings.matches(data, 'tui.select.pageDown')
      || matchesKey(data, Key.home)
      || matchesKey(data, Key.end)
    ) {
      state.list.handleInput(data)
      this.autocompleteEnterAccepts = true
      this.onAutocompleteUpdate?.()
      return true
    }
    if (keybindings.matches(data, 'tui.input.tab') || data === '\t') {
      const item = state.list.getSelectedItem()
      if (item !== null) {
        this.acceptAutocomplete(item, false)
      } else {
        this.dismissAutocomplete()
      }
      return true
    }
    if (data !== '\n' && (parseKey(data) === 'enter' || data === '\r')) {
      if (this.autocompleteEnterAccepts) {
        const item = state.list.getSelectedItem()
        if (item !== null) {
          this.acceptAutocomplete(item, true)
          return true
        }
      }
      this.dismissAutocomplete()
      return false
    }
    this.dismissAutocomplete()
    return false
  }

  private trySyncSlashCompletion(): void {
    const provider = this.autocompleteProvider
    if (provider?.trySyncSlashCompletion === undefined) return
    const cursor = this.getCursor()
    if (cursor.line !== 0) return
    const line = this.getLines()[0] ?? ''
    const beforeCursor = line.slice(0, cursor.col)
    if (!beforeCursor.trimStart().startsWith('/')) return
    if (beforeCursor.trim() === '/') return
    const result = provider.trySyncSlashCompletion(beforeCursor)
    if (result === null || result.items.length === 0) return
    const selected = result.items.find(item => item.value !== 'skill:' && item.descriptionMatch !== true)
    if (selected === undefined) return
    this.dismissAutocomplete(false)
    this.applyCompletionResult(selected, result.prefix)
  }

  private async handleTabCompletion(): Promise<void> {
    const provider = this.autocompleteProvider
    if (provider === undefined) return
    const cursor = this.getCursor()
    const beforeCursor = (this.getLines()[cursor.line] ?? '').slice(0, cursor.col)
    const trimmed = beforeCursor.trimStart()
    const slashCommand = cursor.line === 0 && trimmed.startsWith('/') && !trimmed.includes(' ')
    await this.refreshAutocomplete(!slashCommand)
  }

  private handleEnter(): void {
    if (this.disableSubmit) return
    if (!this.isShowingAutocomplete()) this.trySyncSlashCompletion()
    this.submit()
  }

  private handleHistoryKey(data: string): boolean {
    if (this.vimState !== null && this.vimState.mode !== 'insert') return false
    const kb = getKeybindings()
    if (kb.matches(data, 'tui.editor.cursorUp')) {
      if (this.historyIndex < 0 && !(this.model.text === '' || this.cursorOnFirstLine())) return false
      if (!this.cursorOnFirstLine()) return false
      if (this.history.length === 0) return false
      const next = this.historyIndex < 0 ? 0 : Math.min(this.history.length - 1, this.historyIndex + 1)
      if (this.historyIndex >= 0 && next === this.historyIndex) return true
      this.historyIndex = next
      this.setHistoryText(this.history[next] ?? '')
      this.historyIndex = next
      return true
    }
    if (kb.matches(data, 'tui.editor.cursorDown')) {
      if (this.historyIndex < 0) return false
      if (!this.cursorOnLastLine()) return false
      const next = this.historyIndex - 1
      if (next >= 0) {
        this.historyIndex = next
        this.setHistoryText(this.history[next] ?? '')
        this.historyIndex = next
      } else {
        this.historyIndex = -1
        this.setHistoryText('')
      }
      return true
    }
    return false
  }

  private handlePasteData(data: string): boolean {
    const match = /^([\s\S]*)\x1b\[200~([\s\S]*?)\x1b\[201~([\s\S]*)$/u.exec(data)
    if (match === null) return false
    const before = match[1] ?? ''
    const content = match[2] ?? ''
    const after = match[3] ?? ''
    if (before !== '') this.handleInput(before)
    if (content !== '') this.pasteText(content)
    if (after !== '') this.handleInput(after)
    return true
  }

  handleInput(data: string): void {
    if (data === '') return
    if (this.handlePasteData(data)) return
    if (this.isShowingAutocomplete() && this.handleAutocompleteKey(data)) return
    if (this.isShowingAutocomplete()) return
    if (this.vimState === null || this.vimState.mode === 'insert') {
      if (this.handleHistoryKey(data)) return
    }
    const parsed = parseKey(data)
    if (data !== '\n' && (parsed === 'enter' || data === '\r')) {
      this.handleEnter()
      return
    }
    if ((getKeybindings().matches(data, 'tui.input.tab') || data === '\t') && !this.isShowingAutocomplete()) {
      void this.handleTabCompletion()
      return
    }
    const vim = this.vimState
    const events = decodeKeyStream(data)
    if (vim !== null && vim.mode !== 'insert' && vim.mode !== 'replace') {
      for (const event of events) {
        if (!this.processVimEvent(event)) {
          if (event.kind !== 'release') this.model.feedKey(event)
        }
      }
      return
    }
    if (vim !== null && vim.mode === 'replace') {
      for (const event of events) {
        if (event.id === 'escape' || event.id === 'ctrl+[') {
          this.processVimEvent(event)
          continue
        }
        if (!this.processVimEvent(event)) {
          this.model.feedKey(event)
        }
      }
      return
    }
    if (vim !== null) {
      const escape = events.find(event => event.id === 'escape' || event.id === 'ctrl+[')
      if (escape !== undefined && events.length === 1) {
        this.processVimEvent(escape)
        return
      }
    }
    for (const event of mergeKeyEvents(events)) {
      if (vim !== null && event.id === 'escape') {
        this.processVimEvent(event)
        continue
      }
      if (vim !== null && event.id === 'ctrl+[') {
        this.processVimEvent(event)
        continue
      }
      // Typing at the end of a long draft would otherwise re-wrap the whole
      // line through the field widget on every character. Insert directly;
      // this is the same edit the widget emits, minus its layout settle pass.
      if (event.id === 'text' && event.text !== undefined && event.text !== ''
        && this.model.text.length > 512 && this.model.cursor === this.model.text.length
        && this.model.selectionRange() === null
        && (vim === null || vim.mode === 'insert')) {
        this.model.insertText(event.text)
        continue
      }
      this.model.feedKey(event)
    }
  }

  // ─── Rendering ──────────────────────────────────────────────────────────────

  render(width: number): readonly string[] {
    const safeWidth = Math.max(1, Math.trunc(width))
    const paddingWidth = Math.min(this.editorPaddingX, Math.max(0, Math.floor((safeWidth - 3) / 2)))
    const contentWidth = Math.max(1, safeWidth - paddingWidth * 2)
    const phraseHeight = this.maxHeight === undefined ? undefined : Math.max(0, this.maxHeight - 2)
    this.model.setMaxLines(phraseHeight)
    this.model.setMode(this.vimState === null || this.vimState.mode === 'insert' ? undefined : this.vimState.mode)
    this.model.setTerm(this.useTerminalCursor ? { caret: 'none', caretEnd: 'none' } : undefined)
    const painted = paintCompatField({
      node: this.model.node,
      width: contentWidth,
      theme: this.adapter,
      focused: this.focused,
      wrap: true,
      markCursor: true,
    })
    const accent = this.borderColor
    const rule = accent('─'.repeat(contentWidth))
    const left = ' '.repeat(paddingWidth)
    const right = ' '.repeat(paddingWidth)
    const output: string[] = [rule]
    const cursorGlyph = this.baseTheme.symbols?.inputCursor ?? '▏'
    const rows = painted.rows.length === 0 ? [this.focused ? `${CURSOR_MARKER}${cursorGlyph}` : ''] : painted.rows
    for (const row of rows) {
      output.push(paddingWidth === 0 ? row : `${left}${row}${right}`)
    }
    output.push(rule)
    if (this.isShowingAutocomplete() && this.autocompleteState !== undefined) {
      const menu = this.autocompleteState.list.render(contentWidth)
      for (const row of menu) output.push(paddingWidth === 0 ? row : `${left}${row}${right}`)
    }
    return output
  }
}
