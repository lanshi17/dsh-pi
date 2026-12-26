/**
 * Zero-state helpers for the interactive chat channel: prompt-directory
 * formatting, transcript/tool-call derivations over the session log,
 * session-reference context cards, the placeholder editor, and banner-reveal
 * timing constants. None of these close over channel state.
 * @module dsh-pi/terminal/chat/helpers
 */

import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  CURSOR_MARKER,
  Editor,
  Ellipsis,
  getKeybindings,
  truncateToWidth,
  visibleWidth,
  type EditorTheme,
  type TUI,
} from '#omp-tui'
import { homeDirectory } from '../../shared/text/utils.js'
import { isCompactCheckpointSource } from './compat.ts'
import { isAppendSurfaceEvent, isReplacementSurfaceEvent } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { messages } from './i18n.ts'
import type { Palette } from './theme.ts'

/** Return the next entry in a cyclic option list. */
export function nextInCycle<T>(list: readonly T[], current: T): T {
  const index = list.indexOf(current)
  return list[(index + 1) % list.length]!
}

/** Fixed-width input prefixes, mirroring the editor patch this port previously used. */
export interface HintEditorPrompt {
  /** Prefix rendered on the first input row. */
  first: string
  /** Prefix rendered on rows introduced by an explicit newline. */
  continuation: string
}

/** Presentation and editing options for the chat composer. */
export interface HintEditorOptions {
  paddingX?: number
  autocompleteMaxVisible?: number
  /** Omit the editor's horizontal frame; defaults to `horizontal`. */
  frame?: 'horizontal' | 'none'
  /** Fixed-width prefixes for the first input row and explicit newlines. */
  prompt?: HintEditorPrompt
  /** Start in Vim normal mode (Esc leaves insert). */
  vim?: boolean
}

const LITERAL_SUBMISSION = /^\s*[!/]/u
const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const EDITOR_MAX_HEIGHT_MIN = 6
const EDITOR_MAX_HEIGHT_MAX = 18
const EDITOR_RESERVED_ROWS = 12
const EDITOR_FALLBACK_ROWS = 24
const EDITOR_MIN_CHROME_ROWS = 4
const EDITOR_MIN_RENDERED_ROWS = 3

/**
 * OMP 19's terminal composer cap (`computeEditorMaxHeight` in its interactive
 * mode). The editor's own render removes its two border rows from this budget.
 */
export function computeEditorMaxHeight(terminalRows: number): number {
  const rows = Number.isFinite(terminalRows) && terminalRows > 0 ? terminalRows : EDITOR_FALLBACK_ROWS
  const comfortable = Math.max(EDITOR_MAX_HEIGHT_MIN, Math.min(EDITOR_MAX_HEIGHT_MAX, rows - EDITOR_RESERVED_ROWS))
  return Math.max(EDITOR_MIN_RENDERED_ROWS, Math.min(comfortable, rows - EDITOR_MIN_CHROME_ROWS))
}

/** Split a string into its first grapheme and remaining tail. */
function splitFirstGrapheme(text: string): { first: string; rest: string } {
  for (const segment of GRAPHEME_SEGMENTER.segment(text)) {
    return { first: segment.segment, rest: text.slice(segment.segment.length) }
  }
  return { first: '', rest: '' }
}

/** Prompt prefixes, inline predictions and Vim input over the OMP editor. */
export class HintEditor extends Editor {
  /** Render hints at paint time so resize, focus, locale and theme changes stay in sync. */
  hint?: (width: number) => string
  completionHint?: (width: number, literal: boolean) => string
  /** Optional ghost prediction suffix to display at the cursor when at end of line. */
  ghostText?: () => string | undefined
  /** Styling applied to rendered ghost text (defaults to dim palette in the terminal). */
  ghostStyle?: (text: string) => string
  /** Compact key badge shown after an empty-prompt ghost prediction (e.g. `Tab`). */
  ghostBadge?: () => string
  /** Fired after the user accepts a ghost prediction via Tab or Right Arrow at end of line. */
  onAcceptGhost?: (suffix: string) => void
  /** Fired on Esc when an empty prompt carries a ghost prediction; return true if dismissed. */
  onDismissGhost?: () => boolean
  protected readonly tui: TUI
  protected readonly theme: EditorTheme
  private readonly frame: 'horizontal' | 'none'
  private paddingX = 0
  private prompt: HintEditorPrompt | undefined
  /** Whether the user explicitly moved through the open completion menu. */
  private completionNavigated = false

