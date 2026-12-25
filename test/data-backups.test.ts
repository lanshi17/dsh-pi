import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createBackup, deleteBackup, listBackups, restoreBackup, verifyBackup } from '../src/storage/data/data-backups.js'
import { openDatabase } from '../src/shared/runtime/database.js'
import { prepareCatalog } from '../src/storage/sqlite/sqlite-catalog.js'
import { setStoredKey } from '../src/storage/sqlite/sqlite-credentials.js'

function installation(t: TestContext): string {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-backups-'))
  const before = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    if (before === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = before
    rmSync(home, { recursive: true, force: true })
  })
  return home
}

function execute(sql: string): void {
  const db = openDatabase()
  try { db.exec(sql) } finally { db.close() }
}

function value(sql: string) {
  const db = openDatabase()
  try { return db.prepare(sql).get()?.value } finally { db.close() }
}

test('online snapshots include committed WAL pages, exclude pending writes and restore with a usable rollback', async t => {
  const home = installation(t)
  const db = openDatabase()
  try {
    db.exec(`PRAGMA wal_autocheckpoint=0; CREATE TABLE messages(value TEXT);
      INSERT INTO messages VALUES ('committed'); BEGIN IMMEDIATE; INSERT INTO messages VALUES ('pending')`)
    assert.ok(statSync(join(home, 'dsh-pi.sqlite-wal')).size > 0)
    const info = await createBackup()
    assert.deepEqual(await verifyBackup(info.id), info)
    assert.deepEqual(listBackups(), [info])
    db.exec('COMMIT')
    db.close()
    const { rollback } = await restoreBackup(info.id)
    assert.equal(value('SELECT group_concat(value) AS value FROM messages'), 'committed')
    assert.deepEqual(await verifyBackup(rollback.id), rollback)
    await restoreBackup(rollback.id)
    assert.equal(value('SELECT group_concat(value) AS value FROM messages'), 'committed,pending')
    deleteBackup(info.id)
    assert.equal(listBackups().some(item => item.id === info.id), false)
    assert.deepEqual(readdirSync(home).sort(), ['backups', 'dsh-pi.sqlite'])
  } finally {
    if (db.isOpen) db.close()
  }
})

test('restore refuses open connections and live claims, then clears captured process ownership', async t => {
  installation(t)
  execute(`CREATE TABLE sessions(owner_pid INTEGER, owner_token TEXT);
    CREATE TABLE credential_writer(slot INTEGER PRIMARY KEY, pid INTEGER);
    INSERT INTO sessions VALUES (${process.pid}, 'held'); INSERT INTO credential_writer VALUES (1, ${process.pid})`)
  const info = await createBackup()
  await assert.rejects(restoreBackup(info.id), /offline/)
  execute('DELETE FROM sessions')
  await assert.rejects(restoreBackup(info.id), /offline/)
  execute('DELETE FROM credential_writer')
  const db = openDatabase()
  try {
    db.exec('BEGIN IMMEDIATE')
    await assert.rejects(restoreBackup(info.id), /busy|locked/)
    db.exec('ROLLBACK')
    await assert.rejects(restoreBackup(info.id), /busy|locked/)
  } finally { db.close() }
  assert.deepEqual(listBackups(), [info])
  assert.equal(value('SELECT count(*) AS value FROM sessions'), 0)
  await restoreBackup(info.id)
  assert.equal(value('SELECT count(*) AS value FROM sessions WHERE owner_pid IS NULL AND owner_token IS NULL'), 1)
  assert.equal(value('SELECT count(*) AS value FROM credential_writer'), 0)
})

test('overlapping restore and maintenance refuse immediately and the restored file stays private', async t => {
  const home = installation(t)
  const info = await createBackup()
  const file = join(home, 'backups', info.id, 'dsh-pi.sqlite')
  chmodSync(file, 0o644)
  const restore = restoreBackup(info.id)
  await assert.rejects(restoreBackup(info.id), /restore in progress/)
  await assert.rejects(createBackup(), /restore in progress/)
  assert.throws(() => deleteBackup(info.id), /restore in progress/)
  const { rollback } = await restore
  assert.deepEqual(await verifyBackup(rollback.id), rollback)
  if (process.platform !== 'win32') assert.equal(statSync(join(home, 'dsh-pi.sqlite')).mode & 0o077, 0)
})

test('snapshots authenticate encrypted rows with the installation key without including it', async t => {
  const home = installation(t)
  const secret = 'test-secret-backup-only'
  setStoredKey('BACKUP_TOKEN', secret)
  const info = await createBackup()
  const file = join(home, 'credentials.key')
  const key = readFileSync(file)
  const dir = join(home, 'backups', info.id)
  assert.deepEqual(readdirSync(dir).sort(), ['dsh-pi.sqlite', 'manifest.json'])
  for (const name of readdirSync(dir)) {
    const data = readFileSync(join(dir, name))
    assert.equal(data.includes(key), false)
    assert.equal(data.includes(secret), false)
    if (process.platform !== 'win32') assert.equal(statSync(join(dir, name)).mode & 0o077, 0)
  }
  writeFileSync(file, randomBytes(32))
  await assert.rejects(verifyBackup(info.id), /credentials\.key/)
  await assert.rejects(createBackup(), /credentials\.key/)
  await assert.rejects(restoreBackup(info.id), /credentials\.key/)
  rmSync(file)
  await assert.rejects(restoreBackup(info.id), /credentials\.key/)
  assert.equal(existsSync(file), false)
  writeFileSync(file, key, { mode: 0o600 })
  assert.deepEqual(listBackups(), [info])
  assert.deepEqual(await verifyBackup(info.id), info)
})

