/** Serialize only host-admitted, immutable DSH attachments. Prompt text is never a file reference. */
import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import {
  fileHandleText, offloadedImageText, resolveImageAttachmentAccess, textOnlyImageText,
  type FileBlock, type ImageBlock, type LlmRuntime,
} from '@deepseek-ai/dsh-llm'
import type { ResolvedConfig } from './config.js'
import { ocrDocument, recognize, responsesOcrTarget, type OcrTarget } from './ocr.js'
import { getService } from './services.js'
import { isRecord } from './typesafe.js'

const MiB = 1024 * 1024
const FILE_LIFETIME = 24 * 60 * 60
const DOCUMENTS = ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff']
const CONVERTED = ['.xls', '.xlsx', '.epub', '.mobi']

type Block = ImageBlock | FileBlock
type Purpose = 'user_data' | ResolvedConfig['responsesFilePurpose']
interface Options {
  baseURL: string
  headers: Record<string, string>
  vision: boolean
  documents: boolean
  signal?: AbortSignal
}
interface MediaResult {
  value: string
  expiresAt: number
}
interface Pending {
  promise: Promise<MediaResult>
  readers: number
  reading?: AbortController
}

function scope(endpoint: string, headers: Record<string, string>): string {
  // Header names are case-insensitive. Never retain credentials in replay keys.
  const normalized = new Headers(headers)
  normalized.delete('content-type')
  normalized.delete('content-length')
  return createHash('sha256').update(JSON.stringify([endpoint, ...normalized])).digest('hex')
}

async function readBlob(store: AttachmentStore, block: Block, signal?: AbortSignal): Promise<Blob> {
  if (block.type === 'image') {
    const { data } = await store.readImage(block.attachment, signal)
    return new Blob([data], { type: block.attachment.mediaType })
  }
  // The provider verifies the digest at EOF. Do not forward chunks to a remote
  // service before verification, or interpret a display name as a local path.
  const parts: Blob[] = []
  for await (const chunk of store.readFileStream(block.attachment, signal)) parts.push(new Blob([chunk]))
  return new Blob(parts)
}

async function upload(baseURL: string, auth: Record<string, string>, name: string, blob: Blob, purpose: Purpose): Promise<MediaResult> {
  const body = new FormData()
  body.set('purpose', purpose)
  body.set('expires_after[anchor]', 'created_at')
  body.set('expires_after[seconds]', String(FILE_LIFETIME))
  body.set('file', blob, name)
  const headers = new Headers(auth)
  headers.delete('content-type')
  headers.delete('content-length')
  const expiresAt = Date.now() + FILE_LIFETIME * 1000
  const response = await fetch(`${baseURL}/files`, {
    method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(purpose === 'user_data' ? 600_000 : 240_000),
  })
  const status = `Files API HTTP ${response.status}`
  let data: unknown
  try {
    data = await response.json()
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new Error(`${status}: invalid JSON response`)
  }
  if (!isRecord(data) || !response.ok || data.error != null || typeof data.id !== 'string' || !data.id.trim()) {
    const message = isRecord(data) && isRecord(data.error) && data.error.message
    throw new Error(`${status}: ${typeof message === 'string' ? message : 'upload failed or missing file id'}`)
  }
  return { value: data.id, expiresAt: typeof data.expires_at === 'number' ? data.expires_at * 1000 : expiresAt }
}

function text(value: string) {
  return { type: 'input_text', text: value }
}

/** One cache per mounted adapter; request limits count occurrences, not unique uploads. */
export class ResponsesMedia {
  private readonly pending = new Map<string, Pending>()
  private readonly replay = new Map<string, MediaResult>()
  private replayBytes = 0

  constructor(private readonly ctx: Context, private readonly config: ResolvedConfig) {}

