/**
 * Zero-state helpers for the interactive chat channel: prompt-directory
 * formatting, transcript/tool-call derivations over the session log,
 * session-reference context cards, the placeholder editor, and banner-reveal
 * timing constants. None of these close over channel state.
 * @module dsh-pi/terminal/chat/helpers
 */

import { homedir } from 'node:os'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  Editor,
  getKeybindings,
  truncateToWidth,
  visibleWidth,
  type EditorOptions,
  type EditorTheme,
  type TUI,
} from '@earendil-works/pi-tui'
import { isCompactCheckpointSource } from '../compat.ts'
import { isAppendSurfaceEvent, isReplacementSurfaceEvent } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { createVimState, vimKey } from './vim.ts'
import { messages } from '../i18n.ts'
import type { Palette } from '../components/theme.ts'

/** Fixed-width input prefixes, mirroring the editor patch this port previously used. */
export interface HintEditorPrompt {
  /** Prefix rendered on the first input row. */
  first: string
  /** Prefix rendered on rows introduced by an explicit newline. */
  continuation: string
}

/** Editor options plus the removed frame/prompt surface this front door renders itself. */
export interface HintEditorOptions extends EditorOptions {
  /** Omit the editor's horizontal frame; defaults to `horizontal`. */
  frame?: 'horizontal' | 'none'
  /** Fixed-width prefixes for the first input row and explicit newlines. */
  prompt?: HintEditorPrompt
  /** Start in Vim normal mode (Esc leaves insert). */
  vim?: boolean
}