  constructor(tui: TUI, theme: EditorTheme, options: HintEditorOptions = {}) {
    super(theme)
    this.tui = tui
    this.theme = theme
    this.frame = options.frame ?? 'horizontal'
    this.setPageRows(() => Math.max(1, this.tui.terminal.rows - 2))
    if (options.vim) this.setVimEnabled(true)
    this.setPaddingX(options.paddingX ?? 0)
    this.setBorderStyle('pi')
    super.setPaddingX(0)
    if (options.prompt !== undefined) this.setPrompt(options.prompt)
    if (options.autocompleteMaxVisible !== undefined) this.setAutocompleteMaxVisible(options.autocompleteMaxVisible)
    this.onAutocompleteUpdate = () => {
      // A pending request can resolve after Enter has already cleared the draft.
      if (this.textEquals('') && this.isShowingAutocomplete()) super.handleInput('\x1b')
      this.tui.requestRender()
    }
  }

  override setPaddingX(padding: number): void {
    this.paddingX = Math.max(0, Math.floor(padding))
  }

  override setText(text: string): void {
    if (this.isShowingAutocomplete()) super.handleInput('\x1b')
    super.setText(text)
  }

  /** Attachment pastes bypass the editor's input stream. Clear pending operators too. */
  enterInsertModeAfterPaste(): void {
    if (this.vimMode === 'insert') return
    this.setVimMode(false)
    this.setVimMode(true)
    this.onVimModeChange?.(this.vimMode)
  }

  /** OMP starts in insert mode. The dsh-pi /vim command starts in normal mode. */
  setVimEnabled(enabled: boolean): void {
    if (enabled === this.vimEnabled) return
    this.setVimMode(enabled)
    if (enabled) {
      if (this.isShowingAutocomplete()) super.handleInput('\x1b')
      super.handleInput('\x1b')
    } else this.onVimModeChange?.(this.vimMode)
  }

  /** Whether the buffer is a single line with the cursor positioned at its very end. */
  private isCursorAtEndOfSingleLine(): boolean {
    const lines = this.getLines()
    if (lines.length !== 1) return false
    const cursor = this.getCursor()
    return cursor.line === 0 && cursor.col === (lines[0]?.length ?? 0)
  }

  /** Active ghost suffix when cursor position, mode, and menu state permit ghost text. */
  private activeGhostSuffix(): string | undefined {
    if (this.ghostText === undefined) return undefined
    if (this.isShowingAutocomplete()) return undefined
    if (this.vimMode !== 'insert') return undefined
    if (!this.isCursorAtEndOfSingleLine()) return undefined
    if (LITERAL_SUBMISSION.test(this.getText())) return undefined
    const suffix = this.ghostText()
    return suffix !== undefined && suffix !== '' ? suffix : undefined
  }

