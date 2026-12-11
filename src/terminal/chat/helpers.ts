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
  CURSOR_MARKER,
  Editor,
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
  /** Placeholder shown in the empty input row; `undefined` hides it. */
  hint: string | undefined
  /** Prompt text rendered before the placeholder, matching the live prompt width. */
  hintPrefix = ''
  private readonly frame: 'horizontal' | 'none'
  private prompt: HintEditorPrompt | undefined
  /** Whether normal/insert handling is active; toggled by `/vim`. */
  vimEnabled: boolean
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
   * Turn the Vim layer on or off. Enabling starts in normal mode; disabling
   * restores the editor's own emacs-style handling with no residue.
   * @param enabled - whether normal-mode handling applies.
   */
  setVimEnabled(enabled: boolean): void {
    this.vimEnabled = enabled
    this.vimState = createVimState()
    this.invalidate()
  }

  override handleInput(data: string): void {
    if (!this.vimEnabled) {
      // pi-tui submits the *highlighted completion* when Enter lands while the
      // slash menu is open: `/usage` + Enter became `skill:skill-usage` and
      // fired a skill prompt the user never typed (twice observed in the UX
      // audit). Enter may only pass when the highlighted completion equals
      // the typed text verbatim — a no-op confirmation. Anything else is the
      // menu's pre-highlighted first row the user never asked for, so the
      // menu closes and the typed text submits as written. Explicit
      // completion stays on Tab. Members are private upstream; the cast is
      // the price of not forking the editor.
      if (data === '\r' || data === '\n') {
        const self = this as unknown as {
          autocompleteState: unknown
          autocompleteList?: { getSelectedItem(): { value: string } | null }
          cancelAutocomplete(): void
        }
        if (self.autocompleteState != null) {
          const selected = self.autocompleteList?.getSelectedItem()
          if (selected == null || this.getText().trim() !== selected.value) self.cancelAutocomplete()
        }
      }
      super.handleInput(data)
      return
    }
    // A slash command (or `!` bash line) typed on an empty prompt opens insert
    // mode: the command line stays reachable without leaving normal mode first.
    if (this.vimState.mode === 'normal' && this.getText() === '' && (data === '/' || data === '!')) {
      this.vimState.mode = 'insert'
      super.handleInput(data)
      this.invalidate()
      return
    }
    const decision = vimKey(this.vimState, data)
    for (const key of decision.keys ?? []) super.handleInput(key)
    if (!decision.handled) super.handleInput(data)
    if (decision.mode !== undefined) this.invalidate()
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
      const lines = super.render(width)
      const hintRow = this.hintRow(width, 0, '')
      if (hintRow !== undefined) lines[0] = hintRow
      return lines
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
    const hintRow = this.hintRow(width, padding, this.hintPrefix !== '' ? this.hintPrefix : prompt?.first ?? '')
    if (hintRow !== undefined && prefixed.length > 0) prefixed[0] = hintRow
    for (const line of autocomplete) {
      prefixed.push(insertAfterPadding(line, padding, ' '.repeat(promptWidth)))
    }
    return prefixed
  }

  /** The placeholder row for an empty editor, or `undefined` when it is not shown. */
  private hintRow(width: number, padding: number, prefix: string): string | undefined {
    const vimNormal = this.vimEnabled && this.vimState.mode === 'normal'
    if (this.getText() !== '') return undefined
    if (this.hint === undefined && !vimNormal) return undefined
    /* v8 ignore next -- the mounted editor is focused whenever its empty-input hint is rendered. */
    const marker = this.focused ? CURSOR_MARKER : ''
    const prefixWidth = visibleWidth(prefix)
    const available = Math.max(0, width - padding - prefixWidth)
    const label = vimNormal ? `NORMAL · ${this.hint ?? 'press i to insert'}` : this.hint ?? ''
    const placeholder = truncateToWidth(label, available, '')
    const used = padding + prefixWidth + visibleWidth(placeholder)
    return `${' '.repeat(padding)}${prefix}${marker}${placeholder}${' '.repeat(Math.max(0, width - used))}`
  }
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
export function transcriptToolCallIds(session: Session): Set<string> {
  const ids = new Set<string>()
  for (const event of session.snapshotEvents()) {
    if (!isAppendSurfaceEvent(event) || event.type !== 'assistant/message') continue
    for (const block of event.data.message.content) {
      if (block.type === 'tool-call') ids.add(block.id)
    }
  }
  return ids
}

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
