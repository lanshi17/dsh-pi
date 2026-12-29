import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { SQLOutputValue } from 'node:sqlite'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, SessionId, SessionLogOffset, type SessionEvent, type SessionHeader } from '@deepseek-ai/dsh-session'
import {
  assertContiguous, assertStoredId, checkForkSource, materializeAppendBatch, materializeCreateHeader,
  SESSION_FORK_INHERITED_COUNT_MISMATCH,
  SessionAlreadyExistsError, SessionAlreadyOwnedError, SessionFormatUnsupportedError, SessionHandleClosedError,
  SessionOwnershipLostError, SessionPersistence, SessionPersistenceCorruptionError, SessionPersistenceNotFoundError,
  SessionPersistenceRevision, SessionReadOnlyError, sessionFormatVersionRefusal, validateStoredEvents,
  type SessionDeletionReservation, type SessionPersistenceCapabilities,
  type SessionAccess, type SessionHandle, type SessionHandleAppendOptions, type SessionHandleFlushOptions,
  type SessionHandleReadOptions, type SessionHandleReadResult, type SessionPersistenceCreateOptions,
  type SessionPersistenceListOptions, type SessionPersistenceOpenOptions, type SessionPersistenceSnapshot,
  type SessionPersistenceStatOptions,
} from '@deepseek-ai/dsh-session-persistence'
import { externalizeJsonStrings, hydrateBlobRefs } from '../blobs.js'
import { recordOf } from '../../shared/contracts/guards.js'
import { openDatabase } from '../../shared/runtime/database.js'
import { isProcessAlive } from '../../shared/text/utils.js'

export const name = 'session-persistence-sqlite'

type Row = Record<string, SQLOutputValue>

interface StoredMetadata {
  readonly header: SessionHeader
  readonly inheritedEventCount: SessionLogOffset
}

function corruption(message: string, cause?: unknown): Error {
  return new SessionPersistenceCorruptionError(message, cause === undefined ? {} : { cause })
}

function invalidInput(message: string, _cause?: unknown): Error {
  return new TypeError(message)
}