  override handleInput(data: string): void {
    const keybindings = getKeybindings()
    const autocomplete = this.isShowingAutocomplete()
    const submit = data !== '\n' && keybindings.matches(data, 'tui.input.submit')
    if (!autocomplete) {
      this.completionNavigated = false
    } else if (
      keybindings.matches(data, 'tui.select.up')
      || keybindings.matches(data, 'tui.select.down')
      || keybindings.matches(data, 'tui.select.pageUp')
      || keybindings.matches(data, 'tui.select.pageDown')
    ) {
      this.completionNavigated = true
    } else if (!submit) {
      this.completionNavigated = false
    }
    // Enter submits the literal command unless the user explicitly navigated
    // to a completion; then the editor applies that selection and submits it.
    if (submit && LITERAL_SUBMISSION.test(this.getText())) {
      if (autocomplete && this.completionNavigated) {
        this.completionNavigated = false
        this.handleEditorKey(data)
        return
      }
      if (autocomplete) super.handleInput('\x1b')
      this.submit()
      return
    }
    const ghost = this.activeGhostSuffix()
    if (ghost !== undefined) {
      const acceptTab = data === '\t' || keybindings.matches(data, 'tui.input.tab')
      const acceptRight = data === '\x1b[C' || keybindings.matches(data, 'tui.editor.cursorRight')
      if (acceptTab || acceptRight) {
        this.insertText(ghost)
        this.onAcceptGhost?.(ghost)
        this.invalidate()
        return
      }
      if (this.getText() === '' && (data === '\x1b' || keybindings.matches(data, 'tui.select.cancel'))) {
        if (this.onDismissGhost?.() === true) {
          this.invalidate()
          return
        }
      }
    }
    // Let slash commands and shell lines start directly on an empty prompt.
    if (this.vimMode === 'normal' && this.textEquals('') && (data === '/' || data === '!')) {
      this.enterInsertModeAfterPaste()
    }
    this.handleEditorKey(data)
  }

  /** Attachment editors intercept navigation before forwarding input to OMP. */
  protected handleEditorKey(data: string): void {
    super.handleInput(data)
  }

  /**
   * Replace the fixed-width first and continuation input prefixes.
   * @param prompt - Prefixes; both must have the same visible width.
   */
  setPrompt(prompt: HintEditorPrompt): void {
    if (visibleWidth(prompt.first) !== visibleWidth(prompt.continuation)) {
      throw new Error('Editor prompt prefixes must have equal visible widths')
    }
    this.prompt = prompt
    this.invalidate()
  }

  protected renderRows(width: number, height: number): readonly string[] {
    this.setMaxHeight(height)
    return super.render(width)
  }

