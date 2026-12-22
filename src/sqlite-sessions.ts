import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { SQLOutputValue } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION, SessionId, SessionLogOffset, type SessionEvent, type SessionHeader } from '@deepseek-ai/dsh-session'
import {
  createSessionFormatCatalogWithChildren,
  sessionFormatCatalog,
  SessionFormatUnsupportedMigrationError,
} from '@deepseek-ai/dsh-session-format-catalog'
import {
  assertContiguous, assertStoredId, materializeAppendBatch, materializeCreateHeader,
  SessionAlreadyExistsError, SessionAlreadyOwnedError, SessionFormatUnsupportedError, SessionHandleClosedError,
  SessionOwnershipLostError, SessionPersistence, SessionPersistenceCorruptionError, SessionPersistenceNotFoundError,
  SessionPersistenceRevision, SessionReadOnlyError, sessionFormatVersionRefusal, validateStoredEvents,
  type SessionAccess, type SessionHandle, type SessionHandleAppendOptions, type SessionHandleFlushOptions,
  type SessionHandleReadOptions, type SessionHandleReadResult, type SessionPersistenceCreateOptions,
  type SessionPersistenceListOptions, type SessionPersistenceOpenOptions, type SessionPersistenceSnapshot,
  type SessionPersistenceStatOptions,
} from '@deepseek-ai/dsh-session-persistence'
import { openDatabase } from './database.js'
import { isProcessAlive } from './utils.js'

export const name = 'session-persistence-sqlite'

/** Select one physical encoding for a legacy JSONL session root; mixed or misencoded roots fail loudly. */
export function legacySessionCompression(files: readonly string[]): 'none' | 'zstd' {
  const plain = files.some(file => /(?:^|[\\/])session(?:\.v\d+)?\.jsonl$/u.test(file))
  const compressed = files.some(file => /(?:^|[\\/])session(?:\.v\d+)?\.jsonl\.zstd$/u.test(file))
  if (plain && compressed) throw new Error('Legacy session root mixes plain and zstd JSONL artifacts; separate or convert them before importing.')
  return plain ? 'none' : 'zstd'
}

type Row = Record<string, SQLOutputValue>
type FormatStatus = NonNullable<SessionPersistenceSnapshot['formatStatus']>

interface HeaderInfo {
  readonly header: SessionHeader
  readonly storedVersion: number
  readonly formatStatus: FormatStatus
}

interface StoredMetadata extends HeaderInfo {
  readonly inheritedEventCount: SessionLogOffset
}

interface MigratedLog {
  readonly header: SessionHeader
  readonly inheritedEventCount: SessionLogOffset
  readonly events: SessionEvent[]
}

/** V0-V3 migration needs explicit child evidence; SQLite storage never wrote those formats, so none exist here. */
const sessionFormatMigrations = createSessionFormatCatalogWithChildren([])

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/** A stored header keeps the logical shape; the format catalog classifies its physical shape. */
function physicalHeader(value: Record<string, unknown>): unknown {
  return {
    ...value,
    type: value['type'] === undefined ? 'session' : value['type'],
    delegationDepth: value['delegationDepth'] === undefined ? 0 : value['delegationDepth'],
  }
}

function corruption(message: string, cause?: unknown): Error {
  return new SessionPersistenceCorruptionError(message, cause === undefined ? {} : { cause })
}

function invalidInput(message: string, _cause?: unknown): Error {
  return new TypeError(message)
}

function validateCurrentHeader(
  candidate: Record<string, unknown>,
  labelId: string,
  fail: (message: string, cause?: unknown) => Error,
): SessionHeader {
  const id = candidate['id']
  if (candidate['version'] !== SESSION_FORMAT_VERSION
    || typeof id !== 'string' || !id || !id.isWellFormed() || id.includes('\0')
    || !Number.isSafeInteger(candidate['createdAt']) || (candidate['createdAt'] as number) < 0
    || typeof candidate['isSeeded'] !== 'boolean'
    || (candidate['cwd'] !== undefined && (typeof candidate['cwd'] !== 'string' || !isAbsolute(candidate['cwd'])))
    || (candidate['parentSession'] !== undefined && typeof candidate['parentSession'] !== 'string')
    || (candidate['origin'] !== undefined && !['subagent', 'side', 'rewind'].includes(String(candidate['origin'])))
    || (candidate['agentPreset'] !== undefined && typeof candidate['agentPreset'] !== 'string')
    || (candidate['delegationDepth'] !== undefined
      && (typeof candidate['delegationDepth'] !== 'number' || !Number.isSafeInteger(candidate['delegationDepth'])
        || candidate['delegationDepth'] < 0))
    || 'seedLength' in candidate || 'sandboxMode' in candidate || 'approvalPolicy' in candidate) {
    throw fail(`Invalid session header for "${labelId}"`)
  }
  return Object.freeze({
    ...candidate,
    version: SESSION_FORMAT_VERSION,
    id: SessionId(id),
    delegationDepth: candidate['delegationDepth'] ?? 0,
  }) as unknown as SessionHeader
}

