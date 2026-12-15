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
  | { readonly kind: 'code'; readonly text: string; readonly name: string }
  | { readonly kind: 'file'; readonly data: string; readonly name: string }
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

/** Keep short snippets editable, including multi-line code. */
export const DEFAULT_PASTE_THRESHOLDS: PasteThresholds = { chars: 1000, lines: 10 }

/** Count terminal CR, LF and CRLF without allocating a string for every line. */
export function pasteLineCount(text: string, stopAfter = Infinity): number {
  let count = 1
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\r' && text[i + 1] === '\n') i++
    if ((text[i] === '\n' || text[i] === '\r') && ++count > stopAfter) break
  }
  return count
}

/** Whether pasted text collapses into an attachment instead of inserting inline. */
export function shouldCollapsePaste(text: string, thresholds: PasteThresholds = DEFAULT_PASTE_THRESHOLDS): boolean {
  if (text.length > thresholds.chars) return true
  return pasteLineCount(text, thresholds.lines) > thresholds.lines
}

/** Line-count metadata for a collapsed text paste: `128 lines`, or `1 line`. */
export function pasteLinesMeta(text: string): string {
  const lines = pasteLineCount(text)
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
  restorePayloads(entries: readonly [number, PastePayload][], nextId = this.nextId): void {
    this.counter = nextId - 1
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
 * Keep display metadata in the durable prompt. Each referenced payload
 * is returned once, in insertion order, so the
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
  const expanded = text.replace(
    /\[(paste|image|file|code) #(\d+) · [^\]\r\n]*\]/gu,
    (whole, kind: string, visibleId: string) => {
      const id = Number(visibleId)
      const payload = store.get(id)
      if (!payload || kind !== (payload.kind === 'text' ? 'paste' : payload.kind)) {
        return `[${kind} #${visibleId} — attachment missing]`
      }
      if (!seen.has(id)) {
        seen.add(id)
        parts.push({ id, payload })
      }
      return whole
    },
  )
  return { text: expanded, parts: parts.sort((a, b) => a.id - b.id) }
}

/**
 * Render the model-visible context block carrying every referenced
 * attachment's resolution. Text attachments embed verbatim; image
 * attachments are named so the model knows which image input `#N` refers
 * to — the bytes themselves travel as image content blocks, never here.
 */
export function pasteAttachmentContext(parts: readonly ExpandedPastePart[]): string {
  const sections: string[] = []
  let imageIndex = 0
  let fileIndex = 0
  for (const part of parts) {
    if (part.payload.kind === 'text') {
      sections.push(`<attachment id="${part.id}" type="paste" size="${pasteLinesMeta(part.payload.text)}">\n${part.payload.text}\n</attachment>`)
    } else if (part.payload.kind === 'file' || part.payload.kind === 'code') {
      const { kind, name } = part.payload
      const safeName = name.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      const body = part.payload.kind === 'code' ? part.payload.text : `File #${part.id} is saved file ${++fileIndex} in this message.`
      sections.push(`<attachment id="${part.id}" type="${kind}" name="${safeName}">\n${body}\n</attachment>`)
    } else {
      const bytes = Buffer.byteLength(part.payload.data, 'base64')
      const meta = imagePasteMeta(part.payload.width, part.payload.height, bytes)
      sections.push(`<attachment id="${part.id}" type="image" media="${part.payload.mediaType}" size="${meta}">Image #${part.id} is vision input ${++imageIndex} in this message.</attachment>`)
    }
  }
  return sections.join('\n\n')
}

/** Raster clipboard formats the host image pipeline accepts. */
export const CLIPBOARD_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

/** Maximum input size for one transferred raster. */
export const MAX_PASTED_IMAGE_BYTES = 8 * 1024 * 1024

/** Strict decoding keeps corrupt transfers out of the attachment store. */
export function decodeBase64(encoded: string, limit: number): Buffer | undefined {
  if (!encoded || encoded.length % 4 !== 0 || Buffer.byteLength(encoded, 'base64') > limit) return undefined
  const bytes = Buffer.from(encoded, 'base64')
  return bytes.toString('base64') === encoded ? bytes : undefined
}

/** Validate raster metadata before inserting a marker. The host fully decodes on save. */
export function rasterPayload(data: string, mediaType: string): Extract<PastePayload, { kind: 'image' }> | undefined {
  const dims = getImageDimensions(data, mediaType)
  if (!dims?.widthPx || !dims.heightPx) return undefined
  return { kind: 'image', data, mediaType, width: dims.widthPx, height: dims.heightPx }
}

/** Decode one complete client transfer. A filename is display metadata only. */
export function decodeAttachmentUri(uri: string): PastePayload | undefined {
  const comma = uri.indexOf(',')
  if (comma < 0) return undefined
  const header = uri.slice(0, comma)
  // Terminals and tmux can wrap a long pasted line, inserting CR/LF between
  // base64 groups. Whitespace is never part of the payload.
  const data = uri.slice(comma + 1).replace(/\s+/gu, '')
  const bytes = decodeBase64(data, MAX_PASTED_IMAGE_BYTES)
  if (!bytes) return undefined
  const image = /^data:(image\/[a-z]+);base64$/iu.exec(header)
  if (image) return rasterPayload(data, image[1]!.toLowerCase())
  const file = /^data:application\/x-dsh-(file|code);name=([^;]+);base64$/u.exec(header)
  if (!file) return undefined
  try {
    const name = decodeURIComponent(file[2]!)
    if (!name || /[\\/\x00-\x1f\x7f-\x9f]/u.test(name) || name === '.' || name === '..') return undefined
    if (file[1] === 'file') return { kind: 'file', name, data }
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return { kind: 'code', name, text }
  } catch {
    return undefined
  }
}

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
  let bytes = 0
  child.stdout.on('data', (chunk: Buffer) => {
    if (settled) return
    bytes += chunk.length
    if (bytes > 64 * 1024 * 1024) {
      child.kill()
      finish(undefined)
    } else chunks.push(chunk)
  })
  child.on('error', () => finish(undefined))
  child.on('close', (code) => {
    if (settled || code !== 0) return finish(undefined)
    finish(chunks.length === 0 ? undefined : Buffer.concat(chunks, bytes))
  })
  return promise
}

/** Read plain text only on the machine that owns the terminal's clipboard. */
export async function readClipboardText(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  run: typeof readClipboardCommand = readClipboardCommand,
): Promise<string | undefined> {
  if (!clipboardIsLocal(env)) return undefined
  let bytes: Uint8Array | undefined
  if (env.TERMUX_VERSION) bytes = await run('termux-clipboard-get', [])
  else if (platform === 'darwin') bytes = await run('pbpaste', [])
  else {
    if (platform === 'win32' || env.WSL_DISTRO_NAME) {
      bytes = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Console]::Out.Write([string](Get-Clipboard -Raw))'], 5000)
    }
    if (platform === 'linux' && !bytes && env.WAYLAND_DISPLAY) {
      bytes = await run('wl-paste', ['--type', 'text', '--no-newline'])
    }
    if (platform === 'linux' && !bytes && env.DISPLAY) {
      bytes = await run('xclip', ['-selection', 'clipboard', '-o']) ?? await run('xsel', ['--clipboard', '--output'])
    }
  }
  return bytes?.length ? new TextDecoder().decode(bytes) : undefined
}

