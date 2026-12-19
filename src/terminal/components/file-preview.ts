/** A single overlay owns file selection, patch browsing and document navigation. */
import { dirname, relative, resolve } from 'node:path'
import { Key, Markdown, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from '#omp-tui'
import type { FileDiff } from '@deepseek-ai/dsh-tools'
import { chatChanges, gitChanges, readChangeDiff, type ChangedFile, type Changes } from '../chat/changes.ts'
import { pathAtPosition, readPreviewFile, type FileLocation, type PreviewDocument } from '../chat/file-preview.ts'
import { resolveGitDirectory } from '../chat/git-branch.ts'
import type { GitRunner } from '../chat/git.ts'
import { actionHints, shortenCwd } from '../chat/helpers.ts'
import type { TuiComponent, TuiOverlayHost, TuiPointerEvent } from '../extension/types.ts'
import { messages } from '../i18n.ts'
import { panelViewportRows } from '../pi.ts'
import { renderDialog } from './dialogs.ts'
import { displayInlineText } from './text.ts'
import { markdownTheme, type Palette } from './theme.ts'
import { collapseBlankLines } from './transcript.ts'

export const PREVIEW_LAYOUT = { anchor: 'center', width: '96%', minWidth: 56, maxHeight: '96%', margin: 1 } as const

export interface PreviewOptions {
  cwd: string
  source: 'changes' | 'chat' | 'git' | FileLocation
  runner: GitRunner
  cards: Iterable<{ readonly appliedDiffs: readonly FileDiff[] }>
  maxDiffEditLength: number
}

interface Bookmark {
  location?: FileLocation
  formatted: boolean
  offset: number
  targetLine?: number
}

export class FilePreview implements TuiComponent {
  private changes?: Changes
  private selected = 0
  private document?: PreviewDocument
  private fileMode: boolean
  private formatted: boolean
  private location?: FileLocation
  private readonly history: Bookmark[] = []
  private content?: { x: number, y: number, lines: string[] }
  private expanded = false
  private error?: string
  private request?: AbortController
  private offset = 0
  private targetLine?: number
  private page = 1
  private wrapped: string[] = []
  private wrapWidth = 0
  private listWidth = 0
  private listRows = new Map<number, number>()
  private listItems: (string | number)[] = []
  private fileRows: number[] = []
  private pressed?: TuiPointerEvent

  constructor(private readonly host: TuiOverlayHost, private readonly palette: Palette, private readonly options: PreviewOptions) {
    if (typeof options.source === 'object') this.location = options.source
    this.fileMode = !!this.location
    this.formatted = this.markdown && this.location?.line === undefined
    void this.load(true)
  }

  invalidate(): void {}

  private get current(): ChangedFile | undefined {
    return this.location ? undefined : this.changes?.files[this.selected]
  }

  private get path(): string {
    return this.location?.path ?? this.current?.path ?? ''
  }

  private get markdown(): boolean {
    return this.fileMode && /\.(?:md|markdown|mdx)$/iu.test(this.path)
  }

  private async list(runner: GitRunner): Promise<Changes> {
    const { source, cwd, cards } = this.options
    if (source === 'chat') return chatChanges(cwd, cards)
    try {
      return await gitChanges(runner, cwd)
    } catch (error) {
      if (resolveGitDirectory(cwd)) throw error
      if (source === 'changes') return chatChanges(cwd, cards)
      throw new Error(messages().filePreview.noGit)
    }
  }

  /** Only file rows are selectable. Keep a separate visual index for the group headings. */
  private setChanges(changes: Changes): void {
    const previous = this.current
    this.changes = changes
    this.selected = Math.max(0, changes.files.findIndex(file => file.path === previous?.path && file.scope === previous.scope))
    this.listItems = []
    this.fileRows = []
    const counts = new Map<string, number>()
    for (const { scope } of changes.files) counts.set(scope, (counts.get(scope) ?? 0) + 1)
    for (const [i, { scope }] of changes.files.entries()) {
      if (scope !== 'chat' && scope !== changes.files[i - 1]?.scope) {
        this.listItems.push(messages().filePreview[scope] + ' · ' + counts.get(scope))
      }
      this.fileRows.push(this.listItems.length)
      this.listItems.push(i)
    }
    if (!this.current) this.expanded = false
  }

  /** Abort superseded Git processes and ignore late file reads after navigation or close. */
  private async load(refresh = false, targetLine?: number, offset = 0): Promise<void> {
    this.request?.abort()
    this.request = new AbortController()
    const signal = AbortSignal.any([this.host.signal, this.request.signal])
    const runner: GitRunner = (args, cwd) => this.options.runner(args, cwd, signal)
    const { cwd, maxDiffEditLength } = this.options
    this.targetLine = this.location?.line ?? targetLine
    this.document = undefined
    this.content = undefined
    this.error = undefined
    this.offset = offset
    this.wrapWidth = 0
    this.wrapped = []
    this.host.invalidate()
    try {
      if (!this.location && refresh) {
        const changes = await this.list(runner)
        if (signal.aborted) return
        this.setChanges(changes)
        this.host.invalidate()
      }
      const file = this.current
      const result = this.location ? await readPreviewFile(this.changes?.root ?? cwd, this.location.path)
        : !file ? undefined
        : this.fileMode ? await readPreviewFile(this.changes!.root, file.path)
        : await readChangeDiff(runner, this.changes!.root, file, this.palette, maxDiffEditLength)
      if (!signal.aborted) this.document = result
    } catch (error) {
      if (!signal.aborted) this.error = displayInlineText(error instanceof Error ? error.message : String(error))
    }
    if (!signal.aborted) this.host.invalidate()
  }

  private select(index: number): void {
    if (this.location || !this.changes?.files[index] || index === this.selected) return
    this.selected = index
    void this.load()
  }

  private scroll(by: number): void {
    this.offset = Math.max(0, Math.min(this.offset + by, this.wrapped.length - this.page))
    this.host.invalidate()
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) && this.history.length) {
      const last = this.history.pop()!
      this.location = last.location
      this.formatted = last.formatted
      void this.load(false, last.targetLine, last.offset)
    } else if (matchesKey(data, Key.escape) && this.expanded) {
      this.expanded = false
      this.host.invalidate()
    } else if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c')) || data === 'q') this.host.close()
    else if (data === 'r') void this.load(true)
    else if (this.markdown && data === 'm') {
      this.formatted = !this.formatted
      this.wrapWidth = 0
      this.host.invalidate()
    } else if (this.current && matchesKey(data, Key.tab)) {
      this.fileMode = !this.fileMode
      this.formatted = false
      void this.load(false, this.document?.stats?.firstLine)
    } else if (this.current && matchesKey(data, Key.enter)) {
      this.expanded = !this.expanded
      this.host.invalidate()
    } else if (matchesKey(data, Key.home)) this.scroll(-Infinity)
    else if (matchesKey(data, Key.end)) this.scroll(Infinity)
    else if (matchesKey(data, Key.pageUp)) this.scroll(-this.page)
    else if (matchesKey(data, Key.pageDown)) this.scroll(this.page)
    else if (matchesKey(data, Key.left)) this.select(this.selected - 1)
    else if (matchesKey(data, Key.right)) this.select(this.selected + 1)
    else {
      const delta = matchesKey(data, Key.up) || data === 'k' ? -1 : matchesKey(data, Key.down) || data === 'j' ? 1 : 0
      if (!delta) return
      if (this.current && !this.expanded) this.select(this.selected + delta)
      else this.scroll(delta)
    }
  }

  /** Resolve in-document paths beside the current file, keeping the same workspace boundary. */
  private follow(event: TuiPointerEvent): boolean {
    const area = this.content
    if (!area) return false
    const target = pathAtPosition(i => area.lines[i], event.row - area.y, event.column - area.x, this.wrapWidth, this.palette)
    if (!target) return false
    const root = this.changes?.root ?? this.options.cwd
    const path = relative(root, resolve(root, dirname(this.path), target.path))
    const { location, formatted, offset, targetLine } = this
    this.history.push({ location, formatted, offset, targetLine })
    this.location = { ...target, path }
    this.formatted = this.markdown && target.line === undefined
    void this.load()
    return true
  }

  handlePointer(event: TuiPointerEvent): boolean {
    const index = event.column >= 2 && event.column < this.listWidth + 2 ? this.listRows.get(event.row) : undefined
    const pressed = this.pressed
    this.pressed = undefined
    if (event.action === 'up' || event.action === 'down') {
      const delta = event.action === 'up' ? -1 : 1
      if (index !== undefined) this.select(this.selected + delta)
      else this.scroll(delta * 3)
      return true
    }
    if (index === undefined) return event.action === 'press' && !!event.modifier && this.follow(event)
    // An ordinary click selects on release. Let the host own all drag gestures.
    if (event.action === 'release' && pressed?.row === event.row && pressed.column === event.column) this.select(index)
    if (event.action !== 'press') return false
    if (!event.modifier) {
      this.pressed = event
      return false
    }
    const line = index === this.selected ? this.document?.stats?.firstLine : undefined
    this.selected = index
    this.fileMode = this.expanded = true
    this.formatted = this.markdown && line === undefined
    void this.load(false, line)
    return true
  }

  /** Number source lines before soft wrapping, preserving the requested source position. */
  private sourceLines(lines: readonly string[], width: number, initial: boolean): string[] {
    const { palette } = this
    const wrapped: string[] = []
    const digits = String(lines.length).length
    const gutter = this.fileMode && width > digits + 5 ? digits + 3 : 0
    for (const [i, line] of lines.entries()) {
      const active = i + 1 === this.targetLine
      if (initial && active) this.offset = Math.max(0, wrapped.length - Math.floor(this.page / 3))
      const number = String(i + 1).padStart(digits) + (active ? ' › ' : ' │ ')
      const prefix = active ? palette.bold(palette.accent(number)) : palette.dim(number)
      const parts = wrapTextWithAnsi(line, width - gutter)
      for (const [part, text] of parts.entries()) {
        wrapped.push((gutter ? part ? ' '.repeat(gutter) : prefix : '') + text)
      }
    }
    return wrapped
  }

  /** Reuse the rendered page while scrolling. */
  private preview(width: number): string[] {
    const { palette, document } = this
    const t = messages().filePreview
    if (this.error) return wrapTextWithAnsi(palette.error(this.error), width)
    if (!document) return wrapTextWithAnsi(palette.dim(!this.location && this.changes && !this.current ? this.changes.empty : t.loading), width)
    if (width !== this.wrapWidth) {
      const initial = !this.wrapWidth && !this.offset
      this.wrapWidth = width
      this.wrapped = this.markdown && this.formatted && document.lines.length
        ? collapseBlankLines(new Markdown(document.lines.join('\n'), 0, 0, markdownTheme(palette)).render(width))
        : this.sourceLines(document.lines, width, initial)
      if (document.truncated) this.wrapped.push(palette.warning(t.truncated))
      if (!this.wrapped.length) this.wrapped.push(palette.dim(this.fileMode ? t.empty : t.noDiff))
    }
    this.offset = Math.max(0, Math.min(this.offset, this.wrapped.length - this.page))
    return this.wrapped.slice(this.offset, this.offset + this.page)
  }

  private fileList(width: number, height: number): string[] {
    const { palette, selected } = this
    const files = this.changes!.files
    const center = this.fileRows[selected]!
    const first = Math.max(0, Math.min(center - Math.floor(height / 2), this.listItems.length - height))
    this.listWidth = width
    return this.listItems.slice(first, first + height).map((item, i) => {
      if (typeof item === 'string') return this.palette.dim(truncateToWidth(item, width))
      const file = files[item]!
      this.listRows.set(i + 2, item)
      const active = selected === item
      const tone = file.scope === 'staged' ? palette.success : file.scope === 'conflicts' ? palette.error
        : file.scope === 'unstaged' ? palette.warning : palette.dim
      const name = shortenCwd(displayInlineText(file.path), Math.max(1, width - 5))
        + (file.origin ? ' ← ' + displayInlineText(file.origin) : '')
      const row = (active ? palette.accent('❯ ') : '  ') + tone(file.code.padEnd(2)) + ' ' + name
      const label = truncateToWidth(row, width)
      return active ? palette.bold(label) : label
    })
  }

  render(width: number): string[] {
    const t = messages().filePreview
    const { current, palette } = this
    const inner = Math.max(1, width - 4)
    const height = panelViewportRows(this.host.viewport.rows, PREVIEW_LAYOUT)
    const list = current && !this.expanded && height >= 3
    const split = list && inner >= 72
    const left = split ? Math.min(42, Math.floor(inner * 0.34)) : 0
    const stacked = list && !split ? Math.max(1, Math.min(6, Math.floor(height / 3), this.listItems.length)) : 0
    this.page = height - (stacked ? stacked + 1 : 0)
    this.listRows.clear()
    const files = list ? this.fileList(left || inner, stacked || height) : []
    const right = split ? inner - left - 3 : inner
    const lines = this.preview(right)
    this.content = this.fileMode && this.document ? { x: split ? left + 5 : 2, y: stacked ? stacked + 3 : 2, lines } : undefined
    const path = this.path
    const mode = this.markdown && this.formatted ? 'Markdown' : t.file
    const title = displayInlineText(this.location ? mode : this.changes?.title ?? t.changes)
    const count = current ? ' · ' + (this.selected + 1) + '/' + this.changes!.files.length : ''
    const label = !current ? '' : this.fileMode ? mode + ' · ' : t.diff + ' · ' + t[current.scope] + ' · '
    const position = this.wrapped.length > this.page
      ? '  ' + (this.offset + 1) + '–' + (this.offset + lines.length) + '/' + this.wrapped.length : ''
    const stats = this.document?.stats
    const counts = this.document?.truncated ? palette.warning('  ' + t.truncated)
      : stats ? '  ' + palette.success('+' + stats.added) + ' ' + palette.error('−' + stats.removed) : ''
    const suffix = counts + (visibleWidth(label + counts + position) + 10 <= right ? palette.dim(position) : '')
    const name = shortenCwd(displayInlineText(path), Math.max(1, right - visibleWidth(label + suffix)))
    const header = palette.accent(label + name) + suffix
    const body: string[] = []
    const join = (a: string, b: string) => a.padEnd(a.length + Math.max(0, left - visibleWidth(a))) + palette.dim(' │ ') + b
    if (stacked) body.push(palette.bold(t.files + count), ...files)
    body.push(split ? join(palette.bold(t.files + count), header) : header)
    for (let i = 0; i < this.page; i++) body.push(split ? join(files[i] ?? '', lines[i] ?? '') : lines[i] ?? '')
    const hints: [string, string][] = []
    if (current) hints.push(['Tab', this.fileMode ? t.diff : t.file])
    hints.push(['Esc', this.expanded || this.history.length ? t.back : t.close])
    if (this.markdown) hints.push(['m', this.formatted ? t.file : 'Markdown'])
    if (current) hints.push(['Enter', this.expanded ? t.back : t.expand])
    hints.push(['↑↓', list ? t.files : t.scroll], ['PgUp/Dn', t.scroll], ['r', t.refresh])
    body.push(actionHints(inner, palette, hints))
    return renderDialog('⬢ ' + title + (this.expanded ? count : ''), body, width, palette)
  }
}
