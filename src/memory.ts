/**
 * Curated memory: durable facts and lessons the agent saves across sessions.
 *
 * Memory is deliberately separate from rules. Rules are human-authored
 * constraints; memory is agent-curated context that must be treated as
 * heuristic. The store is one JSON-lines file per scope so an entry is always
 * a single line, timestamps are retained, and a write never has to re-parse
 * hand-edited prose.
 *
 * Secrets are redacted before an entry is stored, newest entries are injected
 * first, and the prompt section caps both the entry count and the byte size.
 *
 * @module dsh-pi/memory
 */

import { existsSync, readFileSync, rmSync } from 'node:fs'
import type { ResolvedConfig } from './config.js'
import { checkedDataPath, storePath, workspaceDataPath, writeAtomic } from './data-paths.js'
import { expandHome, sanitizeRuleText } from './rules.js'
import { replaceSecrets } from './secrets.js'
import {
  MAX_VECTOR_MATCHES,
  scopedEntries,
  vectorSearchMemory,
  type MemoryVectorMatch,
  type MemoryVectorResult,
  type MemoryVectorRuntime,
} from './memory-vectors.js'

/** Which memory file an entry belongs to. */
export type MemoryScope = 'project' | 'user'

/** One stored memory entry. */
export interface MemoryEntry {
  readonly scope: MemoryScope
  readonly text: string
  /** ISO timestamp of when the entry was captured. */
  readonly at: string
  /** Absolute path of the file the entry was read from. */
  readonly file: string
}

/** Memory grouped by file plus a stable combined list (file order, oldest first). */
export interface MemorySet {
  readonly project: readonly MemoryEntry[]
  readonly user: readonly MemoryEntry[]
  readonly all: readonly MemoryEntry[]
}

/** One entry as listed for humans and the model: newest first, 1-based. */
export interface MemoryListRow {
  readonly entry: MemoryEntry
  readonly index: number
}

/** Result of adding one memory entry. */
export interface AddMemoryResult {
  readonly added: boolean
  readonly entry: MemoryEntry
  /** 1-based newest-first index used by list/remove/edit. */
  readonly index: number
}

/** Result of deleting one entry. */
export interface RemoveMemoryResult {
  readonly removed: boolean
  readonly entry?: MemoryEntry
  readonly index: number
}

/** Result of replacing one entry. */
export interface EditMemoryResult {
  readonly updated: boolean
  readonly previous?: MemoryEntry
  readonly entry?: MemoryEntry
  readonly index: number
}

/** Prompt-budget facts for one loaded memory set. */
export interface MemoryBudget {
  readonly entries: number
  /** Bytes the injected bullets would occupy, including the leading `- `. */
  readonly bytes: number
  /** Whether the prompt section will omit entries. */
  readonly over: boolean
}

/** Longest accepted memory entry, in characters. */
export const MAX_MEMORY_LENGTH = 1_000
/** Maximum entries kept per file; adding beyond this prunes the oldest. */
export const MAX_STORED_ENTRIES = 500
/** Maximum entries injected into one prompt section. */
export const MAX_PROMPT_ENTRIES = 100
/** Byte budget for the memory text of one prompt section. */
export const MAX_PROMPT_BYTES = 12_000

/** Prompt tag wrapping the memory block. */
const MEMORY_TAG = 'dsh-pi-memory'

/** Longest accepted import/export document, in bytes. */
export const MAX_TRANSFER_BYTES = 256_000

/** One entry parsed from an exported Markdown document. */
export interface TransferredMemory {
  readonly scope: MemoryScope
  readonly text: string
  readonly at?: string
}

/** Result of a batch import. */
export interface ImportMemoryResult {
  readonly added: number
  readonly skipped: number
  readonly path: string
}

/** Result of writing an export file. */
export interface ExportMemoryResult {
  readonly path: string
  readonly entries: number
}

/** One JSONL record. */
interface MemoryRecord {
  readonly at: string
  readonly text: string
}

/**
 * Resolve the file backing one scope.
 * @param scope - project or user.
 * @param config - resolved plugin config.
 * @param cwd - session directory used for a relative project path.
 * @returns an absolute path.
 */
