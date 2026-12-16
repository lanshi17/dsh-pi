/** Serialize only host-admitted, immutable DSH attachments for Anthropic Messages. */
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
import { anthropicOcrTarget, ocrDocument, recognize, type OcrTarget } from './ocr.js'
import { getService } from './services.js'
import { isRecord } from './typesafe.js'

const MiB = 1024 * 1024
const FILE_LIFETIME = 24 * 60 * 60
const DOCUMENTS = ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff']
const CONVERTED = ['.xls', '.xlsx', '.epub', '.mobi']

type Block = ImageBlock | FileBlock
type Purpose = 'user_data' | ResolvedConfig['anthropicFilePurpose']

interface Options {
  /** Messages API root beneath which `/files` is served. */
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
  const parts: Blob[] = []
  for await (const chunk of store.readFileStream(block.attachment, signal)) parts.push(new Blob([chunk]))
  return new Blob(parts)
}

function text(value: string): Record<string, unknown> {
  return { type: 'text', text: value }
}

function expiresAtOf(data: Record<string, unknown>, fallback: number): number {
  const raw = data.expires_at
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw > 1e12 ? raw : raw * 1000
  }
  if (typeof data.created_at === 'string') {
    const created = Date.parse(data.created_at)
    if (Number.isFinite(created)) return created + FILE_LIFETIME * 1000
  }
  return fallback
}

async function upload(
  baseURL: string,
  auth: Record<string, string>,
  name: string,
  blob: Blob,
  purpose: Purpose,
): Promise<MediaResult> {
  const body = new FormData()
  body.set('purpose', purpose)
  body.set('expires_after[anchor]', 'created_at')
  body.set('expires_after[seconds]', String(FILE_LIFETIME))
  body.set('file', blob, name)
  const headers = new Headers(auth)
  headers.delete('content-type')
  headers.delete('content-length')
  headers.set('anthropic-beta', 'files-api-2025-04-14')
  const defaultExpiry = Date.now() + FILE_LIFETIME * 1000
  const response = await fetch(`${baseURL}/files`, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(purpose === 'user_data' ? 600_000 : 240_000),
  })
  const status = `Anthropic Files API HTTP ${response.status}`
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
  return { value: data.id, expiresAt: expiresAtOf(data, defaultExpiry) }
}

/** One cache per mounted adapter; request limits count occurrences, not unique uploads. */
export class AnthropicMedia {
  private readonly pending = new Map<string, Pending>()
  private readonly replay = new Map<string, MediaResult>()
  private replayBytes = 0

  constructor(private readonly ctx: Context, private readonly config: ResolvedConfig) {}

