/**
 * Derived vector retrieval for curated memory.
 *
 * The JSONL memory files stay the single source of truth: this module keeps a
 * rebuildable per-file vector cache keyed by `content_hash + model + dim`.
 * Switching provider, model or dimension simply invalidates the cache and
 * recomputes it. The default provider is a deterministic local character
 * feature-hash embedding so vector search works offline; an explicit
 * OpenAI-compatible `/embeddings` endpoint can replace it.
 *
 * Embedding failures degrade to lexical search with a warning; memory prompt
 * assembly never depends on this cache.
 *
 * @module dsh-pi/memory-vectors
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import type { ResolvedConfig } from '../../shared/config/config.js'
import { checkedDataPath, writeAtomic } from '../../shared/config/data-paths.js'
import type { MemoryEntry, MemoryScope } from './memory.js'

/** Model identity of the built-in offline embedding. */
export const LOCAL_EMBEDDING_MODEL = 'local-hash-v1'
/** Dimension of the built-in offline embedding. */
export const LOCAL_EMBEDDING_DIM = 256
/** Most semantic-only rows shown after lexical matches. */
export const MAX_VECTOR_MATCHES = 5

const MAX_EMBED_BATCH = 64
const MAX_EMBED_DIM = 16_384
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024

/** Credential lookup injected by the host; falls back to the environment. */
export type MemoryKeyResolver = (ref: string) => string | undefined | Promise<string | undefined>

/** Runtime dependencies for embedding calls, injectable in tests. */
export interface MemoryVectorRuntime {
  readonly resolveKey?: MemoryKeyResolver
  readonly fetch?: typeof globalThis.fetch
}

/** One entry with its cosine similarity to the query. */
export interface MemoryVectorMatch {
  readonly entry: MemoryEntry
  readonly score: number
}

/** Result of a vector retrieval; a warning means lexical-only fallback. */
export interface MemoryVectorResult {
  readonly label: string
  readonly matches: readonly MemoryVectorMatch[]
  readonly warning?: string
}

interface VectorCache {
  readonly version: 1
  readonly model: string
  readonly dim: number
  readonly vectors: Record<string, number[]>
}

function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function vectorCachePath(file: string): string {
  const dir = dirname(file)
  return checkedDataPath(dir, `${basename(file)}.vectors.json`, dir)
}

function isVector(value: unknown, dim: number): value is number[] {
  return Array.isArray(value) && value.length === dim
    && value.every(item => typeof item === 'number' && Number.isFinite(item))
}

function readVectorCache(file: string, model: string): VectorCache | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(vectorCachePath(file), 'utf8'))
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (record['version'] !== 1 || record['model'] !== model) return undefined
  const dim = record['dim']
  if (typeof dim !== 'number' || !Number.isSafeInteger(dim) || dim <= 0 || dim > MAX_EMBED_DIM) return undefined
  const vectors = record['vectors']
  if (typeof vectors !== 'object' || vectors === null || Array.isArray(vectors)) return undefined
  const clean: Record<string, number[]> = {}
  for (const [hash, value] of Object.entries(vectors as Record<string, unknown>)) {
    if (/^[0-9a-f]{64}$/u.test(hash) && isVector(value, dim)) clean[hash] = value
  }
  return { version: 1, model, dim, vectors: clean }
}

function writeVectorCache(file: string, cache: VectorCache): void {
  try {
    writeAtomic(vectorCachePath(file), JSON.stringify(cache))
  } catch {
    // Derived cache: a read-only workspace must never break memory search.
  }
}

function hashFeature(feature: string, dim: number): { index: number; sign: number } {
  const digest = createHash('sha256').update(feature, 'utf8').digest()
  const index = digest.readUInt32BE(0) % dim
  return { index, sign: (digest[4]! & 1) === 0 ? 1 : -1 }
}

