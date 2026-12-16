/**
 * Data-URI attachment transfer decoding shared by headless admission and the
 * terminal paste attachment store.
 * @module dsh-pi/attachment-uri
 */

import { getImageDimensions } from '@earendil-works/pi-tui'

/** One attachment payload behind an editor marker or transfer URI. */
export type PastePayload =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string; readonly name: string }
  | { readonly kind: 'file'; readonly data: string; readonly name: string }
  | { readonly kind: 'image'; readonly data: string; readonly mediaType: string; readonly width?: number; readonly height?: number }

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
