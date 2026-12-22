/**
 * Host-owned inbound service: queue admission, late sink attachment,
 * triggers, settings bridge and SQLite-backed delivery across restarts.
 * @module dsh-pi/test/inbound-service
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveConfig } from '../src/config.ts'
import { setFeishuSettings } from '../src/feishu-events.ts'
import {
  InboundTaskService,
  readInboundSettings,
  registerInboundTaskService,
  type InboundServiceEvent,
} from '../src/inbound-service.ts'
import type { InboundTask } from '../src/tasks.ts'
import { SqliteTaskStore } from '../src/task-store.ts'
import { createFakeContext } from './helpers.ts'

const logger = { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} }

function feishuTask(overrides: Partial<InboundTask> = {}): InboundTask {
  return {
    id: 'evt-1',
    source: 'feishu',
    prompt: '检查磁盘',
    title: 'im.message.receive_v1',
    metadata: { event: 'im.message.receive_v1', chatId: 'oc_1', chatType: 'p2p' },
    replyTo: { kind: 'none' },
    receivedAt: new Date(0).toISOString(),
    ...overrides,
  }
}

test('host service queues tasks before any chat sink and removes them on completion', async () => {
  setFeishuSettings()
  const fake = createFakeContext({})
  const service = new InboundTaskService(fake.ctx, resolveConfig({}), logger, { store: null })
  const events: InboundServiceEvent[] = []
  service.subscribe(event => events.push(event))
  const accepted: InboundTask[] = []
  try {
    assert.equal(service.enqueue(feishuTask()), 'accepted')
    assert.equal(events.some(event => event.type === 'task'), false)
    const detach = service.attachSink((task) => {
      accepted.push(task)
      return true
    })
    assert.deepEqual(accepted.map(task => `${task.source}:${task.id}`), ['feishu:evt-1'])
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(events.filter(event => event.type === 'task').length, 1)
    const result = await service.completeTask(accepted[0]!, 'completed', '完成')
    assert.equal(result.routed, false)
    assert.equal(result.kind, 'none')
    detach()
  } finally {
    await service.stop()
    fake.disposeAll()
  }
})

test('queued tasks survive a host service restart and drain when a chat attaches later', async () => {
  setFeishuSettings()
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-inbound-service-'))
  try {
    const fake = createFakeContext({})
    const first = new InboundTaskService(fake.ctx, resolveConfig({}), logger, { store: new SqliteTaskStore(dir) })
    assert.equal(first.enqueue(feishuTask({ id: 'restart-action-1', prompt: '重启后补投任务' })), 'accepted')
    await first.stop()

    const second = new InboundTaskService(fake.ctx, resolveConfig({}), logger, { store: new SqliteTaskStore(dir) })
    const accepted: InboundTask[] = []
    const notified: string[] = []
    second.subscribe((event) => { if (event.type === 'task') notified.push(event.task.id) })
    const detach = second.attachSink((task) => {
      accepted.push(task)
      return true
    })
    try {
      assert.deepEqual(accepted.map(task => task.id), ['restart-action-1'])
      assert.deepEqual(notified, ['restart-action-1'])
      const listed = second.listTasks()
      assert.equal(listed.length, 1)
      assert.equal(listed[0]?.state, 'accepted')
      await second.completeTask(accepted[0]!, 'completed', '完成')
      assert.deepEqual(second.listTasks(), [])
    } finally {
      detach()
      await second.stop()
      fake.disposeAll()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('host service evaluates declarative triggers before queueing', () => {
  setFeishuSettings()
  const fake = createFakeContext({})
  const service = new InboundTaskService(fake.ctx, resolveConfig({
    triggersDefaultAction: 'ignore',
    triggers: [
      { id: 'drop-heartbeat', when: { sources: ['feishu'], events: ['heartbeat'] }, action: 'ignore' },
      {
        id: 'feishu-ops',
        when: { sources: ['feishu'], levels: ['error'], tagsAny: ['ops'] },
        promptTemplate: 'triggers/ops-alert',
        reply: 'none',
      },
    ],
  }), logger, { store: null })
  const accepted: InboundTask[] = []
  const detach = service.attachSink((task) => {
    accepted.push(task)
    return true
  })
  try {
    assert.equal(service.enqueue(feishuTask({
      id: 'w1',
      metadata: { event: 'heartbeat' },
      prompt: 'ignore me',
    })), 'ignored')
    assert.equal(service.enqueue(feishuTask({
      id: 'u1',
      metadata: { event: 'im.message.receive_v1' },
      prompt: 'unmatched default ignore',
    })), 'ignored')
    assert.equal(accepted.length, 0)

    assert.equal(service.enqueue(feishuTask({
      id: 'n1',
      prompt: 'GPU 温度 95 度',
      title: 'GPU 告警',
      level: 'error',
      tags: ['ops'],
      metadata: { host: 'node-1', chatId: 'oc_1' },
      replyTo: { kind: 'notify', requestId: 'req-9' },
    })), 'accepted')
    assert.equal(accepted.length, 1)
    const routed = accepted[0]!
    assert.match(routed.prompt, /Operations event from feishu/u)
    assert.match(routed.prompt, /GPU 温度 95 度/u)
    assert.equal(routed.metadata?.['triggerId'], 'feishu-ops')
    assert.deepEqual(routed.replyTo, { kind: 'none' })
    const status = service.triggerStatus()
    assert.equal(status.defaultAction, 'ignore')
    assert.deepEqual(status.rules.map(rule => rule.id), ['drop-heartbeat', 'feishu-ops'])
    assert.equal(status.rules[1]?.template?.source, 'packaged')
  } finally {
    detach()
    void service.stop()
    fake.disposeAll()
  }
})

test('host service reports missing Feishu app credentials without failing activation', async () => {
  const fake = createFakeContext({})
  setFeishuSettings({ enabled: true, appId: '', appSecretEnv: 'MISSING_FEISHU_SECRET', allowedChats: [] })
  const service = new InboundTaskService(fake.ctx, resolveConfig({}), logger, { store: null })
  try {
    await service.start()
    assert.deepEqual(service.status(), [{ kind: 'feishu', state: 'warning', code: 'no-credentials' }])
  } finally {
    await service.stop()
    setFeishuSettings()
    fake.disposeAll()
  }
})

test('inbound settings bridge reads live values and persists profile mutations', async () => {
  setFeishuSettings()
  const mutations: unknown[] = []
  const fake = createFakeContext({
    settings: { mutate: async (ns: string, ops: unknown[]) => { mutations.push({ ns, ops }) } },
  })
  const config = resolveConfig({
    feishuEvents: true,
    feishuAppId: 'cli_demo',
    feishuAllowedChats: ['oc_1'],
    triggers: [{ id: 'r1' }, { id: 'r2' }],
    triggersDefaultAction: 'enqueue',
  })
  registerInboundTaskService(fake.ctx, config, logger)
  try {
    const bridge = fake.bail('dsh-pi/inbound-settings') as {
      values: ReturnType<typeof readInboundSettings>
      save: (patch: Record<string, unknown>) => Promise<void>
    }
    assert.equal(bridge.values.feishuEvents, true)
    assert.equal(bridge.values.feishuAppId, 'cli_demo')
    assert.equal(bridge.values.feishuAppSecretEnv, 'DSH_PI_FEISHU_APP_SECRET')
    assert.deepEqual(bridge.values.feishuAllowedChats, ['oc_1'])
    assert.equal(bridge.values.triggerCount, 2)
    assert.equal(bridge.values.triggersDefaultAction, 'enqueue')
    await bridge.save({
      feishuEvents: false,
      feishuAppId: 'cli_ops',
      feishuAppSecretEnv: 'OPS_FEISHU_SECRET',
      feishuAllowedChats: ['oc_ops'],
      triggersDefaultAction: 'ignore',
    })
    assert.deepEqual(mutations, [{
      ns: 'dsh-pi',
      ops: [
        { op: 'set', path: ['feishuEvents'], value: false },
        { op: 'set', path: ['feishuAppId'], value: 'cli_ops' },
        { op: 'set', path: ['feishuAppSecretEnv'], value: 'OPS_FEISHU_SECRET' },
        { op: 'set', path: ['feishuAllowedChats'], value: ['oc_ops'] },
        { op: 'set', path: ['triggersDefaultAction'], value: 'ignore' },
      ],
    }])
    assert.equal(readInboundSettings(config).feishuEvents, true, 'config getters stay unchanged without a settings service projection')
  } finally {
    fake.disposeAll()
    setFeishuSettings()
  }
})