/**
 * Deterministic offline embedding over lowercase word tokens and character
 * trigrams, signed feature hashed into `dim` dimensions and L2-normalized.
 * @param text - entry or query text.
 * @param dim - embedding dimension (default 256).
 * @returns a unit-length vector (or the zero vector for empty text).
 */
export function localEmbedding(text: string, dim = LOCAL_EMBEDDING_DIM): number[] {
  const vector = Array.from({ length: dim }, () => 0)
  const add = (feature: string, weight: number): void => {
    const { index, sign } = hashFeature(feature, dim)
    vector[index] = (vector[index] ?? 0) + sign * weight
  }
  const tokens = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []
  for (const token of tokens) {
    add(`w:${token}`, 1)
    if (token.length >= 3) {
      for (let at = 0; at + 3 <= token.length; at += 1) add(`g:${token.slice(at, at + 3)}`, 0.7)
    }
  }
  const norm = Math.sqrt(vector.reduce((total, value) => total + value * value, 0))
  return norm === 0 ? vector : vector.map(value => value / norm)
}

function cosine(left: readonly number[], right: readonly number[]): number {
  if (left.length !== right.length) return 0
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let at = 0; at < left.length; at += 1) {
    const a = left[at] ?? 0
    const b = right[at] ?? 0
    dot += a * b
    leftNorm += a * a
    rightNorm += b * b
  }
  if (leftNorm === 0 || rightNorm === 0) return 0
  return dot / Math.sqrt(leftNorm * rightNorm)
}

function rank(
  entries: readonly MemoryEntry[],
  vectors: ReadonlyMap<MemoryEntry, number[]>,
  query: readonly number[],
  minScore: number,
): MemoryVectorMatch[] {
  const matches: MemoryVectorMatch[] = []
  for (const entry of entries) {
    const vector = vectors.get(entry)
    if (vector === undefined) continue
    const score = cosine(query, vector)
    if (score >= minScore) matches.push({ entry, score })
  }
  return matches.sort((a, b) => b.score - a.score)
}

function groupByFile(entries: readonly MemoryEntry[]): Map<string, MemoryEntry[]> {
  const groups = new Map<string, MemoryEntry[]>()
  for (const entry of entries) {
    const group = groups.get(entry.file)
    if (group === undefined) groups.set(entry.file, [entry])
    else group.push(entry)
  }
  return groups
}

function localSearch(
  entries: readonly MemoryEntry[],
  query: string,
  config: ResolvedConfig,
): MemoryVectorResult {
  try {
    const model = LOCAL_EMBEDDING_MODEL
    const dim = LOCAL_EMBEDDING_DIM
    const entryVectors = new Map<MemoryEntry, number[]>()
    for (const [file, group] of groupByFile(entries)) {
      const cached = readVectorCache(file, model)
      const vectors: Record<string, number[]> = {}
      let dirty = cached === undefined || cached.dim !== dim
      for (const entry of group) {
        const hash = contentHash(entry.text)
        let vector = cached?.dim === dim ? cached.vectors[hash] : undefined
        if (vector === undefined) {
          vector = localEmbedding(entry.text, dim)
          dirty = true
        }
        vectors[hash] = vector
        entryVectors.set(entry, vector)
      }
      if (dirty || Object.keys(cached?.vectors ?? {}).length !== Object.keys(vectors).length) {
        writeVectorCache(file, { version: 1, model, dim, vectors })
      }
    }
    const queryVector = localEmbedding(query, dim)
    return {
      label: model,
      matches: rank(entries, entryVectors, queryVector, config.memoryEmbeddingMinScore),
    }
  } catch (error) {
    return { label: LOCAL_EMBEDDING_MODEL, matches: [], warning: errorMessage(error) }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function loopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1'
}

function embeddingEndpoint(endpoint: string): string {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    throw new Error('memoryEmbeddingEndpoint is not a valid URL')
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new Error('memoryEmbeddingEndpoint must not contain credentials, query or fragment')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback(url.hostname))) {
    throw new Error('memoryEmbeddingEndpoint requires HTTPS or loopback HTTP')
  }
  return url.toString()
}