test('changed database, injected WAL and edited or malformed manifest fail before replacement', async t => {
  const home = installation(t)
  execute('CREATE TABLE settings(value TEXT)')
  const info = await createBackup()
  execute("INSERT INTO settings VALUES ('live')")
  const dir = join(home, 'backups', info.id)
  const file = join(dir, 'dsh-pi.sqlite')
  const bytes = readFileSync(file)
  bytes[0] = 0
  writeFileSync(file, bytes)
  await assert.rejects(verifyBackup(info.id), /digest/)
  await assert.rejects(restoreBackup(info.id), /digest/)
  writeFileSync(file + '-wal', '')
  await assert.rejects(restoreBackup(info.id), /sidecar/)
  const manifest = join(dir, 'manifest.json')
  const text = JSON.parse(readFileSync(manifest, 'utf8'))
  writeFileSync(manifest, JSON.stringify({ ...text, createdAt: text.createdAt - 1 }) + '\n')
  await assert.rejects(verifyBackup(info.id), /manifest/)
  writeFileSync(manifest, '{')
  await assert.rejects(restoreBackup(info.id), /manifest/)
  assert.equal(value('SELECT value FROM settings'), 'live')
  assert.deepEqual(listBackups(), [{ ...info, createdAt: 0 }])
  deleteBackup(info.id)
  assert.deepEqual(listBackups(), [])
})

test('foreign key violations and invalid catalog data cannot become the live database', async t => {
  installation(t)
  execute(`CREATE TABLE parents(id INTEGER PRIMARY KEY);
    CREATE TABLE children(id INTEGER REFERENCES parents(id));
    PRAGMA foreign_keys=OFF; INSERT INTO children VALUES (1)`)
  await assert.rejects(createBackup(), /integrity/)
  assert.deepEqual(listBackups(), [])
  execute(`DELETE FROM children; CREATE TABLE model_settings(id TEXT PRIMARY KEY, config TEXT NOT NULL);
    INSERT INTO model_settings VALUES ('agent-default-model', '[]')`)
  const invalid = await createBackup()
  execute('DELETE FROM model_settings')
  await assert.rejects(restoreBackup(invalid.id), /catalog/)
  assert.equal(value('SELECT count(*) AS value FROM model_settings'), 0)
})

test('restored catalog takes precedence over subsequent YAML edits', async t => {
  const home = installation(t)
  const profile = join(home, 'profiles', 'dsh-pi')
  mkdirSync(profile, { recursive: true })
  const projection = join(profile, 'cordis.patch.yml')
  writeFileSync(projection, '- id: agent-default-model\n  config: { model: original }\n')
  prepareCatalog()
  const info = await createBackup()
  writeFileSync(projection, '- id: agent-default-model\n  config: { model: later }\n')
  prepareCatalog()
  await restoreBackup(info.id)
  assert.equal(prepareCatalog()[0]?.config.model, 'original')
  assert.match(readFileSync(projection, 'utf8'), /original/)
  assert.equal(prepareCatalog()[0]?.config.model, 'original')
})

test('IDs cannot escape backups and links cannot redirect reads or deletion', async t => {
  const home = installation(t)
  const info = await createBackup()
  const root = join(home, 'backups')
  for (const id of ['.', '..', '../dsh-pi.sqlite', '..\\x', info.id + '/..', info.id + '\n', home]) {
    await assert.rejects(verifyBackup(id), /Invalid backup id/)
    await assert.rejects(restoreBackup(id), /Invalid backup id/)
    assert.throws(() => deleteBackup(id), /Invalid backup id/)
  }
  const original = join(root, info.id)
  const moved = join(home, 'elsewhere')
  renameSync(original, moved)
  symlinkSync(moved, original, 'junction')
  assert.deepEqual(listBackups(), [])
  await assert.rejects(restoreBackup(info.id), /directory/)
  assert.throws(() => deleteBackup(info.id), /directory/)
  rmSync(original)
  renameSync(moved, original)
  const file = join(original, 'dsh-pi.sqlite')
  linkSync(file, moved)
  await assert.rejects(verifyBackup(info.id), /database/)
  deleteBackup(info.id)
  assert.equal(statSync(moved).size, info.bytes)
  rmSync(root, { recursive: true })
  symlinkSync(home, root, 'junction')
  await assert.rejects(createBackup(), /linked/)
  assert.throws(() => deleteBackup(info.id), /linked/)
})
