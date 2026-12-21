/**
 * SQLite task queue persistence: queued/accepted rows survive restarts,
 * dedupe entries persist, and `complete` removes the delivered row.
 * @module dsh-pi/test/task-store
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { SqliteTaskStore } from '../src/task-store.ts'
import { TaskQueue, type InboundTask } from '../src/tasks.ts'

const NOW = Date.UTC(2026, 11, 21, 0, 2, 0)

function task(id: string): InboundTask {
  return {
    id,
    source: 'notify-websocket',
    prompt: '检查 GPU 温度',
    title: '运维告警',
    level: 'warning',
    metadata: { host: 'node-1' },
    tags: ['ops'],
    mentions: ['dsh-pi'],
    replyTo: { kind: 'notify', requestId: 'req-1' },
    idempotencyKey: `notify:req-1`,
    receivedAt: new Date(NOW).toISOString(),
  }
}

test('persists queued and accepted tasks across queue restarts and keeps dedupe', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-task-store-'))
  try {
    let queue = new TaskQueue({ store: new SqliteTaskStore(dir), now: () => NOW })
    assert.equal(queue.enqueue(task('evt-1')), 'accepted')
    queue.stop()

    const firstRun: string[] = []
    queue = new TaskQueue({
      store: new SqliteTaskStore(dir),
      now: () => NOW,
      sink: (item) => {
        firstRun.push(`${item.id}:${item.level}:${item.title}:${item.prompt}`)
        return true
      },
    })
    assert.deepEqual(firstRun, ['evt-1:warning:运维告警:检查 GPU 温度'])
    queue.stop()

    // Accepted rows without complete() are redelivered after a restart (at-least-once).
    const secondRun: string[] = []
    queue = new TaskQueue({
      store: new SqliteTaskStore(dir),
      now: () => NOW,
      sink: (item) => {
        secondRun.push(item.id)
        return true
      },
    })
    assert.deepEqual(secondRun, ['evt-1'])
    queue.complete(task('evt-1'))
    queue.stop()

    const thirdRun: string[] = []
    queue = new TaskQueue({
      store: new SqliteTaskStore(dir),
      now: () => NOW,
      sink: (item) => {
        thirdRun.push(item.id)
        return true
      },
    })
    assert.deepEqual(thirdRun, [])
    assert.equal(queue.enqueue(task('evt-1')), 'duplicate')
    queue.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('persists retry attempts and suppresses expired tasks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-task-store-'))
  try {
    let clock = NOW
    let calls = 0
    let queue = new TaskQueue({
      store: new SqliteTaskStore(dir),
      now: () => clock,
      persistTtlMs: 1_000,
      retryDelaysMs: [10],
      sink: () => false,
    })
    assert.equal(queue.enqueue(task('expire-me')), 'accepted')
    queue.stop()

    clock = NOW + 2_000
    const delivered: string[] = []
    queue = new TaskQueue({
      store: new SqliteTaskStore(dir),
      now: () => clock,
      sink: (item) => {
        calls += 1
        delivered.push(item.id)
        return true
      },
    })
    assert.deepEqual(delivered, [])
    assert.equal(calls, 0)
    queue.stop()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
