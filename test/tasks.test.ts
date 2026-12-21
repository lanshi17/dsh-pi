/**
 * Shared inbound task queue: cross-source dedupe, busy-chat retries, late sink
 * attachment, pending limits and shutdown.
 * @module dsh-pi/test/tasks
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TaskQueue, type InboundTask } from '../src/tasks.ts'

const NOW = Date.UTC(2026, 11, 21, 0, 2, 0)

function task(overrides: Partial<InboundTask> = {}): InboundTask {
  return {
    id: 'evt-1',
    source: 'webhook',
    prompt: '检查磁盘',
    receivedAt: new Date(NOW).toISOString(),
    ...overrides,
  }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5))
}

test('deduplicates by source + id or a shared idempotency key across sources', () => {
  const duplicates: string[] = []
  const accepted: string[] = []
  const queue = new TaskQueue({
    now: () => NOW,
    sink: () => true,
    onAccepted: item => accepted.push(`${item.source}:${item.id}`),
    onDuplicate: item => duplicates.push(`${item.source}:${item.id}`),
  })
  try {
    assert.equal(queue.enqueue(task({ id: 'a1', source: 'webhook' })), 'accepted')
    assert.equal(queue.enqueue(task({ id: 'a1', source: 'feishu' })), 'accepted')
    assert.equal(queue.enqueue(task({ id: 'a1', source: 'webhook' })), 'duplicate')

    const shared = { idempotencyKey: 'notify:req-9' }
    assert.equal(queue.enqueue(task({ id: 'n1', source: 'notify-websocket', ...shared })), 'accepted')
    assert.equal(queue.enqueue(task({ id: 'n2', source: 'feishu', ...shared })), 'duplicate')
    assert.deepEqual(accepted, ['webhook:a1', 'feishu:a1', 'notify-websocket:n1'])
    assert.deepEqual(duplicates, ['webhook:a1', 'feishu:n2'])
  } finally {
    queue.stop()
  }
})

test('retries refused admissions with bounded backoff and reports acceptance once', async () => {
  let calls = 0
  const accepted: string[] = []
  const queue = new TaskQueue({
    sink: () => {
      calls += 1
      return calls >= 3
    },
    retryDelaysMs: [5, 5, 5],
    onAccepted: item => accepted.push(item.id),
  })
  try {
    assert.equal(queue.enqueue(task({ id: 'busy' })), 'accepted')
    assert.equal(queue.pendingCount, 1)
    await waitUntil(() => accepted.length === 1)
    assert.equal(calls, 3)
    assert.equal(queue.pendingCount, 0)
    assert.deepEqual(accepted, ['busy'])
  } finally {
    queue.stop()
  }
})

test('tasks wait for a late chat sink and drain when it attaches', () => {
  const accepted: string[] = []
  const queue = new TaskQueue({
    onAccepted: item => accepted.push(item.id),
    retryDelaysMs: [5],
  })
  try {
    assert.equal(queue.enqueue(task({ id: 'offline-1' })), 'accepted')
    assert.equal(queue.enqueue(task({ id: 'offline-2' })), 'accepted')
    assert.equal(queue.pendingCount, 2)
    queue.attachSink(() => true)
    assert.deepEqual(accepted, ['offline-1', 'offline-2'])
    assert.equal(queue.pendingCount, 0)
  } finally {
    queue.stop()
  }
})

test('drops a task after retries are exhausted and evicts the oldest when full', async () => {
  const dropped: string[] = []
  const queue = new TaskQueue({
    sink: () => false,
    retryDelaysMs: [5, 5],
    maxPending: 2,
    onDropped: (item, reason) => dropped.push(`${item.id}:${reason}`),
  })
  try {
    queue.enqueue(task({ id: 'first' }))
    queue.enqueue(task({ id: 'second' }))
    queue.enqueue(task({ id: 'third' }))
    assert.equal(queue.pendingCount, 2)
    assert.deepEqual(dropped, ['first:pending limit'])
    await waitUntil(() => dropped.includes('second:retries exhausted') && dropped.includes('third:retries exhausted'))
    assert.equal(queue.pendingCount, 0)
    // The dropped ids may enqueue again because their dedupe entries were released.
    assert.equal(queue.enqueue(task({ id: 'second' })), 'accepted')
  } finally {
    queue.stop()
  }
})

test('stop cancels pending retries and ignores later work', async () => {
  let calls = 0
  const queue = new TaskQueue({
    sink: () => { calls += 1; return false },
    retryDelaysMs: [10],
  })
  queue.enqueue(task({ id: 'stop-me' }))
  assert.equal(calls, 1)
  queue.stop()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(calls, 1)
  assert.equal(queue.pendingCount, 0)
  assert.equal(queue.enqueue(task({ id: 'after-stop' })), 'accepted')
  assert.equal(queue.pendingCount, 0)
})

test('supports asynchronous chat sinks and treats rejections as refusals', async () => {
  let calls = 0
  const accepted: string[] = []
  const queue = new TaskQueue({
    sink: async () => {
      calls += 1
      if (calls === 1) throw new Error('busy')
      return true
    },
    retryDelaysMs: [5],
    onAccepted: item => accepted.push(item.id),
  })
  try {
    queue.enqueue(task({ id: 'async' }))
    await waitUntil(() => accepted.length === 1)
    assert.equal(calls, 2)
    assert.deepEqual(accepted, ['async'])
  } finally {
    queue.stop()
  }
})
