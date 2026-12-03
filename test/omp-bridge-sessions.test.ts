import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { readSessionList } from '../src/omp-bridge/sessions.js'

interface SessionRow {
  header: { id: string; createdAt: number; cwd?: string; origin?: 'subagent' }
  live: boolean
  persisted: boolean
}

const record = (id: string, createdAt: number, extra: Partial<SessionRow['header']> = {}): SessionRow => ({
  header: { id, createdAt, ...extra },
  live: false,
  persisted: true,
})

/** A context exposing only the services one listing reads. */
function context(services: Record<string, unknown>): Context {
  return {
    sessions: { get: () => undefined },
    get: (key: string) => services[key],
  } as unknown as Context
}

function store(t: { after(fn: () => void): void }, mtimes: Record<string, number>): {
  root: string
  stat: (id: string) => Promise<{ location: { path: string } } | undefined>
} {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-sessions-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const stat = async (id: string): Promise<{ location: { path: string } } | undefined> => {
    const path = join(root, `${id}.jsonl.zstd`)
    if (mtimes[id] === undefined) return undefined
    writeFileSync(path, '')
    utimesSync(path, new Date(mtimes[id] as number), new Date(mtimes[id] as number))
    return { location: { path } }
  }
  return { root, stat }
}

test('a listing is newest first, drops subagent children, and titles from the cache', async t => {
  const { stat } = store(t, { older: 1_000, newer: 9_000, child: 5_000 })
  const ctx = context({
    sessionQuery: {
      listSessions: async () => [
        record('older', 500),
        record('newer', 100),
        record('child', 100, { origin: 'subagent', cwd: '/child' }),
      ],
    },
    sessionPersistence: { stat },
    sessionProjectionCache: {
      cachedSnapshot: (header: { id: string }) =>
        header.id === 'newer' ? { values: { title: 'Fix the parser' } } : undefined,
      cachedPredecessorTitle: () => undefined,
    },
  })
  const listing = await readSessionList(ctx)
  assert.deepEqual(listing.sessions.map(session => session.id), ['newer', 'older'])
  assert.equal(listing.complete, true)
  assert.equal(listing.sessions[0]?.title, 'Fix the parser')
  assert.equal(listing.sessions[0]?.updatedAt, 9_000)
  assert.equal(listing.sessions[1]?.title, undefined, 'an untitled session stays untitled')
  assert.equal(listing.sessions[1]?.updatedAt, 1_000, 'mtime wins over created-at')
  assert.ok(listing.sessions.every(session => session.id !== 'child'))
})

test('without a projection cache the titles come from one bounded log read', async t => {
  const seen: string[][] = []
  const { stat } = store(t, { a: 10, b: 20 })
  const ctx = context({
    sessionQuery: {
      listSessions: async () => [record('a', 1), record('b', 2)],
      readTitleSnapshots: async (ids: string[]) => {
        seen.push(ids)
        return [
          { sessionId: 'b', status: 'fulfilled', value: { session: { id: 'b' }, title: { title: 'Write docs' } } },
          { sessionId: 'a', status: 'rejected', reason: new Error('unreadable log') },
        ]
      },
    },
    sessionPersistence: { stat },
  })
  const listing = await readSessionList(ctx)
  assert.deepEqual(seen, [['b', 'a']])
  assert.equal(listing.sessions[0]?.title, 'Write docs')
  assert.equal(listing.sessions[1]?.title, undefined, 'a failed title read leaves a usable row')
})

test('a store larger than one listing reports itself as incomplete', async () => {
  const records = Array.from({ length: 101 }, (_, index) => record(`s${String(index).padStart(3, '0')}`, index))
  const ctx = context({
    sessionQuery: { listSessions: async () => records, readTitleSnapshots: async () => [] },
  })
  const listing = await readSessionList(ctx)
  assert.equal(listing.sessions.length, 100)
  assert.equal(listing.complete, false)
  assert.equal(listing.sessions[0]?.id, 's100', 'the newest activity leads')
})

test('a profile without the session query service fails the request', async () => {
  await assert.rejects(readSessionList(context({})), /does not provide the session query service/u)
})