async function resolveKey(ref: string, runtime: MemoryVectorRuntime): Promise<string | undefined> {
  if (ref === '') return undefined
  const value = runtime.resolveKey === undefined
    ? process.env[ref]
    : await runtime.resolveKey(ref)
  return typeof value === 'string' && value !== '' ? value : undefined
}

async function remoteEmbed(
  texts: readonly string[],
  model: string,
  endpoint: string,
  apiKeyEnv: string,
  timeoutMs: number,
  runtime: MemoryVectorRuntime,
): Promise<{ vectors: number[][]; dim: number }> {
  const doFetch = runtime.fetch ?? globalThis.fetch
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const key = await resolveKey(apiKeyEnv, runtime)
  if (key !== undefined) headers['Authorization'] = `Bearer ${key}`
  const vectors: number[][] = []
  let dim: number | undefined
  for (let start = 0; start < texts.length; start += MAX_EMBED_BATCH) {
    const batch = texts.slice(start, start + MAX_EMBED_BATCH)
    const response = await doFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, input: batch }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) throw new Error(`embedding endpoint returned HTTP ${String(response.status)}`)
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) throw new Error('embedding response is too large')
    let body: unknown
    try { body = JSON.parse(text) } catch { throw new Error('embedding endpoint returned invalid JSON') }
    const data = (body as Record<string, unknown> | null)?.['data']
    if (!Array.isArray(data) || data.length !== batch.length) {
      throw new Error('embedding endpoint returned the wrong number of vectors')
    }
    const ordered: Array<number[] | undefined> = Array.from({ length: batch.length }, () => undefined)
    for (let at = 0; at < data.length; at += 1) {
      const item = data[at] as Record<string, unknown> | null
      const index = typeof item?.['index'] === 'number' && Number.isInteger(item.index) ? item.index : at
      const vector = item?.['embedding']
      if (index < 0 || index >= batch.length || ordered[index] !== undefined) {
        throw new Error('embedding endpoint returned invalid vector indices')
      }
      if (!Array.isArray(vector) || vector.length === 0 || vector.length > MAX_EMBED_DIM
        || !vector.every(value => typeof value === 'number' && Number.isFinite(value))) {
        throw new Error('embedding endpoint returned an invalid vector')
      }
      if (dim === undefined) dim = vector.length
      if (vector.length !== dim) throw new Error('embedding endpoint returned vectors with mixed dimensions')
      ordered[index] = vector as number[]
    }
    for (const vector of ordered) {
      if (vector === undefined) throw new Error('embedding endpoint omitted a vector')
      vectors.push(vector)
    }
  }
  if (dim === undefined) throw new Error('embedding endpoint returned no vectors')
  return { vectors, dim }
}