  forRequest(options: Options): (block: Block, role: string) => Promise<Record<string, unknown>> {
    const { signal, vision, documents, headers } = options
    const { responsesMedia: mode, responsesFilePurpose, ocrProvider } = this.config
    const baseURL = options.baseURL.replace(/\/+$/u, '')
    let identity: string | undefined
    let target: Promise<OcrTarget> | undefined
    let images = 0, imageBytes = 0, longestEdge = 0, files = 0, textBytes = 0
    return async (block, role) => {
      signal?.throwIfAborted()
      const store = getService<AttachmentStore>(this.ctx, 'attachments')
      const ref = block.attachment
      const image = block.type === 'image'
      const native = mode === 'auto' && (image ? vision : documents)
      let name: string
      let purpose: Purpose = 'user_data'
      let plain = false
      if (image) {
        const attachment = block.attachment
        if (block.offloaded) {
          const fs = getService<{ processPathFromHostPath(path: string): string | undefined }>(this.ctx, 'fs')
          const access = store && fs && resolveImageAttachmentAccess(store, path => fs.processPathFromHostPath(path), attachment)
          return text(offloadedImageText(attachment, access))
        }
        if (mode === 'off' || (!native && ocrProvider === 'off')) return text(textOnlyImageText(attachment))
        if (!['user', 'system', 'developer', 'tool'].includes(role)) throw new Error(`Responses does not accept images in ${role} messages`)
        name = attachment.name || `image.${attachment.mediaType.slice('image/'.length)}`
        if (native) {
          imageBytes += ref.bytes
          longestEdge = Math.max(longestEdge, attachment.width, attachment.height)
          if (++images > 600 || imageBytes > 200 * MiB) throw new Error('Responses image limit: 600 images, 200 MiB total')
          const limit = images >= 15 ? 4096 : 8192
          if (longestEdge > limit) throw new Error(`Responses image dimensions exceed ${limit}px`)
          if (ref.bytes > 64 * MiB) throw new Error('Responses image exceeds 64 MiB')
        }
      } else {
        const attachment = block.attachment
        const handle = () => text(getService<LlmRuntime>(this.ctx, 'llm')?.fileRequestText?.(attachment) ?? fileHandleText(attachment, undefined))
        if (mode === 'off' || (!native && ocrProvider === 'off')) return handle()
        if (role !== 'user') throw new Error('Responses files must be in a user message')
        name = attachment.name
        const ext = extname(name).toLowerCase()
        if (DOCUMENTS.includes(ext)) purpose = responsesFilePurpose
        else if (CONVERTED.includes(ext)) {
          if (!native) return handle()
        } else {
          plain = true
          textBytes += ref.bytes
          if (textBytes > 8 * MiB) throw new Error('Responses document text exceeds 8 MiB')
          if (!native) {
            if (!store) throw new Error('DSH attachment storage is unavailable')
            const bytes = await (await readBlob(store, block, signal)).bytes()
            if (bytes.includes(0) || !isUtf8(bytes)) return handle()
            return text(new TextDecoder().decode(bytes))
          }
        }
        if (native && ++files > 20) throw new Error('Responses accepts at most 20 documents per request')
        if (purpose === 'user_data' && ref.bytes > 32 * MiB) throw new Error('Responses user data exceeds 32 MiB')
      }
      if (!store) throw new Error('DSH attachment storage is unavailable')
      if (ref.bytes < 1 || ref.bytes > 100 * MiB) throw new Error('Responses requires non-empty attachments up to 100 MiB')
      if (Buffer.byteLength(name) > 512) throw new Error('Responses filename exceeds 512 bytes')
      identity ??= scope(baseURL, headers)
      const ocr = native ? undefined : await (target ??= responsesOcrTarget(this.ctx, this.config, baseURL, headers))
      if (ocr) purpose = responsesFilePurpose
      const destination = ocr ? `${ocr.provider}:${scope(ocr.endpoint, ocr.headers)}` : 'files'
      const key = `${identity}:${destination}:${purpose}:${ref.attachmentId}`
      const result = await this.reuse(key, signal, async job => {
        const reading = job.reading!.signal
        const blob = await readBlob(store, block, reading)
        if (plain) {
          const bytes = await blob.bytes()
          if (bytes.includes(0) || !isUtf8(bytes)) throw new Error('Responses requires a supported document or UTF-8 text file')
        }
        const document = ocr || purpose !== 'user_data' ? await ocrDocument(name, blob) : undefined
        reading.throwIfAborted()
        // Uploads and OCR may be billed even if the caller disconnects. Once
        // started, finish under a service deadline so replay reuses the result.
        job.reading = undefined
        if (ocr && document) {
          const value = await recognize(ocr, document, responsesFilePurpose, AbortSignal.timeout(180_000))
          return { value, expiresAt: Date.now() + FILE_LIFETIME * 1000 }
        }
        return upload(baseURL, headers, name, blob, purpose)
      })
      return ocr ? text(result.value) : { type: image ? 'input_image' : 'input_file', file_id: result.value }
    }
  }

  private async reuse(key: string, signal: AbortSignal | undefined, start: (job: Pending) => Promise<MediaResult>): Promise<MediaResult> {
    signal?.throwIfAborted()
    const cached = this.replay.get(key)
    if (cached) {
      if (cached.expiresAt > Date.now()) return cached
      this.forget(key, cached)
    }
    let job = this.pending.get(key)
    if (!job) {
      const created: Pending = {
        reading: new AbortController(), readers: 0,
        promise: Promise.resolve().then(() => start(created)).then(result => {
          // Bound retained OCR text independently of the number of small file IDs.
          this.replay.set(key, result)
          this.replayBytes += result.value.length * 2
          while (this.replayBytes > 64 * MiB || this.replay.size > 10_000) {
            const [oldKey, old] = this.replay.entries().next().value!
            this.forget(oldKey, old)
          }
          return result
        }).finally(() => {
          if (this.pending.get(key) === created) this.pending.delete(key)
        }),
      }
      job = created
      this.pending.set(key, job)
    }
    job.readers++
    let abort: (() => void) | undefined
    try {
      if (!signal) return await job.promise
      const { promise, resolve, reject } = Promise.withResolvers<MediaResult>()
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      job.promise.then(resolve, reject)
      return await promise
    } finally {
      if (abort) signal!.removeEventListener('abort', abort)
      if (--job.readers === 0 && job.reading) {
        this.pending.delete(key)
        job.reading.abort()
      }
    }
  }

  private forget(key: string, result: MediaResult): void {
    this.replay.delete(key)
    this.replayBytes -= result.value.length * 2
  }
}
