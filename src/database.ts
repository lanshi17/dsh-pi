import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Header identity of the launcher-owned SQLite database (`DSPI`). */
export const DATABASE_APPLICATION_ID = 0x44535049

/** Shape of the launcher-owned database; incompatible schemas are refused, never reset. */
export const DATABASE_SCHEMA_VERSION = 1

const KNOWN_TABLES = new Set([
  'sessions', 'session_events', 'session_history',
  'credentials', 'credential_writer',
  'inbound_tasks', 'inbound_task_dedupe',
  'prompt_history', 'model_presets',
  'catalog_projection', 'model_settings', 'providers', 'models',
])

interface SchemaState {
  readonly applicationId: number
  readonly version: number
  readonly tables: readonly string[]
}

function schemaState(db: DatabaseSync): SchemaState {
  const applicationId = Number(db.prepare('PRAGMA application_id').get()?.application_id ?? 0)
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
  const tables = db.prepare(`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all().map(row => String(row.name))
  return { applicationId, version, tables }
}

/**
 * Accept an empty, legacy unversioned dsh-pi database, or this build's exact schema.
 * A newer schema, a foreign database or an unknown legacy table is refused before
 * any service can read or mutate it.
 * @param db - open application database.
 * @param label - file or operation label used in diagnostics.
 */
export function assertDatabaseSchema(db: DatabaseSync, label = 'database'): void {
  const { applicationId, version, tables } = schemaState(db)
  if (applicationId === 0 && version === 0) {
    const unknown = tables.find(table => !KNOWN_TABLES.has(table))
    if (unknown !== undefined) throw new Error(`Refusing unrelated SQLite database at ${label}: unknown table ${unknown}`)
    return
  }
  if (applicationId !== DATABASE_APPLICATION_ID) throw new Error(`Refusing SQLite database owned by another application at ${label}`)
  if (version > DATABASE_SCHEMA_VERSION) {
    throw new Error(`SQLite database schema v${version} at ${label} is newer than supported v${DATABASE_SCHEMA_VERSION}; upgrade dsh-pi or restore a backup`)
  }
  if (version < DATABASE_SCHEMA_VERSION) {
    throw new Error(`SQLite database schema v${version} at ${label} has no upgrade path in this build; restore a backup with the matching version`)
  }
}

/**
 * Validate and stamp a new, legacy or current database with this build's identity.
 * Callers that already hold a write transaction may call this inside it.
 * @param db - open application database.
 * @param label - file or operation label used in diagnostics.
 */
export function ensureDatabaseSchema(db: DatabaseSync, label = 'database'): void {
  assertDatabaseSchema(db, label)
  const { applicationId, version } = schemaState(db)
  if (applicationId === 0 && version === 0) {
    db.exec(`PRAGMA application_id = ${DATABASE_APPLICATION_ID}; PRAGMA user_version = ${DATABASE_SCHEMA_VERSION}`)
  }
}

/** One connection per service, shared by all modes of this installation. */
export function openDatabase(home = process.env.DSH_HOME): DatabaseSync {
  if (!home) throw new Error('DSH_HOME is not initialized. Start with dsh-pi.')
  mkdirSync(resolve(home), { recursive: true, mode: 0o700 })
  const root = realpathSync(home)
  const file = join(root, 'dsh-pi.sqlite')
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const path = file + suffix
    if (!suffix && !lstatSync(path, { throwIfNoEntry: false })) {
      try { closeSync(openSync(path, 'wx', 0o600)) } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause
      }
    }
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (info && (!info.isFile() || info.nlink !== 1)) throw new Error(`Refusing redirected database: ${path}`)
  }
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA temp_store=MEMORY')
    assertDatabaseSchema(db, file)
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF`)
    // Only a new or unversioned database needs a write transaction; a live
    // connection may already hold the writer lock while an unrelated service opens.
    const state = schemaState(db)
    if (state.applicationId === 0 && state.version === 0) {
      db.exec('BEGIN IMMEDIATE')
      try {
        ensureDatabaseSchema(db, file)
        db.exec('COMMIT')
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
