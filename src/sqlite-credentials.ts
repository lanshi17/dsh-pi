import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { Service } from '@deepseek-ai/cordis'
import {
  CredentialProvider, credentialRef, isCredentialRefName, parseCredentialKey,
  type CredentialInfo, type CredentialKey, type CredentialRecord, type CredentialRecordEntry,
  type CredentialRecordInfo, type CredentialRef, type ResolvedCredential,
} from '@deepseek-ai/dsh-credentials'
import { openDatabase } from './database.js'
import { replaceSecrets } from './secrets.js'

type Value = string | CredentialRecord
type Entry = { value: Value; hash: string }
type Row = { id: string; hash: string; encrypted: Uint8Array }
type LaunchEnvironment = {
  getFrom(name: string, sources: readonly string[]): ResolvedCredential | undefined
}

// Creation is serialized by BEGIN IMMEDIATE. No reader needs a key until the
// first encrypted row has committed, by which time the key has been flushed.
function readKey(path: string, create: boolean): Buffer {
  let fd: number
  try {
    if (process.platform === 'win32' && lstatSync(path).isSymbolicLink()) throw new Error('Invalid credentials.key')
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    if (!create) throw new Error('Missing credentials.key. Restore the original key for this database.')
    const key = randomBytes(32)
    writeFileSync(path, key, { flag: 'wx', mode: 0o600, flush: true })
    return key
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size !== 32 || stat.nlink !== 1) throw new Error('Invalid credentials.key')
    if (process.platform !== 'win32' && (stat.uid !== process.getuid!() || (stat.mode & 0o077))) {
      throw new Error('credentials.key must be private to its owner (chmod 600)')
    }
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}

function mac(key: Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest()
}

function encode(name: string, value: Value): string {
  try {
    if (typeof value === 'string') {
      if (!value || !isCredentialRefName(name)) throw new TypeError()
    } else {
      parseCredentialKey(name)
      if (value.kind === 'api-key') {
        if (value.key !== undefined && (typeof value.key !== 'string' || !value.key)) throw new TypeError()
        if (value.env !== undefined && (!value.env || typeof value.env !== 'object' || Array.isArray(value.env))) {
          throw new TypeError()
        }
        for (const [key, item] of Object.entries(value.env ?? {})) {
          if (!isCredentialRefName(key) || typeof item !== 'string' || !item) throw new TypeError()
        }
      } else if (value.kind !== 'grant') throw new TypeError()
    }
    const text = JSON.stringify([name, value])
    if (typeof value !== 'string' && value.kind === 'grant') {
      // Reject cycles, non-finite numbers, Date, undefined and lossy toJSON hooks.
      const decoded = JSON.parse(text)[1]
      if (!Object.hasOwn(decoded, 'payload') || !isDeepStrictEqual(decoded.payload, value.payload)) throw new TypeError()
    }
    return text
  } catch {
    // Parser and serializer diagnostics can quote secrets, including property names.
    throw new TypeError('Invalid credential: expected a non-empty reference, API key record or JSON grant')
  }
}

class Cipher {
  private readonly encryption: Buffer
  private readonly index: Buffer
  private readonly digest: Buffer

  constructor(readonly master: Buffer) {
    this.encryption = mac(master, 'dsh-pi:credentials:v1:encryption')
    this.index = mac(master, 'dsh-pi:credentials:v1:index')
    this.digest = mac(master, 'dsh-pi:credentials:v1:digest')
  }

  id(name: string): string {
    return mac(this.index, name).toString('hex')
  }

  seal(name: string, value: Value): Row {
    const text = encode(name, value)
    const id = this.id(name)
    const hash = mac(this.digest, text).toString('hex')
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.encryption, nonce)
    cipher.setAAD(Buffer.from(id + hash))
    const encrypted = Buffer.concat([nonce, cipher.update(text), cipher.final(), cipher.getAuthTag()])
    return { id, hash, encrypted }
  }

  open({ id, hash, encrypted }: Row): [string, Entry] {
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.encryption, encrypted.subarray(0, 12))
      decipher.setAAD(Buffer.from(id + hash))
      decipher.setAuthTag(encrypted.subarray(-16))
      const text = decipher.update(encrypted.subarray(12, -16), undefined, 'utf8') + decipher.final('utf8')
      const [name, value] = JSON.parse(text) as [string, Value]
      if (id !== this.id(name) || hash !== mac(this.digest, text).toString('hex')) throw new Error()
      return [name, { hash, value }]
    } catch {
      throw new Error('Cannot authenticate stored credentials. Check credentials.key and the database.')
    }
  }
}