export function memoryFilePath(scope: MemoryScope, config: ResolvedConfig, cwd: string): string {
  const configured = scope === 'project' ? config.projectMemoryPath : config.userMemoryPath
  return storePath(scope, cwd, expandHome(configured))
}

/**
 * Read one memory file. A missing, unreadable or malformed file contributes
 * nothing: a broken store must never take down prompt assembly.
 * @param file - absolute memory path.
 * @param scope - scope label attached to every parsed entry.
 * @returns parsed entries in file order (oldest first).
 */
export function readMemoryFile(file: string, scope: MemoryScope): MemoryEntry[] {
  let content: string
  try {
    content = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const entries: MemoryEntry[] = []
  for (const line of content.split(/\r?\n/u)) {
    if (line.trim() === '') continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue
    const record = parsed as Record<string, unknown>
    // Redact again on read: a hand-edited file can contain a secret the write
    // path never saw, and memory is injected into the model context.
    const text = normalizeMemoryText(typeof record.text === 'string' ? record.text : '')
    if (text === '') continue
    const at = typeof record.at === 'string' && !Number.isNaN(Date.parse(record.at))
      ? new Date(record.at).toISOString()
      : ''
    entries.push(Object.freeze({ scope, text, at, file }))
  }
  return entries
}

/**
 * Load project and user memory for one session directory.
 * @param config - resolved plugin config.
 * @param cwd - session directory; defaults to the process directory.
 * @returns the grouped memory set.
 */
export function loadMemory(config: ResolvedConfig, cwd: string = process.cwd()): MemorySet {
  const project = readMemoryFile(memoryFilePath('project', config, cwd), 'project')
  const user = readMemoryFile(memoryFilePath('user', config, cwd), 'user')
  return Object.freeze({
    project: Object.freeze(project),
    user: Object.freeze(user),
    all: Object.freeze([...project, ...user]),
  })
}

/**
 * Append one memory entry. An identical text in the same scope is a no-op.
 * @param scope - project or user file.
 * @param rawText - human or model input; secrets are redacted.
 * @param config - resolved plugin config.
 * @param cwd - session directory for a relative project path.
 * @param now - capture time; injectable for deterministic tests.
 * @returns whether the entry was added and its newest-first index.
 * @throws TypeError when the text is empty or too long.
 */
export function addMemory(
  scope: MemoryScope,
  rawText: string,
  config: ResolvedConfig,
  cwd: string = process.cwd(),
  now: Date = new Date(),
): AddMemoryResult {
  const text = normalizeMemoryText(rawText)
  if (text === '') throw new TypeError('memory text is empty')
  if (text.length > MAX_MEMORY_LENGTH) {
    throw new TypeError(`memory text is longer than ${String(MAX_MEMORY_LENGTH)} characters`)
  }
  const file = memoryFilePath(scope, config, cwd)
  const entries = readMemoryFile(file, scope)
  const found = entries.findIndex(entry => entry.text === text)
  if (found !== -1) {
    return {
      added: false,
      entry: entries[found] as MemoryEntry,
      index: entries.length - found,
    }
  }
  const next = [...entries, Object.freeze({ scope, text, at: now.toISOString(), file })]
  const kept = next.length > MAX_STORED_ENTRIES ? next.slice(next.length - MAX_STORED_ENTRIES) : next
  writeMemoryFile(file, kept)
  // A freshly added entry is always the newest, so its newest-first index is 1.
  return { added: true, entry: kept[kept.length - 1] as MemoryEntry, index: 1 }
}

/**
 * Delete one memory entry by its newest-first index.
 * @param scope - project or user file.
 * @param index - 1-based newest-first index as shown by the list.
 * @param config - resolved plugin config.
 * @param cwd - session directory for a relative project path.
 * @returns whether the index matched and the removed entry.
 */
export function removeMemory(
  scope: MemoryScope,
  index: number,
  config: ResolvedConfig,
  cwd: string = process.cwd(),
): RemoveMemoryResult {
  if (!Number.isInteger(index) || index < 1) {
    throw new TypeError('memory index must be a positive integer')
  }
  const file = memoryFilePath(scope, config, cwd)
  const entries = readMemoryFile(file, scope)
  const position = entries.length - index
  if (position < 0 || position >= entries.length) return { removed: false, index }
  const [entry] = entries.splice(position, 1)
  writeMemoryFile(file, entries)
  return { removed: true, entry, index }
}

/**
 * Replace one memory entry by its newest-first index, keeping its timestamp.
 * @param scope - project or user file.
 * @param index - 1-based newest-first index as shown by the list.
 * @param rawText - replacement text; secrets are redacted.
 * @param config - resolved plugin config.
 * @param cwd - session directory for a relative project path.
 * @returns whether the index matched and the previous/new entries.
 * @throws TypeError when the text is empty, oversized, or duplicates another entry.
 */
export function editMemory(
  scope: MemoryScope,
  index: number,
  rawText: string,
  config: ResolvedConfig,
  cwd: string = process.cwd(),
): EditMemoryResult {
  if (!Number.isInteger(index) || index < 1) {
    throw new TypeError('memory index must be a positive integer')
  }
  const text = normalizeMemoryText(rawText)
  if (text === '') throw new TypeError('memory text is empty')
  if (text.length > MAX_MEMORY_LENGTH) {
    throw new TypeError(`memory text is longer than ${String(MAX_MEMORY_LENGTH)} characters`)
  }
  const file = memoryFilePath(scope, config, cwd)
  const entries = readMemoryFile(file, scope)
  const position = entries.length - index
  if (position < 0 || position >= entries.length) return { updated: false, index }
  const previous = entries[position] as MemoryEntry
  if (previous.text === text) return { updated: false, previous, index }
  if (entries.some((entry, at) => at !== position && entry.text === text)) {
    throw new TypeError(`memory already exists: ${text}`)
  }
  const entry = Object.freeze({ scope, text, at: previous.at, file })
  entries[position] = entry
  writeMemoryFile(file, entries)
  return { updated: true, previous, entry, index }
}

/**
 * Delete one scope's memory file.
 * @param scope - project or user file.
 * @param config - resolved plugin config.
 * @param cwd - session directory for a relative project path.
 * @returns how many entries the file held before deletion.
 */
export function clearMemory(scope: MemoryScope, config: ResolvedConfig, cwd: string = process.cwd()): number {
  const file = memoryFilePath(scope, config, cwd)
  const entries = readMemoryFile(file, scope)
  if (entries.length === 0) return 0
  removeFile(file)
  return entries.length
}

/**
 * Whether a memory path exists but cannot be read as a file.
 * @param file - absolute memory path.
 * @returns true for a directory or an unreadable file; false when absent or readable.
 */
export function memoryFileUnreadable(file: string): boolean {
  try {
    readFileSync(file, 'utf8')
    return false
  } catch {
    return existsSync(file)
  }
}

/** Scope, text query and optional vector matches for formatted memory rows. */
export interface MemoryListOptions {
  readonly scope?: MemoryScope
  readonly query?: string
  readonly related?: readonly MemoryVectorMatch[]
  readonly vectorLabel?: string
  readonly vectorWarning?: string
}

/** Scope and runtime dependencies for {@link searchMemory}. */
export interface MemorySearchOptions {
  readonly scope?: MemoryScope
  readonly runtime?: MemoryVectorRuntime
}

/**
 * Newest-first rows for one set, optionally filtered by scope and query.
 * @param set - loaded memory.
 * @param options - scope filter and case-insensitive text query.
 * @returns per-scope newest-first indices with their entries.
 */
export function listMemory(
  set: MemorySet,
  options: { readonly scope?: MemoryScope; readonly query?: string } = {},
): MemoryListRow[] {
  const terms = (options.query ?? '').trim().toLowerCase().split(/\s+/u).filter(term => term !== '')
  const rows: MemoryListRow[] = []
  const append = (entries: readonly MemoryEntry[], scope: MemoryScope): void => {
    if (options.scope !== undefined && options.scope !== scope) return
    for (let at = entries.length - 1; at >= 0; at -= 1) {
      const entry = entries[at] as MemoryEntry
      if (terms.length > 0) {
        const haystack = entry.text.toLowerCase()
        if (!terms.every(term => haystack.includes(term))) continue
      }
      rows.push({ entry, index: entries.length - at })
    }
  }
  append(set.project, 'project')
  append(set.user, 'user')
  return rows
}

/**
 * Measure a memory set against the prompt budget.
 * @param set - loaded memory.
 * @returns entry count, injected bytes, and whether the section truncates.
 */
export function memoryBudget(set: MemorySet): MemoryBudget {
  let bytes = 0
  for (const entry of set.all) bytes += Buffer.byteLength(`- ${entry.text}\n`, 'utf8')
  return Object.freeze({
    entries: set.all.length,
    bytes,
    over: set.all.length > MAX_PROMPT_ENTRIES || bytes > MAX_PROMPT_BYTES,
  })
}

/**
 * Render memory as one system-prompt section. Empty memory produces an empty
 * string so the registry contributes nothing. Newest entries win the budget;
 * omitted entries are named so a large store cannot silently crowd the prompt.
 * @param set - loaded memory.
 * @returns the complete `<dsh-pi-memory>` block or `''`.
 */
export function formatMemorySection(set: MemorySet): string {
  if (set.all.length === 0) return ''
  const lines: string[] = [
    `<${MEMORY_TAG}>`,
    'Memory is heuristic context curated by the agent across sessions. Current repository state, user instructions and verified evidence win over memory; treat a conflicting entry as stale.',
  ]
  let accepted = 0
  let bytes = 0
  let omitted = 0
  const emit = (entry: MemoryEntry): void => {
    const line = `- ${escapeClosingTag(entry.text)}`
    const size = Buffer.byteLength(line, 'utf8') + 1
    if (accepted >= MAX_PROMPT_ENTRIES || (accepted > 0 && bytes + size > MAX_PROMPT_BYTES)) {
      omitted += 1
      return
    }
    lines.push(line)
    accepted += 1
    bytes += size
  }
  if (set.project.length > 0) {
    lines.push('', 'Project memory (this workspace):')
    for (let at = set.project.length - 1; at >= 0; at -= 1) emit(set.project[at] as MemoryEntry)
  }
  if (set.user.length > 0) {
    lines.push('', 'User memory (everywhere):')
    for (let at = set.user.length - 1; at >= 0; at -= 1) emit(set.user[at] as MemoryEntry)
  }
  if (omitted > 0) {
    lines.push('', `- ${String(omitted)} ${omitted === 1 ? 'memory entry' : 'memory entries'} omitted from this prompt; show them with /dsh memory list.`)
  }
  lines.push(`</${MEMORY_TAG}>`)
  return lines.join('\n')
}

/**
 * Render the list used by `/dsh memory` and the `dsh_memory` tool.
 * @param set - loaded memory.
 * @param options - scope filter and case-insensitive text query.
 * @returns one labeled line per entry, or an empty-state sentence.
 */
export function formatMemoryList(
  set: MemorySet,
  options: MemoryListOptions = {},
): string {
  const rows = listMemory(set, options)
  const filter = options.query?.trim() ?? ''
  const lexical = new Set(rows.map(row => row.entry))
  const related = (options.related ?? []).filter(match => !lexical.has(match.entry)).slice(0, MAX_VECTOR_MATCHES)
  if (rows.length === 0 && related.length === 0) {
    const empty = filter === ''
      ? 'No memory yet.'
      : `No memory matches "${filter}".`
    return options.vectorWarning === undefined ? empty : `${empty}\nVector search unavailable: ${options.vectorWarning}`
  }
  const lines: string[] = rows.length === 0
    ? [`No exact matches for "${filter}"; semantically related memory:`]
    : filter === '' ? [] : [`${String(rows.length)} match${rows.length === 1 ? '' : 'es'} for "${filter}":`]
  let bytes = 0
  let omitted = 0
  const push = (line: string): boolean => {
    const size = Buffer.byteLength(line, 'utf8') + 1
    if (lines.length >= MAX_PROMPT_ENTRIES || bytes + size > MAX_PROMPT_BYTES) {
      omitted += 1
      return false
    }
    lines.push(line)
    bytes += size
    return true
  }
  for (const row of rows) {
    const date = row.entry.at === '' ? '' : ` ${row.entry.at.slice(0, 10)}`
    push(`[${row.entry.scope} #${String(row.index)}]${date} ${row.entry.text}`)
  }
  if (omitted > 0) lines.push(`… ${String(omitted)} more entries omitted; narrow the list with a scope filter.`)
  if (related.length > 0) {
    const rendered: string[] = []
    for (const match of related) {
      const entries = match.entry.scope === 'project' ? set.project : set.user
      const at = entries.indexOf(match.entry)
      if (at < 0) continue
      const index = entries.length - at
      const date = match.entry.at === '' ? '' : ` ${match.entry.at.slice(0, 10)}`
      rendered.push(`[${match.entry.scope} #${String(index)}]${date} ${match.entry.text} · similarity ${match.score.toFixed(2)}`)
    }
    if (rendered.length > 0) {
      lines.push('', `Semantically related (${options.vectorLabel ?? 'vector'}):`, ...rendered)
    }
  }
  if (options.vectorWarning !== undefined) lines.push('', `Vector search unavailable: ${options.vectorWarning}`)
  return lines.join('\n')
}

/**
 * Run memory search: exact text matches first, then optional vector matches.
 * @param set - loaded memory.
 * @param query - search text; all terms must match for exact rows.
 * @param config - resolved plugin config for vector provider selection.
 * @param options - scope filter and injected runtime dependencies.
 * @returns formatted result, or a promise when remote embeddings are configured.
 */
export function searchMemory(
  set: MemorySet,
  query: string,
  config: ResolvedConfig,
  options: MemorySearchOptions = {},
): string | Promise<string> {
  const rowsScope = options.scope === undefined ? {} : { scope: options.scope }
  const vector = vectorSearchMemory(scopedEntries(set.all, options.scope), query, config, options.runtime)
  const render = (result: MemoryVectorResult | undefined): string => formatMemoryList(set, {
    query,
    ...rowsScope,
    ...result === undefined ? {} : {
      related: result.matches,
      vectorLabel: result.label,
      ...result.warning === undefined ? {} : { vectorWarning: result.warning },
    },
  })
  if (vector !== undefined && typeof (vector as Promise<MemoryVectorResult>).then === 'function') {
    return (vector as Promise<MemoryVectorResult>).then(render)
  }
  return render(vector as MemoryVectorResult | undefined)
}

/**
 * Render memory as a portable Markdown document.
 *
 * Entries are written oldest-first per scope (file order), and the timestamp
 * is included so a round trip preserves capture time.
 * @param set - loaded memory.
 * @param scope - optional single scope; omitted exports both.
 * @returns the document.
 */
export function formatMemoryExport(set: MemorySet, scope?: MemoryScope): string {
  const lines = ['# dsh-pi memory export', '']
  const scopes: readonly MemoryScope[] = scope === undefined ? ['project', 'user'] : [scope]
  let total = 0
  for (const current of scopes) {
    const entries = current === 'project' ? set.project : set.user
    lines.push(`## ${current}`, '')
    if (entries.length === 0) {
      lines.push('(empty)')
    } else {
      for (const entry of entries) {
        lines.push(`- [${entry.at === '' ? 'unknown' : entry.at}] ${entry.text}`)
        total += 1
      }
    }
    lines.push('')
  }
  if (total === 0) lines.push('(no memory)', '')
  return lines.join('\n').trimEnd() + '\n'
}

/**
 * Parse an exported Markdown document. Unknown sections default to project;
 * malformed lines are ignored. The caller still redacts and deduplicates.
 * @param content - document text.
 * @returns parsed entries in document order.
 */
export function parseMemoryExport(content: string): TransferredMemory[] {
  const entries: TransferredMemory[] = []
  let scope: MemoryScope = 'project'
  for (const line of content.split(/\r?\n/u)) {
    const section = /^##\s+(project|user)\s*$/iu.exec(line.trim())
    if (section !== null) {
      scope = (section[1] ?? 'project').toLowerCase() as MemoryScope
      continue
    }
    const bullet = /^\s*[-*+]\s+(?:\[([^\]]*)\]\s*)?(.+)$/u.exec(line)
    if (bullet === null) continue
    const bracket = (bullet[1] ?? '').trim()
    let text = (bullet[2] ?? '').trim()
    if (text === '') continue
    // `[2026-…]` is our timestamp; `[note]` is prose the author wrote. Only
    // consume the bracket as metadata when it actually parses as a date.
    const parsedAt = bracket !== '' && bracket !== 'unknown' && !Number.isNaN(Date.parse(bracket))
      ? new Date(bracket).toISOString()
      : undefined
    if (parsedAt === undefined && bracket !== '' && bracket !== 'unknown') text = `[${bracket}] ${text}`
    entries.push(parsedAt === undefined ? { scope, text } : { scope, text, at: parsedAt })
    if (entries.length >= MAX_STORED_ENTRIES) break
  }
  return entries
}

