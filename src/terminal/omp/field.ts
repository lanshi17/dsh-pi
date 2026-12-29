/**
 * State and editing bridge for dsh-pi's Editor/Input components. Text edits and
 * cursor motion come from OMP 19's fieldWidget; painting comes from paintField.
 * Undo snapshots, programmatic insertion and selection are owned here because
 * dsh-pi's attachments and history need to mutate the field outside key events.
 */
import { UiNode, createRoot, signal, type KeyEvent, type PasteEvent, type Signal, type UiEvent } from '@oh-my-pi/pi-tui'
import type { WidgetContext } from '@oh-my-pi/pi-tui/term/widgets'
import { fieldWidget as editorFieldWidget } from '@oh-my-pi/pi-tui/term/widgets/editor'
import type { EditorTerm } from '@oh-my-pi/pi-tui/term/painters/editor'
import type { RawKeyEvent } from './primitives.ts'

export interface FieldSnapshot {
  readonly text: string
  readonly cursor: number
  readonly lines: readonly string[]
  /** Component-owned undo state (for example attachment payloads). */
  readonly extra?: unknown
}

export interface FieldCallbacks {
  /** Called after text or cursor changed; `textChanged` distinguishes edits from motions. */
  readonly onChange?: (textChanged: boolean) => void
  readonly onFocus?: () => void
  readonly pageRows?: () => number
  readonly expandEdit?: (
    from: number,
    to: number,
    text: string,
    current: string,
  ) => { readonly from: number; readonly to: number }
  /** Capture component-owned state alongside one undo snapshot. */
  readonly captureUndo?: () => unknown
  /** Restore component-owned state when undo/redo applies a snapshot. */
  readonly restoreUndo?: (extra: unknown) => void
}

const MAX_UNDO = 500

export class FieldModel {
  readonly node: UiNode
  private readonly textSignal: Signal<string>
  private readonly cursorSignal: Signal<number>
  private readonly anchorSignal: Signal<number | null>
  private readonly maxLinesSignal: Signal<number | undefined>
  private readonly readonlySignal: Signal<boolean>
  private readonly modeSignal: Signal<string | undefined>
  private readonly termSignal: Signal<EditorTerm | undefined>
  private readonly promptSignal: Signal<string | undefined>
  private linesCache: readonly string[] = ['']
  private readonly nodeStates = new Map<string, Signal<unknown>>()
  private readonly undoStack: FieldSnapshot[] = []
  private readonly redoStack: FieldSnapshot[] = []
  private undoGroupBase: FieldSnapshot | undefined
  private readonly disposeNode: () => void
  private readonly callbacks: FieldCallbacks

  constructor(
    readonly kind: 'editor' | 'input',
    callbacks: FieldCallbacks = {},
  ) {
    this.callbacks = callbacks
    this.textSignal = signal('')
    this.cursorSignal = signal(0)
    this.anchorSignal = signal<number | null>(null)
    this.maxLinesSignal = signal<number | undefined>(undefined)
    this.readonlySignal = signal(false)
    this.modeSignal = signal<string | undefined>(undefined)
    this.termSignal = signal<EditorTerm | undefined>(undefined)
    this.promptSignal = signal<string | undefined>(undefined)
    let dispose = (): void => {}
    let node: UiNode | undefined
    createRoot(rootDispose => {
      dispose = rootDispose
      node = new UiNode(this.kind, {
        text: this.textSignal,
        cursor: this.cursorSignal,
        anchor: this.anchorSignal,
        readonly: this.readonlySignal,
        maxLines: this.maxLinesSignal,
        mode: this.modeSignal,
        term: this.termSignal,
        prompt: this.promptSignal,
      })
      return rootDispose
    })
    this.disposeNode = dispose
    this.node = node!
  }

  get text(): string {
    return this.textSignal()
  }

  get cursor(): number {
    return Math.max(0, Math.min(this.textSignal().length, this.cursorSignal()))
  }

  get anchor(): number | null {
    return this.anchorSignal()
  }

  get lines(): readonly string[] {
    return this.linesCache
  }

  get maxLines(): number | undefined {
    return this.maxLinesSignal()
  }

  setMaxLines(lines: number | undefined): void {
    const next = lines === undefined || !Number.isFinite(lines) ? undefined : Math.max(1, Math.floor(lines))
    if (next !== this.maxLinesSignal()) this.maxLinesSignal.set(next)
  }

  setMode(mode: string | undefined): void {
    if (mode !== this.modeSignal()) this.modeSignal.set(mode)
  }

  setTerm(term: EditorTerm | undefined): void {
    if (term !== this.termSignal()) this.termSignal.set(term)
  }

  setPrompt(prompt: string | undefined): void {
    if (prompt !== this.promptSignal()) this.promptSignal.set(prompt)
  }

  setReadonly(readonly: boolean): void {
    if (readonly !== this.readonlySignal()) this.readonlySignal.set(readonly)
  }