async function remoteSearch(
  entries: readonly MemoryEntry[],
  query: string,
  config: ResolvedConfig,
  runtime: MemoryVectorRuntime,
): Promise<MemoryVectorResult> {
  const model = config.memoryEmbeddingModel.trim()
  const configured = config.memoryEmbeddingEndpoint.trim()
  const label = model === '' ? 'remote' : model
  if (model === '' || configured === '') {
    return {
      label,
      matches: [],
      warning: 'memoryEmbeddingEndpoint and memoryEmbeddingModel are required for remote memory embeddings',
    }
  }
  try {
    const endpoint = embeddingEndpoint(configured)
    const identity = `remote:${model}@${endpoint}`
    const timeoutMs = config.memoryEmbeddingTimeoutMs
    const apiKeyEnv = config.memoryEmbeddingApiKeyEnv
    const entryVectors = new Map<MemoryEntry, number[]>()
    for (const [file, group] of groupByFile(entries)) {
      const cached = readVectorCache(file, identity)
      const vectors: Record<string, number[]> = {}
      const byHash = new Map<string, MemoryEntry[]>()
      for (const entry of group) {
        const hash = contentHash(entry.text)
        const existing = cached?.vectors[hash]
        if (existing !== undefined) vectors[hash] = existing
        else {
          const list = byHash.get(hash)
          if (list === undefined) byHash.set(hash, [entry])
          else list.push(entry)
        }
      }
      const missingHashes = [...byHash.keys()]
      if (missingHashes.length > 0) {
        const embedded = await remoteEmbed(missingHashes.map(hash => byHash.get(hash)![0]!.text), model, endpoint, apiKeyEnv, timeoutMs, runtime)
        let dim = cached?.dim
        if (dim !== undefined && dim !== embedded.dim) {
          // Model or dimension changed under the same route: clear and recompute everything.
          for (const key of Object.keys(vectors)) delete vectors[key]
          const all = await remoteEmbed(group.map(entry => entry.text), model, endpoint, apiKeyEnv, timeoutMs, runtime)
          dim = all.dim
          let at = 0
          for (const entry of group) {
            const vector = all.vectors[at]!
            vectors[contentHash(entry.text)] = vector
            entryVectors.set(entry, vector)
            at += 1
          }
        } else {
          dim = embedded.dim
          let at = 0
          for (const hash of missingHashes) {
            const vector = embedded.vectors[at]!
            vectors[hash] = vector
            at += 1
          }
          for (const entry of group) {
            const vector = vectors[contentHash(entry.text)]
            if (vector !== undefined) entryVectors.set(entry, vector)
          }
        }
        if (dim === undefined) throw new Error('embedding endpoint returned no dimension')
        // Drop stale entries and persist only current content hashes.
        for (const hash of Object.keys(vectors)) if (!group.some(entry => contentHash(entry.text) === hash)) delete vectors[hash]
        writeVectorCache(file, { version: 1, model: identity, dim, vectors })
      } else {
        for (const entry of group) {
          const vector = vectors[contentHash(entry.text)]
          if (vector !== undefined) entryVectors.set(entry, vector)
        }
      }
    }
    if (entries.length === 0) return { label, matches: [] }
    const queryResult = await remoteEmbed([query], model, endpoint, apiKeyEnv, timeoutMs, runtime)
    const firstVector = [...entryVectors.values()][0]
    if (firstVector !== undefined && firstVector.length !== queryResult.dim) {
      throw new Error('query embedding dimension does not match cached memory vectors')
    }
    return {
      label,
      matches: rank(entries, entryVectors, queryResult.vectors[0]!, config.memoryEmbeddingMinScore),
    }
  } catch (error) {
    return { label, matches: [], warning: errorMessage(error) }
  }
}

/**
 * Retrieve semantically related memory entries without touching storage.
 * `local` returns synchronously; `remote` returns a promise. `off` returns
 * undefined so callers keep the lexical-only result.
 * @param entries - entries in the requested scope.
 * @param query - user or model search text.
 * @param config - resolved plugin config (live values are read on call).
 * @param runtime - optional credential resolver and fetch implementation.
 * @returns matches and label, a promise for remote, or undefined when off.
 */
export function vectorSearchMemory(
  entries: readonly MemoryEntry[],
  query: string,
  config: ResolvedConfig,
  runtime: MemoryVectorRuntime = {},
): MemoryVectorResult | Promise<MemoryVectorResult> | undefined {
  const provider = config.memoryEmbeddingProvider
  if (provider === 'off') return undefined
  if (provider === 'local') return localSearch(entries, query, config)
  return remoteSearch(entries, query, config, runtime)
}

/** Filter entries by a scope selector shared with listMemory. */
export function scopedEntries(entries: readonly MemoryEntry[], scope?: MemoryScope): MemoryEntry[] {
  return scope === undefined ? [...entries] : entries.filter(entry => entry.scope === scope)
}
