/**
 * Clipboard attachment model for the interactive editor: pasted images and
 * oversized or multi-line text collapse to compact numbered placeholders in
 * the input buffer while the original payload is kept apart, intact, for the
 * agent. One numbering sequence covers every kind within a message, in
 * insertion order: `[paste #1 · 128 lines]` then `[image #2 · 1920×1080]`.
 *
 * Visual collapse never collapses information: the payload behind every
 * marker ships with the message verbatim — text as model-visible text,
 * images as durable image content blocks.
 * @module dsh-pi/terminal/chat/paste-attachments
 */

import { spawn } from 'node:child_process'
import { getImageDimensions } from '@earendil-works/pi-tui'

/** One attachment payload behind an editor marker. */
export type PastePayload =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'image'; readonly data: string; readonly mediaType: string; readonly width?: number; readonly height?: number }

/**
 * When a pasted text collapses into an attachment. Single-line pastes at or
 * below `chars` insert inline; multi-line pastes collapse once they exceed
 * `lines` lines, and any paste longer than `chars` collapses regardless of
 * shape. Both thresholds are inclusive bounds: conversion starts past them.
 */
export interface PasteThresholds {
  /** Maximum single-line length that still inserts inline (default 1000). */
  readonly chars: number
  /** Maximum line count that still inserts inline (default 10). */
  readonly lines: number
}

/** Default conversion thresholds, matching the historical pi-tui editor behavior. */
export const DEFAULT_PASTE_THRESHOLDS: PasteThresholds = { chars: 1000, lines: 10 }

/** Whether pasted text collapses into an attachment instead of inserting inline. */
export function shouldCollapsePaste(text: string, thresholds: PasteThresholds = DEFAULT_PASTE_THRESHOLDS): boolean {
  if (text.length > thresholds.chars) return true
  return text.split('\n').length > thresholds.lines
}

/** Line-count metadata for a collapsed text paste: `128 lines`, or `1 line`. */
export function pasteLinesMeta(text: string): string {
  const lines = text.split('\n').length
  return `${lines} ${lines === 1 ? 'line' : 'lines'}`
}

