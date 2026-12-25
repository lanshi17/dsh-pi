/**
 * Shared attachment media pipeline for provider file uploads and OCR fallback.
 *
 * Serializes only host-admitted, immutable DSH attachments. Request limits
 * count occurrences per request, not unique uploads.
 * @module dsh-pi/provider-media
 */
import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'
import {
  fileHandleText, LlmError, offloadedImageText, resolveImageAttachmentAccess, textOnlyImageText,
  type FileBlock, type ImageBlock, type LlmRuntime,
} from '@deepseek-ai/dsh-llm'
import type { ResolvedConfig } from '../shared/config/config.js'
import { ocrDocument, recognize, type OcrTarget } from './models/ocr.js'
import { classifyHttpFailure } from './stream.js'
import { getService } from '../shared/contracts/services.js'
import { isRecord } from '../shared/contracts/guards.js'

const MiB = 1024 * 1024
const FILE_LIFETIME = 24 * 60 * 60
const DOCUMENTS = ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff']
const CONVERTED = ['.xls', '.xlsx', '.epub', '.mobi']

export type MediaBlock = ImageBlock | FileBlock
type FilePurpose = ResolvedConfig['responsesFilePurpose']
type MediaMode = ResolvedConfig['responsesMedia']
type Purpose = 'user_data' | FilePurpose

export interface MediaRequestOptions {
  /** API root beneath which `/files` is served. */
  readonly baseURL: string
  readonly headers: Record<string, string>
  readonly vision: boolean
  readonly documents: boolean
  readonly signal?: AbortSignal
}

export interface MediaDialect {
  readonly label: string
  readonly shortLabel: string
  readonly filesApiLabel: string
  readonly imageRoles: readonly string[]
  readonly extraUploadHeaders?: Readonly<Record<string, string>>
  readonly textBlock: (value: string) => Record<string, unknown>
  readonly uploadedBlock: (fileId: string, image: boolean) => Record<string, unknown>
  readonly modeOf: (config: ResolvedConfig) => MediaMode
  readonly purposeOf: (config: ResolvedConfig) => FilePurpose
  readonly ocrTarget: (ctx: Context, config: ResolvedConfig, baseURL: string, headers: Record<string, string>) => Promise<OcrTarget>
}

interface MediaResult {
  readonly value: string
  readonly expiresAt: number
}

interface Pending {
  readonly promise: Promise<MediaResult>
  readers: number
  reading?: AbortController
}

interface RequestCounters {
  images: number
  imageBytes: number
  longestEdge: number
  files: number
  textBytes: number
}

interface PreparedAttachment {
  readonly name: string
  readonly purpose: Purpose
  readonly plain: boolean
  readonly handle: () => Record<string, unknown>
}

type PrepareOutcome =
  | { readonly kind: 'immediate', readonly block: Record<string, unknown> }
  | { readonly kind: 'upload', readonly attachment: PreparedAttachment }

function scope(endpoint: string, headers: Record<string, string>): string {
  // Header names are case-insensitive. Never retain credentials in replay keys.
  const normalized = new Headers(headers)
  normalized.delete('content-type')
  normalized.delete('content-length')
  return createHash('sha256').update(JSON.stringify([endpoint, ...normalized])).digest('hex')
}

async function readBlob(store: AttachmentStore, block: MediaBlock, signal?: AbortSignal): Promise<Blob> {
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

async function uploadFile(
  dialect: MediaDialect,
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
  for (const [key, value] of Object.entries(dialect.extraUploadHeaders ?? {})) headers.set(key, value)
  const defaultExpiry = Date.now() + FILE_LIFETIME * 1000
  const response = await fetch(`${baseURL}/files`, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(purpose === 'user_data' ? 600_000 : 240_000),
  })
  const status = `${dialect.filesApiLabel} HTTP ${response.status}`
  let data: unknown
  try {
    data = await response.json()
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new Error(`${status}: invalid JSON response`)
  }
  if (!isRecord(data) || !response.ok || data.error != null || typeof data.id !== 'string' || !data.id.trim()) {
    const message = isRecord(data) && isRecord(data.error) && data.error.message
    const detail = typeof message === 'string' ? message : 'upload failed or missing file id'
    if (!response.ok) {
      throw LlmError.fromFailure(classifyHttpFailure(response.status, `${status}: ${detail}`, detail, response.headers))
    }
    throw new Error(`${status}: ${detail}`)
  }
  return { value: data.id, expiresAt: expiresAtOf(data, defaultExpiry) }
}