/**
 * Validate creation metadata or decode stored metadata.
 * Current-format headers keep the fast logical path; historical headers are
 * classified and translated by DSH's single format catalog.
 */
function metadata(
  fallbackId: string,
  input: unknown,
  inherited: SessionLogOffset | undefined,
  mode: 'stored' | 'input',
  fail: (message: string, cause?: unknown) => Error,
): StoredMetadata {
  const candidate = record(input)
  if (candidate === undefined) throw fail(`Invalid session header for "${fallbackId}"`)
  const labelId = typeof candidate['id'] === 'string' ? candidate['id'] : fallbackId
  let current: Record<string, unknown>
  let storedVersion: number
  let formatStatus: FormatStatus
  if (candidate['version'] === SESSION_FORMAT_VERSION) {
    current = candidate
    storedVersion = SESSION_FORMAT_VERSION
    formatStatus = 'current'
  } else {
    let result: ReturnType<typeof sessionFormatCatalog.readHeader>
    try {
      result = sessionFormatCatalog.readHeader(physicalHeader(candidate))
    } catch (error) {
      throw fail(`Invalid session header for "${labelId}"`, error)
    }
    if (result.status === 'unsupported') {
      throw new SessionFormatUnsupportedError(sessionFormatVersionRefusal(labelId, result.storedVersion))
    }
    if (result.status === 'malformed') {
      throw fail(`Invalid session header for "${labelId}"`, new Error(result.reason))
    }
    if (mode === 'input') {
      throw new SessionFormatUnsupportedError(sessionFormatVersionRefusal(labelId, result.storedVersion))
    }
    const translated = record(result.header)
    if (translated === undefined) throw fail(`Invalid session header for "${labelId}"`)
    current = translated
    storedVersion = result.storedVersion
    formatStatus = result.status
  }
  const header = validateCurrentHeader(current, labelId, fail)
  if (header.isSeeded && inherited === undefined) throw fail('Seeded session requires an inherited event count')
  const inheritedEventCount = SessionLogOffset(inherited ?? 0)
  if (!header.isSeeded && inheritedEventCount !== 0) throw fail('Unseeded session inherited event count must be 0')
  return { header, inheritedEventCount, storedVersion, formatStatus }
}

function parse<T>(json: SQLOutputValue | undefined, id: SessionId): T {
  try {
    return JSON.parse(json as string)
  } catch (cause) {
    throw new SessionPersistenceCorruptionError(`Invalid stored JSON for session "${id}"`, { cause })
  }
}

function decode(row: Row): StoredMetadata {
  const id = row.id as SessionId
  return metadata(
    String(id),
    parse<SessionHeader>(row.header, id),
    row.inherited as SessionLogOffset,
    'stored',
    corruption,
  )
}

function snapshot(row: Row): SessionPersistenceSnapshot {
  const { header, formatStatus, storedVersion } = decode(row)
  const eventCount = row.event_count as number
  // Historical rows carry source-coordinate metadata until opened for write and migrated in place.
  return {
    header,
    eventCount,
    formatStatus,
    revision: SessionPersistenceRevision(`sqlite:v${storedVersion}:${eventCount}`),
  }
}

function validate(header: SessionHeader, events: SessionEvent[]): void {
  for (const event of events) {
    if (typeof event?.type !== 'string' || !Number.isSafeInteger(event.time) || event.data === undefined
      || (event.ignorable !== undefined && event.ignorable !== true)) {
      throw new SessionPersistenceCorruptionError(`Invalid event envelope in session "${header.id}"`, {})
    }
  }
  validateStoredEvents(header, events)
}

