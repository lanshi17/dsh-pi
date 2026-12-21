/**
 * SQLite persistence for the shared inbound task queue.
 *
 * Stores queued/accepted tasks and the cross-source dedupe table in the
 * launcher's DSH SQLite database so events survive a chat restart. All calls are
 * best-effort at the queue boundary: a corrupt row or unavailable database
 * degrades to the in-memory queue.
 *
 * @module dsh-pi/task-store
 */

import type { DatabaseSync } from 'node:sqlite'
import type { LoggerLike } from './contracts.js'
import { openDatabase } from './database.js'
import type { InboundTask } from './tasks.js'

/** Persisted task lifecycle state. */
export type StoredTaskState = 'queued' | 'accepted'

/** One persisted task row. */
export interface StoredTaskRow {
  readonly key: string
  readonly task: InboundTask
  readonly state: StoredTaskState
  readonly attempts: number
  readonly expiresAt: number
}

/** One persisted dedupe entry. */
export interface StoredSeenRow {
  readonly key: string
  readonly expiresAt: number
}

/** Persistence seam consumed by TaskQueue. */
export interface TaskQueueStore {
  loadPending(nowMs: number): StoredTaskRow[]
  loadSeen(nowMs: number): StoredSeenRow[]
  saveTask(key: string, task: InboundTask, state: StoredTaskState, attempts: number, expiresAt: number, nowMs: number): void
  deleteTask(key: string): void
  saveSeen(key: string, expiresAt: number): void
  deleteSeen(key: string): void
  pruneSeen(nowMs: number): void
  close(): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseTask(payload: string): InboundTask | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return undefined
  }
  if (!isRecord(parsed)) return undefined
  const { id, source, prompt, receivedAt } = parsed
  if (typeof id !== 'string' || typeof source !== 'string' || typeof prompt !== 'string' || typeof receivedAt !== 'string') {
    return undefined
  }
  const task: InboundTask = {
    id,
    source,
    prompt,
    receivedAt,
    ...typeof parsed['title'] === 'string' ? { title: parsed['title'] } : {},
    ...isRecord(parsed['metadata']) ? { metadata: parsed['metadata'] } : {},
    ...Array.isArray(parsed['tags']) ? { tags: parsed['tags'].filter((tag): tag is string => typeof tag === 'string') } : {},
    ...Array.isArray(parsed['mentions']) ? { mentions: parsed['mentions'].filter((mention): mention is string => typeof mention === 'string') } : {},
    ...typeof parsed['level'] === 'string' ? { level: parsed['level'] } : {},
    ...isRecord(parsed['replyTo']) && typeof parsed['replyTo']['kind'] === 'string'
      ? {
          replyTo: {
            kind: parsed['replyTo']['kind'],
            ...typeof parsed['replyTo']['chatId'] === 'string' ? { chatId: parsed['replyTo']['chatId'] } : {},
            ...typeof parsed['replyTo']['messageId'] === 'string' ? { messageId: parsed['replyTo']['messageId'] } : {},
            ...typeof parsed['replyTo']['requestId'] === 'string' ? { requestId: parsed['replyTo']['requestId'] } : {},
          } as InboundTask['replyTo'],
        }
      : {},
    ...typeof parsed['idempotencyKey'] === 'string' ? { idempotencyKey: parsed['idempotencyKey'] } : {},
    ...typeof parsed['dedupeTtlMs'] === 'number' ? { dedupeTtlMs: parsed['dedupeTtlMs'] } : {},
  }
  return task
}

/** SQLite-backed {@link TaskQueueStore} using the shared DSH database. */
export class SqliteTaskStore implements TaskQueueStore {
  private readonly db: DatabaseSync

  constructor(home = process.env['DSH_HOME']) {
    this.db = openDatabase(home)
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS inbound_tasks (
        task_key TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        task_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        state TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS inbound_task_dedupe (
        dedupe_key TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS inbound_tasks_expires ON inbound_tasks (expires_at);
      CREATE INDEX IF NOT EXISTS inbound_task_dedupe_expires ON inbound_task_dedupe (expires_at);`)
    } catch (error: unknown) {
      this.db.close()
      throw error
    }
  }

  loadPending(nowMs: number): StoredTaskRow[] {
    this.db.prepare('DELETE FROM inbound_tasks WHERE expires_at <= ?').run(nowMs)
    const rows = this.db.prepare(
      'SELECT task_key, payload, state, attempts, expires_at FROM inbound_tasks ORDER BY created_at ASC, task_key ASC',
    ).all() as { task_key: string; payload: string; state: string; attempts: number; expires_at: number }[]
    const result: StoredTaskRow[] = []
    for (const row of rows) {
      const task = parseTask(row.payload)
      if (task === undefined) {
        this.db.prepare('DELETE FROM inbound_tasks WHERE task_key = ?').run(row.task_key)
        continue
      }
      result.push({
        key: row.task_key,
        task,
        state: row.state === 'accepted' ? 'accepted' : 'queued',
        attempts: Number.isSafeInteger(row.attempts) && row.attempts >= 0 ? row.attempts : 0,
        expiresAt: row.expires_at,
      })
    }
    return result
  }

  loadSeen(nowMs: number): StoredSeenRow[] {
    this.pruneSeen(nowMs)
    const rows = this.db.prepare(
      'SELECT dedupe_key, expires_at FROM inbound_task_dedupe ORDER BY expires_at ASC LIMIT 4096',
    ).all() as { dedupe_key: string; expires_at: number }[]
    return rows.map(row => ({ key: row.dedupe_key, expiresAt: row.expires_at }))
  }

  saveTask(key: string, task: InboundTask, state: StoredTaskState, attempts: number, expiresAt: number, nowMs: number): void {
    this.db.prepare(`INSERT INTO inbound_tasks
      (task_key, source, task_id, payload, state, attempts, expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(task_key) DO UPDATE SET
        source = excluded.source,
        task_id = excluded.task_id,
        payload = excluded.payload,
        state = excluded.state,
        attempts = excluded.attempts,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at`)
      .run(key, task.source, task.id, JSON.stringify(task), state, attempts, expiresAt, nowMs, nowMs)
  }

  deleteTask(key: string): void {
    this.db.prepare('DELETE FROM inbound_tasks WHERE task_key = ?').run(key)
  }

  saveSeen(key: string, expiresAt: number): void {
    this.db.prepare(`INSERT INTO inbound_task_dedupe (dedupe_key, expires_at) VALUES (?, ?)
      ON CONFLICT(dedupe_key) DO UPDATE SET expires_at = excluded.expires_at`).run(key, expiresAt)
  }

  deleteSeen(key: string): void {
    this.db.prepare('DELETE FROM inbound_task_dedupe WHERE dedupe_key = ?').run(key)
  }

  pruneSeen(nowMs: number): void {
    this.db.prepare('DELETE FROM inbound_task_dedupe WHERE expires_at <= ?').run(nowMs)
  }

  close(): void {
    this.db.close()
  }
}

/**
 * Open the SQLite store, returning undefined when the DSH database is not
 * available (for example a bare test context).
 */
export function openSqliteTaskStore(options: { readonly home?: string; readonly logger?: LoggerLike } = {}): SqliteTaskStore | undefined {
  try {
    return new SqliteTaskStore(options.home)
  } catch (error: unknown) {
    options.logger?.warn?.(`dsh-pi: persistent task store unavailable; using memory queue (${error instanceof Error ? error.message : 'unknown error'})`)
    return undefined
  }
}