  setAnchor(anchor: number | null): void {
    const clamped = anchor === null ? null : Math.max(0, Math.min(this.textSignal().length, anchor))
    if (clamped !== this.anchorSignal()) this.anchorSignal.set(clamped)
  }

  selectionRange(): { from: number; to: number } | null {
    const selection = this.node.fieldSelection
    if (selection !== undefined) {
      const range = selection.range(this.cursor)
      if (range !== null && range.from !== range.to) return { from: range.from, to: range.to }
    }
    const anchor = this.anchorSignal()
    if (anchor === null) return null
    const cursor = this.cursor
    return anchor === cursor ? null : { from: Math.min(anchor, cursor), to: Math.max(anchor, cursor) }
  }

  clearSelection(): void {
    const selection = this.node.fieldSelection
    if (selection !== undefined) selection.anchor = null
    this.setAnchor(null)
  }

  private snapshot(): FieldSnapshot {
    const extra = this.callbacks.captureUndo?.()
    return {
      text: this.textSignal(),
      cursor: this.cursor,
      lines: this.linesCache,
      ...extra === undefined ? {} : { extra },
    }
  }

  private pushUndo(): void {
    if (this.undoGroupBase !== undefined) {
      this.redoStack.length = 0
      return
    }
    this.undoStack.push(this.snapshot())
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift()
    this.redoStack.length = 0
  }

  /** Merge every edit until {@link endUndoGroup} into one undoable session. */
  beginUndoGroup(): void {
    this.undoGroupBase ??= this.snapshot()
  }

  /** Close the active edit group, committing it only when text changed. */
  endUndoGroup(): void {
    const base = this.undoGroupBase
    this.undoGroupBase = undefined
    if (base === undefined) return
    if (this.textSignal() !== base.text) {
      this.undoStack.push(base)
      if (this.undoStack.length > MAX_UNDO) this.undoStack.shift()
      this.redoStack.length = 0
    }
  }

  private linesAfterEdit(from: number, to: number, insert: string): readonly string[] {
    const lines = this.linesCache
    let startLine = 0
    let offset = 0
    while (startLine < lines.length - 1) {
      const length = lines[startLine]?.length ?? 0
      if (offset + length + 1 > from) break
      offset += length + 1
      startLine++
    }
    const startCol = Math.max(0, from - offset)
    let endLine = startLine
    let endOffset = offset
    while (endLine < lines.length - 1) {
      const length = lines[endLine]?.length ?? 0
      if (endOffset + length + 1 > to) break
      endOffset += length + 1
      endLine++
    }
    const endCol = Math.max(0, to - endOffset)
    if (!insert.includes('\n')) {
      return [
        ...lines.slice(0, startLine),
        `${lines[startLine]?.slice(0, startCol) ?? ''}${insert}${lines[endLine]?.slice(endCol) ?? ''}`,
        ...lines.slice(endLine + 1),
      ]
    }
    const inserted = insert.split('\n')
    const head = `${lines[startLine]?.slice(0, startCol) ?? ''}${inserted[0] ?? ''}`
    const tail = `${inserted[inserted.length - 1] ?? ''}${lines[endLine]?.slice(endCol) ?? ''}`
    return [
      ...lines.slice(0, startLine),
      head,
      ...inserted.slice(1, -1),
      tail,
      ...lines.slice(endLine + 1),
    ]
  }

  private write(
    text: string,
    cursor: number,
    anchor: number | null,
    beforeText: string,
    nextLines?: readonly string[],
  ): void {
    const textChanged = text !== beforeText
    if (nextLines !== undefined) this.linesCache = nextLines
    const nextCursor = Math.max(0, Math.min(text.length, cursor))
    const cursorChanged = nextCursor !== this.cursorSignal()
    if (text !== this.textSignal()) this.textSignal.set(text)
    if (cursorChanged) this.cursorSignal.set(nextCursor)
    if (anchor !== this.anchorSignal()) this.anchorSignal.set(anchor)
    if (textChanged || cursorChanged) this.callbacks.onChange?.(textChanged)
  }

  /**
   * Programmatic replacement of the whole document. Resets undo history, as
   * the old editor's setText did, and moves the caret to `cursor` (default end).
   */
  setText(text: string, cursor?: number, anchor: number | null = null): void {
    const changed = text !== this.textSignal()
    this.undoGroupBase = undefined
    this.undoStack.length = 0
    this.redoStack.length = 0
    this.linesCache = text.split('\n')
    this.textSignal.set(text)
    const nextCursor = cursor === undefined ? text.length : Math.max(0, Math.min(text.length, cursor))
    if (nextCursor !== this.cursorSignal()) this.cursorSignal.set(nextCursor)
    if (anchor !== this.anchorSignal()) this.anchorSignal.set(anchor)
    if (this.node.fieldSelection !== undefined) this.node.fieldSelection.anchor = null
    if (changed) this.callbacks.onChange?.(true)
  }