/** Parse AppleScript's `«data PNGf<hex>»` clipboard result. */
export function decodeMacClipboardHex(text: string): Uint8Array | undefined {
  const match = /«data PNGf([0-9A-Fa-f\s]+)»/u.exec(text)
  if (!match) return undefined
  const hex = match[1]!.replace(/\s+/gu, '')
  if (hex.length === 0 || hex.length % 2 !== 0) return undefined
  return Buffer.from(hex, 'hex')
}

/** Parse the base64 PNG printed by the Windows PowerShell clipboard reader. */
export function decodePowerShellImage(text: string): Uint8Array | undefined {
  const encoded = text.trim().replace(/\s+/gu, '')
  if (encoded === '' || encoded.length % 4 !== 0) return undefined
  const bytes = Buffer.from(encoded, 'base64')
  return bytes.length > 0 && bytes.toString('base64') === encoded ? bytes : undefined
}

const WINDOWS_CLIPBOARD_PNG = [
  'Add-Type -AssemblyName System.Windows.Forms,System.Drawing;',
  '$image = [System.Windows.Forms.Clipboard]::GetImage();',
  'if ($image) {',
  '$stream = New-Object System.IO.MemoryStream;',
  '$image.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png);',
  '[Console]::Out.Write([Convert]::ToBase64String($stream.ToArray()))',
  '}',
].join(' ')