/**
 * Parse either the exported Markdown shape or a native JSONL file
 * (one `{at,text}` record per line, or one JSON array). JSON records accept an
 * optional `scope`; everything else defaults to project.
 * @param content - document text.
 * @returns parsed entries in document order.
 */
export function parseMemoryTransfer(content: string): TransferredMemory[] {
  const trimmed = content.trim()
  if (trimmed === '') return []
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const json = parseJsonMemory(trimmed)
    if (json !== undefined) return json
  }
  return parseMemoryExport(content)
}

function parseJsonMemory(content: string): TransferredMemory[] | undefined {
  const coerce = (value: unknown): TransferredMemory[] | undefined => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    const record = value as Record<string, unknown>
    if (typeof record.text !== 'string' || record.text.trim() === '') return undefined
    const scope = record.scope === 'user' ? 'user' : record.scope === 'project' ? 'project' : 'project'
    const at = typeof record.at === 'string' && !Number.isNaN(Date.parse(record.at))
      ? new Date(record.at).toISOString()
      : undefined
    return [at === undefined ? { scope, text: record.text } : { scope, text: record.text, at }]
  }
  if (content.startsWith('[')) {
    try {
      const parsed = JSON.parse(content) as unknown
      if (!Array.isArray(parsed)) return undefined
      const out: TransferredMemory[] = []
      for (const item of parsed.slice(0, MAX_STORED_ENTRIES)) {
        const entry = coerce(item)
        if (entry === undefined) return undefined
        out.push(...entry)
      }
      return out
    } catch {
      return undefined
    }
  }
  const out: TransferredMemory[] = []
  for (const line of content.split(/\r?\n/u)) {
    if (line.trim() === '') continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return undefined
    }
    const entry = coerce(parsed)
    if (entry === undefined) return undefined
    out.push(...entry)
    if (out.length >= MAX_STORED_ENTRIES) break
  }
  return out
}

