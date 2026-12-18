/**
 * Prompt editor with clipboard attachments: images and long pastes collapse
 * into compact numbered placeholders that render atomically, delete atomically
 * and never expand inline, while their payloads stay intact for submission.
 *
 * Two seams make this work over the stock pi-tui editor. Input first:
 * bracketed paste frames and the paste-image key are consumed ahead of the
 * vim layer, so the editor only ever receives the compact marker produced by
 * conversion — never the raw clipboard text. Deletion second: markers carry
 * the stock paste grammar (`[paste #N …]`), so pi-tui's segmentation treats
 * each as one atomic grapheme for wrapping and cursor movement. Deletion keys
 * that would cut a marker are intercepted here, before the stock backspace's
 * renumbering pass can run: the marker comes out atomically, its payload is
 * dropped, and every survivor keeps its id — stable numbering is the
 * contract, so the stock compaction must never execute.
 * @module dsh-pi/terminal/chat/attachment-editor
 */

import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { Key, matchesKey, truncateToWidth, visibleWidth, type EditorTheme, type TUI } from '@earendil-works/pi-tui'
import { sanitizePastedText } from '../components/text.ts'
import { maskSecretDraft } from '../../secrets.ts'
import {
  DEFAULT_PASTE_THRESHOLDS,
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
  type PasteThresholds,
} from './paste-attachments.ts'
import { HintEditor, type HintEditorOptions } from './helpers.ts'

/**
 * Mirror value planted in the stock editor's paste registry. The stock
 * editor needs an entry keyed by the marker id for its segmentation to treat
 * the marker as one atomic grapheme; submission never expands through the
 * stock path, so the value carries this editor's own payload id instead of
 * content. Crucially the stock renumbering copies the value along with the
 * shifted key — so after a deletion the value still names the original
 * payload, which is exactly what the reconciliation pass needs to restore
 * stable numbering.
 */
function mirrorValue(id: number): string {
  return `dsh-pi-attachment:${id}`
}

/** Original payload id one mirror value names, or `undefined` for foreign content. */
function mirrorId(value: string | undefined): number | undefined {
  const match = /^dsh-pi-attachment:(\d+)$/u.exec(value ?? '')
  return match === null ? undefined : Number(match[1])
}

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
  const expanded = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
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

