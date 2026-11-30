/**
 * Searchable prompt history for the terminal's `/history` picker, persisted as
 * redacted JSONL under the project's `.dsh-pi` directory so it survives a
 * restart. The editor's own up/down history is seeded from the same entries.
 * @module dsh-pi/terminal/chat/prompt-history
 */

import { existsSync, readFileSync } from 'node:fs'
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { redactSecrets } from '../../memory.js'

/** Newest-first entries retained for the picker. */
export const MAX_PROMPT_HISTORY = 100

/**
 * Record one submitted prompt, moving a duplicate to the front.
 *
 * @param history - current newest-first history.
 * @param text - submitted prompt text.
 * @param limit - maximum retained entries.
 * @returns a new history array; empty/duplicate-consecutive input is unchanged.
 */
export function rememberPrompt(
  history: readonly string[],
  text: string,
  limit = MAX_PROMPT_HISTORY,
): string[] {
  const trimmed = text.trim()
  if (trimmed === '') return [...history]
  if (history[0] === trimmed) return [...history]
  return [trimmed, ...history.filter(entry => entry !== trimmed)].slice(0, Math.max(1, limit))
}

/** Persisted history file under one workspace's `.dsh-pi` directory. */
export function promptHistoryFilePath(cwd: string): string {
  return join(cwd, '.dsh-pi', 'history.jsonl')
}

/**
 * Read persisted history, newest first.
 *
 * Accepts both `{text}` records and bare JSON string lines; malformed lines are
 * skipped. Newer entries win duplicate elimination.
 *
 * @param file - JSONL history path.
 * @param limit - maximum returned entries.
 * @returns newest-first prompts, or an empty array when the file is unreadable.
 */
export function loadPromptHistory(file: string, limit = MAX_PROMPT_HISTORY): string[] {
  let content: string
  try {
    if (!existsSync(file)) return []
    content = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const entries: string[] = []
  for (const line of content.split('\n')) {
    if (line.trim() === '') continue
    try {
      const parsed: unknown = JSON.parse(line)
      const text = typeof parsed === 'string'
        ? parsed
        : typeof parsed === 'object' && parsed !== null && 'text' in parsed
          ? (parsed as { text?: unknown }).text
          : undefined
      if (typeof text === 'string' && text.trim() !== '') entries.push(text)
    } catch {
      // A malformed or partially written line is ignored, like other stores.
    }
  }
  let history: string[] = []
  for (const text of entries) history = rememberPrompt(history, text, limit)
  return history
}

/** Serializes writes so an append and a prune cannot interleave. */
let historyQueue: Promise<void> = Promise.resolve()

/** Queue one file mutation behind every earlier mutation. */
function enqueue(task: () => Promise<void>): Promise<void> {
  const next = historyQueue.then(task, task)
  historyQueue = next.catch(() => {})
  return next
}

/** Number of appends between best-effort file prunes. */
const PRUNE_EVERY_APPENDS = 50
let appendsSincePrune = 0

/**
 * Append one prompt after secret redaction.
 * @param file - JSONL history path.
 * @param text - submitted prompt text.
 * @returns a promise settling after the append (or failure) is absorbed.
 */
export function appendPromptHistory(file: string, text: string): Promise<void> {
  const trimmed = text.trim()
  if (trimmed === '') return Promise.resolve()
  return enqueue(async () => {
    try {
      await mkdir(dirname(file), { recursive: true })
      await appendFile(file, `${JSON.stringify({ at: Date.now(), text: redactSecrets(trimmed) })}\n`, 'utf8')
      appendsSincePrune += 1
      if (appendsSincePrune >= PRUNE_EVERY_APPENDS) {
        appendsSincePrune = 0
        await pruneFile(file)
      }
    } catch {
      // History is advisory; a read-only workspace must not fail a submission.
    }
  })
}

/** Unqueued prune used from the append task itself. */
async function pruneFile(file: string, limit = MAX_PROMPT_HISTORY * 5): Promise<void> {
  try {
    const content = await readFile(file, 'utf8')
    const lines = content.split('\n').filter(line => line.trim() !== '')
    if (lines.length <= limit) return
    const kept = `${lines.slice(-limit).join('\n')}\n`
    const temporary = `${file}.${String(process.pid)}.tmp`
    await writeFile(temporary, kept, 'utf8')
    await rename(temporary, file)
  } catch {
    // Pruning is opportunistic; the append path remains authoritative.
  }
}

/**
 * Keep only the newest entries in the persisted file.
 * @param file - JSONL history path.
 * @param limit - maximum retained records.
 * @returns a promise settling after the queued prune.
 */
export function prunePromptHistory(
  file: string,
  limit = MAX_PROMPT_HISTORY * 5,
): Promise<void> {
  return enqueue(() => pruneFile(file, limit))
}

/**
 * Delete the persisted history file.
 * @param file - JSONL history path.
 * @returns a promise settling after removal (or failure) is absorbed.
 */
export function clearPromptHistory(file: string): Promise<void> {
  return enqueue(async () => {
    try {
      await rm(file, { force: true })
    } catch {
      // A read-only workspace keeps the old file; the in-memory clear still applies.
    }
  })
}

/**
 * Remove every persisted record whose redacted text matches one prompt.
 * @param file - JSONL history path.
 * @param text - the prompt selected in the live history list.
 * @returns a promise settling after the rewrite (or failure) is absorbed.
 */
export function deletePromptHistoryEntry(file: string, text: string): Promise<void> {
  const target = redactSecrets(text.trim())
  return enqueue(async () => {
    try {
      const content = await readFile(file, 'utf8')
      const lines = content.split('\n').filter(line => line.trim() !== '')
      const kept = lines.filter((line) => {
        try {
          const parsed: unknown = JSON.parse(line)
          const stored = typeof parsed === 'string'
            ? parsed
            : typeof parsed === 'object' && parsed !== null && 'text' in parsed
              ? (parsed as { text?: unknown }).text
              : undefined
          return stored !== target
        } catch {
          return true
        }
      })
      if (kept.length === lines.length) return
      const temporary = `${file}.${String(process.pid)}.tmp`
      await writeFile(temporary, kept.length === 0 ? '' : `${kept.join('\n')}\n`, 'utf8')
      await rename(temporary, file)
    } catch {
      // Deleting one advisory record must never fail the command.
    }
  })
}

/**
 * Position of one prompt in the full newest-first history.
 * @param history - newest-first history.
 * @param text - prompt selected in a (possibly filtered) view.
 * @returns the 1-based position, or 0 when it is no longer present.
 */
export function promptHistoryPosition(history: readonly string[], text: string): number {
  const index = history.indexOf(text)
  return index < 0 ? 0 : index + 1
}

/**
 * Filter prompt history by a case-insensitive substring.
 * @param history - newest-first history.
 * @param query - typed filter; empty returns every entry.
 * @returns matching prompts in history order.
 */
export function filterPromptHistory(history: readonly string[], query: string): string[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return [...history]
  return history.filter(entry => entry.toLowerCase().includes(needle))
}