  override render(width: number): string[] {
    // Even a custom prompt must leave a full-width character and the cursor visible.
    const prefixWidth = this.prompt ? visibleWidth(this.prompt.first) : 0
    const prompt = prefixWidth + 3 <= width ? this.prompt : undefined
    const promptWidth = prompt ? prefixWidth : 0
    const padding = Math.min(this.paddingX, Math.max(0, Math.floor((width - promptWidth - 3) / 2)))
    const innerWidth = Math.max(1, width - promptWidth - padding * 2)
    // The pi composer draws matching horizontal rules around the editable rows,
    // followed by the menu. Search backwards so typed rules stay in the draft.
    const raw = this.renderRows(innerWidth, computeEditorMaxHeight(this.tui.terminal.rows))
    const bottom = this.isShowingAutocomplete() ? raw.lastIndexOf(raw[0]!) : raw.length - 1
    const indent = ' '.repeat(padding)
    const prefixed: string[] = []
    for (let i = 1; i < bottom; i++) {
      const prefix = prompt === undefined ? '' : i === 1 ? prompt.first : prompt.continuation
      prefixed.push(indent + prefix + raw[i] + indent)
    }
    // Preserve pi-tui's cursor cell and IME marker. Only replace trailing blank cells.
    const first = prefixed[0]
    if (first !== undefined && this.focused && !this.isShowingAutocomplete()) {
      const ghost = this.activeGhostSuffix()
      const styleGhost = this.ghostStyle ?? ((value: string) => value)
      if (this.getText() === '') {
        const available = Math.max(0, width - visibleWidth(first.trimEnd().replace(CURSOR_MARKER, '')) - 1)
        if (ghost !== undefined && available > 0) {
          const badge = this.ghostBadge?.() ?? ''
          const badgeWidth = badge === '' ? 0 : visibleWidth(badge) + 3
          const showBadge = badge !== '' && badgeWidth + 4 <= available
          const textBudget = showBadge ? available - badgeWidth : available
          const truncated = truncateToWidth(ghost, textBudget, Ellipsis.Unicode)
          const rendered = showBadge
            ? `${styleGhost(truncated)}${styleGhost(` · ${badge}`)}`
            : styleGhost(truncated)
          prefixed[0] = `${first.trimEnd()} ${rendered}${' '.repeat(Math.max(0, available - visibleWidth(rendered)))}`
        } else {
          const label = this.hint?.(available) ?? (this.vimMode === 'normal' ? `NORMAL · ${messages().composer.insert}` : '')
          if (label !== '' && available > 0) {
            const hint = truncateToWidth(label, available, Ellipsis.Unicode)
            prefixed[0] = `${first.trimEnd()} ${hint}${' '.repeat(Math.max(0, available - visibleWidth(hint)))}`
          }
        }
      } else if (ghost !== undefined && prefixed.length === 1) {
        const head = first.trimEnd()
        const cursor = this.theme.symbols.inputCursor
        if (!this.getUseTerminalCursor() && head.endsWith(CURSOR_MARKER + cursor)) {
          const beforeCursor = head.slice(0, -cursor.length)
          const budget = Math.max(0, width - visibleWidth(beforeCursor.replace(CURSOR_MARKER, '')))
          const { first: firstChar, rest } = splitFirstGrapheme(ghost)
          const firstWidth = visibleWidth(firstChar)
          if (firstChar !== '' && firstWidth <= budget) {
            const restBudget = budget - firstWidth
            const tail = rest === '' || restBudget <= 0 ? '' : styleGhost(truncateToWidth(rest, restBudget, Ellipsis.Unicode))
            const pad = ' '.repeat(Math.max(0, budget - firstWidth - visibleWidth(tail)))
            prefixed[0] = `${beforeCursor}\x1b[7m${firstChar}\x1b[0m${tail}${pad}`
          }
        } else {
          const budget = Math.max(0, width - visibleWidth(head.replace(CURSOR_MARKER, '')))
          if (budget > 0) {
            const rendered = styleGhost(truncateToWidth(ghost, budget, Ellipsis.Unicode))
            prefixed[0] = `${head}${rendered}${' '.repeat(Math.max(0, budget - visibleWidth(rendered)))}`
          }
        }
      }
    }
    if (this.frame === 'horizontal' && this.prompt === undefined) {
      prefixed.unshift(raw[0]!)
      prefixed.push(raw[bottom]!)
    }
    if (bottom + 1 < raw.length) {
      const menuIndent = ' '.repeat(padding + promptWidth)
      for (let i = bottom + 1; i < raw.length; i++) prefixed.push(menuIndent + raw[i])
      if (this.focused && this.completionHint !== undefined) {
        const hint = this.completionHint(width - menuIndent.length, LITERAL_SUBMISSION.test(this.getText()))
        if (hint !== '') prefixed.push(menuIndent + hint)
      }
    }
    return prefixed
  }
}

/** Fit whole actions only. Never show a key without its meaning. */
export function actionHints(width: number, palette: Palette, actions: readonly [string, string][]): string {
  let line = ''
  for (const [key, action] of actions) {
    const gap = line === '' ? 0 : 3
    const size = visibleWidth(key) + (key === '' ? 0 : 1) + visibleWidth(action) + gap
    if (size > width) continue
    if (gap > 0) line += palette.dim(' · ')
    if (key !== '') line += `${palette.accent(key)} `
    line += palette.dim(action)
    width -= size
  }
  return line
}

/**
 * Format the session working directory as a prompt label: `~` for home,
 * `~/rel` for a home-relative path, the raw path otherwise.
 * @param cwd - operational working directory from the session header.
 * @returns unescaped prompt label.
 */
export function formatCwd(cwd: string | undefined): string {
  if (cwd === undefined) return 'cwd unset'
  const home = homeDirectory()
  const rel = relative(resolve(home), resolve(cwd))
  if (rel === '') return '~'
  /* v8 ignore next -- Windows cross-drive coverage; POSIX relative() cannot return an absolute path. */
  if (isAbsolute(rel)) return cwd
  if (rel !== '..' && !rel.startsWith(`..${sep}`)) return `~${sep}${rel}`
  return cwd
}

