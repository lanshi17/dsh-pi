/**
 * Bounded output and artifact spill helpers for swarm workers.
 *
 * Previews are capped in bytes, decoded incrementally so multi-byte UTF-8
 * characters are never split, and charged against a shared buffer budget
 * before allocation. Full bytes may be streamed to a private temporary file
 * and atomically published only after the length and digest are known.
 *
 * @module dsh-pi/orchestration/swarm/output
 */

import { createHash, randomUUID, type Hash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { open, rename, mkdir, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'

export class OutputBudgetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OutputBudgetError'
  }
}

/** Shared byte quota across concurrent collectors. */
export class BufferBudget {
  readonly limitBytes: number
  private used = 0

  constructor(limitBytes: number) {
    if (!Number.isInteger(limitBytes) || limitBytes <= 0) {
      throw new TypeError('Buffer budget must be a positive integer')
    }
    this.limitBytes = limitBytes
  }

  get usedBytes(): number {
    return this.used
  }

  get availableBytes(): number {
    return Math.max(0, this.limitBytes - this.used)
  }

  reserve(bytes: number): boolean {
    if (!Number.isFinite(bytes) || bytes < 0) return false
    if (this.used + bytes > this.limitBytes) return false
    this.used += bytes
    return true
  }

  release(bytes: number): void {
    if (!Number.isFinite(bytes) || bytes <= 0) return
    this.used = Math.max(0, this.used - bytes)
  }
}

export interface OutputSummary {
  byteLength: number
  sha256: string
  preview: string
  previewTruncated: boolean
  complete: boolean
  error?: string
}

export interface BoundedOutputOptions {
  /** Total retained preview bytes; split between head and tail when truncated. */
  previewBytes: number
  budget?: BufferBudget
  /** Receives every raw chunk for external spill before any decoding. */
  onRawBytes?: (chunk: Uint8Array) => void
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}

function prefixBytes(value: string, limit: number): string {
  if (limit <= 0 || value === '') return ''
  if (byteLength(value) <= limit) return value
  let used = 0
  let index = 0
  for (const char of value) {
    const size = byteLength(char)
    if (used + size > limit) break
    used += size
    index += char.length
  }
  return value.slice(0, index)
}

function suffixBytes(value: string, limit: number): string {
  if (limit <= 0 || value === '') return ''
  if (byteLength(value) <= limit) return value
  let used = 0
  let start = value.length
  while (start > 0) {
    let previous = start - 1
    const code = value.charCodeAt(previous)
    if (code >= 0xDC00 && code <= 0xDFFF && previous > 0) {
      const high = value.charCodeAt(previous - 1)
      if (high >= 0xD800 && high <= 0xDBFF) previous -= 1
    }
    const char = value.slice(previous, start)
    const size = byteLength(char)
    if (used + size > limit) break
    used += size
    start = previous
  }
  return value.slice(start)
}

/**
 * Streaming collector retaining a bounded preview and digest only.
 * Construction reserves `previewBytes` from the shared budget; `finish`,
 * `fail` and `abort` release it once.
 */
export class BoundedOutput {
  private readonly previewBytes: number
  private readonly headLimit: number
  private readonly tailLimit: number
  private readonly budget?: BufferBudget
  private readonly onRawBytes?: (chunk: Uint8Array) => void
  private readonly decoder = new TextDecoder('utf-8')
  private readonly hash: Hash = createHash('sha256')
  private short = ''
  private head = ''
  private tail = ''
  private rawBytes = 0
  private truncated = false
  private ended = false
  private failed = false
  private errorText: string | undefined
  private result: OutputSummary | undefined
  private reserved = false

  constructor(options: BoundedOutputOptions) {
    if (!Number.isInteger(options.previewBytes) || options.previewBytes <= 0) {
      throw new TypeError('previewBytes must be a positive integer')
    }
    this.previewBytes = options.previewBytes
    this.headLimit = Math.ceil(options.previewBytes * 0.6)
    this.tailLimit = options.previewBytes - this.headLimit
    this.budget = options.budget
    this.onRawBytes = options.onRawBytes
    if (this.budget && !this.budget.reserve(options.previewBytes)) {
      throw new OutputBudgetError(`Output preview budget exhausted (${String(this.budget.limitBytes)} bytes)`)
    }
    this.reserved = this.budget !== undefined
  }

  get byteLength(): number {
    return this.rawBytes
  }

  get preview(): string {
    if (!this.truncated) return this.short
    return `${this.head}…${this.tail}`
  }

  get previewTruncated(): boolean {
    return this.truncated
  }

  private appendDecoded(text: string): void {
    if (text === '') return
    if (!this.truncated) {
      const nextBytes = byteLength(this.short) + byteLength(text)
      if (nextBytes <= this.previewBytes) {
        this.short += text
        return
      }
      // Switch to head/tail retention without ever keeping the full stream.
      this.head = prefixBytes(this.short, this.headLimit)
      const headUsed = byteLength(this.head)
      if (headUsed < this.headLimit) {
        this.head += prefixBytes(text, this.headLimit - headUsed)
      }
      if (byteLength(text) >= this.tailLimit) {
        this.tail = suffixBytes(text, this.tailLimit)
      } else {
        const remaining = this.tailLimit - byteLength(text)
        this.tail = suffixBytes(this.short, remaining) + text
      }
      this.short = ''
      this.truncated = true
      return
    }
    this.tail = suffixBytes(this.tail + text, this.tailLimit)
  }

