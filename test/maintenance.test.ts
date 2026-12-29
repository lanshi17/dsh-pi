import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createToolResultMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { buildSessionHeader, SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { SessionStore } from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import * as sqlite from '../src/storage/sqlite/sqlite-sessions.js'
import { listBlobs, readBlobText, writeBlobText, type BlobRef } from '../src/storage/blobs.js'
import { dataCommand } from '../src/storage/data/data-center.js'
import { createBackup, deleteBackup, listBackups } from '../src/storage/data/data-backups.js'
import { openDatabase } from '../src/shared/runtime/database.js'
import { formatMaintenance, runMaintenance } from '../src/storage/data/maintenance.js'

async function installation(t: TestContext): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-maintenance-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = root
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(root, { recursive: true, force: true })
  })
  return root
}

const payload = 'terminal output line\n'.repeat(2000)

function toolResult(seq: number, text: string): SessionEvent<'tool/result'> {
  return {
    seq: SessionSeq(seq), time: 1000 + seq, type: 'tool/result', surfaceOp: 'append',
    data: {
      turn: 1, step: 1,
      message: createToolResultMessage({ callId: ToolCallId(`call-${seq}`), content: [{ type: 'text', text }], isError: false }),
    },
  }
}

test('large session payloads live in blobs while reads replay the exact event', async t => {
  const root = await installation(t)
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(sqlite)
  const store = ctx.sessionPersistence
  const writer = await store.create({ ...buildSessionHeader(SessionId('blob-session')), createdAt: 1, cwd: root })
  const event = toolResult(0, payload)
  await writer.append([event])
  await store.flush()
  const db = openDatabase(root)
  try {
    const stored = db.prepare('SELECT event FROM session_events WHERE session_id = ? AND seq = 0').get('blob-session')?.event as string
    assert.match(stored, /"\$dshBlob":"[0-9a-f]{64}"/u)
    assert.equal(stored.includes('terminal output line'), false)
  } finally { db.close() }
  const blobs = listBlobs(root)
  assert.equal(blobs.length, 1)
  const hash = blobs[0]!.hash
  assert.equal(readBlobText({ $dshBlob: hash, bytes: Buffer.byteLength(payload, 'utf8') } as BlobRef, root), payload)
  assert.deepEqual((await writer.read()).events, [event])
  const second = toolResult(1, payload)
  await writer.append([second])
  await store.flush()
  assert.equal(listBlobs(root).length, 1, 'identical payloads deduplicate')
  await writer.close()
  const reopened = await store.open(writer.id, 'read')
  assert.deepEqual((await reopened.read()).events, [event, second])
})

test('a missing blob is reported as session corruption, not truncated output', async t => {
  const root = await installation(t)
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(sqlite)
  const store = ctx.sessionPersistence
  const writer = await store.create({ ...buildSessionHeader(SessionId('broken-blob')), createdAt: 1, cwd: root })
  await writer.append([toolResult(0, payload)])
  await store.flush()
  rmSync(join(root, 'blobs'), { recursive: true, force: true })
  await assert.rejects(writer.read(), /Unreadable external payload/u)
  await writer.close()
})

test('literal blob-shaped JSON in user events survives SQLite replay', async t => {
  const root = await installation(t)
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(sqlite)
  const store = ctx.sessionPersistence
  const writer = await store.create({ ...buildSessionHeader(SessionId('blob-shaped-user')), createdAt: 1, cwd: root })
  const marker = { $dshBlob: 'd'.repeat(64), bytes: 5 }
  const message = createUserMessage({
    source: { kind: 'user' },
    content: [{ type: 'text', text: 'check the marker' }],
  })
  const event = {
    seq: SessionSeq(0),
    time: 1001,
    type: 'user/message',
    surfaceOp: 'append',
    data: { ...message, meta: [marker] },
  } as SessionEvent<'user/message'>
  await writer.append([event])
  await store.flush()
  const db = openDatabase(root)
  try {
    const stored = db.prepare('SELECT event FROM session_events WHERE session_id = ? AND seq = 0').get('blob-shaped-user')?.event as string
    assert.match(stored, /\$dshBlobEscape/u)
  } finally { db.close() }
  assert.deepEqual((await writer.read()).events, [event])
  await writer.close()
})

test('maintenance verifies SQLite, truncates the WAL and removes only orphan blobs', async t => {
  const root = await installation(t)
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(sqlite)
  const store = ctx.sessionPersistence
  const writer = await store.create({ ...buildSessionHeader(SessionId('maintenance-session')), createdAt: 1, cwd: root })
  await writer.append([toolResult(0, payload)])
  await store.flush()
  await writer.close()
  await ctx.fiber.dispose()

  const referenced = listBlobs(root)[0]!.hash
  const orphan = writeBlobText('orphan payload '.repeat(100), root)
  assert.equal(listBlobs(root).length, 2)
  const report = runMaintenance(root)
  assert.equal(report.ok, true)
  assert.deepEqual(report.integrity, ['ok'])
  assert.equal(report.foreignKeyViolations, 0)
  assert.equal(report.blobs.total, 2)
  assert.equal(report.blobs.removed, 1)
  assert.equal(report.blobs.removedBytes, orphan.bytes)
  assert.equal(report.checkpoint.busy, 0)
  assert.deepEqual(listBlobs(root).map(entry => entry.hash), [referenced])
  assert.equal(existsSync(join(root, 'blobs', orphan.$dshBlob.slice(0, 2), orphan.$dshBlob)), false)
  assert.match(formatMaintenance(report), /SQLite integrity: ok/u)

  const db = openDatabase(root)
  try { db.exec('DELETE FROM session_events') } finally { db.close() }
  const second = runMaintenance(root)
  assert.equal(second.blobs.removed, 1)
  assert.deepEqual(listBlobs(root), [])
})

test('maintenance keeps blobs referenced by a SQLite backup', async t => {
  const root = await installation(t)
  mkdirSync(join(root, 'backups'), { recursive: true })
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(sqlite)
  const store = ctx.sessionPersistence
  const writer = await store.create({ ...buildSessionHeader(SessionId('backup-session')), createdAt: 1, cwd: root })
  await writer.append([toolResult(0, payload)])
  await store.flush()
  await writer.close()
  await ctx.fiber.dispose()
  const backup = await createBackup()
  assert.equal(listBackups().length, 1)
  const db = openDatabase(root)
  try { db.exec('DELETE FROM session_events') } finally { db.close() }
  const report = runMaintenance(root)
  assert.equal(report.blobs.removed, 0)
  assert.equal(listBlobs(root).length, 1)
  deleteBackup(backup.id)
  const cleanup = runMaintenance(root)
  assert.equal(cleanup.blobs.removed, 1)
  assert.deepEqual(listBlobs(root), [])
})

test('data CLI maintain returns the maintenance report under the exclusive lock', async t => {
  await installation(t)
  const result = await dataCommand(['maintain'], async action => action())
  assert.equal((result as { ok: boolean }).ok, true)
  assert.deepEqual((result as { integrity: string[] }).integrity, ['ok'])
})
