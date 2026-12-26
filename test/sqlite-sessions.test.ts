import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { buildSessionHeader, SESSION_FORMAT_VERSION, SessionId, SessionLogOffset, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { SessionStore } from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import {
  SessionAlreadyExistsError, SessionAlreadyOwnedError, SessionFormatUnsupportedError, SessionHandleClosedError,
  SessionOwnershipLostError, SessionPersistenceCorruptionError, SessionPersistenceNotFoundError, SessionReadOnlyError,
} from '@deepseek-ai/dsh-session-persistence'
import { DATABASE_APPLICATION_ID, DATABASE_SCHEMA_VERSION, openDatabase } from '../src/shared/runtime/database.ts'
import * as sqlite from '../src/storage/sqlite/sqlite-sessions.ts'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-pi-sqlite-'))
  const original = process.env.DSH_HOME
  const contexts = new Set<Context>()
  t.after(async () => {
    for (const ctx of contexts) await ctx.fiber.dispose()
    if (original === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = original
    await rm(root, { recursive: true, force: true })
  })
  return async (dir = 'history') => {
    process.env.DSH_HOME = join(root, dir)
    const ctx = new Context()
    contexts.add(ctx)
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(sqlite)
    return ctx
  }
}

function start(seq: number, turn = seq + 1): SessionEvent<'turn/start'> {
  return { type: 'turn/start', data: { turn }, seq: SessionSeq(seq), time: 1000 + seq }
}

const id = SessionId("历史/'session")

test('durable snapshots, isolated readers, atomic append, cancellation and reopen', async t => {
  const mount = await fixture(t)
  const ctx = await mount()
  const store = ctx.sessionPersistence
  assert.equal(await store.stat(id), undefined)
  await assert.rejects(store.open(id, 'read'), SessionPersistenceNotFoundError)
  const header = { ...buildSessionHeader(id), cwd: process.cwd(), agentPreset: 'original' }
  const writer = await store.create(header)
  header.agentPreset = 'changed'
  const before = await store.stat(id)
  assert.equal(before?.header.agentPreset, 'original')
  await assert.rejects(store.create(header), SessionAlreadyExistsError)
  await assert.rejects(store.open(id, 'write'), SessionAlreadyOwnedError)
  const reader = await store.open(id, 'read')
  await assert.rejects(reader.append([]), SessionReadOnlyError)
  await assert.rejects(reader.flush(), SessionReadOnlyError)
  await assert.rejects(reader.read(-1), TypeError)
  await assert.rejects(reader.read(0, 1.5), TypeError)
  const signal = AbortSignal.abort(new Error('cancelled'))
  await assert.rejects(writer.append([start(0)], { signal }), /cancelled/)
  await assert.rejects(store.list({ signal }), /cancelled/)
  await assert.rejects(writer.append([start(0), start(2)]), /seq mismatch/)
  await assert.rejects(writer.append([{ ...start(0), time: Infinity }]), TypeError)
  const future = { ...start(0), type: 'future/event' } as unknown as SessionEvent
  await assert.rejects(writer.append([future]), SessionFormatUnsupportedError)
  assert.deepEqual((await reader.read()).events, [])
  const first = start(0)
  const pending = writer.append([first])
  first.data.turn = 91
  await pending
  await writer.append([start(1), start(2)])
  await store.flush()
  const after = await store.stat(id)
  assert.equal(after?.eventCount, 3)
  assert.notEqual(after?.revision, before?.revision)
  assert.deepEqual(await store.list(), [after])
  assert.deepEqual((await reader.read(1, 1)).events, [start(1)])
  assert.deepEqual((await reader.read(100)).events, [])
  assert.deepEqual((await reader.read(0, 0)).events, [])
  const read = await reader.read()
  assert.equal(read.eventState, 'detached')
  assert.deepEqual(read.events, [start(0), start(1), start(2)])
  read.events[0]!.time = 42
  await writer.close()
  await writer.close()
  await assert.rejects(writer.read(-1), SessionHandleClosedError)
  await assert.rejects(writer.flush(), SessionHandleClosedError)
  await ctx.fiber.dispose()
  await assert.rejects(reader.read(), SessionHandleClosedError)
  const reopened = (await mount()).sessionPersistence
  const next = await reopened.open(id, 'write')
  assert.deepEqual(await reopened.stat(id), after)
  assert.deepEqual((await next.read()).events, [start(0), start(1), start(2)])
  await next.append([start(3)])
  await next[Symbol.asyncDispose]()
  assert.equal((await reopened.stat(id))?.eventCount, 4)
})

test('persistence identity and flush batches describe durable changes to derived indexes', async t => {
  const mount = await fixture(t)
  const ctx = await mount()
  const store = ctx.sessionPersistence
  const file = join(realpathSync(process.env.DSH_HOME!), 'dsh-pi.sqlite')
  assert.equal(store.persistenceId, JSON.stringify(['sqlite', file]))

  const batches: string[][] = []
  const off = ctx.on('session-persistence/flush', (ids) => {
    batches.push(ids.map(String))
  })
  try {
    const writer = await store.create(buildSessionHeader(id))
    await writer.append([start(0)])
    store.drainFlushed()
    assert.deepEqual(batches, [[String(id)]], 'create and append coalesce into one id per window')
    await writer.append([])
    store.drainFlushed()
    assert.equal(batches.length, 1, 'an empty append is not a durable change')
    await writer.append([start(1)])
    store.drainFlushed()
    assert.deepEqual(batches, [[String(id)], [String(id)]])
    const db = openDatabase()
    try {
      db.exec(`CREATE TRIGGER reject_flush BEFORE INSERT ON session_events WHEN NEW.seq = 2
        BEGIN SELECT RAISE(ABORT, 'rollback'); END`)
      await assert.rejects(writer.append([start(2)]), /rollback/)
      store.drainFlushed()
      assert.deepEqual(batches, [[String(id)], [String(id)]], 'a rolled-back write emits no flush')
    } finally {
      db.exec('DROP TRIGGER IF EXISTS reject_flush')
      db.close()
    }
    await writer.close()
  } finally {
    off()
  }
  await ctx.fiber.dispose()
  const reopened = (await mount()).sessionPersistence
  assert.equal(reopened.persistenceId, store.persistenceId, 'the store identity survives reopen')
})

test('routes live DSH events, flushes and releases on detach, restores exact fork cut and UTF-8 messages', async t => {
  const mount = await fixture(t)
  const ctx = await mount()
  const data = await ctx.sessionData.create(id)
  const live = ctx.sessions.prepare(data, { mode: 'create' })
  const store = ctx.sessionPersistence
  const reader = await store.open(id, 'read')
  const detach = ctx.sessions.enter(live)
  ctx.sessions.announce(live)
  live.append([
    ['turn/start', { turn: 1 }],
    ['user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '多行\n消息\0' }] }), { surfaceOp: 'append' }],
  ])
  await ctx.sessions.flush(live)
  assert.deepEqual((await reader.read()).events, live.snapshotEvents())
  const forkData = await data.fork(SessionId('fork'), { at: SessionSeq(1), meta: { origin: 'side', parentSession: id } })
  const child = ctx.sessions.prepare(forkData, { mode: 'create' })
  await assert.rejects(store.create(child.header), /inherited event count/)
  await assert.rejects(store.create({ ...child.header, isSeeded: false }, { inheritedEventCount: SessionLogOffset(1) }), /inherited event count/)
  const fork = await store.open(child.id, 'read')
  assert.deepEqual((await fork.read()).events, child.snapshotEvents())
  ctx.sessions.enter(child)
  ctx.sessions.announce(child)
  child.append('turn/start', { turn: 2 })
  child.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
  live.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  detach()
  await (await store.open(id, 'write')).close()
  await ctx.fiber.dispose()
  const fresh = await mount()
  const other = fresh.sessionPersistence
  const parent = await other.open(id, 'write')
  assert.deepEqual((await parent.read()).events, live.snapshotEvents())
  const reopened = await other.open(child.id, 'write')
  assert.equal(reopened.inheritedEventCount, 2)
  assert.deepEqual((await reopened.read()).events, child.snapshotEvents())
  await reopened.close()
  const restored = fresh.sessions.prepare(await fresh.sessionData.open(child.id, { mode: 'write' }), { mode: 'restore' })
  assert.deepEqual(restored.deriveMessages(), child.deriveMessages())
})

test('transaction rollback preserves buffered live events for a later barrier', async t => {
  const mount = await fixture(t)
  const ctx = await mount()
  const live = ctx.sessions.prepare(await ctx.sessionData.create(id), { mode: 'create' })
  ctx.sessions.enter(live)
  ctx.sessions.announce(live)
  const writer = await ctx.sessionPersistence.create(buildSessionHeader(SessionId('explicit')))
  const reader = await ctx.sessionPersistence.open(id, 'read')
  const db = openDatabase()
  try {
    db.exec(`CREATE TRIGGER reject_second BEFORE INSERT ON session_events WHEN NEW.seq = 1
      BEGIN SELECT RAISE(ABORT, 'write interrupted'); END`)
    await assert.rejects(writer.append([start(0), start(1)]), /write interrupted/)
    assert.deepEqual((await writer.read()).events, [])
    live.append([['turn/start', { turn: 1 }], ['step/start', { turn: 1, step: 1 }]])
    await assert.rejects(ctx.sessions.flush(live), /write interrupted/)
    await assert.rejects(ctx.sessionPersistence.flush(), AggregateError)
    db.exec('DROP TRIGGER reject_second')
    await ctx.sessionPersistence.flush()
    assert.deepEqual((await reader.read()).events, live.snapshotEvents())
    db.exec(`UPDATE session_events SET event = 'invalid' WHERE seq = 0`)
    await assert.rejects(reader.read(), SessionPersistenceCorruptionError)
    db.exec('DELETE FROM session_events WHERE seq = 0')
    await assert.rejects(reader.read(), SessionPersistenceCorruptionError)
  } finally {
    db.close()
  }
})

test('cross-process single writer, concurrent reads, crash recovery and stale-token fencing', async t => {
  const mount = await fixture(t)
  const ctx = await mount()
  const store = ctx.sessionPersistence
  const writer = await store.create(buildSessionHeader(id))
  await writer.append([start(0)])
  const child = `
    import assert from 'node:assert/strict'
    import { Context } from '@deepseek-ai/cordis'
    import * as sqlite from ${JSON.stringify(new URL('../src/storage/sqlite/sqlite-sessions.ts', import.meta.url).href)}
    const ctx = new Context()
    await ctx.plugin(sqlite)
    const store = ctx.sessionPersistence
    const id = ${JSON.stringify(id)}
    const reader = await store.open(id, 'read')
    assert.deepEqual((await reader.read()).events, [${JSON.stringify(start(0))}])
    if (process.argv[1] === 'blocked') {
      await assert.rejects(store.open(id, 'write'), { name: 'SessionAlreadyOwnedError' })
    } else {
      const writer = await store.open(id, 'write')
      await writer.append([${JSON.stringify(start(1))}])
      process.exit(0) // No handle, fiber or connection cleanup.
    }
  `
  const args = ['--input-type=module', '-e', child]
  await promisify(execFile)(process.execPath, [...args, 'blocked'])
  const reader = await store.open(id, 'read')
  await writer.close()
  await promisify(execFile)(process.execPath, [...args, 'crash'])
  assert.deepEqual((await reader.read()).events, [start(0), start(1)])
  const recovered = await store.open(id, 'write')
  const db = openDatabase()
  try {
    db.prepare('UPDATE sessions SET owner_token = ? WHERE id = ?').run('new-owner', id)
    await assert.rejects(recovered.append([start(2)]), SessionOwnershipLostError)
    await assert.rejects(recovered.flush(), SessionOwnershipLostError)
    await recovered.close()
    await assert.rejects(store.open(id, 'write'), SessionAlreadyOwnedError)
    assert.deepEqual((await reader.read()).events, [start(0), start(1)])
  } finally {
    db.close()
  }
})

test('unreadable rows do not hide readable sessions and non-current formats are refused', async t => {
  const mount = await fixture(t)
  const ctx = await mount()
  const store = ctx.sessionPersistence
  const good = await store.create(buildSessionHeader(SessionId('good')))
  await good.append([start(0)])
  await good.close()
  const db = openDatabase()
  try {
    const raw = (name: string, header: unknown, events: readonly SessionEvent[] = []) => {
      db.prepare('INSERT INTO sessions(id, header, inherited, event_count) VALUES (?, ?, 0, ?)')
        .run(name, typeof header === 'string' ? header : JSON.stringify(header), events.length)
      for (const event of events) {
        db.prepare('INSERT INTO session_events(session_id, seq, event) VALUES (?, ?, ?)')
          .run(name, event.seq, JSON.stringify(event))
      }
    }
    raw('future', { ...buildSessionHeader(SessionId('future')), version: SESSION_FORMAT_VERSION + 1 }, [start(0)])
    raw('corrupt', '{')
    raw('legacy', { version: 3, id: 'legacy', createdAt: 1, cwd: process.cwd(), isSeeded: false, delegationDepth: 0 },
      [
        { seq: SessionSeq(0), time: 1000, type: 'turn/start', data: { turn: 1 } },
        { seq: SessionSeq(1), time: 1001, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      ])
  } finally { db.close() }
  const listed = await store.list()
  assert.deepEqual(listed.map(item => String(item.header.id)), ['good'])
  await assert.rejects(store.stat(SessionId('future')), SessionFormatUnsupportedError)
  await assert.rejects(store.stat(SessionId('legacy')), SessionFormatUnsupportedError)
  await assert.rejects(store.stat(SessionId('corrupt')), SessionPersistenceCorruptionError)
  await assert.rejects(store.open(SessionId('legacy'), 'read'), SessionFormatUnsupportedError)
})

test('database schema identity rejects foreign and newer stores while adopting legacy dsh-pi tables', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-schema-'))
  const previous = process.env.DSH_HOME
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(root, { recursive: true, force: true })
  })
  const home = join(root, 'current')
  process.env.DSH_HOME = home
  const db = openDatabase()
  assert.equal(Number(db.prepare('PRAGMA application_id').get()?.application_id), DATABASE_APPLICATION_ID)
  assert.equal(Number(db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION)
  db.close()
  const file = join(realpathSync(home), 'dsh-pi.sqlite')
  const newer = new DatabaseSync(file)
  newer.exec('PRAGMA user_version = 99')
  newer.close()
  assert.throws(() => openDatabase(), /newer than supported/)
  const foreign = new DatabaseSync(file)
  foreign.exec(`PRAGMA user_version = ${DATABASE_SCHEMA_VERSION}; PRAGMA application_id = 12345`)
  foreign.close()
  assert.throws(() => openDatabase(), /owned by another application/)

  const legacyHome = join(root, 'legacy')
  mkdirSync(legacyHome, { recursive: true })
  const legacy = new DatabaseSync(join(legacyHome, 'dsh-pi.sqlite'))
  legacy.exec('CREATE TABLE sessions(id TEXT)')
  legacy.close()
  process.env.DSH_HOME = legacyHome
  const adopted = openDatabase()
  assert.equal(Number(adopted.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION)
  assert.equal(Number(adopted.prepare('PRAGMA application_id').get()?.application_id), DATABASE_APPLICATION_ID)
  adopted.close()

  const unrelatedHome = join(root, 'unrelated')
  mkdirSync(unrelatedHome, { recursive: true })
  const unrelated = new DatabaseSync(join(unrelatedHome, 'dsh-pi.sqlite'))
  unrelated.exec('CREATE TABLE unrelated(value TEXT)')
  unrelated.close()
  process.env.DSH_HOME = unrelatedHome
  assert.throws(() => openDatabase(), /Refusing unrelated SQLite database/)
})

test('fork persistence validates parent prefix, inherited cut and deletion capability', async t => {
  const mount = await fixture(t)
  const ctx = await mount()
  const store = ctx.sessionPersistence
  assert.deepEqual(store.capabilities(), { delete: false })
  await assert.rejects(store.reserveDeletion(id), { code: 'SESSION_DELETE_UNSUPPORTED' })

  const parentId = SessionId('fork-parent')
  const parent = await store.create(buildSessionHeader(parentId))
  await parent.append([start(0)])

  const childId = SessionId('fork-child')
  const seeded = { ...buildSessionHeader(childId), isSeeded: true, parentSession: parentId }
  const continuation = [start(2)]
  await assert.rejects(
    store.create(seeded, {
      inheritedEventCount: SessionLogOffset(1),
      parentSource: { sessionId: parentId, endSeq: SessionLogOffset(2), continuation },
    }),
    { code: 'SESSION_FORK_INHERITED_COUNT_MISMATCH' },
  )
  await assert.rejects(
    store.create(seeded, {
      inheritedEventCount: SessionLogOffset(2),
      parentSource: { sessionId: parentId, endSeq: SessionLogOffset(2), continuation },
    }),
    { code: 'SESSION_FORK_PREFIX_NOT_PERSISTED' },
  )
  await assert.rejects(
    store.create(seeded, {
      inheritedEventCount: SessionLogOffset(0),
      parentSource: { sessionId: SessionId('missing-parent'), endSeq: SessionLogOffset(0), continuation: [] },
    }),
    SessionPersistenceNotFoundError,
  )

  const child = await store.create(seeded, {
    inheritedEventCount: SessionLogOffset(1),
    parentSource: { sessionId: parentId, endSeq: SessionLogOffset(1), continuation: [start(1)] },
  })
  const reader = await store.open(childId, 'read')
  assert.equal(reader.inheritedEventCount, 1)
  assert.deepEqual((await reader.read()).events, [start(0), start(1)])
  await child.close()
  await parent.close()
})