  forRequest(options: Options): (block: Block, role: string) => Promise<Record<string, unknown>> {
    const { signal, vision, documents, headers } = options
    const { anthropicMedia: mode, anthropicFilePurpose, ocrProvider } = this.config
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
      const handle = () => {
        const attachment = (block as FileBlock).attachment
        return text(getService<LlmRuntime>(this.ctx, 'llm')?.fileRequestText?.(attachment) ?? fileHandleText(attachment, undefined))
      }
      if (image) {
        if (block.offloaded) {
          const fs = getService<{ processPathFromHostPath(path: string): string | undefined }>(this.ctx, 'fs')
          const attachment = (block as ImageBlock).attachment
          const access = store && fs && resolveImageAttachmentAccess(store, path => fs.processPathFromHostPath(path), attachment)
          return text(offloadedImageText(attachment, access))
        }
        if (mode === 'off' || (!native && ocrProvider === 'off')) return text(textOnlyImageText((block as ImageBlock).attachment))
        if (role !== 'user' && role !== 'tool') throw new Error(`Anthropic Messages does not accept images in ${role} messages`)
      } else {
        if (mode === 'off' || (!native && ocrProvider === 'off')) return handle()
        if (role !== 'user') throw new Error('Anthropic Messages files must be in a user message')
      }

      let name: string
      let purpose: Purpose = 'user_data'
      let plain = false
      if (image) {
        const attachment = (block as ImageBlock).attachment
        name = attachment.name || `image.${attachment.mediaType.slice('image/'.length)}`
        if (native) {
          imageBytes += ref.bytes
          longestEdge = Math.max(longestEdge, attachment.width, attachment.height)
          if (++images > 600 || imageBytes > 200 * MiB) throw new Error('Anthropic image limit: 600 images, 200 MiB total')
          const limit = images >= 15 ? 4096 : 8192
          if (longestEdge > limit) throw new Error(`Anthropic image dimensions exceed ${limit}px`)
          if (ref.bytes > 64 * MiB) throw new Error('Anthropic image exceeds 64 MiB')
        }
      } else {
        name = (block as FileBlock).attachment.name
        const ext = extname(name).toLowerCase()
        if (DOCUMENTS.includes(ext)) purpose = anthropicFilePurpose
        else if (CONVERTED.includes(ext)) {
          if (!native) return handle()
        } else {
          plain = true
          textBytes += ref.bytes
          if (textBytes > 8 * MiB) throw new Error('Anthropic document text exceeds 8 MiB')
          if (!native) {
            if (!store) throw new Error('DSH attachment storage is unavailable')
            const bytes = await (await readBlob(store, block, signal)).bytes()
            if (bytes.includes(0) || !isUtf8(bytes)) return handle()
            return text(new TextDecoder().decode(bytes))
          }
        }
        if (native && ++files > 20) throw new Error('Anthropic Messages accepts at most 20 documents per request')
        if (purpose === 'user_data' && ref.bytes > 32 * MiB) throw new Error('Anthropic user data exceeds 32 MiB')
      }
      if (!store) throw new Error('DSH attachment storage is unavailable')
      if (ref.bytes < 1 || ref.bytes > 100 * MiB) throw new Error('Anthropic Messages requires non-empty attachments up to 100 MiB')
      if (Buffer.byteLength(name) > 512) throw new Error('Anthropic Messages filename exceeds 512 bytes')

      let ocr: OcrTarget | undefined
      if (!native) {
        try {
          ocr = await (target ??= anthropicOcrTarget(this.ctx, this.config, baseURL, headers))
        } catch (error) {
          if (mode === 'auto' && ocrProvider === 'auto') {
            if (image) return text('[Unsupported Image]')
            return handle()
          }
          throw error
        }
      }
      if (ocr) purpose = anthropicFilePurpose
      identity ??= scope(baseURL, headers)
      const destination = ocr ? `${ocr.provider}:${scope(ocr.endpoint, ocr.headers)}` : 'files'
      const key = `${identity}:${destination}:${purpose}:${ref.attachmentId}`
      const result = await this.reuse(key, signal, async job => {
        const reading = job.reading!.signal
        const blob = await readBlob(store, block, reading)
        if (plain) {
          const bytes = await blob.bytes()
          if (bytes.includes(0) || !isUtf8(bytes)) throw new Error('Anthropic Messages requires a supported document or UTF-8 text file')
        }
        const document = ocr || purpose !== 'user_data' ? await ocrDocument(name, blob) : undefined
        reading.throwIfAborted()
        // Uploads and OCR may be billed even if the caller disconnects. Once
        // started, finish under a service deadline so replay reuses the result.
        job.reading = undefined
        if (ocr && document) {
          const value = await recognize(ocr, document, anthropicFilePurpose, AbortSignal.timeout(180_000))
          return { value, expiresAt: Date.now() + FILE_LIFETIME * 1000 }
        }
        return upload(baseURL, headers, name, blob, purpose)
      })
      if (ocr) return text(result.value)
      if (image) return { type: 'image', source: { type: 'file', file_id: result.value } }
      return { type: 'document', source: { type: 'file', file_id: result.value } }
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
