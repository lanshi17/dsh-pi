/**
 * Host-owned inbound service: source startup, status/task events, late chat
 * sink attachment and SQLite-backed delivery across service restarts.
 * @module dsh-pi/test/inbound-service
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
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
import { setWebhookSettings } from '../src/webhook.ts'
import type { InboundTask } from '../src/tasks.ts'
import { SqliteTaskStore } from '../src/task-store.ts'
import { createFakeContext } from './helpers.ts'

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise<void>(resolve => server.close(() => resolve()))
  return port
}

test('host service starts the webhook source before any chat sink and accepts tasks', async () => {
  const port = await freePort()
  setFeishuSettings()
  setWebhookSettings({
    enabled: true,
    port,
    path: '/hooks/notify',
    secret: '',
    token: 'host-token',
    requireLoopbackHost: true,
    maxSkewSeconds: 300,
  })
  const fake = createFakeContext({})
  const service = new InboundTaskService(fake.ctx, resolveConfig({}), {
    warn: (...args) => fake.warnings.push(args),
    info: () => {},
    debug: () => {},
    error: (...args) => fake.warnings.push(args),
  })
  const events: InboundServiceEvent[] = []
  service.subscribe(event => events.push(event))
  try {
    await service.start()
    const status = service.status().find(item => item.kind === 'webhook')
    assert.equal(status?.state, 'started')
    assert.match(status?.url ?? '', /\/hooks\/notify$/u)

    const response = await fetch(status!.url!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer host-token',
        'x-notify-event': 'notify.push',
        'x-notify-action-id': 'host-action-1',
      },
      body: JSON.stringify({ prompt: '主机侧入队任务' }),
    })
    assert.equal(response.status, 200)

    // No terminal/chat sink is attached yet: the task is queued, not run.
    assert.equal(service.status().find(item => item.kind === 'webhook')?.state, 'started')
    assert.equal(events.some(event => event.type === 'task'), false)

    const accepted: InboundTask[] = []
    const detach = service.attachSink((task) => {
      accepted.push(task)
      return true
    })
    assert.deepEqual(accepted.map(task => `${task.source}:${task.id}`), ['webhook:host-action-1'])
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(events.filter(event => event.type === 'task').length, 1)

    const result = await service.completeTask(accepted[0]!, 'completed', '完成')
    assert.equal(result.routed, false, 'webhook tasks have replyTo none and fall back to notifications')
    detach()
  } finally {
    await service.stop()
    setWebhookSettings()
  }
})

test('queued tasks survive a host service restart and drain when a chat attaches later', async () => {
  const port = await freePort()
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-inbound-service-'))
  setFeishuSettings()
  setWebhookSettings({
    enabled: true,
    port,
    path: '/hooks/notify',
    secret: '',
    token: 'restart-token',
    requireLoopbackHost: true,
    maxSkewSeconds: 300,
  })
  const logger = { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} }
  try {
    const fake = createFakeContext({})
    const first = new InboundTaskService(fake.ctx, resolveConfig({}), logger, { store: new SqliteTaskStore(dir) })
    await first.start()
    const status = first.status().find(item => item.kind === 'webhook')
    assert.equal(status?.state, 'started')
    const response = await fetch(status!.url!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer restart-token',
        'x-notify-action-id': 'restart-action-1',
      },
      body: JSON.stringify({ prompt: '重启后补投任务' }),
    })
    assert.equal(response.status, 200)
    await first.stop()

    // The host restarts while no chat is mounted: persisted task waits.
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
    }
  } finally {
    setWebhookSettings()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('host service evaluates declarative triggers before queueing', () => {
  setFeishuSettings()
  setWebhookSettings()
  const fake = createFakeContext({})
  const logger = { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} }
  const service = new InboundTaskService(fake.ctx, resolveConfig({
    triggersDefaultAction: 'ignore',
    triggers: [
      { id: 'drop-webhook', when: { sources: ['webhook'] }, action: 'ignore' },
      {
        id: 'notify-ops',
        when: { sources: ['notify-websocket'], levels: ['error'], tagsAny: ['ops'] },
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
    const webhookTask: InboundTask = {
      id: 'w1',
      source: 'webhook',
      prompt: 'ignore me',
      receivedAt: new Date(0).toISOString(),
    }
    assert.equal(service.enqueue(webhookTask), 'ignored')
    const unmatched: InboundTask = {
      id: 'u1',
      source: 'feishu',
      prompt: 'unmatched default ignore',
      receivedAt: new Date(0).toISOString(),
    }
    assert.equal(service.enqueue(unmatched), 'ignored')
    assert.equal(accepted.length, 0)

    const notifyTask: InboundTask = {
      id: 'n1',
      source: 'notify-websocket',
      prompt: 'GPU 温度 95 度',
      title: 'GPU 告警',
      level: 'error',
      tags: ['ops'],
      mentions: ['dsh-pi'],
      metadata: { host: 'node-1' },
      replyTo: { kind: 'notify', requestId: 'req-9' },
      receivedAt: new Date(0).toISOString(),
    }
    assert.equal(service.enqueue(notifyTask), 'accepted')
    assert.equal(accepted.length, 1)
    const routed = accepted[0]!
    assert.match(routed.prompt, /Operations event from notify-websocket/u)
    assert.match(routed.prompt, /GPU 温度 95 度/u)
    assert.equal(routed.metadata?.['triggerId'], 'notify-ops')
    assert.deepEqual(routed.replyTo, { kind: 'none' })
    const status = service.triggerStatus()
    assert.equal(status.defaultAction, 'ignore')
    assert.deepEqual(status.rules.map(rule => rule.id), ['drop-webhook', 'notify-ops'])
    assert.equal(status.rules[1]?.template?.source, 'packaged')
  } finally {
    detach()
    void service.stop()
  }
})

test('inbound settings bridge reads live values and persists profile mutations', async () => {
  setFeishuSettings()
  setWebhookSettings()
  const mutations: unknown[] = []
  const fake = createFakeContext({
    settings: { mutate: async (ns: string, ops: unknown[]) => { mutations.push({ ns, ops }) } },
  })
  const config = resolveConfig({
    webhook: false,
    webhookPath: '/hooks/notify',
    feishuEventsTransport: 'webhook',
    notifyWebsocket: false,
    triggers: [{ id: 'r1' }, { id: 'r2' }],
    triggersDefaultAction: 'enqueue',
  })
  registerInboundTaskService(fake.ctx, config, { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} })
  try {
    const bridge = fake.bail('dsh-pi/inbound-settings') as {
      values: ReturnType<typeof readInboundSettings>
      save: (patch: Record<string, unknown>) => Promise<void>
    }
    assert.equal(bridge.values.webhook, false)
    assert.equal(bridge.values.triggerCount, 2)
    assert.equal(bridge.values.triggersDefaultAction, 'enqueue')
    await bridge.save({
      webhook: true,
      webhookPath: '/hooks/ops',
      feishuEventsTransport: 'long-connection',
      triggersDefaultAction: 'ignore',
      notifyWebsocket: true,
    })
    assert.deepEqual(mutations, [{
      ns: 'dsh-pi',
      ops: [
        { op: 'set', path: ['webhook'], value: true },
        { op: 'set', path: ['webhookPath'], value: '/hooks/ops' },
        { op: 'set', path: ['feishuEventsTransport'], value: 'long-connection' },
        { op: 'set', path: ['triggersDefaultAction'], value: 'ignore' },
        { op: 'set', path: ['notifyWebsocket'], value: true },
      ],
    }])
    assert.equal(readInboundSettings(config).webhook, false, 'config getters stay unchanged without a settings service projection')
  } finally {
    fake.disposeAll()
    setWebhookSettings()
  }
})