  /** Programmatic insertion (attachments, clipboard, paste fallback); undoable. */
  insertTextAt(text: string, from: number, to: number, cursor: number, anchor: number | null = null): void {
    const before = this.textSignal()
    const next = before.slice(0, from) + text + before.slice(to)
    if (next !== before) {
      this.pushUndo()
      this.write(next, cursor, anchor, before, this.linesAfterEdit(from, to, text))
    } else {
      this.write(next, cursor, anchor, before)
    }
  }

  insertText(text: string): void {
    if (text === '') return
    const range = this.selectionRange()
    const from = range?.from ?? this.cursor
    const to = range?.to ?? this.cursor
    this.clearSelection()
    this.insertTextAt(text, from, to, from + text.length, null)
  }

  deleteSelection(): boolean {
    const range = this.selectionRange()
    if (range === null) return false
    this.clearSelection()
    this.insertTextAt('', range.from, range.to, range.from, null)
    return true
  }

  /** Replace [from, to) and place the caret; one undo entry. */
  replaceRange(from: number, to: number, text: string, cursor = from + text.length): void {
    const a = Math.max(0, Math.min(this.textSignal().length, Math.min(from, to)))
    const b = Math.max(0, Math.min(this.textSignal().length, Math.max(from, to)))
    this.clearSelection()
    const before = this.textSignal()
    const next = before.slice(0, a) + text + before.slice(b)
    if (next !== before) {
      this.pushUndo()
      this.write(next, cursor, null, before, this.linesAfterEdit(a, b, text))
    } else {
      this.write(next, cursor, null, before)
    }
  }

  setCursor(cursor: number, anchor: number | null = null): void {
    const next = Math.max(0, Math.min(this.textSignal().length, cursor))
    const before = this.cursorSignal()
    this.cursorSignal.set(next)
    this.setAnchor(anchor)
    if (next !== before) this.callbacks.onChange?.(false)
  }

  undo(count = 1): boolean {
    this.endUndoGroup()
    let changed = false
    for (let i = 0; i < count; i++) {
      const previous = this.undoStack.pop()
      if (previous === undefined) break
      this.redoStack.push(this.snapshot())
      const before = this.textSignal()
      this.clearSelection()
      this.callbacks.restoreUndo?.(previous.extra)
      this.write(previous.text, previous.cursor, null, before, previous.lines)
      changed = true
    }
    return changed
  }

  redo(count = 1): boolean {
    this.endUndoGroup()
    let changed = false
    for (let i = 0; i < count; i++) {
      const next = this.redoStack.pop()
      if (next === undefined) break
      this.undoStack.push(this.snapshot())
      const before = this.textSignal()
      this.clearSelection()
      this.callbacks.restoreUndo?.(next.extra)
      this.write(next.text, next.cursor, null, before, next.lines)
      changed = true
    }
    return changed
  }

  canUndo(): boolean {
    return this.undoStack.length > 0 || this.undoGroupBase !== undefined
      || this.node.fieldSelection?.anchor != null
  }

  private widgetContext(): WidgetContext {
    const pageRows = this.callbacks.pageRows
    return {
      emit: event => this.handleEvent(event),
      state: <T>(name: string, init: () => T): Signal<T> => {
        let value = this.nodeStates.get(name) as Signal<T> | undefined
        if (value === undefined) {
          value = signal(init())
          this.nodeStates.set(name, value as Signal<unknown>)
        }
        return value
      },
      keypath: '',
      focus: () => {},
      get pageRows(): number {
        return pageRows?.() ?? 10
      },
    }
  }

  private handleEvent(event: UiEvent): void {
    if (event.type === 'edit') {
      const before = this.textSignal()
      if (event.len !== before.length) return
      let from = event.from
      let to = event.to
      let cursor = event.cursor
      if (to > from && this.callbacks.expandEdit !== undefined) {
        const expanded = this.callbacks.expandEdit(from, to, event.text, before)
        if (expanded.from !== from || expanded.to !== to) {
          from = expanded.from
          to = expanded.to
          cursor = event.text === '' ? from : from + event.text.length
        }
      }
      const next = before.slice(0, from) + event.text + before.slice(to)
      if (next !== before) {
        this.pushUndo()
        this.write(next, cursor, null, before, this.linesAfterEdit(from, to, event.text))
      } else if (cursor !== this.cursor) {
        this.write(before, cursor, this.anchorSignal(), before)
      }
      return
    }
    if (event.type === 'undo') {
      this.undo()
      return
    }
    if (event.type === 'focus') {
      this.callbacks.onFocus?.()
    }
  }

  /** Feed one OMP 19 canonical key through fieldWidget. */
  feedKey(key: KeyEvent | RawKeyEvent): boolean {
    return editorFieldWidget.key?.(this.node, key, this.widgetContext()) ?? false
  }

  /** Feed a paste event through fieldWidget (atomic payload handling stays in AttachmentEditor). */
  feedPaste(text: string, widget: WidgetContext = this.widgetContext()): boolean {
    return editorFieldWidget.paste?.(this.node, { text } satisfies PasteEvent, widget) ?? false
  }

  dispose(): void {
    this.disposeNode()
  }
}