/** Only a definitely dead process forfeits its claim. A stalled writer never times out. */
function assertAvailable(id: SessionId, row: Row): void {
  if (row.owner_pid === null) return
  if (isProcessAlive(row.owner_pid as number)) throw new SessionAlreadyOwnedError(id)
}

class Store {
  readonly db = openDatabase()
  readonly handles = new Set<Handle>()
  readonly writers = new Map<SessionId, Handle>()
  private readonly lookup
  private readonly selectEvents
  private readonly insertEvent
  private readonly advance

  constructor(private readonly warn?: (message: string) => void) {
    try {
      this.db.exec(`
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY, header TEXT NOT NULL, inherited INTEGER NOT NULL CHECK(inherited >= 0),
          event_count INTEGER NOT NULL DEFAULT 0 CHECK(event_count >= 0),
          owner_pid INTEGER, owner_token TEXT, CHECK((owner_pid IS NULL) = (owner_token IS NULL))
        ) STRICT;
        CREATE TABLE IF NOT EXISTS session_events (
          session_id TEXT NOT NULL REFERENCES sessions(id), seq INTEGER NOT NULL CHECK(seq >= 0),
          event TEXT NOT NULL, PRIMARY KEY(session_id, seq)
        ) STRICT, WITHOUT ROWID;
      `)
      this.lookup = this.db.prepare('SELECT * FROM sessions WHERE id = ?')
      this.selectEvents = this.db.prepare('SELECT seq, event FROM session_events WHERE session_id = ? AND seq >= ? ORDER BY seq LIMIT ?')
      this.insertEvent = this.db.prepare('INSERT INTO session_events(session_id, seq, event) VALUES (?, ?, ?)')
      this.advance = this.db.prepare('UPDATE sessions SET event_count = ? WHERE id = ?')
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  // Never await with the SQLite writer lock held. Owner checks, events and cursor commit together.
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  find(id: SessionId): Row | undefined {
    return this.lookup.get(id)
  }

  report(message: string): void {
    this.warn?.(message)
  }

  require(id: SessionId): Row {
    const row = this.find(id)
    if (!row) throw new SessionPersistenceNotFoundError(id)
    return row
  }

  insert(header: SessionHeader, inherited: SessionLogOffset, token: string | null): void {
    this.db.prepare('INSERT INTO sessions(id, header, inherited, owner_pid, owner_token) VALUES (?, ?, ?, ?, ?)')
      .run(header.id, JSON.stringify(header), inherited, token ? process.pid : null, token)
  }

  append(id: SessionId, cursor: number, events: readonly SessionEvent[]): void {
    assertContiguous(id, events, cursor)
    for (const event of events) this.insertEvent.run(id, event.seq, JSON.stringify(event))
    this.advance.run(cursor + events.length, id)
  }

  private readCurrent(header: SessionHeader, offset: number, count: number): SessionEvent[] {
    const events: SessionEvent[] = []
    // Limit to the end observed before this query: concurrent writers can only add a suffix.
    for (const row of this.selectEvents.iterate(header.id, offset, count)) {
      const event = parse<SessionEvent>(row.event, header.id)
      if (row.seq !== offset + events.length || event?.seq !== row.seq) {
        throw new SessionPersistenceCorruptionError(`Non-contiguous log for session "${header.id}"`, {})
      }
      events.push(event)
    }
    if (events.length !== count) throw new SessionPersistenceCorruptionError(`Short log for session "${header.id}"`, {})
    validate(header, events)
    return events
  }

  /**
   * Translate one stored historical log into the current logical format through
   * DSH's release catalog. The raw SQLite rows stay untouched until a write open
   * or import publishes the migrated successor.
   */
  migrate(row: Row, meta: StoredMetadata): MigratedLog {
    const id = row.id as SessionId
    try {
      const restore = sessionFormatMigrations.createRestore(
        physicalHeader(parse<unknown>(row.header, id) as Record<string, unknown>),
        { recovery: 'strict', validation: 'transformed' },
      )
      for (const stored of this.db.prepare('SELECT seq, event FROM session_events WHERE session_id = ? ORDER BY seq').iterate(id)) {
        restore.decodeRow(parse<unknown>(stored.event, id))
      }
      const artifact = restore.finish()
      const events = JSON.parse(JSON.stringify(artifact.events)) as SessionEvent[]
      const migrated = metadata(
        String(id),
        artifact.header,
        SessionLogOffset(artifact.inheritedEventCount),
        'stored',
        corruption,
      )
      assertStoredId(id, migrated.header)
      validate(migrated.header, events)
      return { header: migrated.header, inheritedEventCount: migrated.inheritedEventCount, events }
    } catch (error) {
      if (error instanceof SessionFormatUnsupportedMigrationError) throw new SessionFormatUnsupportedError(error.message)
      if (error instanceof SessionPersistenceCorruptionError || error instanceof SessionFormatUnsupportedError) throw error
      throw new SessionPersistenceCorruptionError(
        `Cannot migrate session "${id}" from format v${meta.storedVersion}: ${String(error)}`,
        { cause: error },
      )
    }
  }

  /** Publish a migrated historical log in place under the caller's write transaction. */
  replaceMigrated(id: SessionId, migrated: MigratedLog): void {
    this.db.prepare('UPDATE sessions SET header = ?, inherited = ?, event_count = 0 WHERE id = ?')
      .run(JSON.stringify(migrated.header), migrated.inheritedEventCount, id)
    this.db.prepare('DELETE FROM session_events WHERE session_id = ?').run(id)
    if (migrated.events.length) this.append(id, 0, migrated.events)
  }

  read(id: SessionId, offset: number, length: number): SessionEvent[] {
    const row = this.require(id)
    const meta = decode(row)
    if (meta.storedVersion !== SESSION_FORMAT_VERSION) {
      return this.migrate(row, meta).events.slice(offset, offset + length)
    }
    const end = row.event_count as number
    const count = Math.max(0, Math.min(length, end - offset))
    if (count === 0) return []
    return this.readCurrent(meta.header, offset, count)
  }

  import(handle: SessionHandle, events: readonly SessionEvent[]): 'imported' | 'updated' | 'unchanged' {
    const { header, inheritedEventCount } = metadata(
      String(handle.id),
      materializeCreateHeader(handle.header),
      handle.inheritedEventCount,
      'input',
      invalidInput,
    )
    assertStoredId(handle.id, header)
    if (inheritedEventCount > events.length) throw new Error(`Incomplete fork prefix for session "${handle.id}"`)
    return this.transaction(() => {
      const row = this.find(handle.id)
      if (!row) {
        this.insert(header, inheritedEventCount, null)
        if (events.length) this.append(handle.id, 0, events)
        return 'imported'
      }
      const existing = decode(row)
      if (existing.storedVersion === SESSION_FORMAT_VERSION) {
        const cursor = row.event_count as number
        const common = Math.min(cursor, events.length)
        let matched = 0
        for (const stored of this.selectEvents.iterate(handle.id, 0, common)) {
          if (stored.seq !== matched || !isDeepStrictEqual(parse<SessionEvent>(stored.event, handle.id), events[matched])) break
          matched++
        }
        if (matched !== common || row.inherited !== inheritedEventCount || !isDeepStrictEqual(existing.header, header)) {
          throw new Error(`Conflicting histories for session "${handle.id}"; neither history was overwritten`)
        }
        if (cursor >= events.length) return 'unchanged'
        assertAvailable(handle.id, row)
        if (events.length) this.append(handle.id, cursor, events.slice(cursor))
        return 'updated'
      }
      const migrated = this.migrate(row, existing)
      const common = Math.min(migrated.events.length, events.length)
      let matched = 0
      for (let index = 0; index < common; index++) {
        if (!isDeepStrictEqual(migrated.events[index], events[index])) break
        matched++
      }
      if (matched !== common || migrated.inheritedEventCount !== inheritedEventCount
        || !isDeepStrictEqual(migrated.header, header)) {
        throw new Error(`Conflicting histories for session "${handle.id}"; neither history was overwritten`)
      }
      if (migrated.events.length >= events.length) return 'unchanged'
      assertAvailable(handle.id, row)
      this.replaceMigrated(handle.id, migrated)
      this.append(handle.id, migrated.events.length, events.slice(migrated.events.length))
      return 'updated'
    })
  }

  dispose(): void {
    const errors: unknown[] = []
    for (const handle of this.handles) {
      try { handle.release(true) } catch (error) { errors.push(error) }
    }
    this.db.close()
    if (errors.length) throw new AggregateError(errors, `${name} dispose failed`)
  }
}

class Handle implements SessionHandle {
  readonly id: SessionId
  readonly access: SessionAccess
  private closed = false
  private readonly pending: SessionEvent[] = []

  constructor(
    private readonly store: Store,
    readonly header: SessionHeader,
    readonly inheritedEventCount: SessionLogOffset,
    private readonly token?: string,
  ) {
    this.id = header.id
    this.access = token ? 'write' : 'read'
    store.handles.add(this)
    if (token) store.writers.set(this.id, this)
  }

  private check(operation: string, signal?: AbortSignal): void {
    if (this.closed) throw new SessionHandleClosedError(this.id, operation)
    signal?.throwIfAborted()
    if (operation !== 'read' && !this.token) throw new SessionReadOnlyError(this.id, operation)
  }

  async read(offset = 0, length = Number.MAX_SAFE_INTEGER, options?: SessionHandleReadOptions): Promise<SessionHandleReadResult> {
    this.check('read', options?.signal)
    SessionLogOffset(offset)
    SessionLogOffset(length)
    this.store.writers.get(this.id)?.drain()
    return { eventState: 'detached', events: this.store.read(this.id, offset, length) }
  }

  private cursor(): number {
    const row = this.store.require(this.id)
    if (row.owner_token !== this.token) throw new SessionOwnershipLostError(this.id)
    return row.event_count as number
  }

  private persist(batch: SessionEvent[]): void {
    validate(this.header, batch)
    this.store.transaction(() => this.store.append(this.id, this.cursor(), batch))
  }

  async append(events: readonly SessionEvent[], options?: SessionHandleAppendOptions): Promise<void> {
    this.check('append', options?.signal)
    this.drain()
    // materializeAppendBatch returns a private, lossless snapshot, safe for in-place adoption.
    if (events.length) this.persist(materializeAppendBatch(events) as SessionEvent[])
    else this.cursor()
  }

  private drainScheduled = false

  enqueue(event: SessionEvent, ctx: Context): void {
    // Session publishes deeply frozen events. Keep one synchronous publication batch together
    // without doing I/O on the observer stack. Failed writes stay queued and retry on the next enqueue.
    this.pending.push(event)
    if (this.drainScheduled) return
    this.drainScheduled = true
    queueMicrotask(() => {
      this.drainScheduled = false
      if (this.closed) return
      try { this.drain() } catch (error) {
        ctx.logger.warn(`Session "${this.id}" write failed (events retained): ${String(error)}`)
      }
    })
  }

  drain(): void {
    if (!this.pending.length) return
    this.persist(this.pending)
    this.pending.length = 0
  }

  barrier(): void {
    if (this.pending.length) this.drain()
    else this.cursor()
  }

  async flush(options?: SessionHandleFlushOptions): Promise<void> {
    this.check('flush', options?.signal)
    this.barrier()
  }

  release(disposing = false): void {
    if (this.closed) return
    try {
      this.drain()
    } finally {
      // A failed close can be retried until the service itself is torn down.
      if (disposing || !this.pending.length) {
        if (this.token) {
          this.store.db.prepare('UPDATE sessions SET owner_pid = NULL, owner_token = NULL WHERE id = ? AND owner_token = ?')
            .run(this.id, this.token)
          this.store.writers.delete(this.id)
        }
        this.closed = true
        this.store.handles.delete(this)
      }
    }
  }

  async close(): Promise<void> { this.release() }
  [Symbol.asyncDispose](): Promise<void> { return this.close() }
}

class SqliteSessionPersistence extends SessionPersistence {
  override readonly name = name

  constructor(ctx: Context, private readonly store: Store) { super(ctx) }

  async create(input: SessionHeader, options?: SessionPersistenceCreateOptions): Promise<SessionHandle> {
    options?.signal?.throwIfAborted()
    const { header, inheritedEventCount } = metadata(
      typeof input.id === 'string' ? input.id : 'session',
      materializeCreateHeader(input),
      options?.inheritedEventCount,
      'input',
      invalidInput,
    )
    const token = randomUUID()
    this.store.transaction(() => {
      if (this.store.find(header.id)) throw new SessionAlreadyExistsError(header.id)
      this.store.insert(header, inheritedEventCount, token)
      if (options?.parentSource) {
        const events = materializeAppendBatch(options.parentSource.events) as SessionEvent[]
        if (inheritedEventCount > events.length || options.parentSource.endSeq > events.length) {
          throw new Error(`Incomplete fork prefix for session "${header.id}"`)
        }
        validate(header, events)
        this.store.append(header.id, 0, events)
      }
    })
    return new Handle(this.store, header, inheritedEventCount, token)
  }

  async open(id: SessionId, access: SessionAccess, options?: SessionPersistenceOpenOptions): Promise<SessionHandle> {
    options?.signal?.throwIfAborted()
    if (access === 'read') {
      const row = this.store.require(id)
      const meta = decode(row)
      if (meta.storedVersion !== SESSION_FORMAT_VERSION) {
        const migrated = this.store.migrate(row, meta)
        return new Handle(this.store, migrated.header, migrated.inheritedEventCount)
      }
      return new Handle(this.store, meta.header, meta.inheritedEventCount)
    }
    const token = randomUUID()
    const meta = this.store.transaction(() => {
      const row = this.store.require(id)
      assertAvailable(id, row)
      const current = decode(row)
      let next: StoredMetadata | MigratedLog = current
      if (current.storedVersion !== SESSION_FORMAT_VERSION) {
        const migrated = this.store.migrate(row, current)
        this.store.replaceMigrated(id, migrated)
        next = migrated
      }
      this.store.db.prepare('UPDATE sessions SET owner_pid = ?, owner_token = ? WHERE id = ?').run(process.pid, token, id)
      return next
    })
    return new Handle(this.store, meta.header, meta.inheritedEventCount, token)
  }

  async flush(): Promise<void> {
    const errors: Error[] = []
    for (const writer of this.store.writers.values()) {
      try { writer.barrier() } catch (cause) {
        errors.push(new Error(`Failed to flush session "${writer.id}"`, { cause }))
      }
    }
    if (errors.length) throw new AggregateError(errors, `${name} flush failed`)
  }

  async stat(id: SessionId, options?: SessionPersistenceStatOptions): Promise<SessionPersistenceSnapshot | undefined> {
    options?.signal?.throwIfAborted()
    this.store.writers.get(id)?.drain()
    const row = this.store.find(id)
    return row && snapshot(row)
  }

  async list(options?: SessionPersistenceListOptions): Promise<readonly SessionPersistenceSnapshot[]> {
    options?.signal?.throwIfAborted()
    for (const writer of this.store.writers.values()) writer.drain()
    const results: SessionPersistenceSnapshot[] = []
    for (const row of this.store.db.prepare('SELECT * FROM sessions').iterate()) {
      try {
        results.push(snapshot(row))
      } catch (error) {
        // A single refused or corrupt row must not hide every other conversation.
        this.store.report(`Skipping unreadable session "${String(row.id)}": ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return results
  }
}

/** Unload consumers before detaching the live routes and closing the connection. */
export async function apply(ctx: Context): Promise<void> {
  let service!: Fiber
  ctx.effect(function* () {
    const store = new Store(message => ctx.logger.warn(message))
    yield () => store.dispose()
    yield ctx.on('session/event', (session, event) => store.writers.get(session.id)?.enqueue(event, ctx))
    yield ctx.on('session/flush', session => store.writers.get(session.id)?.flush())
    yield ctx.on('session/disposed', session => {
      store.writers.get(session.id)?.close().catch(error => {
        ctx.logger.warn(`Failed to close session "${session.id}": ${String(error)}`)
      })
    })
    service = ctx.plugin({
      name: `${name}-service`,
      apply(serviceCtx: Context) { new SqliteSessionPersistence(serviceCtx, store) },
    })
    yield service.dispose
  }, `${name} resources`)
  await service.await()
}

/** Use the host JSONL reader (including its decoder and format migrations) without taking write ownership. */
export async function importSessions(source: Pick<SessionPersistence, 'list' | 'open'>) {
  const totals = { imported: 0, updated: 0, unchanged: 0 }
  const store = new Store()
  try {
    for (const { header } of await source.list()) {
      await using handle = await source.open(header.id, 'read')
      const { events } = await handle.read()
      totals[store.import(handle, events)]++
    }
    return totals
  } finally {
    store.dispose()
  }
}