function fileHandleBlock(ctx: Context, block: FileBlock, dialect: MediaDialect): Record<string, unknown> {
  const { attachment } = block
  return dialect.textBlock(getService<LlmRuntime>(ctx, 'llm')?.fileRequestText?.(attachment) ?? fileHandleText(attachment, undefined))
}

function prepareImage(
  ctx: Context,
  store: AttachmentStore | undefined,
  block: ImageBlock,
  role: string,
  mode: MediaMode,
  native: boolean,
  ocrProvider: ResolvedConfig['ocrProvider'],
  counters: RequestCounters,
  dialect: MediaDialect,
): PrepareOutcome {
  const { attachment } = block
  if (block.offloaded) {
    const fs = getService<{ processPathFromHostPath(path: string): string | undefined }>(ctx, 'fs')
    const access = store && fs && resolveImageAttachmentAccess(store, path => fs.processPathFromHostPath(path), attachment)
    return { kind: 'immediate', block: dialect.textBlock(offloadedImageText(attachment, access)) }
  }
  if (mode === 'off' || (!native && ocrProvider === 'off')) {
    return { kind: 'immediate', block: dialect.textBlock(textOnlyImageText(attachment)) }
  }
  if (!dialect.imageRoles.includes(role)) throw new Error(`${dialect.label} does not accept images in ${role} messages`)
  const name = attachment.name || `image.${attachment.mediaType.slice('image/'.length)}`
  if (native) {
    counters.imageBytes += attachment.bytes
    counters.longestEdge = Math.max(counters.longestEdge, attachment.width, attachment.height)
    if (++counters.images > 600 || counters.imageBytes > 200 * MiB) {
      throw new Error(`${dialect.shortLabel} image limit: 600 images, 200 MiB total`)
    }
    const limit = counters.images >= 15 ? 4096 : 8192
    if (counters.longestEdge > limit) throw new Error(`${dialect.shortLabel} image dimensions exceed ${limit}px`)
    if (attachment.bytes > 64 * MiB) throw new Error(`${dialect.shortLabel} image exceeds 64 MiB`)
  }
  return { kind: 'upload', attachment: { name, purpose: 'user_data', plain: false, handle: () => dialect.textBlock('[Unsupported Image]') } }
}

async function prepareFile(
  ctx: Context,
  store: AttachmentStore | undefined,
  block: FileBlock,
  role: string,
  mode: MediaMode,
  native: boolean,
  filePurpose: FilePurpose,
  ocrProvider: ResolvedConfig['ocrProvider'],
  counters: RequestCounters,
  dialect: MediaDialect,
  signal?: AbortSignal,
): Promise<PrepareOutcome> {
  const handle = (): Record<string, unknown> => fileHandleBlock(ctx, block, dialect)
  if (mode === 'off' || (!native && ocrProvider === 'off')) return { kind: 'immediate', block: handle() }
  if (role !== 'user') throw new Error(`${dialect.label} files must be in a user message`)
  const { attachment } = block
  const name = attachment.name
  const ext = extname(name).toLowerCase()
  let purpose: Purpose = 'user_data'
  let plain = false
  if (DOCUMENTS.includes(ext)) {
    purpose = filePurpose
  } else if (CONVERTED.includes(ext)) {
    if (!native) return { kind: 'immediate', block: handle() }
  } else {
    plain = true
    counters.textBytes += attachment.bytes
    if (counters.textBytes > 8 * MiB) throw new Error(`${dialect.shortLabel} document text exceeds 8 MiB`)
    if (!native) {
      if (!store) throw new Error('DSH attachment storage is unavailable')
      const bytes = await (await readBlob(store, block, signal)).bytes()
      if (bytes.includes(0) || !isUtf8(bytes)) return { kind: 'immediate', block: handle() }
      return { kind: 'immediate', block: dialect.textBlock(new TextDecoder().decode(bytes)) }
    }
  }
  if (native && ++counters.files > 20) throw new Error(`${dialect.label} accepts at most 20 documents per request`)
  if (purpose === 'user_data' && attachment.bytes > 32 * MiB) throw new Error(`${dialect.shortLabel} user data exceeds 32 MiB`)
  return { kind: 'upload', attachment: { name, purpose, plain, handle } }
}

