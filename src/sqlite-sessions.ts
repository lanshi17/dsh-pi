import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { SQLOutputValue } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import { SessionLogOffset, type SessionEvent, type SessionHeader, type SessionId } from '@deepseek-ai/dsh-session'
import {
  assertContiguous, assertStoredId, assertVersion, materializeAppendBatch, materializeCreateHeader,
  SessionAlreadyExistsError, SessionAlreadyOwnedError, SessionHandleClosedError, SessionOwnershipLostError,
  SessionPersistence, SessionPersistenceCorruptionError, SessionPersistenceNotFoundError, SessionPersistenceRevision,
  SessionReadOnlyError, validateStoredEvents,
  type SessionAccess, type SessionHandle, type SessionHandleAppendOptions, type SessionHandleFlushOptions,
  type SessionHandleReadOptions, type SessionHandleReadResult, type SessionPersistenceCreateOptions,
  type SessionPersistenceListOptions, type SessionPersistenceOpenOptions, type SessionPersistenceSnapshot,
  type SessionPersistenceStatOptions,
} from '@deepseek-ai/dsh-session-persistence'
import { openDatabase } from './database.js'

export const name = 'session-persistence-sqlite'

type Row = Record<string, SQLOutputValue>

function metadata(header: SessionHeader, inherited?: SessionLogOffset) {
  assertVersion(header)
  if (typeof header.id !== 'string' || !header.id || !header.id.isWellFormed() || header.id.includes('\0')
    || !Number.isSafeInteger(header.createdAt) || header.createdAt < 0 || typeof header.isSeeded !== 'boolean'
    || (header.cwd !== undefined && !isAbsolute(header.cwd))
    || (header.parentSession !== undefined && typeof header.parentSession !== 'string')
    || (header.origin !== undefined && !['subagent', 'side', 'rewind'].includes(header.origin))
    || (header.agentPreset !== undefined && typeof header.agentPreset !== 'string')
    || (header.delegationDepth !== undefined && (!Number.isSafeInteger(header.delegationDepth) || header.delegationDepth < 0))
    || 'seedLength' in header || 'sandboxMode' in header || 'approvalPolicy' in header) {
    throw new TypeError(`Invalid session header for "${header.id}"`)
  }
  if (header.isSeeded && inherited === undefined) throw new TypeError('Seeded session requires an inherited event count')
  const inheritedEventCount = SessionLogOffset(inherited ?? 0)
  if (!header.isSeeded && inheritedEventCount !== 0) throw new TypeError('Unseeded session inherited event count must be 0')
  return { header: Object.freeze(header), inheritedEventCount }
}

function parse<T>(json: SQLOutputValue | undefined, id: SessionId): T {
  try {
    return JSON.parse(json as string)
  } catch (cause) {
    throw new SessionPersistenceCorruptionError(`Invalid stored JSON for session "${id}"`, { cause })
  }
}

function decode(row: Row) {
  const header = parse<SessionHeader>(row.header, row.id as SessionId)
  assertStoredId(row.id as SessionId, header)
  return metadata(header, row.inherited as SessionLogOffset)
}

function snapshot(row: Row): SessionPersistenceSnapshot {
  const { header } = decode(row)
  const eventCount = row.event_count as number
  // Neither headers nor events can be rewritten, so the logical end identifies a revision.
  return { header, eventCount, formatStatus: 'current', revision: SessionPersistenceRevision(`sqlite:${eventCount}`) }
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
  try {
    process.kill(row.owner_pid as number, 0)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error
  }
  throw new SessionAlreadyOwnedError(id)
}

class Store {
  readonly db = openDatabase()
  readonly handles = new Set<Handle>()
  readonly writers = new Map<SessionId, Handle>()
  private readonly lookup
  private readonly selectEvents
  private readonly insertEvent
  private readonly advance

  constructor() {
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

  read(header: SessionHeader, offset: number, count: number): SessionEvent[] {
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

  import(handle: SessionHandle, events: readonly SessionEvent[]): 'imported' | 'updated' | 'unchanged' {
    const { header, inheritedEventCount } = metadata(materializeCreateHeader(handle.header), handle.inheritedEventCount)
    assertStoredId(handle.id, header)
    if (inheritedEventCount > events.length) throw new Error(`Incomplete fork prefix for session "${handle.id}"`)
    return this.transaction(() => {
      const row = this.find(handle.id)
      const cursor = row ? row.event_count as number : 0
      if (row) {
        // The source already owns the entire log. Compare the destination one event at a time.
        const common = Math.min(cursor, events.length)
        let matched = 0
        for (const stored of this.selectEvents.iterate(handle.id, 0, common)) {
          if (stored.seq !== matched || !isDeepStrictEqual(parse(stored.event, handle.id), events[matched])) break
          matched++
        }
        if (matched !== common || row.inherited !== inheritedEventCount || !isDeepStrictEqual(decode(row).header, header)) {
          throw new Error(`Conflicting histories for session "${handle.id}"; neither history was overwritten`)
        }
        if (cursor >= events.length) return 'unchanged'
        assertAvailable(handle.id, row)
      } else {
        this.insert(header, inheritedEventCount, null)
      }
      if (events.length) this.append(handle.id, cursor, cursor ? events.slice(cursor) : events)
      return row ? 'updated' : 'imported'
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
    const end = this.store.require(this.id).event_count as number
    const count = Math.max(0, Math.min(length, end - offset))
    return { eventState: 'detached', events: count ? this.store.read(this.header, offset, count) : [] }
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

  enqueue(event: SessionEvent, ctx: Context): void {
    // Session publishes deeply frozen events. Keep one synchronous publication batch together
    // without doing I/O on the observer stack. Failed writes stay queued for the next barrier.
    this.pending.push(event)
    if (this.pending.length !== 1) return
    queueMicrotask(() => {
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
    const { header, inheritedEventCount } = metadata(materializeCreateHeader(input), options?.inheritedEventCount)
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
      const { header, inheritedEventCount } = decode(this.store.require(id))
      return new Handle(this.store, header, inheritedEventCount)
    }
    const token = randomUUID()
    const { header, inheritedEventCount } = this.store.transaction(() => {
      const row = this.store.require(id)
      assertAvailable(id, row)
      const meta = decode(row)
      this.store.db.prepare('UPDATE sessions SET owner_pid = ?, owner_token = ? WHERE id = ?').run(process.pid, token, id)
      return meta
    })
    return new Handle(this.store, header, inheritedEventCount, token)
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
    for (const row of this.store.db.prepare('SELECT id, header, inherited, event_count FROM sessions').iterate()) {
      results.push(snapshot(row))
    }
    return results
  }
}

/** Unload consumers before detaching the live routes and closing the connection. */
export async function apply(ctx: Context): Promise<void> {
  let service!: Fiber
  ctx.effect(function* () {
    const store = new Store()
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
