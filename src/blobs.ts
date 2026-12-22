/**
 * Content-addressed storage for large JSON string values.
 *
 * Session events keep short, searchable text inline; strings over
 * {@link BLOB_THRESHOLD_BYTES} move to `blobs/<sha256 first two>/<sha256>`.
 * The stored value keeps a `{ "$dshBlob": sha256, "bytes": n }` reference, so
 * reads restore the exact original string without changing the event contract.
 *
 * Blobs are immutable and deduplicated by content hash. References are only
 * resolved inside this installation's private data directory; symlinked paths,
 * hard links and wrong digests are refused.
 *
 * @module dsh-pi/blobs
 */

import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, unlinkSync, type Dirent } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkedDataPath, writeAtomic } from './data-paths.js'

/** Strings whose UTF-8 encoding is strictly larger than this go to `blobs/`. */
export const BLOB_THRESHOLD_BYTES = 16 * 1024

/** Reserved JSON key of a stored blob reference. */
export const BLOB_REF_KEY = '$dshBlob'

const HASH = /^[0-9a-f]{64}$/u
const HEX2 = /^[0-9a-f]{2}$/u

/** One externalized string reference inside a stored JSON value. */
export interface BlobRef {
  readonly $dshBlob: string
  readonly bytes: number
}

/** One stored blob file. */
export interface BlobEntry {
  readonly hash: string
  readonly bytes: number
}

function installationHome(home: string | undefined): string {
  const value = home ?? process.env['DSH_HOME']
  if (!value) throw new Error('DSH_HOME is not initialized')
  return resolve(value)
}

function blobsRoot(home: string | undefined, create: boolean): string {
  const base = installationHome(home)
  const root = checkedDataPath(base, 'blobs', base)
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 })
  return root
}

function blobPath(hash: string, home: string | undefined, create: boolean): string {
  if (!HASH.test(hash)) throw new Error('Invalid blob hash')
  const base = installationHome(home)
  const root = blobsRoot(base, create)
  const prefix = join(root, hash.slice(0, 2))
  if (create) {
    checkedDataPath(root, hash.slice(0, 2), base)
    mkdirSync(prefix, { recursive: true, mode: 0o700 })
  }
  return checkedDataPath(root, join(hash.slice(0, 2), hash), base)
}

/** Whether a decoded JSON value is one stored blob reference. */
export function isBlobRef(value: unknown): value is BlobRef {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
  return keys.length === 2
    && Object.hasOwn(record, BLOB_REF_KEY) && Object.hasOwn(record, 'bytes')
    && typeof record[BLOB_REF_KEY] === 'string' && HASH.test(record[BLOB_REF_KEY] as string)
    && typeof record.bytes === 'number' && Number.isSafeInteger(record.bytes) && record.bytes > 0
}

function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

function wellFormed(text: string): boolean {
  return text.isWellFormed()
}

/**
 * Store one text as a blob and return its reference.
 * Identical content is written once; an existing valid file is reused.
 * @param text - exact string to preserve.
 * @param home - installation data root; defaults to `DSH_HOME`.
 * @returns the JSON reference to embed in stored data.
 */
export function writeBlobText(text: string, home?: string): BlobRef {
  if (!wellFormed(text)) throw new Error('Refusing to externalize a string with unpaired surrogates')
  const content = Buffer.from(text, 'utf8')
  const hash = sha256(content)
  const file = blobPath(hash, home, true)
  const existing = lstatSync(file, { throwIfNoEntry: false })
  if (!existing) {
    writeAtomic(file, content)
  } else if (!existing.isFile() || existing.nlink !== 1 || existing.size !== content.length) {
    throw new Error(`Refusing invalid blob file: ${file}`)
  }
  return { $dshBlob: hash, bytes: content.length }
}

/** Validate a stored reference and return its exact text. */
export function readBlobText(ref: BlobRef, home?: string): string {
  const file = blobPath(ref.$dshBlob, home, false)
  let content: Buffer
  try {
    content = readFileSync(file)
  } catch (cause) {
    throw new Error(`Blob ${ref.$dshBlob} is missing or unreadable`, { cause })
  }
  if (content.length !== ref.bytes || sha256(content) !== ref.$dshBlob) {
    throw new Error(`Blob ${ref.$dshBlob} is corrupt`)
  }
  const text = content.toString('utf8')
  if (!wellFormed(text)) throw new Error(`Blob ${ref.$dshBlob} is not valid UTF-8`)
  return text
}

