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
import type { EditorTheme, TUI } from '@earendil-works/pi-tui'
import {
  DEFAULT_PASTE_THRESHOLDS,
  PasteAttachmentStore,
  imagePasteMeta,
  pasteLinesMeta,
  pastedImagePath,
  shouldCollapsePaste,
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

/** Largest pasted image file the editor reads inline, mirroring the transcript's local-image budget. */
export const MAX_PASTED_IMAGE_BYTES = 8 * 1024 * 1024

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
  return { kind: 'image', data: bytes.toString('base64'), mediaType }
}

/** Probe clipboard image bytes; injectable so tests never touch a real clipboard. */
export type ClipboardImageProbe = () => Promise<
  { readonly data: Uint8Array; readonly mimeType: string; readonly width?: number; readonly height?: number } | undefined
>

/** Notice kinds the channel surfaces after paste conversion. */
export interface PasteNotice {
  readonly kind: 'image-attached' | 'paste-collapsed' | 'no-image' | 'image-error'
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
  const kind = payload.kind === 'image' ? 'image' : 'paste'
  const bytes = payload.kind === 'image' ? Math.ceil(payload.data.length * 3 / 4) : payload.text.length
  const meta = payload.kind === 'image'
    ? imagePasteMeta(payload.width, payload.height, bytes)
    : payload.kind === 'text' && payload.text.split('\n').length > 1
      ? pasteLinesMeta(payload.text)
      : `${payload.text.length} chars`
  // `+N lines` vs ` · N lines`: the display suffix is one column wider
  // (`·` plus its surrounding spaces against `+` and one space), so the
  // line count is zero-padded until the stock suffix catches up. Trailing
  // display padding would sit inside the marker before `]`, which reads as
  // a typo — leading zeros are the honest width filler.
  if (payload.kind === 'text' && payload.text.split('\n').length > 1) {
    const lines = `${payload.text.split('\n').length}`
    const display = `[paste #${id} · ${lines} lines]`
    const padded = lines.padStart(lines.length + 1, '0')
    return { buffer: `[paste #${id} +${padded} lines]`, display }
  }
  const display = `[${kind} #${id} · ${meta}]`
  const plain = `${bytes}`
  // Display suffix ` · meta` spans meta + 3 columns (the leading space is
  // shared); stock ` N chars` spans digits + 7. Padding digits with leading
  // zeros makes both the same width; if the plain digits already exceed
  // the meta budget, the display pads with trailing spaces instead.
  const digits = Math.max(plain.length, meta.length - 4)
  const buffer = `[paste #${id} ${plain.padStart(digits, '0')} chars]`
  if (buffer.length === display.length) return { buffer, display }
  if (buffer.length < display.length) {
    return { buffer: `[paste #${id} ${plain.padStart(digits + (display.length - buffer.length), '0')} chars]`, display }
  }
  // Buffer came out wider: pad the display inside the brackets, before the
  // closing bracket, so the visible shape stays `[kind #N · meta]`.
  const gap = buffer.length - display.length
  return { buffer, display: `${display.slice(0, -1)}${' '.repeat(gap)}]` }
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
  /**
   * Clipboard image probe for the paste-image key and empty-image pastes;
   * the channel wires the real clipboard reader, tests wire a stub.
   * `undefined` disables probing: the key inserts nothing.
   */
  clipboardImageProbe: ClipboardImageProbe | undefined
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
  private submissionPayloads: [number, PastePayload][] | undefined