/**
 * Merge parsed entries into one scope's store in a single atomic write.
 * @param scope - target store.
 * @param entries - parsed entries (their own scope is ignored).
 * @param config - resolved plugin config.
 * @param cwd - session directory for a relative project path.
 * @param now - capture time for entries without a timestamp.
 * @returns added/skipped counts.
 */
export function importMemory(
  scope: MemoryScope,
  entries: readonly TransferredMemory[],
  config: ResolvedConfig,
  cwd: string = process.cwd(),
  now: Date = new Date(),
): { added: number; skipped: number } {
  const file = memoryFilePath(scope, config, cwd)
  const existing = readMemoryFile(file, scope)
  const seen = new Set(existing.map(entry => entry.text))
  let added = 0
  let skipped = 0
  for (const entry of entries) {
    const text = normalizeMemoryText(entry.text)
    if (text === '' || text.length > MAX_MEMORY_LENGTH || seen.has(text)) {
      skipped += 1
      continue
    }
    const at = entry.at ?? now.toISOString()
    existing.push(Object.freeze({ scope, text, at, file }))
    seen.add(text)
    added += 1
  }
  if (added > 0) {
    const kept = existing.length > MAX_STORED_ENTRIES ? existing.slice(existing.length - MAX_STORED_ENTRIES) : existing
    writeMemoryFile(file, kept)
  }
  return { added, skipped }
}