/** Authenticate a candidate database against this installation without creating a key or modifying the database. */
export function verifyCredentialKey(db: DatabaseSync, home: string): void {
  try {
    if (!db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type = 'table' AND name = 'credentials' COLLATE NOCASE").get()) return
    let cipher: Cipher | undefined
    for (const row of db.prepare('SELECT id, hash, encrypted FROM main.credentials').iterate()) {
      cipher ??= new Cipher(readKey(resolve(home, 'credentials.key'), false))
      cipher.open(row as Row)
    }
  } catch {
    throw new Error('Cannot authenticate stored credentials. Check credentials.key and the database.')
  }
}

class Store {
  readonly db = openDatabase()
  private readonly path = resolve(process.env.DSH_HOME!, 'credentials.key')
  private readonly dataVersion = this.db.prepare('PRAGMA data_version')
  private readonly token = randomUUID()
  private cipher?: Cipher
  private version?: number
  private entries = new Map<string, Entry>()

  constructor() {
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS credentials (
        id TEXT PRIMARY KEY, hash TEXT NOT NULL, encrypted BLOB NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS credential_writer (
        slot INTEGER PRIMARY KEY, pid INTEGER NOT NULL, token TEXT NOT NULL DEFAULT ''
      ) STRICT`)
      const columns = this.db.prepare('PRAGMA table_info(credential_writer)').all() as { name?: unknown }[]
      if (!columns.some(column => column.name === 'token')) {
        this.db.exec("ALTER TABLE credential_writer ADD COLUMN token TEXT NOT NULL DEFAULT ''")
      }
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  // data_version changes only on other connections. Re-read on demand as
  // well as on the notification timer, so a just-rotated token is never stale.
  read(poll = false): Map<string, Entry> {
    const version = this.dataVersion.get()!.data_version as number
    if (version === this.version) {
      if (!poll && this.entries.size && !readKey(this.path, false).equals(this.cipher!.master)) {
        throw new Error('credentials.key changed. Restore the original key for this database.')
      }
      return this.entries
    }
    const rows = this.db.prepare('SELECT id, hash, encrypted FROM credentials').all() as Row[]
    const cipher = rows.length ? new Cipher(readKey(this.path, false)) : undefined
    const entries = new Map<string, Entry>()
    for (const row of rows) {
      const [name, entry] = cipher!.open(row)
      entries.set(name, entry)
    }
    this.entries = entries
    this.cipher = cipher
    this.version = version
    return entries
  }

  write(changes: Iterable<readonly [string, Value | undefined]>, mode: 'provider' | 'import' | 'manage' = 'provider'): number {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      // Check under the write lock so a refresh cannot reserve the slot between
      // the check and a data-center edit, even on another connection.
      if (mode === 'manage' && this.writerActive()) throw new Error('A credential update is in progress. Try again later.')
      const existing = this.read()
      let cipher = this.cipher
      let count = 0
      for (const [name, value] of changes) {
        if (mode === 'import' && existing.has(name)) continue
        if (value === undefined) {
          if (!existing.has(name)) continue
          this.db.prepare('DELETE FROM credentials WHERE id = ?').run(cipher!.id(name))
        } else {
          if (mode === 'import' && typeof value !== 'string' && this.writerActive()) {
            throw new Error('A credential update is in progress. Retry the import when it finishes.')
          }
          cipher ??= new Cipher(readKey(this.path, true))
          const { id, hash, encrypted } = cipher.seal(name, value)
          this.db.prepare(`INSERT INTO credentials (id, hash, encrypted) VALUES (?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET hash = excluded.hash, encrypted = excluded.encrypted`).run(id, hash, encrypted)
        }
        count++
      }
      this.db.exec('COMMIT')
      if (count) this.version = undefined
      return count
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  private writerActive(): boolean {
    const owner = this.db.prepare('SELECT pid FROM credential_writer WHERE slot = 1').get()
    if (!owner) return false
    const pid = Number(owner.pid)
    if (!Number.isInteger(pid) || pid <= 0) {
      this.db.prepare('DELETE FROM credential_writer WHERE slot = 1 AND pid <= 0').run()
      return false
    }
    try {
      process.kill(pid, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
        this.db.prepare('DELETE FROM credential_writer WHERE slot = 1 AND pid = ?').run(pid)
        return false
      }
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    }
    return true
  }

  // A grant refresh may await a network exchange. Reserve the record writer
  // across that await without blocking SQLite writers for sessions/settings.
  async lockRecords(): Promise<void> {
    const deadline = Date.now() + 30_000
    const acquire = this.db.prepare('INSERT OR IGNORE INTO credential_writer (slot, pid, token) VALUES (1, ?, ?)')
    while (!acquire.run(process.pid, this.token).changes) {
      if (Date.now() >= deadline) throw new Error('Timed out waiting for a credential update')
      if (this.writerActive()) await delay(25)
    }
  }

  unlockRecords(): void {
    this.db.prepare('DELETE FROM credential_writer WHERE slot = 1 AND pid = ? AND token = ?').run(process.pid, this.token)
  }
}

function withStore<T>(operation: (store: Store) => T): T {
  const store = new Store()
  try {
    return operation(store)
  } finally {
    store.db.close()
  }
}

/** Replace chat secrets before durable inbox admission. Never bind pasted values to a provider's configured reference. */
export function protectChatText(text: string): string {
  let store: Store | undefined
  const refs = new Map<string, string>()
  const additions = new Map<string, string>()
  try {
    const safe = replaceSecrets(text, value => {
      if (!store) {
        store = new Store()
        for (const [name, entry] of store.read()) {
          if (/^DSH_CHAT_[A-F0-9]{16}$/u.test(name) && typeof entry.value === 'string') refs.set(entry.value, name)
        }
      }
      let ref = refs.get(value)
      if (!ref) {
        ref = `DSH_CHAT_${randomBytes(8).toString('hex').toUpperCase()}`
        refs.set(value, ref)
        additions.set(ref, value)
      }
      return `[secret ${ref}]`
    })
    if (additions.size) store!.write(additions, 'manage')
    return safe
  } catch {
    throw new Error('Could not encrypt chat secrets. Message not sent. Check /secrets and credentials.key.')
  } finally {
    store?.db.close()
  }
}

/** Import the parsed dsh-credentials-local document once, preserving newer SQL values on retries. */
export function importCredentials(document: {
  refs: ReadonlyMap<string, string>
  records: ReadonlyMap<string, CredentialRecord>
}): number {
  if (!document.refs.size && !document.records.size) return 0
  return withStore(store => store.write([...document.refs, ...document.records], 'import'))
}

/** Only persisted names and their address types, never values, hints or hashes. */
export function listStoredCredentials(): Array<{ name: string; kind: 'ref' | 'record' }> {
  return withStore(store => Array.from(store.read(), ([name, { value }]) => ({
    name, kind: typeof value === 'string' ? 'ref' as const : 'record' as const,
  })).sort((a, b) => a.name.localeCompare(b.name)))
}

/** Create or rotate a reference. Record addresses (including OAuth grants) are disjoint. */
export function setStoredKey(ref: string, value: string): void {
  if (!isCredentialRefName(ref)) throw new TypeError('Invalid credential reference. Use an environment variable name.')
  if (typeof value !== 'string' || !value.trim() || /\p{Cc}/u.test(value)) {
    throw new TypeError('Expected a non-empty, single-line API key.')
  }
  withStore(store => store.write([[ref, value]], 'manage'))
}

export function removeStoredCredential(name: string): void {
  if (!isCredentialRefName(name)) {
    try {
      parseCredentialKey(name)
    } catch {
      // The upstream parser echoes its input, which may be a pasted secret.
      throw new TypeError('Invalid credential name.')
    }
  }
  if (!withStore(store => store.write([[name, undefined]], 'manage'))) {
    throw new Error('Stored credential not found.')
  }
}

export default class SqliteCredentialProvider extends CredentialProvider {
  private readonly store = new Store()
  private seen = new Map<string, Entry>()
  private pending = Promise.resolve()
  private closed = false

  async *[Service.init]() {
    yield async () => {
      this.closed = true
      await this.pending
      this.store.db.close()
    }
    this.seen = this.store.read()
    let warned = false
    const timer = setInterval(() => {
      try {
        this.refresh(this.store.read(true))
        warned = false
      } catch {
        if (!warned) this.ctx.logger.warn('Cannot refresh credentials. Check credentials.key and the database.')
        warned = true
      }
    }, 500).unref()
    yield () => clearInterval(timer)
  }

  private refresh(next = this.store.read(), written?: string): Map<string, Entry> {
    const previous = this.seen
    if (previous === next) return next
    this.seen = next
    for (const name of new Set([...previous.keys(), ...next.keys()])) {
      if (name !== written && previous.get(name)?.hash === next.get(name)?.hash) continue
      if (isCredentialRefName(name)) this.notifyUpdated(credentialRef(name))
      else this.notifyRecordUpdated(parseCredentialKey(name))
    }
    return next
  }

  override async resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined> {
    const stored = this.refresh().get(ref)?.value
    if (typeof stored === 'string') return { value: stored, source: 'file' }
    const env = this.ctx.get('launchEnvironment') as LaunchEnvironment | undefined
    const inherited = env ? env.getFrom(ref, ['process'])?.value : process.env[ref]
    if (inherited) return { value: inherited, source: 'env' }
    const fallback = env?.getFrom(ref, ['project-env', 'user-env'])
    if (fallback?.value) return { value: fallback.value, source: fallback.source }
  }

  override async describe(ref: CredentialRef): Promise<CredentialInfo> {
    const resolved = await this.resolve(ref)
    if (!resolved) return { configured: false, writable: true }
    const { source } = resolved
    return { configured: true, writable: true, source, ...source === 'file' ? { masked: '••••••••' } : {} }
  }

  private change(name: string, value: Value | undefined): void {
    if (this.store.write([[name, value]])) this.refresh(this.store.read(), name)
  }

  override async set(ref: CredentialRef, value: string): Promise<void> {
    if (this.closed) throw new Error('Credential provider is disposed')
    if (!value) throw new TypeError('An empty credential cannot be stored; use unset instead')
    this.change(ref, value)
  }

  override async unset(ref: CredentialRef): Promise<void> {
    if (this.closed) throw new Error('Credential provider is disposed')
    this.change(ref, undefined)
  }

  override async readRecord(key: CredentialKey): Promise<CredentialRecord | undefined> {
    const stored = this.refresh().get(key)?.value
    if (stored && typeof stored !== 'string') return structuredClone(stored)
  }

  override async describeRecord(key: CredentialKey): Promise<CredentialRecordInfo> {
    const stored = this.refresh().get(key)?.value
    return stored && typeof stored !== 'string'
      ? { configured: true, writable: true, kind: stored.kind }
      : { configured: false, writable: true }
  }

  override async listRecords(): Promise<readonly CredentialRecordEntry[]> {
    const result: CredentialRecordEntry[] = []
    for (const [name, { value }] of this.refresh()) {
      if (typeof value !== 'string') result.push({ key: parseCredentialKey(name), kind: value.kind })
    }
    return result
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.pending.then(async () => {
      if (this.closed) throw new Error('Credential provider is disposed')
      await this.store.lockRecords()
      try {
        return await operation()
      } finally {
        this.store.unlockRecords()
      }
    })
    this.pending = task.then(() => {}, () => {})
    return task
  }

  override modifyRecord(
    key: CredentialKey,
    mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>,
  ): Promise<CredentialRecord | undefined> {
    return this.exclusive(async () => {
      const next = await mutate(await this.readRecord(key))
      if (next === undefined) return this.readRecord(key)
      this.change(key, next)
      return next
    })
  }

  override async deleteRecord(key: CredentialKey): Promise<void> {
    await this.exclusive(async () => this.change(key, undefined))
  }
}