/** Dimensions metadata for an image attachment, or a byte count when unknown. */
export function imagePasteMeta(width: number | undefined, height: number | undefined, bytes: number): string {
  if (width !== undefined && height !== undefined) return `${width}×${height}`
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** Ordered attachment state for the message being edited. Ids are stable: removal never renumbers. */
export class PasteAttachmentStore {
  private readonly payloads = new Map<number, PastePayload>()
  private counter = 0

  /** Next id a newly added attachment would take, for tests and probes. */
  get nextId(): number {
    return this.counter + 1
  }

  /** Live payload ids in insertion order. */
  get ids(): number[] {
    return [...this.payloads.keys()]
  }

  /** Register one payload and return its permanent id. */
  add(payload: PastePayload): number {
    this.counter += 1
    this.payloads.set(this.counter, payload)
    return this.counter
  }

  /** Payload behind one id, or `undefined` once removed or never added. */
  get(id: number): PastePayload | undefined {
    return this.payloads.get(id)
  }

  /** Remove one attachment; its id is never reused within this message. */
  remove(id: number): void {
    this.payloads.delete(id)
  }

  /** Drop every payload without resetting the counter — undo restores need the old ids. */
  clear(): void {
    this.payloads.clear()
  }

  /** Drop every payload and restart numbering for a new message. */
  reset(): void {
    this.payloads.clear()
    this.counter = 0
  }

  /** Snapshot live payloads for undo pairing. */
  snapshotPayloads(): [number, PastePayload][] {
    return [...this.payloads.entries()]
  }

  /** Restore one payload snapshot, replacing the live set. */
  restorePayloads(entries: readonly [number, PastePayload][]): void {
    this.payloads.clear()
    for (const [id, payload] of entries) this.payloads.set(id, payload)
  }
}

/** One attachment reference resolved from a submitted message. */
export interface ExpandedPastePart {
  /** Attachment id the marker named; stable within its message. */
  readonly id: number
  readonly payload: PastePayload
}

/**
 * Expand the markers surviving in submitted text against the payload store.
 * Markers are replaced by machine-readable reference lines, and each
 * referenced payload is returned once, in first-appearance order, so the
 * channel can attach the full content beside the user text. References whose
 * payload is gone — the attachment was removed while editing, or the marker
 * was mangled — degrade to a visible `missing` note instead of vanishing.
 * @param text - display-form buffer text at submission (payload suffixes stripped).
 * @param store - attachment payloads for this message.
 */
export function expandPasteSubmission(
  text: string,
  store: PasteAttachmentStore,
): { text: string; parts: ExpandedPastePart[] } {
  const parts: ExpandedPastePart[] = []
  const seen = new Set<number>()
  // Display markers may carry padding spaces before `]` — the editor pads
  // narrow metadata to the buffer form's width — so the tail match strips
  // trailing whitespace rather than requiring `]` directly after the meta.
  const expanded = text.replace(
    /\[(paste|image) #(\d+) · [^\]\n]*?\s*\]/gu,
    (whole, kind: string, visibleId: string) => {
      const id = Number(visibleId)
      const payload = store.get(id)
      if (payload === undefined) {
        return `[${kind} #${visibleId} — attachment missing]`
      }
      if (!seen.has(id)) {
        seen.add(id)
        parts.push({ id, payload })
      }
      return `[${kind} #${visibleId} — attachment ${id}]`
    },
  )
  return { text: expanded, parts }
}

/**
 * Render the model-visible context block carrying every referenced
 * attachment's resolution. Text attachments embed verbatim; image
 * attachments are named so the model knows which image input `#N` refers
 * to — the bytes themselves travel as image content blocks, never here.
 */
export function pasteAttachmentContext(parts: readonly ExpandedPastePart[]): string {
  const sections: string[] = []
  for (const part of parts) {
    if (part.payload.kind === 'text') {
      sections.push(`<attachment id="${part.id}" type="paste">\n${part.payload.text}\n</attachment>`)
    } else {
      const bytes = Math.ceil(part.payload.data.length * 3 / 4)
      const meta = imagePasteMeta(part.payload.width, part.payload.height, bytes)
      sections.push(`<attachment id="${part.id}" type="image" media="${part.payload.mediaType}" size="${meta}">Image attachment #${part.id} (${meta}); its pixels accompany this message as a vision input in message order.</attachment>`)
    }
  }
  return sections.join('\n\n')
}

/** Raster clipboard formats the host image pipeline accepts. */
export const CLIPBOARD_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

/** Image bytes read from the system clipboard. */
export interface ClipboardImage {
  readonly data: Uint8Array
  readonly mimeType: string
  readonly width?: number
  readonly height?: number
}

/** Whether the readable clipboard belongs to this terminal rather than a remote host. */
export function clipboardIsLocal(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return (env.SSH_CONNECTION ?? '') === '' && (env.SSH_TTY ?? '') === '' && (env.SSH_CLIENT ?? '') === ''
}

/**
 * Run one clipboard helper and capture its stdout without blocking the event
 * loop. Resolves `undefined` when the helper is missing, crashes, or the
 * clipboard holds nothing it can serve — every failure reads as "nothing
 * there", matching the clipboard write side's best-effort contract.
 */
async function readClipboardCommand(
  command: string,
  args: readonly string[],
  timeoutMs = 2000,
): Promise<Uint8Array | undefined> {
  const { promise, resolve } = Promise.withResolvers<Uint8Array | undefined>()
  let child
  try {
    child = spawn(command, [...args], { stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    resolve(undefined)
    return promise
  }
  const chunks: Buffer[] = []
  let settled = false
  const finish = (value: Uint8Array | undefined): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    resolve(value)
  }
  const timer = setTimeout(() => {
    child.kill()
    finish(undefined)
  }, timeoutMs)
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
  child.on('error', () => finish(undefined))
  child.on('close', (code) => {
    if (code !== 0) return finish(undefined)
    finish(chunks.length === 0 ? undefined : Buffer.concat(chunks))
  })
  return promise
}

/**
 * Read image bytes from the system clipboard, or `undefined` when none is
 * present or reachable. Wayland negotiates a raster MIME through `wl-paste`;
 * X11 reads `xclip` TARGETS; macOS reads through `pngpaste` when installed.
 * Over SSH the clipboard is the remote host's and reads are refused: the
 * terminal's own paste shortcut is the only honest path there.
 * @param env - environment probed for display and session facts.
 */
export async function readClipboardImage(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ClipboardImage | undefined> {
  if (!clipboardIsLocal(env)) return undefined
  if ((env.TERMUX_VERSION ?? '') !== '') return undefined
  if (process.platform === 'darwin') {
    const png = await readClipboardCommand('pngpaste', ['-'])
    if (png !== undefined && png.length > 0) return withDimensions(png, 'image/png')
    return undefined
  }
  if (process.platform !== 'linux') return undefined
  if ((env.WAYLAND_DISPLAY ?? '') !== '') {
    const listing = await readClipboardCommand('wl-paste', ['--list-types'])
    if (listing !== undefined) {
      const offered = new Set(new TextDecoder().decode(listing).split(/\r?\n/u).map(line => line.trim()))
      for (const mimeType of CLIPBOARD_IMAGE_TYPES) {
        if (!offered.has(mimeType)) continue
        const data = await readClipboardCommand('wl-paste', ['--type', mimeType])
        if (data !== undefined && data.length > 0) return withDimensions(data, mimeType)
      }
    }
  }
  if ((env.DISPLAY ?? '') !== '') {
    const targets = await readClipboardCommand('xclip', ['-selection', 'clipboard', '-t', 'TARGETS', '-o'])
    if (targets !== undefined) {
      const offered = new Set(new TextDecoder().decode(targets).split(/\r?\n/u).map(line => line.trim()))
      for (const mimeType of CLIPBOARD_IMAGE_TYPES) {
        if (!offered.has(mimeType)) continue
        const data = await readClipboardCommand('xclip', ['-selection', 'clipboard', '-t', mimeType, '-o'])
        if (data !== undefined && data.length > 0) return withDimensions(data, mimeType)
      }
    }
  }
  return undefined
}

/** Attach intrinsic dimensions to one clipboard raster payload. */
function withDimensions(data: Uint8Array, mimeType: string): ClipboardImage {
  const dims = getImageDimensions(Buffer.from(data).toString('base64'), mimeType)
  return {
    data,
    mimeType,
    // pi-tui names the intrinsic raster size in pixels: widthPx/heightPx.
    ...(dims === null ? {} : { width: dims.widthPx, height: dims.heightPx }),
  }
}

/** Image file extensions a pasted path can attach through. */
const IMAGE_PATH_PATTERN = /\.(?:png|jpe?g|webp|gif)$/iu

/**
 * Whether pasted text is exactly one explicit local image path: absolute
 * (`/`, `~`, or a Windows drive), no newline, and a raster extension.
 * Dragged or copied image files paste this way in most terminals.
 */
export function pastedImagePath(text: string): string | undefined {
  const trimmed = text.trim()
  if (trimmed === '' || /[\r\n]/u.test(trimmed)) return undefined
  if (!/^(?:[~/]|[A-Za-z]:[\\/])/u.test(trimmed)) return undefined
  if (!IMAGE_PATH_PATTERN.test(trimmed)) return undefined
  return trimmed
}
