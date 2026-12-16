/**
 * The editor and /history share a redacted, workspace-scoped SQL history.
 * @module dsh-pi/terminal/chat/prompt-history
 */

import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { openDatabase } from '../../database.js'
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

export class PromptHistory {
  private readonly db
  private readonly workspace: string

  constructor(cwd: string, home?: string) {
    this.workspace = createHash('sha256').update(resolve(cwd)).digest('hex')
    this.db = openDatabase(home)
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS prompt_history (
        seq INTEGER PRIMARY KEY, workspace TEXT NOT NULL, prompt TEXT NOT NULL, UNIQUE(workspace, prompt)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS prompt_order ON prompt_history(workspace, seq DESC)`)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  load(limit = MAX_PROMPT_HISTORY): string[] {
    return this.db.prepare('SELECT prompt FROM prompt_history WHERE workspace=? ORDER BY seq DESC LIMIT ?')
      .all(this.workspace, limit).map(row => redactSecrets(String(row.prompt)))
  }

  append(text: string): void {
    if (text.trim()) this.save([redactSecrets(text.trim())])
  }

  private save(entries: readonly string[]): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const insert = this.db.prepare('INSERT OR REPLACE INTO prompt_history(workspace, prompt) VALUES (?, ?)')
      for (const text of entries) insert.run(this.workspace, text)
      this.db.prepare(`DELETE FROM prompt_history WHERE workspace=? AND seq <= (
        SELECT seq FROM prompt_history WHERE workspace=? ORDER BY seq DESC LIMIT 1 OFFSET ?
      )`).run(this.workspace, this.workspace, MAX_PROMPT_HISTORY)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Import old JSONL once into empty history. Never move old prompts ahead of new submissions. */
  importLegacy(content: string): number {
    if (this.load(1).length) return 0
    const prompts = new Set<string>()
    for (const line of content.split('\n')) {
      let item: unknown
      try { item = JSON.parse(line) } catch { continue }
      const text = typeof item === 'object' && item && 'text' in item ? item.text : item
      if (typeof text !== 'string' || !text.trim()) continue
      const prompt = redactSecrets(text.trim())
      prompts.delete(prompt)
      prompts.add(prompt)
      if (prompts.size > MAX_PROMPT_HISTORY) prompts.delete(prompts.values().next().value!)
    }
    this.save([...prompts])
    return prompts.size
  }

  delete(text: string): void {
    this.db.prepare('DELETE FROM prompt_history WHERE workspace=? AND prompt=?').run(this.workspace, redactSecrets(text.trim()))
  }

  clear(): void {
    this.db.prepare('DELETE FROM prompt_history WHERE workspace=?').run(this.workspace)
  }

  close(): void { this.db.close() }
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