function validateAttachmentBounds(bytes: number, name: string, dialect: MediaDialect): void {
  if (bytes < 1 || bytes > 100 * MiB) throw new Error(`${dialect.label} requires non-empty attachments up to 100 MiB`)
  if (Buffer.byteLength(name) > 512) throw new Error(`${dialect.label} filename exceeds 512 bytes`)
}

/** One cache per mounted adapter; request limits count occurrences, not unique uploads. */
export class ProviderMedia {
  private readonly pending = new Map<string, Pending>()
  private readonly replay = new Map<string, MediaResult>()
  private replayBytes = 0

  constructor(
    private readonly ctx: Context,
    private readonly config: ResolvedConfig,
    private readonly dialect: MediaDialect,
  ) {}

  forRequest(options: MediaRequestOptions): (block: MediaBlock, role: string) => Promise<Record<string, unknown>> {
    const { signal, vision, documents, headers } = options
    const mode = this.dialect.modeOf(this.config)
    const filePurpose = this.dialect.purposeOf(this.config)
    const { ocrProvider } = this.config
    const baseURL = options.baseURL.replace(/\/+$/u, '')
    let identity: string | undefined
    let target: Promise<OcrTarget> | undefined
    const counters: RequestCounters = { images: 0, imageBytes: 0, longestEdge: 0, files: 0, textBytes: 0 }

    return async (block, role) => {
      signal?.throwIfAborted()
      const store = getService<AttachmentStore>(this.ctx, 'attachments')
      const image = block.type === 'image'
      const native = mode === 'auto' && (image ? vision : documents)
      const outcome = image
        ? prepareImage(this.ctx, store, block, role, mode, native, ocrProvider, counters, this.dialect)
        : await prepareFile(this.ctx, store, block, role, mode, native, filePurpose, ocrProvider, counters, this.dialect, signal)
      if (outcome.kind === 'immediate') return outcome.block
      const prepared = outcome.attachment

      if (!store) throw new Error('DSH attachment storage is unavailable')
      validateAttachmentBounds(block.attachment.bytes, prepared.name, this.dialect)

      let ocr: OcrTarget | undefined
      if (!native) {
        try {
          ocr = await (target ??= this.dialect.ocrTarget(this.ctx, this.config, baseURL, headers))
        } catch (error) {
          if (mode === 'auto' && ocrProvider === 'auto') return prepared.handle()
          throw error
        }
      }
      const purpose: Purpose = ocr ? filePurpose : prepared.purpose
      identity ??= scope(baseURL, headers)
      const destination = ocr ? `${ocr.provider}:${scope(ocr.endpoint, ocr.headers)}` : 'files'
      const key = `${identity}:${destination}:${purpose}:${block.attachment.attachmentId}`
      const result = await this.reuse(key, signal, async job => {
        const reading = job.reading!.signal
        const blob = await readBlob(store, block, reading)
        if (prepared.plain) {
          const bytes = await blob.bytes()
          if (bytes.includes(0) || !isUtf8(bytes)) {
            throw new Error(`${this.dialect.label} requires a supported document or UTF-8 text file`)
          }
        }
        const document = ocr || purpose !== 'user_data' ? await ocrDocument(prepared.name, blob) : undefined
        reading.throwIfAborted()
        // Uploads and OCR may be billed even if the caller disconnects. Once
        // started, finish under a service deadline so replay reuses the result.
        job.reading = undefined
        if (ocr && document) {
          const value = await recognize(ocr, document, filePurpose, AbortSignal.timeout(180_000))
          return { value, expiresAt: Date.now() + FILE_LIFETIME * 1000 }
        }
        return uploadFile(this.dialect, baseURL, headers, prepared.name, blob, purpose)
      })
      return ocr ? this.dialect.textBlock(result.value) : this.dialect.uploadedBlock(result.value, image)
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
            const oldest = this.replay.entries().next().value
            if (!oldest) break
            this.forget(oldest[0], oldest[1])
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
      if (abort && signal) signal.removeEventListener('abort', abort)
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
