import { createHash, randomUUID } from 'node:crypto'
import {
  chmodSync, closeSync, constants, copyFileSync, createReadStream, lstatSync, mkdirSync, mkdtempSync,
  openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { assertDatabaseSchema, ensureDatabaseSchema, openDatabase } from '../../shared/runtime/database.js'
import { checkedDataPath } from '../../shared/config/data-paths.js'
import { stageCatalogRestore } from '../sqlite/sqlite-catalog.js'
import { verifyCredentialKey } from '../sqlite/sqlite-credentials.js'
import { isProcessAlive } from '../../shared/text/utils.js'

export type BackupInfo = { id: string; createdAt: number; bytes: number }

type Manifest = {
  format: 'dsh-pi-v1'
  nonce: string
  createdAt: number
  bytes: number
  sha256: string
}

const database = 'dsh-pi.sqlite'
const validId = /^[0-9a-f]{32}$/u

function storage() {
  if (!process.env.DSH_HOME) throw new Error('DSH_HOME is not initialized')
  mkdirSync(process.env.DSH_HOME, { recursive: true, mode: 0o700 })
  const home = realpathSync(process.env.DSH_HOME)
  const root = checkedDataPath(home, 'backups', home)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  return { home, root }
}

function backupDirectory(root: string, id: string): string {
  if (typeof id !== 'string' || !validId.test(id)) throw new Error('Invalid backup id')
  const dir = join(root, id)
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Invalid or missing backup directory')
  return dir
}

// Bind the manifest (including its timestamp and database digest) to the selected id.
function manifestId(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

function readManifest(dir: string, id: string): Manifest | undefined {
  const file = join(dir, 'manifest.json')
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 1024) return
  const text = readFileSync(file, 'utf8')
  if (manifestId(text) !== id) return
  let record: Manifest
  try { record = JSON.parse(text) } catch { return }
  if (record?.format !== 'dsh-pi-v1' || typeof record.nonce !== 'string'
    || !Number.isSafeInteger(record.createdAt) || record.createdAt <= 0
    || !Number.isSafeInteger(record.bytes) || record.bytes <= 0
    || typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(record.sha256)) return
  return record
}

export function listBackups(): BackupInfo[] {
  const { root } = storage()
  const result: BackupInfo[] = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const id = entry.name
    if (!validId.test(id) || !entry.isDirectory()) continue
    const dir = join(root, id)
    const stat = lstatSync(join(dir, database), { throwIfNoEntry: false })
    const bytes = stat?.isFile() && stat.nlink === 1 ? stat.size : 0
    const record = readManifest(dir, id)
    // A broken snapshot must still be selectable for deletion.
    result.push({ id, createdAt: record?.bytes === bytes ? record.createdAt : 0, bytes })
  }
  return result.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
}

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

function table(db: DatabaseSync, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ? COLLATE NOCASE").get(name)
}

function checkIntegrity(db: DatabaseSync, home: string, label: string): void {
  if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('Backup failed SQLite integrity checks')
  }
  assertDatabaseSchema(db, label)
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger', 'view')").get()
    || db.prepare("SELECT 1 FROM pragma_table_list WHERE type = 'virtual'").get()) {
    throw new Error('Unexpected schema in backup')
  }
  verifyCredentialKey(db, home)
}

