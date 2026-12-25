/**
 * Offline-ish SQLite maintenance: verify integrity, truncate the WAL and
 * remove content-addressed blobs that no live session or SQLite backup refers
 * to. The writer transaction serializes orphan collection with session writes,
 * whose blob files are created inside the same transaction that records them.
 *
 * @module dsh-pi/maintenance
 */

import { lstatSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { collectBlobRefsFromText, listBlobs, removeBlob } from '../blobs.js'
import { openDatabase } from '../../shared/runtime/database.js'

/** Results of one maintenance pass. */
export interface MaintenanceReport {
  /** `PRAGMA integrity_check` rows; a healthy database reports `['ok']`. */
  readonly integrity: readonly string[]
  /** Number of `PRAGMA foreign_key_check` rows. */
  readonly foreignKeyViolations: number
  /** Result of `PRAGMA wal_checkpoint(TRUNCATE)`. */
  readonly checkpoint: { readonly busy: number; readonly log: number; readonly checkpointed: number }
  readonly blobs: {
    readonly total: number
    readonly bytes: number
    readonly referenced: number
    readonly orphaned: number
    readonly removed: number
    readonly removedBytes: number
  }
  /** False when integrity_check or foreign_key_check reported a problem. */
  readonly ok: boolean
  /** Set when orphan deletion was skipped to avoid breaking unreadable data. */
  readonly cleanupSkipped?: string
}

const BACKUP_ID = /^[0-9a-f]{32}$/u
const DATABASE = 'dsh-pi.sqlite'

function hasTable(db: DatabaseSync, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name)
}

function collectDatabaseRefs(db: DatabaseSync, out: Set<string>): void {
  if (!hasTable(db, 'session_events')) return
  for (const row of db.prepare("SELECT event FROM session_events WHERE instr(event, '$dshBlob') > 0").iterate()) {
    if (typeof row.event === 'string') collectBlobRefsFromText(row.event, out)
  }
}

function collectBackupRefs(home: string, out: Set<string>): string | undefined {
  const root = join(home, 'backups')
  let entries: string[]
  try {
    entries = readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && BACKUP_ID.test(entry.name))
      .map(entry => entry.name)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return
    return `cannot read backup directory: ${String(cause)}`
  }
  for (const id of entries) {
    const file = join(root, id, DATABASE)
    const info = lstatSync(file, { throwIfNoEntry: false })
    if (!info) continue
    if (!info.isFile() || info.nlink !== 1) return `backup ${id} has an invalid database file`
    let backup: DatabaseSync | undefined
    try {
      backup = new DatabaseSync(file, { readOnly: true })
      collectDatabaseRefs(backup, out)
    } catch (cause) {
      return `cannot read backup ${id}: ${String(cause)}`
    } finally {
      try { backup?.close() } catch { /* best-effort close */ }
    }
  }
  return
}

function checkpoint(db: DatabaseSync): { busy: number; log: number; checkpointed: number } {
  const row = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as Record<string, unknown> | undefined
  return {
    busy: Number(row?.['busy'] ?? 0),
    log: Number(row?.['log'] ?? 0),
    checkpointed: Number(row?.['checkpointed'] ?? 0),
  }
}

/**
 * Run one maintenance pass against the installation database.
 * @param home - installation data root; defaults to `DSH_HOME`.
 * @returns integrity, WAL checkpoint and blob cleanup results.
 */
export function runMaintenance(home = process.env['DSH_HOME']): MaintenanceReport {
  if (!home) throw new Error('DSH_HOME is not initialized')
  const root = resolve(home)
  const db = openDatabase(root)
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all()
      .map(row => String(Object.values(row)[0]))
    const foreignKeyViolations = db.prepare('PRAGMA foreign_key_check').all().length
    const ok = integrity.length === 1 && integrity[0] === 'ok' && foreignKeyViolations === 0
    const refs = new Set<string>()
    let blobs = listBlobs(root)
    let orphaned = 0
    let removed = 0
    let removedBytes = 0
    let cleanupSkipped: string | undefined
    if (!ok) {
      cleanupSkipped = 'integrity check reported errors'
    } else {
      db.exec('BEGIN IMMEDIATE')
      try {
        collectDatabaseRefs(db, refs)
        const backupProblem = collectBackupRefs(root, refs)
        // Re-read under the writer lock so a blob created just before the lock is visible.
        blobs = listBlobs(root)
        if (backupProblem !== undefined) {
          cleanupSkipped = backupProblem
        } else {
          for (const entry of blobs) {
            if (refs.has(entry.hash)) continue
            orphaned += 1
            if (removeBlob(entry.hash, root)) {
              removed += 1
              removedBytes += entry.bytes
            }
          }
        }
        db.exec('COMMIT')
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    }
    const stored = new Set(blobs.map(entry => entry.hash))
    return {
      integrity,
      foreignKeyViolations,
      checkpoint: checkpoint(db),
      blobs: {
        total: blobs.length,
        bytes: blobs.reduce((total, entry) => total + entry.bytes, 0),
        referenced: [...refs].filter(hash => stored.has(hash)).length,
        orphaned,
        removed,
        removedBytes,
      },
      ok,
      ...(cleanupSkipped === undefined ? {} : { cleanupSkipped }),
    }
  } finally {
    db.close()
  }
}

/** Human-readable one-block summary for terminal surfaces. */
export function formatMaintenance(report: MaintenanceReport): string {
  const lines = [
    `SQLite integrity: ${report.integrity.join(', ') || 'unknown'}${report.foreignKeyViolations ? ` · ${String(report.foreignKeyViolations)} foreign key violation(s)` : ''}`,
    `WAL checkpoint: ${report.checkpoint.checkpointed}/${report.checkpoint.log} pages${report.checkpoint.busy ? ' (busy)' : ''}`,
    `Blobs: ${String(report.blobs.total)} (${String(report.blobs.bytes)} B) · referenced ${String(report.blobs.referenced)} · removed ${String(report.blobs.removed)} (${String(report.blobs.removedBytes)} B)`,
    ...(report.cleanupSkipped === undefined ? [] : [`Blob cleanup skipped: ${report.cleanupSkipped}`]),
  ]
  return lines.join('\n')
}