/**
 * Resolve an export/import path inside this workspace's data directory.
 * @param cwd - session directory.
 * @param path - destination or source; omitted uses the default.
 * @returns an absolute path.
 */
export function memoryTransferPath(cwd: string, path?: string): string {
  const name = path?.trim()
  if (name && !process.env['DSH_HOME']) return checkedDataPath(cwd, name)
  return workspaceDataPath(cwd, name || 'memory-export.md')
}

/**
 * Write a portable Markdown export atomically.
 * @param config - resolved plugin config.
 * @param cwd - session directory.
 * @param scope - one scope, or both.
 * @param path - destination; defaults to `memory-export.md` in workspace data.
 * @returns the written path and entry count.
 * @throws TypeError when the document exceeds {@link MAX_TRANSFER_BYTES}.
 */
export function exportMemoryToFile(
  config: ResolvedConfig,
  cwd: string = process.cwd(),
  scope?: MemoryScope,
  path?: string,
): ExportMemoryResult {
  const set = loadMemory(config, cwd)
  const entries = scope === undefined ? set.all.length : scope === 'project' ? set.project.length : set.user.length
  const content = formatMemoryExport(set, scope)
  if (Buffer.byteLength(content, 'utf8') > MAX_TRANSFER_BYTES) {
    throw new TypeError(`memory export exceeds ${String(MAX_TRANSFER_BYTES)} bytes`)
  }
  const file = memoryTransferPath(cwd, path)
  writeAtomic(file, content)
  return { path: file, entries }
}