async function snapshot(source: DatabaseSync, home: string, root: string): Promise<BackupInfo> {
  const dir = mkdtempSync(join(root, '.creating-'))
  try {
    const file = join(dir, database)
    closeSync(openSync(file, 'wx', 0o600))
    // SQLite's online backup includes committed pages that only exist in the WAL.
    await backup(source, file)
    const db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA journal_mode=DELETE')
      checkIntegrity(db, home, file)
    } finally {
      db.close()
    }
    const createdAt = Date.now()
    const bytes = lstatSync(file).size
    const record: Manifest = { format: 'dsh-pi-v1', nonce: randomUUID(), createdAt, bytes, sha256: await digest(file) }
    const text = JSON.stringify(record) + '\n'
    const id = manifestId(text)
    writeFileSync(join(dir, 'manifest.json'), text, { flag: 'wx', mode: 0o600, flush: true })
    renameSync(dir, join(root, id))
    return { id, createdAt, bytes }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

// A same-process SQLite busy wait would block the event loop that must finish the rollback snapshot.
const restoring = new Set<string>()

export async function createBackup(): Promise<BackupInfo> {
  const { home, root } = storage()
  if (restoring.has(home)) throw new Error('Database restore in progress')
  const db = openDatabase(home)
  try {
    return await snapshot(db, home, root)
  } finally {
    db.close()
  }
}

async function validate(home: string, dir: string, id: string, stage?: string): Promise<BackupInfo> {
  const record = readManifest(dir, id)
  if (!record) throw new Error('Invalid backup manifest')
  const source = join(dir, database)
  const stat = lstatSync(source, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size !== record.bytes || readdirSync(dir).length !== 2) {
    throw new Error('Invalid backup database or unexpected sidecar files')
  }
  // Verify the exact private copy that will be installed, even if the original is replaced mid-restore.
  if (stage) {
    copyFileSync(source, stage, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    chmodSync(stage, 0o600)
  }
  const file = stage ?? source
  if (await digest(file) !== record.sha256) throw new Error('Backup digest mismatch')
  const db = new DatabaseSync(file, { readOnly: !stage })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY')
    if (db.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete') throw new Error('Expected a standalone backup')
    checkIntegrity(db, home, source)
    if (stage) ensureDatabaseSchema(db, stage)
    if (stage) {
      db.exec('BEGIN IMMEDIATE')
      if (table(db, 'sessions')) db.exec('UPDATE sessions SET owner_pid=NULL, owner_token=NULL WHERE owner_pid IS NOT NULL')
      if (table(db, 'credential_writer')) db.exec('DELETE FROM credential_writer')
      stageCatalogRestore(db)
      db.exec('COMMIT')
    }
  } finally {
    db.close()
  }
  return { id, createdAt: record.createdAt, bytes: record.bytes }
}

export async function verifyBackup(id: string): Promise<BackupInfo> {
  const { home, root } = storage()
  return validate(home, backupDirectory(root, id), id)
}

function requireOffline(db: DatabaseSync): void {
  for (const [name, column] of [['sessions', 'owner_pid'], ['credential_writer', 'pid']] as const) {
    if (!table(db, name)) continue
    for (const { pid } of db.prepare(`SELECT DISTINCT ${column} AS pid FROM ${name} WHERE ${column} IS NOT NULL`).iterate()) {
      if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('Invalid database owner')
      if (!isProcessAlive(pid)) continue
      throw new Error('Restore requires an offline database. Close active sessions and credential writers first.')
    }
  }
}

/** The launcher holds its exclusive installation lease until the restored catalog is projected. */
export async function restoreBackup(id: string): Promise<{ rollback: BackupInfo }> {
  const { home, root } = storage()
  const source = backupDirectory(root, id)
  if (restoring.has(home)) throw new Error('Database restore in progress')
  const dir = mkdtempSync(join(home, '.restore-'))
  const stage = join(dir, database)
  restoring.add(home)
  try {
    await validate(home, source, id, stage)
    const live = openDatabase(home)
    let rollback: BackupInfo
    try {
      // Leaving WAL checkpoints all committed pages and requires every other connection to close.
      // Keep SQLite's exclusive lock through the rollback snapshot without an open write transaction.
      live.exec('PRAGMA busy_timeout=0; PRAGMA journal_mode=DELETE; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT')
      requireOffline(live)
      rollback = await snapshot(live, home, root)
    } finally {
      live.close()
    }
    const destination = join(home, database)
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (lstatSync(destination + suffix, { throwIfNoEntry: false })) throw new Error('Database is busy')
    }
    // Both databases are self-contained. A single same-filesystem rename is the commit point.
    renameSync(stage, destination)
    return { rollback }
  } finally {
    restoring.delete(home)
    rmSync(dir, { recursive: true, force: true })
  }
}

export function deleteBackup(id: string): void {
  const { home, root } = storage()
  if (restoring.has(home)) throw new Error('Database restore in progress')
  rmSync(backupDirectory(root, id), { recursive: true })
}