  /** Feed raw bytes or already-decoded text. Throws on writes after finish. */
  write(chunk: Uint8Array | string): void {
    if (this.ended) throw new Error('Output collector already finished')
    const raw = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    try {
      this.onRawBytes?.(raw)
    } catch (error) {
      this.fail(error)
      throw error
    }
    this.rawBytes += raw.byteLength
    this.hash.update(raw)
    this.appendDecoded(typeof chunk === 'string' ? chunk : this.decoder.decode(raw, { stream: true }))
  }

  /** Flush the decoder and return the immutable summary. Idempotent. */
  finish(): OutputSummary {
    if (this.result) return this.result
    if (!this.failed) this.appendDecoded(this.decoder.decode())
    this.ended = true
    const digest = this.hash.digest('hex')
    this.releaseBudget()
    this.result = {
      byteLength: this.rawBytes,
      sha256: digest,
      preview: this.preview,
      previewTruncated: this.truncated,
      complete: !this.failed,
      ...this.errorText !== undefined ? { error: this.errorText } : {},
    }
    return this.result
  }

  /** Record a failure without discarding the bounded evidence already seen. */
  fail(error: unknown): void {
    if (this.result) return
    this.failed = true
    this.ended = true
    this.errorText = error instanceof Error ? error.message : String(error)
    this.releaseBudget()
  }

  /** Abandon collection; subsequent finish() reports incomplete. */
  abort(): void {
    this.fail(new Error('output collection aborted'))
  }

  private releaseBudget(): void {
    if (!this.reserved || !this.budget) return
    this.budget.release(this.previewBytes)
    this.reserved = false
  }
}

export interface OutputArtifact {
  artifactId: string
  byteLength: number
  sha256: string
  complete: boolean
  path: string
  createdAt: number
}

/**
 * Private spill directory. IDs are validated so caller input can never
 * traverse outside the root; full bytes become visible only after commit.
 */
export class ArtifactStore {
  readonly root: string

  constructor(root: string) {
    this.root = root
  }

  begin(artifactId: string): ArtifactWriter {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(artifactId)) {
      throw new TypeError(`Invalid artifact id: ${artifactId}`)
    }
    return new ArtifactWriter(this.root, artifactId)
  }

  async commitBytes(artifactId: string, chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>): Promise<OutputArtifact> {
    const writer = this.begin(artifactId)
    try {
      for await (const chunk of chunks) await writer.write(chunk)
      return await writer.commit()
    } catch (error) {
      await writer.abort()
      throw error
    }
  }
}

export class ArtifactWriter {
  readonly artifactId: string
  readonly tempPath: string
  readonly finalPath: string
  private readonly hash: Hash = createHash('sha256')
  private handle: FileHandle | undefined
  private bytes = 0
  private committed: OutputArtifact | undefined
  private abandoned = false

  constructor(private readonly root: string, artifactId: string) {
    this.artifactId = artifactId
    const suffix = randomUUID().replaceAll('-', '').slice(0, 8)
    this.tempPath = join(root, `.${artifactId}.${suffix}.tmp`)
    this.finalPath = join(root, `${artifactId}.out`)
  }

  private async ensureOpen(): Promise<FileHandle> {
    if (this.handle) return this.handle
    await mkdir(this.root, { recursive: true })
    this.handle = await open(this.tempPath, 'wx')
    return this.handle
  }

  async write(chunk: Uint8Array | string): Promise<void> {
    if (this.committed || this.abandoned) throw new Error('Artifact writer is closed')
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    if (bytes.byteLength === 0) return
    const handle = await this.ensureOpen()
    let offset = 0
    while (offset < bytes.byteLength) {
      const result = await handle.write(bytes, offset, bytes.byteLength - offset)
      if (result.bytesWritten <= 0) throw new Error('Artifact write made no progress')
      offset += result.bytesWritten
    }
    this.hash.update(bytes)
    this.bytes += bytes.byteLength
  }

  /** Sync, close and atomically publish the full output. */
  async commit(): Promise<OutputArtifact> {
    if (this.committed) return this.committed
    if (this.abandoned) throw new Error('Artifact writer was aborted')
    if (existsSync(this.finalPath)) {
      if (this.handle) {
        await this.handle.close()
        this.handle = undefined
      }
      throw new Error(`Artifact already exists: ${this.artifactId}`)
    }
    const handle = this.handle ?? await this.ensureOpen()
    await handle.sync()
    await handle.close()
    this.handle = undefined
    await rename(this.tempPath, this.finalPath)
    this.committed = {
      artifactId: this.artifactId,
      byteLength: this.bytes,
      sha256: this.hash.digest('hex'),
      complete: true,
      path: this.finalPath,
      createdAt: Date.now(),
    }
    return this.committed
  }

  /**
   * Close without publishing. The temporary file is retained for manual
   * inspection instead of deleting possibly unique evidence.
   */
  async abort(): Promise<void> {
    if (this.committed || this.abandoned) return
    this.abandoned = true
    if (this.handle) {
      await this.handle.close()
      this.handle = undefined
    }
  }
}