  constructor(tui: TUI, theme: EditorTheme, options: HintEditorOptions = {}) {
    super(tui, theme, options)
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
      this.submissionPayloads = this.pasteStore.snapshotPayloads()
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
   * @param text - pasted text after bracketed-paste framing is stripped.
   */
  pasteText(rawText: string): void {
    // Pasted bytes are data, never keyboard input: the stock paste path strips
    // control characters before inserting, and this replacement must keep that
    // invariant. Otherwise a short paste containing CSI/OSC would be written
    // back to the terminal on the next render — including OSC 52 clipboard
    // writes — without the user submitting anything. Newlines survive because
    // they are text structure; every other C0/C1 control byte is dropped.
    const text = [...rawText].filter(char => char === '\n' || char.charCodeAt(0) >= 32).join('')
    const imagePath = pastedImagePath(text)
    if (imagePath !== undefined) {
      const loaded = readPastedImageFile(imagePath, this.workspaceCwd)
      if (loaded.kind === 'image') {
        const id = this.attachPayload(loaded)
        this.onPasteNotice?.({ kind: 'image-attached', detail: `#${id}` })
        return
      }
      if (loaded.kind === 'error' && loaded.reason !== 'missing') {
        this.onPasteNotice?.({ kind: 'image-error', detail: loaded.reason })
      }
      // A missing path still lands as text: the user sees what they pasted
      // and can correct it, which beats silently swallowing the paste.
    }
    if (shouldCollapsePaste(text, this.pasteThresholds)) {
      const id = this.attachPayload({ kind: 'text', text })
      this.onPasteNotice?.({ kind: 'paste-collapsed', detail: `#${id}` })
      return
    }
    super.insertTextAtCursor(text)
  }

  /**
   * Attach image bytes from the clipboard probe, reporting the outcome
   * through {@link onPasteNotice}. Input arriving while the probe runs is
   * held and replayed in order, so an Enter pressed right after the paste
   * key submits with the image attached.
   * @returns whether the probe found an image.
   */
  async pasteClipboardImage(): Promise<boolean> {
    if (this.clipboardImageProbe === undefined) return false
    this.pendingProbes += 1
    try {
      const image = await this.clipboardImageProbe()
      if (image === undefined) {
        this.onPasteNotice?.({ kind: 'no-image', detail: '' })
        return false
      }
      const id = this.attachPayload({
        kind: 'image',
        data: Buffer.from(image.data).toString('base64'),
        mediaType: image.mimeType,
        ...(image.width === undefined ? {} : { width: image.width }),
        ...(image.height === undefined ? {} : { height: image.height }),
      })
      this.onPasteNotice?.({ kind: 'image-attached', detail: `#${id}` })
      return true
    } finally {
      this.pendingProbes -= 1
      if (this.pendingProbes === 0 && this.heldInput.length > 0) {
        const held = this.heldInput.splice(0)
        for (const data of held) this.handleInput(data)
      }
    }
  }

  override handleInput(data: string): void {
    // Keys typed while a clipboard image probe is in flight wait for it, so
    // an Enter pressed right after Ctrl+V submits with the image attached.
    if (this.pendingProbes > 0 && !data.includes('\u001B[200~')) {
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
    if (data === '\x16') {
      // Ctrl+V: paste the clipboard image when one is present. Text travels
      // through the terminal's own paste (bracketed) instead, so the key is
      // a pure image probe.
      void this.pasteClipboardImage()
      return
    }
    // The submit key is tracked before the fact: the stock submit clears
    // text, mirrors and counter inside this call, so afterwards nothing
    // distinguishes a handoff from a deletion — except this flag.
    if (data === '\r') this.submittedAt = data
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
        if (before !== '') this.replayKey(before)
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
      const end = rest.indexOf('\u001B[201~')
      if (end < 0) {
        this.pasteCapture += rest
        return
      }
      this.pasteCapture += rest.slice(0, end)
      const pasted = this.pasteCapture
      this.pasteCapture = undefined
      rest = rest.slice(end + '\u001B[201~'.length)
      const normalized = pasted.replace(/\r\n?/gu, '\n')
      if (normalized !== '') this.pasteText(normalized)
      else void this.pasteClipboardImage()
      if (rest === '') return
    }
    if (rest !== '') this.replayKey(rest)
  }

  /** Forward non-paste input to the vim-aware layer below this class. */
  private replayKey(data: string): void {
    super.handleInput(data)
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
  displayRewrite(text: string): string {
    return text.replace(
      /\[paste #(\d+)(( \+\d+ lines)|( \d+ chars))?\]/gu,
      (whole, idText: string, suffix: string | undefined) => {
        const frozen = this.displayForms.get(Number(idText))
        if (frozen !== undefined) return frozen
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
    const rendered = super.render(width)
    if (this.pasteStore.ids.length === 0) return rendered
    // Rewrite each stock-form marker with its display label: kind and
    // metadata come from the payload store, so the user reads
    // `[image #2 · 1920×1080]` while the editing grammar stays stock.
    return rendered.map(line => this.displayRewrite(line))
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

  /** Restore the parked submission payloads when a failed handoff restores its draft. */
  restoreSubmissionAttachments(): void {
    if (this.submissionPayloads === undefined) return
    const entries = this.submissionPayloads
    this.submissionPayloads = undefined
    for (const [id, payload] of entries) {
      if (this.pasteStore.get(id) === undefined) this.pasteStore.restorePayloads([[id, payload]])
    }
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

  /**
   * Settle a handed-off submission without erasing a draft the user started
   * while images or references were being prepared. When the editor is empty —
   * the common path, since the stock submit already cleared it — this is the
   * ordinary reset. When new text arrived meanwhile, only the submitted ids are
   * retired: the fresh draft keeps its markers, payloads and numbering.
   * @param submittedIds - attachment ids the handed-off message referenced.
   */
  settleSubmissionAttachments(submittedIds: readonly number[]): void {
    if (this.getText() === '') {
      this.resetAttachments()
      return
    }
    const submitted = new Set(submittedIds)
    this.submissionPayloads = undefined
    const referenced = new Set(this.referencedPasteIds())
    const stock = this.stock()
    for (const id of submitted) {
      if (referenced.has(id)) continue
      this.pasteStore.remove(id)
      stock.pastes.delete(id)
    }
    this.reconcilePasteIds()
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
