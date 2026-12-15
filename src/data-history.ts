import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { openDatabase } from './database.js'
import { redactSecrets } from './memory.js'
import { sanitizePastedText } from './terminal/components/text.js'

export interface HistoryItem {
  id: string
  title: string
  cwd: string
  updatedAt: number
  events: number
  archived: boolean
  active: boolean
}

interface HistoryOptions {
  query?: string
  archived?: boolean
  offset?: number
  limit?: number
}

function hasSessions(db: DatabaseSync): boolean {
  return db.prepare(`SELECT count(*) AS n FROM sqlite_schema
    WHERE type = 'table' AND name IN ('sessions', 'session_events')`).get()?.n === 2
}

function metadata(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS session_history (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id), label TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0, 1))
  ) STRICT`)
}

/** Match the persistence writer's ownership rule, including claims left behind after a crash. */
function active(pid: number | null): boolean {
  if (pid === null) return false
  try {
    process.kill(pid, 0)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ESRCH') return false
    if (code !== 'EPERM') throw error
  }
  return true
}

function clean(text: string): string {
  return redactSecrets(sanitizePastedText(text))
    .replace(/\bdata:[^\s,]*;base64,[A-Za-z0-9+/=_-]+/giu, '[attachment]')
    .replace(/\s+/gu, ' ').trim()
}

function excerpt(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '') + '…'
}

// Keep tool arguments, reasoning, replay state and binary blocks inside SQLite. A replacement
// event changes the model's context, but adds no new message to the original transcript.
const messageText = `
  SELECT CASE event ->> '$.type' WHEN 'user/message' THEN 'user' ELSE 'assistant' END AS role,
    (SELECT group_concat(part.value ->> '$.text', '')
      FROM json_each(event, CASE event ->> '$.type'
        WHEN 'user/message' THEN '$.data.content' ELSE '$.data.message.content' END) AS part
      WHERE part.type = 'object' AND part.value ->> '$.type' = 'text'
        AND json_type(part.value, '$.text') = 'text'
        AND ltrim(part.value ->> '$.text') NOT GLOB '<attachment id=*') AS text
  FROM session_events
  WHERE session_id = ? AND json_valid(event)
    AND event ->> '$.surfaceOp.op' IS NOT 'replace'
    AND (event ->> '$.type' = 'assistant/message'
      OR (event ->> '$.type' = 'user/message' AND event ->> '$.data.source.kind' = 'user'))`

function* messages(statement: StatementSync, id: string) {
  for (const row of statement.iterate(id)) {
    if (!row.text) continue
    const text = clean(String(row.text))
    if (text) yield { role: String(row.role), text }
  }
}

function firstMessage(statement: StatementSync, id: string, needle?: string): string | undefined {
  for (const { text } of messages(statement, id)) {
    if (!needle || text.toLowerCase().includes(needle)) return text
  }
}

/** Recent conversation prose in reading order, regardless of archive status. */
export function previewHistory(id: string): Array<{ role: string; text: string }> {
  const db = openDatabase()
  try {
    if (!hasSessions(db)) return []
    const preview = []
    for (const { role, text } of messages(db.prepare(`${messageText} ORDER BY seq DESC`), id)) {
      preview.push({ role, text: excerpt(text, 1200) })
      if (preview.length === 10) break
    }
    return preview.reverse()
  } finally { db.close() }
}

// The same last-event timestamp orders the data center and the launcher's -c shortcut.
const activity = `max(s.header ->> '$.createdAt', coalesce(CASE WHEN json_valid(t.event) THEN t.event ->> '$.time' END, 0))`
const historyTables = `FROM sessions s LEFT JOIN session_history h ON h.session_id = s.id
  LEFT JOIN session_events t ON t.session_id = s.id AND t.seq = s.event_count - 1`

/** Only inspect messages for the newest eligible candidates, not every session at startup. */
export function latestSessionIn(cwd: string): string | undefined {
  const db = openDatabase()
  try {
    if (!hasSessions(db)) return
    metadata(db)
    const candidates = db.prepare(`SELECT s.id, s.owner_pid ${historyTables}
      WHERE coalesce(h.archived, 0) = 0 AND s.event_count > 0 AND json_valid(s.header)
        AND s.header ->> '$.cwd' = ? AND s.header ->> '$.origin' IS NOT 'subagent'
      ORDER BY ${activity} DESC, s.header ->> '$.createdAt' DESC, s.id`)
    const message = db.prepare(`SELECT 1 FROM session_events WHERE session_id = ? AND json_valid(event)
      AND event ->> '$.type' = 'user/message' AND event ->> '$.data.source.kind' = 'user' LIMIT 1`)
    for (const row of candidates.iterate(cwd)) {
      if (!active(row.owner_pid as number | null) && message.get(row.id!)) return String(row.id)
    }
  } finally { db.close() }
}

/** Browse the installation across workspaces. Filter on redacted prose before paging search results. */
export function listHistory({ query = '', archived = false, offset = 0, limit = 50 }: HistoryOptions = {}): HistoryItem[] {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError('History offset and limit must be non-negative integers')
  }
  if (!limit) return []
  const needle = query.trim().toLowerCase()
  const db = openDatabase()
  try {
    if (!hasSessions(db)) return []
    metadata(db)
    // Sort only session metadata. Each timestamp lookup is a single seek to the durable tail.
    const sessions = db.prepare(`SELECT s.id, s.event_count, s.owner_pid, h.label, s.header ->> '$.cwd' AS cwd,
        ${activity} AS updated ${historyTables}
      WHERE coalesce(h.archived, 0) = ? AND json_valid(s.header)
      ORDER BY updated DESC, s.id LIMIT ? OFFSET ?`)
    const title = db.prepare(`SELECT event ->> '$.data.title' AS title FROM session_events
      WHERE session_id = ? AND instr(event, '"session/title"') AND json_valid(event)
        AND event ->> '$.type' = 'session/title' ORDER BY seq DESC LIMIT 1`)
    const prompts = db.prepare(`${messageText} AND event ->> '$.type' = 'user/message' ORDER BY seq`)
    const search = needle ? db.prepare(`${messageText} ORDER BY seq DESC`) : undefined
    const items: HistoryItem[] = []
    for (const row of sessions.iterate(Number(archived), search ? -1 : limit, search ? 0 : offset)) {
      const id = String(row.id)
      const cwd = String(row.cwd ?? '')
      const label = clean(String(row.label ?? ''))
      const original = label && !search ? '' : clean(String(title.get(id)?.title ?? ''))
      if (search) {
        if (![id, cwd, label, original].some(field => field.toLowerCase().includes(needle))
          && !firstMessage(search, id, needle)) continue
        if (offset > 0) { offset--; continue }
      }
      const display = label || original || firstMessage(prompts, id) || clean(id)
      items.push({
        id, cwd, title: excerpt(display, 120), updatedAt: Number(row.updated), events: Number(row.event_count),
        archived, active: active(row.owner_pid as number | null),
      })
      if (items.length === limit) break
    }
    return items
  } finally { db.close() }
}

/** Serialize the ownership check with DSH's writer acquisition. Only the side table is mutable. */
function update(id: string, field: 'archived' | 'label', value: number | string | null): void {
  const db = openDatabase()
  try {
    db.exec('BEGIN IMMEDIATE')
    const session = hasSessions(db) && db.prepare('SELECT owner_pid FROM sessions WHERE id = ?').get(id)
    if (!session) throw new Error('Session not found')
    if (field === 'archived' && value === 1 && active(session.owner_pid as number | null)) {
      throw new Error('Cannot archive an active session')
    }
    metadata(db)
    db.prepare(`INSERT INTO session_history(session_id, ${field}) VALUES (?, ?)
      ON CONFLICT(session_id) DO UPDATE SET ${field} = excluded.${field}`).run(id, value)
    db.exec('COMMIT')
  } finally { db.close() }
}

export function archiveHistory(id: string, archived: boolean): void {
  update(id, 'archived', Number(archived))
}

/** Clearing a label reveals the original DSH title or first user prompt. */
export function labelHistory(id: string, label: string): void {
  update(id, 'label', clean(label) || null)
}
