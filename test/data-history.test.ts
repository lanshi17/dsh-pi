import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createAssistantMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { buildSessionHeader, SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { archiveHistory, labelHistory, latestSessionIn, listHistory, previewHistory } from '../src/storage/data/data-history.js'
import { openDatabase } from '../src/shared/runtime/database.js'
import * as sqlite from '../src/storage/sqlite/sqlite-sessions.js'

function home(t: TestContext) {
  const previous = process.env.DSH_HOME
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  process.env.DSH_HOME = root
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(root, { recursive: true, force: true })
  })
}

async function fixture(t: TestContext) {
  home(t)
  const ctx = new Context()
  await ctx.plugin(sqlite)
  t.after(() => ctx.fiber.dispose())
  return ctx.sessionPersistence
}

function prompt(seq: number, ...texts: string[]): SessionEvent<'user/message'> {
  return {
    seq: SessionSeq(seq), time: 100 + seq, type: 'user/message', surfaceOp: 'append',
    data: createUserMessage({ source: { kind: 'user' }, content: texts.map(text => ({ type: 'text', text })) }),
  }
}

function reply(seq: number, text: string): SessionEvent<'assistant/message'> {
  const message = createAssistantMessage({
    source: { provider: 'test', model: 'test', replayState: 'hidden replay' },
    content: [
      { type: 'reasoning', text: 'hidden reasoning' },
      { type: 'text', text },
      { type: 'tool-call', id: ToolCallId(`call-${seq}`), name: 'test', arguments: '{"hidden":"arguments"}' },
    ],
  })
  return {
    seq: SessionSeq(seq), time: 100 + seq, type: 'assistant/message', surfaceOp: 'append',
    data: { turn: 1, step: 1, message, stream: [] },
  }
}

const secret = 'sk-1234567890abcdefghijklmnop'

test('fresh installation has no conversations and rejects updates to missing sessions', t => {
  home(t)
  assert.deepEqual(listHistory(), [])
  assert.equal(latestSessionIn(resolve('project')), undefined)
  assert.deepEqual(previewHistory('missing'), [])
  assert.throws(() => archiveHistory('missing', true), /not found/)
  assert.throws(() => labelHistory('missing', 'name'), /not found/)
})

test('history orders workspaces by activity and pages literal, case-insensitive search results', async t => {
  const store = await fixture(t)
  const first = await store.create({ ...buildSessionHeader(SessionId("历史/'one")), createdAt: 10, cwd: resolve('Alpha') })
  await first.append([prompt(0, 'First question'), reply(1, 'Uses 50%_OFF')])
  const second = await store.create({ ...buildSessionHeader(SessionId('two')), createdAt: 20, cwd: resolve('Beta') })
  await second.append([prompt(0, 'Another question')])
  await second.close()
  await store.create({ ...buildSessionHeader(SessionId('empty')), createdAt: 300 })
  assert.deepEqual(listHistory({ limit: 1, offset: 1 }), [{
    id: first.id, title: 'First question', cwd: resolve('Alpha'), updatedAt: 101, events: 2, archived: false, active: true,
  }])
  assert.deepEqual(listHistory({ query: ' QUESTION ', offset: 1, limit: 1 }).map(item => item.id), [second.id])
  for (const query of ['%_off', 'ALPHA', "历史/'"]) {
    assert.deepEqual(listHistory({ query }).map(item => item.id), [first.id])
  }
  assert.deepEqual(listHistory({ query: 'hidden' }), [])
  assert.deepEqual(listHistory({ limit: 0 }), [])
  assert.throws(() => listHistory({ limit: -1 }), RangeError)
})

test('continue selects by last activity in the exact workspace and ignores unavailable or empty chats', async t => {
  const store = await fixture(t)
  const cwd = resolve('project')
  const add = async (name: string, createdAt: number, time: number, dir = cwd) => {
    const writer = await store.create({ ...buildSessionHeader(SessionId(name)), cwd: dir, createdAt,
      ...(name === 'child' ? { origin: 'subagent' as const, parentSession: SessionId('recent') } : {}) })
    if (name === 'blank') await writer.append([{ seq: SessionSeq(0), time, type: 'turn/start', data: { turn: 1 } }])
    else await writer.append([{ ...prompt(0, name), time }])
    if (name !== 'busy') await writer.close()
    return writer
  }
  await add('older', 30, 31)
  await add('recent', 10, 40)
  await add('nested', 50, 51, join(cwd, 'nested'))
  await add('child', 60, 61)
  await add('blank', 70, 71)
  await add('archived', 80, 81)
  archiveHistory('archived', true)
  const busy = await add('busy', 90, 91)
  assert.equal(latestSessionIn(cwd), 'recent')
  assert.equal(latestSessionIn(join(cwd, 'nested')), 'nested')
  assert.equal(latestSessionIn(resolve('different')), undefined)
  await busy.close()
  assert.equal(latestSessionIn(cwd), 'busy')
})

test('metadata edits preserve DSH logs and titles, block live archival and survive reopening', async t => {
  const store = await fixture(t)
  const id = SessionId('work')
  const session = await store.create(buildSessionHeader(id))
  await session.append([
    prompt(0, 'First prompt'),
    { seq: SessionSeq(1), time: 101, type: 'session/title', data: { title: 'Native title', messageSeqs: [], source: { kind: 'user' } } },
  ])
  const before = await session.read()
  assert.throws(() => archiveHistory(id, true), /active/)
  labelHistory(id, `  New\nname ${secret}  `)
  assert.equal(listHistory({ query: 'NEW' })[0]?.title, 'New name [redacted key]')
  assert.equal(listHistory({ query: 'native' })[0]?.id, id)
  await session.close()
  archiveHistory(id, true)
  assert.deepEqual(listHistory(), [])
  assert.equal(listHistory({ archived: true })[0]?.title, 'New name [redacted key]')
  assert.deepEqual(previewHistory(id), [{ role: 'user', text: 'First prompt' }])
  const db = openDatabase()
  try {
    assert.equal(db.prepare('SELECT label FROM session_history WHERE session_id = ?').get(id)?.label, 'New name [redacted key]')
  } finally { db.close() }
  labelHistory(id, '  ')
  assert.equal(listHistory({ archived: true })[0]?.title, 'Native title')
  archiveHistory(id, false)
  assert.equal(listHistory()[0]?.active, false)
  const reader = await store.open(id, 'read')
  assert.deepEqual(await reader.read(), before)
})

test('preview returns the latest ten nonempty messages in order and excludes hidden content from search', async t => {
  const store = await fixture(t)
  const id = SessionId('preview')
  const session = await store.create(buildSessionHeader(id))
  const first = prompt(0, `Private ${secret}`)
  const last = prompt(11, `\x1b[31mVisible\x1b[0m ${secret} data:image/png;base64,QUJDRA==`,
    '<attachment id="4" type="file">hidden file</attachment>')
  await session.append([
    first, ...Array.from({ length: 10 }, (_, i) => reply(i + 1, `answer ${i + 1}`)), last,
    reply(12, '  '), { seq: SessionSeq(13), time: 113, type: 'turn/start', data: { turn: 2 } },
  ])
  assert.equal(listHistory()[0]?.title, 'Private [redacted key]')
  assert.deepEqual(previewHistory(id), [
    ...Array.from({ length: 9 }, (_, i) => ({ role: 'assistant', text: `answer ${i + 2}` })),
    { role: 'user', text: 'Visible [redacted key] [attachment]' },
  ])
  for (const query of ['hidden', 'qujdra', secret]) assert.deepEqual(listHistory({ query }), [])
})