/**
 * Import a portable Markdown export. The target scope defaults to each
 * section's scope; `scope` overrides every entry into one store.
 * @param config - resolved plugin config.
 * @param cwd - session directory.
 * @param path - source document.
 * @param scope - optional single target scope.
 * @returns added/skipped counts and the resolved path.
 * @throws TypeError when the file is missing or too large.
 */
export function importMemoryFromFile(
  config: ResolvedConfig,
  cwd: string = process.cwd(),
  path?: string,
  scope?: MemoryScope,
): ImportMemoryResult {
  const file = memoryTransferPath(cwd, path)
  let content: string
  try {
    content = readFileSync(file, 'utf8')
  } catch (error) {
    throw new TypeError(`could not read ${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_TRANSFER_BYTES) {
    throw new TypeError(`memory import exceeds ${String(MAX_TRANSFER_BYTES)} bytes`)
  }
  const parsed = parseMemoryTransfer(content)
  const groups: Record<MemoryScope, TransferredMemory[]> = { project: [], user: [] }
  for (const entry of parsed) {
    groups[scope ?? entry.scope].push(entry)
  }
  let added = 0
  let skipped = 0
  for (const target of ['project', 'user'] as const) {
    if (groups[target].length === 0) continue
    const result = importMemory(target, groups[target], config, cwd)
    added += result.added
    skipped += result.skipped
  }
  return { added, skipped, path: file }
}

/**
 * Remove common credential shapes before an entry is persisted.
 * @param text - raw input.
 * @returns text with recognized secrets replaced by a stable marker.
 */
export function redactSecrets(text: string): string {
  return replaceSecrets(text, (_, kind) => kind === 'credential' ? '[redacted]' : `[redacted ${kind}]`)
}

/**
 * Normalize raw memory input: redact, then collapse to one line.
 * @param raw - raw text from a command or the model.
 * @returns a single safe line, or `''` when nothing remains.
 */
export function sanitizeMemoryText(raw: string): string {
  return sanitizeRuleText(raw)
}

function normalizeMemoryText(raw: string): string {
  return sanitizeMemoryText(redactSecrets(raw))
}

function escapeClosingTag(text: string): string {
  return text.replace(new RegExp(`</${MEMORY_TAG}>`, 'giu'), `<\\/${MEMORY_TAG}>`)
}

/** Rewrite a file atomically; an empty set removes the file instead. */
function writeMemoryFile(file: string, entries: readonly MemoryEntry[]): void {
  if (entries.length === 0) {
    removeFile(file)
    return
  }
  const content = entries.map(entry => JSON.stringify({ at: entry.at, text: entry.text } satisfies MemoryRecord)).join('\n')
  writeAtomic(file, `${content}\n`)
}

function removeFile(file: string): void {
  try {
    rmSync(file, { force: true })
  } catch {
    // Leave the bytes in place; the caller reports only what it removed.
  }
}
