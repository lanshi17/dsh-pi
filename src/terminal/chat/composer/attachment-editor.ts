/**
 * Prompt editor with clipboard attachments: images and long pastes collapse
 * into compact numbered placeholders that render atomically, delete atomically
 * and never expand inline, while their payloads stay intact for submission.
 *
 * Bracketed pastes and clipboard reads run before the Vim layer. OMP's
 * atomicTokenPattern handles deletion; the payload store owns numbering
 * and expansion so a later deletion never renumbers surviving references.
 * @module dsh-pi/terminal/chat/attachment-editor
 */

import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { Editor, Ellipsis, getKeybindings, Key, matchesKey, parseKittySequence, truncateToWidth, visibleWidth, type EditorTheme, type TUI } from '#omp-tui'
import { homeDirectory } from '../../../shared/text/utils.js'
import { sanitizePastedText } from '../../core/text.ts'
import { maskSecretDraft } from '../../../shared/runtime/secrets.ts'
import { DEFAULT_PASTE_THRESHOLDS, type PasteThresholds } from '../../core/defaults.ts'
import {
  PasteAttachmentStore,
  imagePasteMeta,
  decodeAttachmentUri,
  MAX_PASTED_IMAGE_BYTES,
  pasteLineCount,
  rasterPayload,
  pastedImagePath,
  shouldCollapsePaste,
  type ClipboardImage,
  type PastePayload,
} from './paste-attachments.ts'
import { HintEditor, type HintEditorOptions } from '../../core/helpers.ts'

