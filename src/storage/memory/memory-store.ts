/**
 * Memory store leaf: file paths, JSONL reading, loading and prompt rendering.
 *
 * This layer only reads persisted memory; mutation, transfer and vector
 * search stay in `tools/memory/memory.ts`. Security prompt assembly and tools
 * both depend on this leaf, which removes the tools-to-security cycle.
 *
 * @module dsh-pi/storage/memory/memory-store
 */

import { readFileSync } from 'node:fs'
import type { ResolvedConfig } from '../../shared/config/config.js'
import { storePath } from '../../shared/config/data-paths.js'
import { redactSecrets } from '../../shared/runtime/secrets.js'
import { sanitizeRuleText } from '../../shared/text/rule-text.js'
import { escapeClosingTag, expandHomePath, homeDirectory } from '../../shared/text/utils.js'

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

/** Normalize raw memory input: redact, then collapse to one line; raw is raw text from a command or the model; returns a single safe line, or `''` when nothing remains. */
export function sanitizeMemoryText(raw: string): string {
  return sanitizeRuleText(raw)
}

/** Redact secrets before storing or injecting one memory line; raw is raw memory text; returns a normalized, redacted line. */
export function normalizeMemoryText(raw: string): string {
  return sanitizeMemoryText(redactSecrets(raw))
}

/** Resolve the file backing one scope; scope is project or user; config is resolved plugin config; cwd is session directory used for a relative project path; returns an absolute path. */
export function memoryFilePath(
  scope: MemoryScope,
  config: ResolvedConfig,
  cwd: string,
  dshHome: string | undefined = process.env['DSH_HOME'],
  home: string = homeDirectory(),
): string {
  const configured = scope === 'project' ? config.projectMemoryPath : config.userMemoryPath
  return storePath(scope, cwd, expandHomePath(configured, home), dshHome, home)
}

/** Read one memory file; a missing, unreadable or malformed file contributes nothing: a broken store must never take down prompt assembly; file is absolute memory path; scope is scope label attached to every parsed entry; returns parsed entries in file order (oldest first). */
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

/** Load project and user memory for one session directory; config is resolved plugin config; cwd is session directory, defaults to the process directory; returns the grouped memory set. */
export function loadMemory(
  config: ResolvedConfig,
  cwd: string = process.cwd(),
  dshHome: string | undefined = process.env['DSH_HOME'],
  home: string = homeDirectory(),
): MemorySet {
  const project = readMemoryFile(memoryFilePath('project', config, cwd, dshHome, home), 'project')
  const user = readMemoryFile(memoryFilePath('user', config, cwd, dshHome, home), 'user')
  return Object.freeze({
    project: Object.freeze(project),
    user: Object.freeze(user),
    all: Object.freeze([...project, ...user]),
  })
}

/** Render memory as one system-prompt section; empty memory produces an empty string so the registry contributes nothing; newest entries win the budget; omitted entries are named so a large store cannot silently crowd the prompt; set is loaded memory; returns the complete `<dsh-pi-memory>` block or `''`. */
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
    const line = `- ${escapeClosingTag(entry.text, MEMORY_TAG)}`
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