const ANSI_PATTERN = /\x1b\[[0-9;]*m/gu
const LITERAL_SUBMISSION = /^\s*[!/]/u
const END_CURSOR_CELL = '\x1b[7m \x1b[0m'
const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Split a string into its first grapheme and remaining tail. */
function splitFirstGrapheme(text: string): { first: string; rest: string } {
  for (const segment of GRAPHEME_SEGMENTER.segment(text)) {
    return { first: segment.segment, rest: text.slice(segment.segment.length) }
  }
  return { first: '', rest: '' }
}

/** Whether one rendered row is the editor's top/bottom frame or scroll indicator. */
function isFrameLine(line: string, width: number): boolean {
  const plain = line.replace(ANSI_PATTERN, '')
  return plain.includes('─') && visibleWidth(plain) === width && /^[─\s↓↑0-9more.]+$/u.test(plain)
}

/**
 * Editor that renders a borderless frame and fixed-width prompt prefixes
 * itself, and shows a placeholder without making it editable content. The
 * installed pi-tui Editor has no `frame`/`prompt` options, so the removed
 * patched surface is reconstructed here from the documented render shape.
 */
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
  private readonly frame: 'horizontal' | 'none'
  private prompt: HintEditorPrompt | undefined
  /** Whether normal/insert handling is active; toggled by `/vim`. */
  vimEnabled: boolean
  /** Fired whenever `vimEnabled` or `vimMode` changes. */
  onVimModeChange?: () => void
  private vimState = createVimState()

  constructor(tui: TUI, theme: EditorTheme, options: HintEditorOptions = {}) {
    const { frame = 'horizontal', prompt, vim = false, ...editorOptions } = options
    super(tui, theme, editorOptions)
    this.frame = frame
    this.vimEnabled = vim
    if (prompt !== undefined) this.setPrompt(prompt)
  }

  /** Current Vim mode (always `insert` while Vim handling is off). */
  get vimMode(): 'normal' | 'insert' {
    return this.vimEnabled ? this.vimState.mode : 'insert'
  }

  /**
   * Force insert mode after an externally-captured bracketed paste. The vim
   * layer's own contract is that a paste lands in insert whatever the mode
   * was; when a subclass intercepts the paste frame before the vim layer
   * sees it, this is the seam that preserves the contract without feeding
   * the frame itself into a buffer that would wait for its end marker.
   */
  enterInsertModeAfterPaste(): void {
    if (!this.vimEnabled) return
    const changed = this.vimState.mode !== 'insert'
    this.vimState.mode = 'insert'
    this.vimState.count = 0
    this.vimState.pending = ''
    if (changed) this.onVimModeChange?.()
  }

  /**
   * Turn the Vim layer on or off. Enabling starts in normal mode; disabling
   * restores the editor's own emacs-style handling with no residue.
   * @param enabled - whether normal-mode handling applies.
   */
  setVimEnabled(enabled: boolean): void {
    this.vimEnabled = enabled
    this.vimState = createVimState()
    this.invalidate()
    this.onVimModeChange?.()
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
    // A highlighted slash command is advisory until Tab, including in Vim insert mode.
    if (this.isShowingAutocomplete() && LITERAL_SUBMISSION.test(this.getText())
      && getKeybindings().matches(data, 'tui.input.submit')) {
      super.handleInput('\x1b')
    }
    const ghost = this.activeGhostSuffix()
    if (ghost !== undefined) {
      const keybindings = getKeybindings()
      const acceptTab = data === '\t' || keybindings.matches(data, 'tui.input.tab')
      const acceptRight = data === '\x1b[C' || keybindings.matches(data, 'tui.editor.cursorRight')
      if (acceptTab || acceptRight) {
        this.insertTextAtCursor(ghost)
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
    if (!this.vimEnabled) {
      super.handleInput(data)
      return
    }
    // A command prefix on an empty prompt opens insert mode so the user can
    // type it without leaving normal mode first.
    if (this.vimState.mode === 'normal' && this.getText() === '' && (data === '/' || data === '!')) {
      this.vimState.mode = 'insert'
      super.handleInput(data)
      this.invalidate()
      this.onVimModeChange?.()
      return
    }
    const decision = vimKey(this.vimState, data)
    for (const key of decision.keys ?? []) super.handleInput(key)
    if (!decision.handled) super.handleInput(data)
    if (decision.mode !== undefined) {
      this.invalidate()
      this.onVimModeChange?.()
    }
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

  override render(width: number): string[] {
    const prompt = this.prompt
    const promptWidth = prompt === undefined ? 0 : visibleWidth(prompt.first)
    if (this.frame === 'horizontal' && prompt === undefined) {
      // The TUI always mounts a borderless, prompt-prefixed editor; keep the
      // stock rendering for any other caller.
      return super.render(width)
    }
    const innerWidth = Math.max(1, width - promptWidth)
    const raw = super.render(innerWidth)
    // The first row is always the top frame or its scroll indicator. The last
    // frame-shaped row before any autocomplete rows is the bottom frame.
    let bottom = raw.length
    for (let index = 1; index < raw.length; index += 1) {
      if (isFrameLine(raw[index] as string, innerWidth)) {
        bottom = index
        break
      }
    }
    const content = raw.slice(1, bottom)
    const autocomplete = raw.slice(bottom + 1)
    const padding = Math.min(this.getPaddingX(), Math.max(0, Math.floor((innerWidth - 1) / 2)))
    const pickPrefix = (index: number): string => prompt === undefined ? ''
      : index === 0 ? prompt.first : prompt.continuation
    const prefixed = content.map((line, index) => insertAfterPadding(line, padding, pickPrefix(index)))
    // Preserve pi-tui's cursor cell and IME marker. Only replace trailing blank cells.
    const first = prefixed[0]
    if (first !== undefined && this.focused && autocomplete.length === 0) {
      const ghost = this.activeGhostSuffix()
      const styleGhost = this.ghostStyle ?? ((value: string) => value)
      if (this.getText() === '') {
        const available = Math.max(0, innerWidth - padding - 2)
        if (ghost !== undefined && available > 0) {
          const badge = this.ghostBadge?.() ?? ''
          const badgeWidth = badge === '' ? 0 : visibleWidth(badge) + 3
          const showBadge = badge !== '' && badgeWidth + 4 <= available
          const textBudget = showBadge ? available - badgeWidth : available
          const truncated = truncateToWidth(ghost, textBudget, '…')
          const rendered = showBadge
            ? `${styleGhost(truncated)}${styleGhost(` · ${badge}`)}`
            : styleGhost(truncated)
          prefixed[0] = `${first.trimEnd()} ${rendered}${' '.repeat(Math.max(0, available - visibleWidth(rendered)))}`
        } else {
          const label = this.hint?.(available) ?? (this.vimMode === 'normal' ? `NORMAL · ${messages().composer.insert}` : '')
          if (label !== '' && available > 0) {
            const hint = truncateToWidth(label, available, '…')
            prefixed[0] = `${first.trimEnd()} ${hint}${' '.repeat(Math.max(0, available - visibleWidth(hint)))}`
          }
        }
      } else if (ghost !== undefined && content.length === 1) {
        const head = first.trimEnd()
        if (head.endsWith(END_CURSOR_CELL)) {
          const beforeCursor = head.slice(0, -END_CURSOR_CELL.length)
          const budget = Math.max(0, width - visibleWidth(beforeCursor))
          const { first: firstChar, rest } = splitFirstGrapheme(ghost)
          const firstWidth = visibleWidth(firstChar)
          if (firstChar !== '' && firstWidth <= budget) {
            const restBudget = budget - firstWidth
            const tail = rest === '' || restBudget <= 0 ? '' : styleGhost(truncateToWidth(rest, restBudget, '…'))
            const pad = ' '.repeat(Math.max(0, budget - firstWidth - visibleWidth(tail)))
            prefixed[0] = `${beforeCursor}\x1b[7m${firstChar}\x1b[0m${tail}${pad}`
          }
        } else {
          const budget = Math.max(0, width - visibleWidth(head))
          if (budget > 0) {
            const rendered = styleGhost(truncateToWidth(ghost, budget, '…'))
            prefixed[0] = `${head}${rendered}${' '.repeat(Math.max(0, budget - visibleWidth(rendered)))}`
          }
        }
      }
    }
    for (const line of autocomplete) {
      prefixed.push(insertAfterPadding(line, padding, ' '.repeat(promptWidth)))
    }
    if (autocomplete.length > 0 && this.focused && this.completionHint !== undefined) {
      const indent = padding + promptWidth
      const hint = this.completionHint(width - indent, LITERAL_SUBMISSION.test(this.getText()))
      if (hint !== '') prefixed.push(' '.repeat(indent) + hint)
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

/** Insert one prefix after the editor's leading padding columns. */
function insertAfterPadding(line: string, padding: number, prefix: string): string {
  if (prefix === '') return line
  if (line.length <= padding) return `${line}${' '.repeat(padding - line.length)}${prefix}`
  return `${line.slice(0, padding)}${prefix}${line.slice(padding)}`
}

/**
 * Format the session working directory as a prompt label: `~` for home,
 * `~/rel` for a home-relative path, the raw path otherwise.
 * @param cwd - operational working directory from the session header.
 * @returns unescaped prompt label.
 */
export function formatCwd(cwd: string | undefined): string {
  if (cwd === undefined) return 'cwd unset'
  const home = homedir()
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
  if (first === -1) return truncateToWidth(formatted, budget, '…')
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
  return truncateToWidth(basename, budget, '…')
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