/** Draft and queue markers; expansion belongs to the channel, not the editor. */
const PASTE_MARKER = /\[paste #(\d+)( \+\d+ lines| \d+ chars)?\]/gu

/** Result of reading one pasted image file. */
export type PastedImageResult =
  | { readonly kind: 'image'; readonly data: string; readonly mediaType: string; readonly width?: number; readonly height?: number }
  | { readonly kind: 'error'; readonly reason: 'missing' | 'unreadable' | 'unsupported' }

const MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

/**
 * Read one pasted image file as an attachment payload.
 * @param path - path as pasted; `~` and workspace-relative input tolerated.
 * @param cwd - session workspace relative paths resolve against.
 */
export function readPastedImageFile(path: string, cwd: string): PastedImageResult {
  const expanded = path.startsWith('~/') ? join(homeDirectory(), path.slice(2)) : path
  const resolvedPath = isAbsolute(expanded) ? expanded : resolve(cwd, expanded)
  const extension = resolvedPath.slice(resolvedPath.lastIndexOf('.')).toLowerCase()
  const mediaType = MIME_BY_EXTENSION[extension]
  if (mediaType === undefined) return { kind: 'error', reason: 'unsupported' }
  let bytes: Buffer
  try {
    // Only ordinary files are image candidates. A FIFO or device named like an
    // image never reaches `readFileSync`: opening one can wait forever for a
    // writer, which would freeze the input loop before the user can delete the
    // pasted path. The size check runs before the read too, so a huge file is
    // refused without first copying it into memory.
    const stats = statSync(resolvedPath)
    if (!stats.isFile() || stats.size === 0 || stats.size > MAX_PASTED_IMAGE_BYTES) {
      return { kind: 'error', reason: 'unreadable' }
    }
    bytes = readFileSync(resolvedPath)
  } catch {
    return { kind: 'error', reason: 'missing' }
  }
  if (bytes.length === 0 || bytes.length > MAX_PASTED_IMAGE_BYTES) return { kind: 'error', reason: 'unreadable' }
  return rasterPayload(bytes.toString('base64'), mediaType) ?? { kind: 'error', reason: 'unreadable' }
}

/** Notice kinds the channel surfaces after paste conversion. */
export interface PasteNotice {
  readonly kind: 'image-attached' | 'paste-collapsed' | 'empty' | 'image-error' | 'remote-path'
  /** Detail for the notice: attachment label or failure reason. */
  readonly detail: string
}

/**
 * Compute the draft/queue form and the user-facing `[kind #N · meta]`
 * form of an attachment marker. Both are padded to
 * the same column count, which keeps the hardware cursor aligned when
 * `render` substitutes one for the other. The pair is frozen at insertion:
 * numbering is stable, so the label never lies.
 */
function markerPair(id: number, payload: PastePayload): { buffer: string; display: string } {
  const kind = payload.kind === 'text' ? 'paste' : payload.kind
  const lines = 'text' in payload ? pasteLineCount(payload.text) : 0
  if (payload.kind === 'text' && lines > 1) {
    return { buffer: `[paste #${id} +0${lines} lines]`, display: `[paste #${id} · ${lines} lines]` }
  }
  const meta = payload.kind === 'image'
    ? imagePasteMeta(payload.width, payload.height, Buffer.byteLength(payload.data, 'base64'))
    : payload.kind === 'file' ? `${Buffer.byteLength(payload.data, 'base64')} bytes`
      : lines > 1 ? `${lines} lines` : `${payload.text.length} chars`
  const display = `[${kind} #${id} · ${meta}]`
  // Only the rendered row needs padding when the shortest stock suffix is wider.
  const digits = Math.max(1, display.length - `[paste #${id}  chars]`.length)
  return { buffer: `[paste #${id} ${'0'.repeat(digits)} chars]`, display }
}

/** Keep labels that fit on a row whole. OMP's deletion pattern does not
 * affect its word wrapper, which otherwise breaks labels at their spaces. */
function wrapMarkers(text: string, display: string, width: number, cursor: number): { display: string; cursor: number } {
  let result = ''
  let from = 0
  let offset = cursor
  const breakAt = (index: number): void => {
    result += display.slice(from, index) + '\n'
    from = index
    if (index <= cursor) offset++
  }
  for (const match of text.matchAll(PASTE_MARKER)) {
    const start = match.index
    const end = start + match[0].length
    const lineStart = Math.max(from, display.lastIndexOf('\n', start) + 1)
    const labelWidth = end - start
    let used = visibleWidth(display.slice(lineStart, start))
    if (used > 0 && used + labelWidth > width) {
      breakAt(start)
      used = 0
    }
    // A word glued to the closing bracket can also pull the last part of
    // the marker onto the next line. Give that word its own line instead.
    let wordEnd = end
    while (wordEnd < display.length && !/\s/u.test(display[wordEnd]!)) wordEnd++
    if (wordEnd > end && used + labelWidth + visibleWidth(display.slice(end, wordEnd)) > width) breakAt(end)
  }
  return { display: from ? result + display.slice(from) : display, cursor: offset }
}

const CARD_INNER = 16
const CARD_WIDTH = CARD_INNER + 2

/** Four bounded rows, even for a many-megabyte single-line paste. */
function previewCard(id: number, payload: PastePayload, label: string): string[] {
  const fit = (text: string, fill: string): string => {
    const clipped = truncateToWidth(text, CARD_INNER, Ellipsis.Unicode)
    const gap = CARD_INNER - visibleWidth(clipped)
    return fill.repeat(Math.floor(gap / 2)) + clipped + fill.repeat(Math.ceil(gap / 2))
  }
  const kind = payload.kind === 'text' ? 'paste' : payload.kind
  const meta = label.slice(label.indexOf(' · ') + 3, -1)
  const rows = [`╭${fit(` ${kind} #${id} `, '─')}╮`]
  if (payload.kind === 'text') {
    const sample = maskSecretDraft(payload.text).slice(0, 1024).replace(/\r\n?/gu, '\n').replaceAll('\t', '    ')
    const lines = sanitizePastedText(sample).split('\n', 4)
    for (let i = 0; i < 4; i++) {
      const line = truncateToWidth(lines[i] ?? '', CARD_INNER, Ellipsis.Unicode)
      rows.push(`│${line}${' '.repeat(CARD_INNER - visibleWidth(line))}│`)
    }
  } else {
    const name = payload.kind === 'image' ? payload.mediaType : maskSecretDraft(sanitizePastedText(payload.name))
    const blank = `│${' '.repeat(CARD_INNER)}│`
    rows.push(blank, `│${fit(name, ' ')}│`, blank, blank)
  }
  rows.push(`╰${fit(` ${meta} `, '─')}╯`)
  return rows
}

/**
 * The interactive prompt editor with collapsed clipboard attachments.
 *
 * Numbering is unified across kinds — `[image #1]`, `[paste #2]` — in
 * insertion order, and stable for the life of the message: deleting one
 * attachment never renumbers survivors, so `#2` means the same thing to the
 * user editing and to the agent resolving it. The counter resets only when
 * the message submits. The render pass substitutes labels with their kinds
 * and metadata without changing the actual draft.
 */
export class AttachmentEditor extends HintEditor {
  /** Payloads behind the live markers; ids never recycle within one message. */
  readonly pasteStore = new PasteAttachmentStore()
  /** Conversion thresholds; reassigned by config or `/settings`. */
  pasteThresholds: PasteThresholds = DEFAULT_PASTE_THRESHOLDS
  /** Explicit paste and empty bracketed pastes share the image-first reader. */
  clipboardProbe?: () => Promise<ClipboardImage | string | undefined>
  requestRemotePaste?: () => void
  private readonly previews = new WeakMap<PastePayload, string[]>()
  private projection?: Editor
  /** Paste conversion reports, for status notices. */
  onPasteNotice?: (notice: PasteNotice) => void
  /** Workspace path pasted image paths resolve against; wired by the channel. */
  workspaceCwd = ''
  /** Frozen display forms per attachment id, computed at insertion beside the buffer form. */
  private readonly displayForms = new Map<number, string>()
  /** Set when a submit key passes through, so the reconciliation sweep knows the empty buffer is a handoff, not a deletion. */
  private submittedAt: string | undefined
  /** Buffer fragment of an in-flight bracketed paste across input chunks. */
  private pasteCapture: string | undefined
  /** Keys that arrived while an async clipboard probe ran, replayed in order. */
  private heldInput: string[] = []
  private pendingProbes = 0
  private hasHistory = false
  /** OMP normally returns to an empty buffer after history, not the original draft. */
  private historyDraft: { text: string; entries: [number, PastePayload][] } | undefined
  private historyRecallText: string | undefined
  private historyTransition = false
  /** Payloads of the submission currently being handed off, parked until the channel settles or restores the draft. */
  private submissionPayloads: { entries: [number, PastePayload][]; nextId: number } | undefined

  constructor(tui: TUI, theme: EditorTheme, options: HintEditorOptions = {}) {
    super(tui, theme, options)
    this.atomicTokenPattern = PASTE_MARKER
  }

  /** Insert without an automatic trailing space or a second expansion registry. */
  attachPayload(payload: PastePayload): number {
    const id = this.pasteStore.add(payload)
    const pair = markerPair(id, payload)
    this.displayForms.set(id, pair.display)
    this.insertText(pair.buffer)
    return id
  }

  override insertText(text: string): void {
    this.historyDraft = undefined
    this.historyRecallText = undefined
    super.insertText(text)
  }

  override addToHistory(text: string): void {
    if (!this.hasHistory && text.trim()) this.hasHistory = true
    super.addToHistory(text)
  }

  protected override captureUndoState(): unknown {
    return { entries: this.pasteStore.snapshotPayloads(), nextId: this.pasteStore.nextId }
  }

  protected override restoreUndoState(state: unknown): void {
    if (typeof state !== 'object' || state === null) return
    const { entries, nextId } = state as { readonly entries?: unknown; readonly nextId?: unknown }
    if (!Array.isArray(entries) || typeof nextId !== 'number') return
    this.pasteStore.restorePayloads(entries as [number, PastePayload][], nextId)
  }

  protected override beforeHistoryRecall(older: boolean): void {
    this.historyTransition = true
    if (older) {
      if (this.historyDraft === undefined) {
        const text = this.getText()
        this.historyDraft = { text, entries: this.pasteStore.snapshotPayloads() }
        if (text !== '') this.pasteStore.clear()
      }
      this.historyRecallText = undefined
    }
  }

  protected override afterHistoryRecall(): void {
    this.historyTransition = false
    if (this.historyDraft === undefined) return
    if (this.textEquals('')) {
      const { text, entries } = this.historyDraft
      this.historyDraft = undefined
      this.historyRecallText = undefined
      this.pasteStore.restorePayloads(entries)
      if (text !== '') super.setText(text)
      return
    }
    this.historyRecallText = this.getText()
  }

  protected override handleEditorKey(data: string): void {
    const kb = getKeybindings()
    const up = this.hasHistory && kb.matches(data, 'tui.editor.cursorUp')
    if (!up && !this.historyDraft && !this.displayForms.size) return super.handleEditorKey(data)
    const navigating = (up || kb.matches(data, 'tui.editor.cursorDown')) && !this.isShowingAutocomplete()
    const before = this.getCursor()
    if (navigating && up && !this.historyDraft && before.line === 0) {
      const text = this.getText()
      this.historyDraft = { text, entries: this.pasteStore.snapshotPayloads() }
      if (text !== '') {
        this.pasteStore.clear()
        super.setText('') // OMP starts history only from an empty prompt.
      }
    }
    const recalled = this.historyDraft && !navigating ? this.getText() : undefined
    super.handleEditorKey(data)
    if (this.historyDraft && navigating && this.textEquals('')) {
      const { text, entries } = this.historyDraft
      this.historyDraft = undefined
      this.pasteStore.restorePayloads(entries)
      if (text !== '') super.setText(text)
    } else if (recalled !== undefined && !this.textEquals(recalled)) {
      this.historyDraft = undefined
    }
    if (this.historyDraft !== undefined && this.historyRecallText !== undefined
      && !this.historyTransition && !this.textEquals(this.historyRecallText)) {
      this.historyDraft = undefined
      this.historyRecallText = undefined
    }

    // OMP expands deletion ranges over atomic tokens, but moves the cursor by
    // grapheme. Finish a motion landing inside a marker at its far edge.
    if (!this.displayForms.size) return
    const cursor = this.getCursor()
    if (cursor.col === 0 || (cursor.line === before.line && cursor.col === before.col)) return
    const line = this.getLines()[cursor.line]!
    for (const match of line.matchAll(PASTE_MARKER)) {
      const start = match.index
      const end = start + match[0].length
      if (cursor.col <= start) break
      if (cursor.col >= end) continue
      const left = cursor.line < before.line || (cursor.line === before.line && cursor.col < before.col)
      const count = left ? cursor.col - start : end - cursor.col
      for (let i = 0; i < count; i++) super.handleEditorKey(left ? '\x1b[D' : '\x1b[C')
      break
    }
  }

  /** Drop removed markers after any edit, including undo and Vim replay. */
  private reconcilePasteIds(): void {
    const submitted = this.submittedAt !== undefined && this.textEquals('')
    this.submittedAt = undefined
    if (submitted) {
      // onSubmit can synchronously park the draft. Otherwise retain the
      // payloads until the handoff settles or the draft is restored.
      this.submissionPayloads ??= { entries: this.pasteStore.snapshotPayloads(), nextId: this.pasteStore.nextId }
    } else if (this.pasteStore.nextId > 1) {
      const referenced = this.referencedPasteIds()
      for (const id of this.pasteStore.ids) {
        if (!referenced.has(id)) this.pasteStore.remove(id)
      }
    }
  }

  /**
   * Paste clipboard text the way the user expects: short single-line text
   * lands inline, anything past the configured thresholds collapses into a
   * numbered attachment, and an image-shaped path attaches the file itself.
   * @param rawText - pasted text after bracketed-paste framing is stripped.
   */
  override pasteText(rawText: string): void {
    const uri = rawText.trim()
    if (/^data:(?:image\/[^,\s]+;base64,|application\/x-dsh-(?:file|code);)/iu.test(uri)) {
      const payload = decodeAttachmentUri(uri)
      if (!payload) {
        this.onPasteNotice?.({ kind: 'image-error', detail: 'invalid attachment or over 8 MiB' })
        return
      }
      this.attachPayload(payload)
      return
    }
    // Preserve every byte of collapsed text. Only inline text is terminal input.
    if (shouldCollapsePaste(rawText, this.pasteThresholds)) {
      const id = this.attachPayload({ kind: 'text', text: rawText })
      this.onPasteNotice?.({ kind: 'paste-collapsed', detail: `#${id}` })
      return
    }
    const text = sanitizePastedText(rawText.replace(/\r\n?/gu, '\n').replaceAll('\t', '    '))
    const imagePath = pastedImagePath(text)
    if (imagePath !== undefined) {
      const loaded = readPastedImageFile(imagePath, this.workspaceCwd)
      if (loaded.kind === 'image') {
        const id = this.attachPayload(loaded)
        this.onPasteNotice?.({ kind: 'image-attached', detail: `#${id}` })
        return
      }
      if (this.requestRemotePaste && loaded.reason === 'missing') {
        this.onPasteNotice?.({ kind: 'remote-path', detail: '' })
        return
      }
      if (loaded.reason !== 'missing') {
        this.onPasteNotice?.({ kind: 'image-error', detail: loaded.reason })
      }
      // A missing path still lands as text: the user sees what they pasted
      // and can correct it, which beats silently swallowing the paste.
    }
    this.insertText(text)
  }

  /** Keep typing and Enter in order until a local clipboard read finishes. */
  async pasteClipboard(): Promise<void> {
    if (this.requestRemotePaste) {
      this.pendingProbes += 1
      try {
        this.requestRemotePaste()
      } catch {
        this.finishClipboardProbe()
      }
      return
    }
    if (!this.clipboardProbe) return
    this.pendingProbes += 1
    try {
      const image = await this.clipboardProbe()
      if (!image) {
        this.onPasteNotice?.({ kind: 'empty', detail: '' })
        return
      }
      this.enterInsertModeAfterPaste()
      if (typeof image === 'string') return this.pasteText(image)
      const id = this.attachPayload({
        kind: 'image',
        data: Buffer.from(image.data).toString('base64'),
        mediaType: image.mimeType,
        ...(image.width === undefined ? {} : { width: image.width }),
        ...(image.height === undefined ? {} : { height: image.height }),
      })
      this.onPasteNotice?.({ kind: 'image-attached', detail: `#${id}` })
    } finally {
      this.finishClipboardProbe()
    }
  }

  /** Replay keys queued behind a clipboard read once the remote result settles. */
  finishRemotePasteProbe(): void {
    this.finishClipboardProbe()
  }

  private finishClipboardProbe(): void {
    this.pendingProbes = Math.max(0, this.pendingProbes - 1)
    if (this.focused) this.tui.requestRender()
    if (this.pendingProbes === 0 && this.heldInput.length > 0) {
      const held = this.heldInput.splice(0)
      for (const data of held) this.handleInput(data)
    }
  }

  override handleInput(data: string): void {
    // Keys typed while a clipboard image probe is in flight wait for it, so
    // an Enter pressed right after Ctrl+V submits with the image attached.
    if (this.pendingProbes > 0) {
      this.heldInput.push(data)
      return
    }
    // Bracketed paste frames are intercepted ahead of the vim layer: the
    // conversion decision belongs to this class, and vim only ever observes
    // the compact marker the conversion inserts (as ordinary editor input).
    if (this.pasteCapture !== undefined || data.includes('\u001B[200~')) {
      this.capturePaste(data)
      return
    }
    if (data === '\x16' || (matchesKey(data, Key.ctrl('v')) && parseKittySequence(data)?.eventType !== 2)) {
      void this.pasteClipboard()
      return
    }
    // Submit clears the text before calling onSubmit; distinguish that from deletion.
    if (!this.disableSubmit && data !== '\n' && getKeybindings().matches(data, 'tui.input.submit')) this.submittedAt = data
    super.handleInput(data)
    this.reconcilePasteIds()
  }

  /**
   * Accumulate one bracketed paste across input chunks. Terminals frame
   * clipboard text with `ESC[200~`/`ESC[201~` and the frame can split
   * anywhere, so capture survives outside the stock paste handling — which
   * this class replaces entirely, since the stock thresholds are fixed and
   * its markers carry no payload identity.
   */
  private capturePaste(data: string): void {
    let rest = data
    for (;;) {
      if (this.pasteCapture === undefined) {
        const start = rest.indexOf('\u001B[200~')
        if (start < 0) break
        const before = rest.slice(0, start)
        if (before !== '') this.handleInput(before)
        // A bracketed paste always lands in insert mode, whatever the vim
        // mode was — the contract the vim layer applies to pastes it sees
        // itself. Capture bypasses that layer, so the transition is applied
        // directly; feeding the frame itself would leave the stock editor's
        // own paste buffer waiting for an end marker that never comes.
        this.enterInsertModeAfterPaste()
        this.pasteCapture = ''
        rest = rest.slice(start + '\u001B[200~'.length)
        continue
      }
      const from = Math.max(0, this.pasteCapture.length - 5)
      this.pasteCapture += rest
      const end = this.pasteCapture.indexOf('\u001B[201~', from)
      if (end < 0) return
      const pasted = this.pasteCapture.slice(0, end)
      rest = this.pasteCapture.slice(end + '\u001B[201~'.length)
      this.pasteCapture = undefined
      if (pasted !== '') this.pasteText(pasted)
      else void this.pasteClipboard()
      if (rest !== '') this.handleInput(rest)
      return
    }
  }

  /**
   * Rewrite stock markers in `text` with their display labels. Public for the
   * submission path: the stock submit hands over the buffer in stock form
   * after clearing the editor, and the channel needs the same display rewrite
   * the user saw while composing.
   *
   * Width invariance is the constraint that keeps the terminal cursor honest:
   * the editor positions the hardware cursor from the buffer text, so a
   * rewritten marker must occupy exactly the columns the stock marker did.
   * The suffixes are constructed to make that true: `+N lines` ↔ `· N lines`
   * and `N chars` ↔ `· WxH`-style labels padded or truncated to fit.
   */
  displayRewrite(text: string, pad = false): string {
    return text.replace(
      PASTE_MARKER,
      (whole, idText: string, suffix: string | undefined) => {
        const frozen = this.displayForms.get(Number(idText))
        if (frozen !== undefined) return pad ? frozen.padEnd(whole.length) : frozen
        // An orphaned marker — history recall after the payload is gone, or
        // a stale undo — still reads in display form. The stock suffix
        // carries the metadata (`+N lines`/`N chars`), so the rewrite is the
        // same width-preserving exchange the live markers get: `+` becomes
        // ` · ` and zero-padding is stripped, nothing more.
        if (suffix === undefined) return `[paste #${idText}]`
        const meta = suffix.startsWith(' +')
          ? `${suffix.slice(2).replace(/^0+(?=\d)/u, '')}`
          : `${suffix.slice(1).replace(/^0+(?=\d)/u, '')}`
        const display = `[paste #${idText} · ${meta}]`
        if (display.length === whole.length) return display
        if (display.length < whole.length) return `${display.slice(0, -1)}${' '.repeat(whole.length - display.length)}]`
        return display
      },
    )
  }

  protected override renderRows(width: number, height: number): readonly string[] {
    const draft = this.getText()
    const masked = maskSecretDraft(draft)
    let display = this.displayForms.size ? this.displayRewrite(masked, true) : masked
    // Keep OMP's navigation width and autocomplete in sync with the live editor.
    const raw = super.renderRows(width, height)
    if (display === draft) return raw

    // OMP's decorateText sees only already-wrapped fragments on either side
    // of the cursor. Lay out the masked draft instead, without touching live
    // text, undo or history. Masking and live labels preserve UTF-16 offsets.
    const view = this.projection ??= new Editor(this.theme)
    view.setBorderStyle('pi')
    view.setPaddingX(0)
    view.setMaxHeight(height)
    view.setUseTerminalCursor(this.getUseTerminalCursor())
    view.focused = this.focused
    view.borderColor = this.borderColor
    const cursor = this.getCursor()
    let offset = 0
    for (let i = 0; i < cursor.line; i++) offset = display.indexOf('\n', offset) + 1
    offset += cursor.col
    if (this.displayForms.size && display.length > width && masked.length === display.length) {
      const wrapped = wrapMarkers(masked, display, width, offset)
      display = wrapped.display
      offset = wrapped.cursor
    }
    if (offset === display.length) view.setText(display)
    else {
      view.setText(display.slice(offset))
      view.moveToMessageStart()
      if (offset > 0) view.insertText(display.slice(0, offset))
    }
    const rows = view.render(width)
    return this.isShowingAutocomplete() ? rows.concat(raw.slice(raw.lastIndexOf(raw[0]!) + 1)) : rows
  }

  override render(width: number): string[] {
    const lines = super.render(width)
    if (!this.focused || width < CARD_WIDTH || this.tui.terminal.rows - lines.length < 14) return lines
    const ids = this.pasteStore.ids
    if (!ids.length) return lines
    // Only the newest cards that fit in a single strip; never wrap the prompt
    // off screen. Previews belong to the draft, not the submitted transcript.
    const count = Math.floor((width + 2) / (CARD_WIDTH + 2))
    const cards = ids.slice(-count).map(id => {
      const payload = this.pasteStore.get(id)!
      let card = this.previews.get(payload)
      if (!card) {
        card = previewCard(id, payload, this.displayForms.get(id)!)
        this.previews.set(payload, card)
      }
      return card
    })
    const strip = cards[0]!.map((_, row) => this.theme.borderColor(cards.map(card => card[row]).join('  ')))
    return strip.concat(lines)
  }

  /**
   * Display form of the buffer: stock markers rewritten with their kind
   * labels — the text the user effectively composed. Submission, history and
   * the transcript all consume this form.
   */
  getDisplayText(): string {
    return this.displayRewrite(this.getText())
  }

  override setText(text: string): void {
    this.historyDraft = undefined
    super.setText(text)
    // Keep the payload lifecycle tied to the text even when the replacement is
    // made outside ordinary key input. Failed submissions restore the exact
    // draft and must keep their payloads; Ctrl+C clears to an empty draft and
    // must drop them just as deletion would. Reconciling here closes the gap
    // the paste-capture path otherwise leaves open until the next keystroke.
    this.reconcilePasteIds()
  }

  /** Start the next message's numbering immediately, even during a slow upload. */
  parkDraft(): void {
    const entries = this.pasteStore.snapshotPayloads()
    const nextId = this.pasteStore.nextId
    this.resetAttachments()
    this.submittedAt = undefined
    this.submissionPayloads = { entries, nextId }
  }

  /** Reserve marker ids still present in a recalled queue draft. */
  reservePasteIds(ids: readonly number[]): void {
    const max = Math.max(0, ...ids.filter(Number.isSafeInteger))
    if (max === 0) return
    this.pasteStore.reserveAbove(max)
  }

  /** Restore the parked submission payloads when a failed handoff restores its draft. */
  restoreSubmissionAttachments(): void {
    if (this.submissionPayloads === undefined) return
    const { entries, nextId } = this.submissionPayloads
    this.submissionPayloads = undefined
    this.pasteStore.restorePayloads(entries, nextId)
    for (const [id, payload] of entries) this.displayForms.set(id, markerPair(id, payload).display)
  }

  /** Clear attachment numbering once a message has been handed to the agent. */
  resetAttachments(): void {
    this.pasteStore.reset()
    this.submissionPayloads = undefined
    this.historyDraft = undefined
    this.displayForms.clear()
  }

  /** The fresh draft is independent of the submission that just completed. */
  settleSubmissionAttachments(): void {
    this.submittedAt = undefined
    this.submissionPayloads = undefined
    if (this.getText() === '') this.resetAttachments()
  }

  /** Attachment ids the buffer still references, in first-appearance order. */
  private referencedPasteIds(): Set<number> {
    const ids = new Set<number>()
    for (const match of this.getText().matchAll(PASTE_MARKER)) ids.add(Number(match[1]))
    return ids
  }
}