/** Marker spans in one line: the stock grammar `[paste #N]`, `[paste #N +M lines]` or `[paste #N M chars]`. */
function markerSpans(line: string): { from: number; to: number; id: number }[] {
  const spans: { from: number; to: number; id: number }[] = []
  for (const match of line.matchAll(/\[paste #(\d+)(( \+\d+ lines)|( \d+ chars))?\]/gu)) {
    spans.push({ from: match.index, to: match.index + match[0].length, id: Number(match[1]) })
  }
  return spans
}

/**
 * Compute the buffer and display form of one attachment marker at one
 * width. The buffer form is stock grammar — `[paste #N +M lines]` or
 * `[paste #N M chars]` — so pi-tui's atomic segmentation applies; the
 * display form is the user-facing `[kind #N · meta]`. Both are padded to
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

const CARD_INNER = 16
const CARD_WIDTH = CARD_INNER + 2

/** Four bounded rows, even for a many-megabyte single-line paste. */
function previewCard(id: number, payload: PastePayload, label: string): string[] {
  const fit = (text: string, fill: string): string => {
    const clipped = truncateToWidth(text, CARD_INNER, '…')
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
      const line = truncateToWidth(lines[i] ?? '', CARD_INNER, '…')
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

/** The stock editor's private seams this class depends on, typed once. */
interface StockSeams {
  pastes: Map<number, string>
  pasteCounter: number
  state: { lines: string[]; cursorLine: number; cursorCol: number }
  historyIndex: number
  pushUndoSnapshot(): void
  cancelAutocomplete(): void
  exitHistoryBrowsing(): void
}

/**
 * The interactive prompt editor with collapsed clipboard attachments.
 *
 * Numbering is unified across kinds — `[image #1]`, `[paste #2]` — in
 * insertion order, and stable for the life of the message: deleting one
 * attachment never renumbers survivors, so `#2` means the same thing to the
 * user editing and to the agent resolving it. The counter resets only when
 * the message submits. The buffer keeps the stock paste grammar for
 * atomicity; the render pass rewrites each marker's label with its kind and
 * metadata before the row reaches the terminal.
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
  private readonly previewColor: EditorTheme['borderColor']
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
  /** Payloads parked while history browsing borrows the buffer; keyed by the ids the draft referenced. */
  private historyPayloads: [number, PastePayload][] | undefined
  /** Payloads of the submission currently being handed off, parked until the channel settles or restores the draft. */
  private submissionPayloads: { entries: [number, PastePayload][]; nextId: number } | undefined

  constructor(tui: TUI, theme: EditorTheme, options: HintEditorOptions = {}) {
    super(tui, theme, options)
    this.previewColor = theme.borderColor
    // The stock submit path expands paste markers through its own registry,
    // which this class mirrors with bookkeeping values — without this
    // override the mirror content would leak into submissions. Expansion is
    // this class's own job, so the stock expansion is neutralized at the
    // instance seam: the buffer text travels verbatim until the channel
    // resolves references against the payload store.
    const editor = this as unknown as { expandPasteMarkers: (text: string) => string }
    editor.expandPasteMarkers = (text: string): string => text
    // History browsing swaps the buffer through the stock editor's private
    // state, not `setText`, so it would look exactly like a deletion to the
    // reconciliation sweep. Wrap the navigation seam instead: entering history
    // parks the draft's payloads with the draft; returning to the draft puts
    // them back before the sweep can reap them.
    const seam = this as unknown as { navigateHistory: (direction: number) => void }
    const navigate = seam.navigateHistory.bind(this)
    seam.navigateHistory = (direction: number): void => {
      const stock = this.stock()
      const wasComposing = stock.historyIndex === -1
      if (wasComposing) this.historyPayloads = this.pasteStore.snapshotPayloads()
      navigate(direction)
      if (stock.historyIndex === -1 && this.historyPayloads !== undefined) {
        this.pasteStore.restorePayloads(this.historyPayloads)
        this.historyPayloads = undefined
      }
    }
  }

  private stock(): StockSeams {
    return this as unknown as StockSeams
  }

  /**
   * Register one payload and insert its compact marker at the cursor.
   * The buffer marker uses the stock paste grammar with the payload id, and
   * the id is mirrored into the stock paste registry — that registration is
   * what makes pi-tui treat the marker as one atomic grapheme for wrapping,
   * cursor movement and deletion. The mirrored content is a sentinel:
   * expansion never runs through the stock path.
   * @returns the attachment id.
   */
  attachPayload(payload: PastePayload): number {
    const id = this.pasteStore.add(payload)
    const stock = this.stock()
    stock.pastes.set(id, mirrorValue(id))
    stock.pasteCounter = Math.max(stock.pasteCounter, id)
    // Buffer and display forms are computed together at one width. The
    // stock grammar admits exactly ` +N lines`/` N chars` — anything else
    // breaks atomic segmentation — so the buffer carries that shape; the
    // display form is what `render` substitutes back. Both forms are padded
    // to the same column count, which is what keeps the hardware cursor
    // aligned with the text the user reads.
    const pair = markerPair(id, payload)
    this.displayForms.set(id, pair.display)
    super.insertTextAtCursor(pair.buffer)
    return id
  }

  /**
   * Restore stable numbering after stock editing. The stock backspace
   * compacts paste ids so a surviving `[paste #3]` reads `[paste #2]`; the
   * mirror values travel with the shift, so each shifted key still names its
   * original payload. This pass rewrites every renumbered marker back to its
   * payload's id, rekeys the mirror to match, and drops the payload whose
   * marker was deleted. Marker-oblivious edits (kill-line cuts, undo of the
   * insertion) surface as ids missing from either side and reconcile the
   * same way: the text is authoritative for references, the mirror and the
   * store follow it.
   */
  private reconcilePasteIds(): void {
    const stock = this.stock()
    // 1. Renumbered survivors: mirror key → original payload id, from the value.
    const renumbering = new Map<number, number>()
    for (const [key, value] of stock.pastes) {
      const original = mirrorId(value)
      if (original !== undefined && original !== key) renumbering.set(key, original)
    }
    if (renumbering.size > 0) {
      const state = stock.state
      state.lines = state.lines.map(line => line.replace(
        /\[paste #(\d+)(( \+\d+ lines)|( \d+ chars))?\]/gu,
        (whole, idText: string, suffix: string | undefined) => {
          const original = renumbering.get(Number(idText))
          return original === undefined ? whole : `[paste #${original}${suffix ?? ''}]`
        },
      ))
      const rebuilt = new Map<number, string>()
      for (const [key, value] of stock.pastes) {
        const original = renumbering.get(key) ?? key
        rebuilt.set(original, mirrorValue(original))
      }
      stock.pastes.clear()
      for (const [id, value] of rebuilt) stock.pastes.set(id, value)
      stock.pasteCounter = Math.max(0, ...rebuilt.keys())
    }
    // 2. The buffer text is authoritative: payloads and mirrors whose marker
    //    no longer appears are dropped; markers missing their mirror (undo
    //    restored text but not the registry) are re-registered so atomic
    //    editing keeps applying.
    //
    //    Submission is the one gap: the stock submit clears the buffer and
    //    the registry before firing `onSubmit`, so nothing references the
    //    payloads anymore even though the channel is expanding them inside
    //    that same callback. The sweep therefore skips the drop once after
    //    the submit key — tracked in `submittedAt` — and the channel's
    //    explicit `resetAttachments` owns the lifecycle from there.
    const referenced = new Set(this.referencedPasteIds())
    const skipDrop = this.submittedAt !== undefined && this.getText() === ''
    if (skipDrop) {
      // Park, not drop: the submission may still fail and restore the draft,
      // and the user may type a fresh draft while images upload. `settle` and
      // `restore` below own the two ends of that transaction.
      this.submissionPayloads ??= { entries: this.pasteStore.snapshotPayloads(), nextId: this.pasteStore.nextId }
    }
    this.submittedAt = undefined
    if (!skipDrop) {
      for (const id of [...this.pasteStore.ids]) {
        if (!referenced.has(id)) this.pasteStore.remove(id)
      }
    }
    for (const id of [...stock.pastes.keys()]) {
      if (!referenced.has(id)) stock.pastes.delete(id)
    }
    for (const id of referenced) {
      if (!stock.pastes.has(id)) stock.pastes.set(id, mirrorValue(id))
    }
  }

  /**
   * Paste clipboard text the way the user expects: short single-line text
   * lands inline, anything past the configured thresholds collapses into a
   * numbered attachment, and an image-shaped path attaches the file itself.
   * @param rawText - pasted text after bracketed-paste framing is stripped.
   */
  pasteText(rawText: string): void {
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
    super.insertTextAtCursor(text)
  }

  /** Keep typing and Enter in order until a local clipboard read finishes. */
  async pasteClipboard(): Promise<void> {
    if (this.requestRemotePaste) return this.requestRemotePaste()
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
      this.pendingProbes -= 1
      if (this.focused) this.tui.requestRender()
      if (this.pendingProbes === 0 && this.heldInput.length > 0) {
        const held = this.heldInput.splice(0)
        for (const data of held) this.handleInput(data)
      }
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
    if (data === '\x16' || matchesKey(data, Key.ctrl('v'))) {
      void this.pasteClipboard()
      return
    }
    // The submit key is tracked before the fact: the stock submit clears
    // text, mirrors and counter inside this call, so afterwards nothing
    // distinguishes a handoff from a deletion — except this flag.
    if (!this.disableSubmit && matchesKey(data, Key.enter)) this.submittedAt = data
    super.handleInput(data)
    // Stock editing may have renumbered or dropped paste ids; every path —
    // direct keys, vim replays, kill-ring edits — converges on this sweep.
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
      /\[paste #(\d+)(( \+\d+ lines)|( \d+ chars))?\]/gu,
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

  override render(width: number): string[] {
    // Mask logical lines before pi-tui wraps or decorates the cursor. Keep the editable draft intact.
    const state = this.stock().state
    const original = state.lines
    const draft = this.getText()
    const masked = maskSecretDraft(draft)
    let rendered: string[]
    try {
      if (masked !== draft) state.lines = masked.split('\n')
      rendered = super.render(width)
    } finally {
      state.lines = original
    }
    const ids = this.pasteStore.ids
    if (!ids.length) return rendered
    const lines = rendered.map(line => this.displayRewrite(line, true))
    if (!this.focused || width < CARD_WIDTH || this.tui.terminal.rows - lines.length < 14) return lines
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
    const strip = cards[0]!.map((_, row) => this.previewColor(cards.map(card => card[row]).join('  ')))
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
    const stock = this.stock()
    stock.pasteCounter = Math.max(stock.pasteCounter, max)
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
    this.historyPayloads = undefined
    this.displayForms.clear()
    const stock = this.stock()
    stock.pastes.clear()
    stock.pasteCounter = 0
  }

  /** The fresh draft is independent of the submission that just completed. */
  settleSubmissionAttachments(): void {
    this.submittedAt = undefined
    this.submissionPayloads = undefined
    if (this.getText() === '') this.resetAttachments()
  }

  /** Attachment ids the buffer still references, in first-appearance order. */
  referencedPasteIds(): number[] {
    const ids: number[] = []
    const seen = new Set<number>()
    for (const line of this.getLines()) {
      for (const span of markerSpans(line)) {
        if (seen.has(span.id)) continue
        seen.add(span.id)
        ids.push(span.id)
      }
    }
    return ids
  }
}