/** Every valid blob file currently stored, sorted by hash. */
export function listBlobs(home?: string): BlobEntry[] {
  const base = installationHome(home)
  const root = blobsRoot(base, false)
  let prefixes: Dirent[]
  try {
    prefixes = readdirSync(root, { withFileTypes: true })
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw cause
  }
  const entries: BlobEntry[] = []
  for (const prefix of prefixes) {
    if (!HEX2.test(prefix.name) || !prefix.isDirectory() || prefix.isSymbolicLink()) continue
    const dir = checkedDataPath(root, prefix.name, base)
    let files: Dirent[]
    try { files = readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const file of files) {
      if (!HASH.test(file.name) || file.name.slice(0, 2) !== prefix.name || !file.isFile() || file.isSymbolicLink()) continue
      const path = checkedDataPath(root, join(prefix.name, file.name), base)
      const info = lstatSync(path, { throwIfNoEntry: false })
      if (info?.isFile() && info.nlink === 1) entries.push({ hash: file.name, bytes: info.size })
    }
  }
  return entries.sort((a, b) => a.hash.localeCompare(b.hash))
}

/** Total number and bytes of stored blobs. */
export function blobStats(home?: string): { readonly count: number; readonly bytes: number } {
  const entries = listBlobs(home)
  return { count: entries.length, bytes: entries.reduce((total, entry) => total + entry.bytes, 0) }
}

/** Remove one blob file; missing files are a no-op. */
export function removeBlob(hash: string, home?: string): boolean {
  const file = blobPath(hash, home, false)
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info) return false
  if (!info.isFile() || info.nlink !== 1) throw new Error(`Refusing invalid blob file: ${file}`)
  unlinkSync(file)
  return true
}

function mapJson(value: unknown, transform: (record: Record<string, unknown>) => unknown, text: (value: string) => unknown): unknown {
  if (typeof value === 'string') return text(value)
  if (Array.isArray(value)) return value.map(item => mapJson(item, transform, text))
  if (typeof value === 'object' && value !== null) {
    return transform(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapJson(item, transform, text)])))
  }
  return value
}

/**
 * Replace every long string leaf in a JSON value with a blob reference.
 * Short strings, numbers, booleans, null and unpaired-surrogate strings stay
 * inline. The caller chooses the subtree; model-visible conversation text that
 * history search reads stays inline by passing only externalizable subtrees.
 * @param value - JSON value to externalize.
 * @param home - installation data root; defaults to `DSH_HOME`.
 * @returns a deep copy with long strings replaced by references.
 */
export function externalizeJsonStrings(value: unknown, home?: string): unknown {
  return mapJson(value, record => record, (text) => {
    if (Buffer.byteLength(text, 'utf8') <= BLOB_THRESHOLD_BYTES || !wellFormed(text)) return text
    return writeBlobText(text, home)
  })
}

/**
 * Restore every blob reference in a decoded JSON value with its exact text.
 * @param value - decoded stored JSON.
 * @param home - installation data root; defaults to `DSH_HOME`.
 * @returns a deep copy with references replaced by strings.
 */
export function hydrateBlobRefs(value: unknown, home?: string): unknown {
  return mapJson(value, (record) => {
    if (!isBlobRef(record)) return record
    return readBlobText(record, home)
  }, text => text)
}

/** Add every blob reference hash inside a decoded JSON value to `out`. */
export function collectBlobRefs(value: unknown, out: Set<string>): void {
  if (isBlobRef(value)) {
    out.add(value.$dshBlob)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectBlobRefs(item, out)
    return
  }
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) collectBlobRefs(item, out)
  }
}

const REF_IN_TEXT = /"\$dshBlob"\s*:\s*"([0-9a-f]{64})"/gu

/** Collect blob hashes from stored event JSON text without trusting it to parse. */
export function collectBlobRefsFromText(text: string, out: Set<string>): void {
  for (const match of text.matchAll(REF_IN_TEXT)) {
    const hash = match[1]
    if (hash !== undefined) out.add(hash)
  }
}