/**
 * Read image bytes from the system clipboard, or `undefined` when none is
 * present or reachable. Wayland negotiates a raster MIME through `wl-paste`;
 * X11 reads `xclip` TARGETS; macOS uses `pngpaste` or the built-in
 * AppleScript PNG reader; Windows and WSL use the built-in PowerShell reader.
 * SSH sessions use the client terminal protocol instead of host commands.
 * @param env - environment probed for display and session facts.
 * @param platform - target OS (injectable for tests).
 * @param run - clipboard command runner (injectable for tests).
 */
export async function readClipboardImage(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
  run: (command: string, args: readonly string[], timeoutMs?: number) => Promise<Uint8Array | undefined> = readClipboardCommand,
): Promise<ClipboardImage | undefined> {
  if (!clipboardIsLocal(env)) return undefined
  if ((env.TERMUX_VERSION ?? '') !== '') return undefined
  if (platform === 'darwin') {
    const pngpaste = await run('pngpaste', ['-'])
    if (pngpaste !== undefined && pngpaste.length > 0) return withDimensions(pngpaste, 'image/png')
    // `pngpaste` is a Homebrew extra; every Mac ships osascript, whose
    // `«class PNGf»` read returns hex-encoded PNG bytes.
    const scripted = await run('osascript', ['-e', 'get the clipboard as «class PNGf»'], 5000)
    const png = scripted === undefined ? undefined : decodeMacClipboardHex(new TextDecoder().decode(scripted))
    if (png !== undefined && png.length > 0) return withDimensions(png, 'image/png')
    return undefined
  }
  if (platform === 'win32' || (env.WSL_DISTRO_NAME ?? '') !== '') {
    const output = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Sta', '-Command', WINDOWS_CLIPBOARD_PNG], 10000)
    const png = output === undefined ? undefined : decodePowerShellImage(new TextDecoder().decode(output))
    if (png !== undefined && png.length > 0) return withDimensions(png, 'image/png')
    if (platform === 'win32') return undefined
    // WSL without Windows interop may still have an X/Wayland clipboard.
  }
  if (platform !== 'linux') return undefined
  if ((env.WAYLAND_DISPLAY ?? '') !== '') {
    const listing = await run('wl-paste', ['--list-types'])
    if (listing !== undefined) {
      const offered = new Set(new TextDecoder().decode(listing).split(/\r?\n/u).map(line => line.trim()))
      for (const mimeType of CLIPBOARD_IMAGE_TYPES) {
        if (!offered.has(mimeType)) continue
        const data = await run('wl-paste', ['--type', mimeType])
        if (data !== undefined && data.length > 0) return withDimensions(data, mimeType)
      }
    }
  }
  if ((env.DISPLAY ?? '') !== '') {
    const targets = await run('xclip', ['-selection', 'clipboard', '-t', 'TARGETS', '-o'])
    if (targets !== undefined) {
      const offered = new Set(new TextDecoder().decode(targets).split(/\r?\n/u).map(line => line.trim()))
      for (const mimeType of CLIPBOARD_IMAGE_TYPES) {
        if (!offered.has(mimeType)) continue
        const data = await run('xclip', ['-selection', 'clipboard', '-t', mimeType, '-o'])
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