function validateHeader(
  candidate: Record<string, unknown>,
  labelId: string,
  fail: (message: string, cause?: unknown) => Error,
): SessionHeader {
  const version = candidate['version']
  if (typeof version !== 'number' || !Number.isSafeInteger(version)) {
    throw fail(`Invalid session header for "${labelId}"`)
  }
  if (version !== SESSION_FORMAT_VERSION) {
    throw new SessionFormatUnsupportedError(sessionFormatVersionRefusal(labelId, version))
  }
  const id = candidate['id']
  if (typeof id !== 'string' || !id || !id.isWellFormed() || id.includes('\0')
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

/** Validate creation metadata or decode one stored header. Only the current session format is read. */
function metadata(
  fallbackId: string,
  input: unknown,
  inherited: SessionLogOffset | undefined,
  fail: (message: string, cause?: unknown) => Error,
): StoredMetadata {
  const candidate = recordOf(input)
  if (candidate === undefined) throw fail(`Invalid session header for "${fallbackId}"`)
  const labelId = typeof candidate['id'] === 'string' ? candidate['id'] : fallbackId
  const header = validateHeader(candidate, labelId, fail)
  if (header.isSeeded && inherited === undefined) throw fail('Seeded session requires an inherited event count')
  const inheritedEventCount = SessionLogOffset(inherited ?? 0)
  if (!header.isSeeded && inheritedEventCount !== 0) throw fail('Unseeded session inherited event count must be 0')
  return { header, inheritedEventCount }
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
  const meta = metadata(
    String(id),
    parse<SessionHeader>(row.header, id),
    row.inherited as SessionLogOffset,
    corruption,
  )
  assertStoredId(id, meta.header)
  return meta
}

function snapshot(row: Row): SessionPersistenceSnapshot {
  const { header } = decode(row)
  const eventCount = row.event_count as number
  return {
    header,
    eventCount,
    formatStatus: 'current',
    revision: SessionPersistenceRevision(`sqlite:${eventCount}`),
  }
}

/**
 * Keep searchable conversation prose inline while moving large tool payloads,
 * raw streams, system prompts and request headers to content-addressed blobs.
 * Decoding restores the exact event object before validation or consumers see it.
 */
function encodeEvent(event: SessionEvent): string {
  if (event.type === 'user/message' || event.type === 'session/title') {
    return JSON.stringify(externalizeJsonStrings(event, undefined, { inline: () => true }))
  }
  if (event.type === 'assistant/message') {
    // Text parts stay inline: history search reads them directly with SQL JSON
    // extractors. Reasoning/tool-call/image parts and provider replay state move
    // to blobs, and hydration restores them before validation or replay.
    return JSON.stringify(externalizeJsonStrings(event, undefined, {
      inline: record => record['type'] === 'text',
    }))
  }
  return JSON.stringify(externalizeJsonStrings(event))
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
  readonly root: string
  private readonly lookup
  private readonly selectEvents
  private readonly insertEvent
  private readonly advance
  private flushListener: ((id: SessionId) => void) | undefined
  private readonly changed = new Set<SessionId>()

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
      const database = this.db.prepare('PRAGMA database_list').get() as { file?: unknown } | undefined
      this.root = typeof database?.file === 'string' && database.file !== '' ? database.file : ':memory:'
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  /** Install the durable-change notifier owned by the active persistence service. */
  setFlushListener(listener: ((id: SessionId) => void) | undefined): void {
    this.flushListener = listener
  }

  private markChanged(id: SessionId): void {
    this.changed.add(id)
  }

  private flushChanged(): void {
    if (this.changed.size === 0) return
    const ids = [...this.changed]
    this.changed.clear()
    for (const id of ids) this.flushListener?.(id)
  }

  // Never await with the SQLite writer lock held. Owner checks, events and cursor commit together.
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      this.flushChanged()
      return result
    } catch (error) {
      this.changed.clear()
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
    this.markChanged(header.id)
  }

  append(id: SessionId, cursor: number, events: readonly SessionEvent[]): void {
    assertContiguous(id, events, cursor)
    for (const event of events) this.insertEvent.run(id, event.seq, encodeEvent(event))
    this.advance.run(cursor + events.length, id)
    if (events.length > 0) this.markChanged(id)
  }

  read(id: SessionId, offset: number, length: number): SessionEvent[] {
    const row = this.require(id)
    const meta = decode(row)
    const end = row.event_count as number
    const count = Math.max(0, Math.min(length, end - offset))
    if (count === 0) return []
    const events: SessionEvent[] = []
    // Limit to the end observed before this query: concurrent writers can only add a suffix.
    for (const stored of this.selectEvents.iterate(id, offset, count)) {
      const raw = parse<unknown>(stored.event, id)
      let event: SessionEvent
      try {
        event = hydrateBlobRefs(raw) as SessionEvent
      } catch (cause) {
        throw new SessionPersistenceCorruptionError(`Unreadable external payload for session "${id}"`, { cause })
      }
      if (stored.seq !== offset + events.length || event?.seq !== stored.seq) {
        throw new SessionPersistenceCorruptionError(`Non-contiguous log for session "${id}"`, {})
      }
      events.push(event)
    }
    if (events.length !== count) throw new SessionPersistenceCorruptionError(`Short log for session "${id}"`, {})
    validate(meta.header, events)
    return events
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

  constructor(ctx: Context, private readonly store: Store) {
    super(ctx, { kind: 'sqlite', root: store.root })
    store.setFlushListener(id => { this.notifyFlushed(id) })
    ctx.effect(() => () => { store.setFlushListener(undefined) }, 'sessionPersistence.sqliteFlush')
  }

  async create(input: SessionHeader, options?: SessionPersistenceCreateOptions): Promise<SessionHandle> {
    options?.signal?.throwIfAborted()
    const { header, inheritedEventCount } = metadata(
      typeof input.id === 'string' ? input.id : 'session',
      materializeCreateHeader(input),
      options?.inheritedEventCount,
      invalidInput,
    )
    const parent = options?.parentSource
    if (parent !== undefined) {
      const mismatch = checkForkSource(header.id, header, inheritedEventCount, parent)
      if (mismatch !== undefined) throw new HarnessError(mismatch, SESSION_FORK_INHERITED_COUNT_MISMATCH)
    }
    const token = randomUUID()
    // A live parent may still hold buffered events that its fork prefix counts on.
    if (parent !== undefined) {
      options?.signal?.throwIfAborted()
      this.store.writers.get(parent.sessionId)?.drain()
    }
    this.store.transaction(() => {
      if (this.store.find(header.id)) throw new SessionAlreadyExistsError(header.id)
      if (parent === undefined) {
        this.store.insert(header, inheritedEventCount, token)
        return
      }
      const row = this.store.find(parent.sessionId)
      if (row === undefined) throw new SessionPersistenceNotFoundError(parent.sessionId)
      if ((row.event_count as number) < parent.endSeq) {
        throw new HarnessError(
          `Session "${parent.sessionId}" has fewer than ${String(parent.endSeq)} stored events for fork "${header.id}"`,
          'SESSION_FORK_PREFIX_NOT_PERSISTED',
        )
      }
      const prefix = this.store.read(parent.sessionId, 0, parent.endSeq)
      const continuation = materializeAppendBatch(parent.continuation) as SessionEvent[]
      const events = [...prefix, ...continuation]
      if (events.length > 0) {
        try {
          validate(header, events)
        } catch (cause) {
          if (cause instanceof SessionFormatUnsupportedError || cause instanceof SessionPersistenceCorruptionError) throw cause
          throw invalidInput(`Invalid fork history for session "${header.id}"`, cause)
        }
      }
      this.store.insert(header, inheritedEventCount, token)
      this.store.append(header.id, 0, events)
    })
    return new Handle(this.store, header, inheritedEventCount, token)
  }

  async open(id: SessionId, access: SessionAccess, options?: SessionPersistenceOpenOptions): Promise<SessionHandle> {
    options?.signal?.throwIfAborted()
    if (access === 'read') {
      const meta = decode(this.store.require(id))
      return new Handle(this.store, meta.header, meta.inheritedEventCount)
    }
    const token = randomUUID()
    const meta = this.store.transaction(() => {
      const row = this.store.require(id)
      assertAvailable(id, row)
      const current = decode(row)
      this.store.db.prepare('UPDATE sessions SET owner_pid = ?, owner_token = ? WHERE id = ?').run(process.pid, token, id)
      return current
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

  capabilities(): SessionPersistenceCapabilities {
    return { delete: false }
  }

  reserveDeletion(id: SessionId): Promise<SessionDeletionReservation> {
    return Promise.reject(new HarnessError(
      `Session "${id}" cannot be deleted: SQLite session persistence does not support deletion`,
      'SESSION_DELETE_UNSUPPORTED',
    ))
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