/**
 * Fit a formatted cwd to a prompt width, preserving trailing path components.
 * @param formatted - Prompt label from {@link formatCwd}.
 * @param budget - Maximum visible columns.
 * @returns The full path or its shortened label.
 */
export function shortenCwd(formatted: string, budget: number): string {
  if (visibleWidth(formatted) <= budget) return formatted
  const first = formatted.indexOf(sep, formatted.startsWith(sep) ? 1 : 0)
  if (first === -1) return truncateToWidth(formatted, budget, Ellipsis.Unicode)
  const last = formatted.lastIndexOf(sep)
  const head = `${formatted.slice(0, first)}${sep}…`
  let start = first
  while (start <= last) {
    const candidate = head + formatted.slice(start)
    if (visibleWidth(candidate) <= budget) return candidate
    if (start === last) break
    start = formatted.indexOf(sep, start + 1)
  }
  // Below the head+tail budget the joined form degrades to noise like `…/u…`;
  // the basename alone still identifies the workspace, so it is the last
  // thing to yield.
  const basename = formatted.slice(last + 1)
  if (visibleWidth(basename) <= budget) return basename
  return truncateToWidth(basename, budget, Ellipsis.Unicode)
}

/**
 * Tool-call ids whose owning assistant message is append-origin, so its tool
 * cards stay paired in the transcript after a replacement shadowed the message
 * on the model surface.
 * @param session - session whose events to scan.
 * @returns the set of transcript tool-call ids.
 */
export function transcriptToolCallIdsFrom(events: readonly SessionEvent[]): Set<string> {
  const ids = new Set<string>()
  for (const event of events) {
    if (!isAppendSurfaceEvent(event) || event.type !== 'assistant/message') continue
    for (const block of event.data.message.content) {
      if (block.type === 'tool-call') ids.add(block.id)
    }
  }
  return ids
}

/** @param session - session whose events to scan. */
export function transcriptToolCallIds(session: Session): Set<string> {
  return transcriptToolCallIdsFrom(session.snapshotEvents())
}

/** Transcript row standing in for one compacted range. */
export const COMPACTION_MARKER = '… earlier context was compacted …'

/**
 * Whether an event is a landed compaction checkpoint. Recognition goes through
 * {@link isCompactCheckpointSource} — the compaction seam's backend-independent
 * contract for the source every backend stamps on its replacement user message —
 * rather than the shape of the replacement. Other replacements (a pruned
 * `tool/result`, a regenerated `assistant/message`) rewrite one node for the
 * model and mark no boundary in the conversation.
 *
 * Both current call sites already test the replacement themselves. The check
 * keeps the exported predicate true to its name for a third caller, rather than
 * making that caller repeat it.
 * @param event - event to test.
 * @returns true when the event compacted a surface range.
 */
export function isCompactCheckpoint(event: SessionEvent): boolean {
  return event.type === 'user/message'
    && isCompactCheckpointSource(event.data.source)
    && isReplacementSurfaceEvent(event)
}

/**
 * Read a session-reference context card's display labels from an event source.
 * @param source - event source to inspect.
 * @returns per-reference labels, or `undefined` when the source is not a reference card.
 */
export function sessionReferenceCard(source: unknown): string[] | undefined {
  if (typeof source !== 'object' || source === null) return undefined
  const record = source as Record<string, unknown>
  if (record['kind'] !== 'session-reference' || !Array.isArray(record['references'])) return undefined
  const references = record['references'] as unknown[]
  const labels: string[] = []
  for (const reference of references) {
    if (typeof reference !== 'object' || reference === null) return undefined
    const entry = reference as Record<string, unknown>
    const sessionId = entry['sessionId']
    const label = entry['label']
    if (typeof sessionId !== 'string' || typeof label !== 'string') return undefined
    labels.push(label === sessionId ? sessionId : `${label} (${sessionId})`)
  }
  return labels
}

/** Milliseconds between banner sweep-reveal frames (~60 fps). */
export const BANNER_REVEAL_INTERVAL_MS = 15

/** Number of sweep frames the banner reveal spreads the terminal width over. */
export const BANNER_REVEAL_STEPS = 24
