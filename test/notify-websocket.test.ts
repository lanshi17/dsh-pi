/**
 * Notification-hub WebSocket channel: URL auth, frame parsing, prompt building
 * and a local realtime delivery test.
 * @module dsh-pi/test/notify-websocket
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildNotifyWebsocketPrompt,
  buildNotifyWebsocketUrl,
  parseNotifyWebsocketNotification,
  startNotifyWebSocket,
} from '../src/notify-websocket.ts'
import { TaskQueue } from '../src/tasks.ts'

/** Minimal Bun.serve shapes used here; the test runner supplies the runtime global. */
interface TestWebSocket {
  send(data: string): void
}

interface TestWebSocketHandler {
  open?(ws: TestWebSocket): void
  message?(ws: TestWebSocket, raw: unknown): void
}

interface TestServer {
  readonly port: number
  upgrade(request: Request): boolean
  stop(closeActiveConnections?: boolean): Promise<void>
}

interface TestServeOptions {
  readonly port: number
  readonly hostname: string
  fetch(request: Request, server: TestServer): Response | undefined | Promise<Response>
  readonly websocket: TestWebSocketHandler
}

declare const Bun: {
  serve(options: TestServeOptions): TestServer
}

test('buildNotifyWebsocketUrl requires a token and wss or loopback ws, and encodes query auth', () => {
  const url = new URL(buildNotifyWebsocketUrl('wss://notify.lanshi.dev/ws', 'secret token', 'websocket'))
  assert.equal(url.protocol, 'wss:')
  assert.equal(url.host, 'notify.lanshi.dev')
  assert.equal(url.pathname, '/ws')
  assert.equal(url.searchParams.get('token'), 'secret token')
  assert.equal(url.searchParams.get('channel'), 'websocket')
  assert.equal(new URL(buildNotifyWebsocketUrl('wss://notify.lanshi.dev/ws', 't', '')).searchParams.get('channel'), null)
  assert.equal(new URL(buildNotifyWebsocketUrl('ws://127.0.0.1:8080/ws', 't')).hostname, '127.0.0.1')
  assert.throws(() => buildNotifyWebsocketUrl('ws://notify.lanshi.dev/ws', 't'), /wss/u)
  assert.throws(() => buildNotifyWebsocketUrl('wss://user:pass@notify.lanshi.dev/ws', 't'), /credentials/u)
  assert.throws(() => buildNotifyWebsocketUrl('wss://notify.lanshi.dev/ws#x', 't'), /credentials/u)
  assert.throws(() => buildNotifyWebsocketUrl('wss://notify.lanshi.dev/ws', '  '), /token is required/u)
})

test('parses notification-hub WebSocket notification frames and builds task prompts', () => {
  const raw = JSON.stringify({
    event: 'notification',
    id: 'f72a97ff-16cf-40fe-8406-a92692834d4f',
    request_id: 'd0b4-request',
    channel: 'websocket',
    title: '训练任务完成',
    content: 'LLM Fine-tuning completed',
    level: 'success',
    type: 'markdown',
    tags: ['training'],
    mentions: ['alice', 'all'],
    metadata: { job: 42 },
    timestamp: '2026-12-21T12:00:00.000Z',
  })
  const notification = parseNotifyWebsocketNotification(raw)
  assert.ok(notification)
  assert.equal(notification.id, 'f72a97ff-16cf-40fe-8406-a92692834d4f')
  assert.equal(notification.requestId, 'd0b4-request')
  assert.equal(notification.title, '训练任务完成')
  assert.equal(notification.level, 'success')
  assert.deepEqual(notification.tags, ['training'])
  assert.deepEqual(notification.mentions, ['alice', 'all'])
  assert.deepEqual(notification.metadata, { job: 42 })
  assert.equal(buildNotifyWebsocketPrompt(notification), '训练任务完成\n\nLLM Fine-tuning completed')
  assert.equal(buildNotifyWebsocketPrompt({ title: 'Only title', content: '' }), 'Only title')
  assert.equal(parseNotifyWebsocketNotification(JSON.stringify({ event: 'connected' })), undefined)
  assert.equal(parseNotifyWebsocketNotification(JSON.stringify({ event: 'notification', id: '', title: '', content: '' })), undefined)
  assert.equal(parseNotifyWebsocketNotification('not json'), undefined)
})

test('connects to a local WebSocket channel, receives notifications and deduplicates ids', async () => {
  const received: string[] = []
  const queue = new TaskQueue({
    sink: (task) => {
      received.push(`${task.id}:${task.title}:${task.prompt}`)
      return true
    },
  })
  let connected = false
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request, server) {
      const url = new URL(request.url)
      if (url.pathname === '/ws' && url.searchParams.get('token') === 'ws-token' && server.upgrade(request)) return
      return new Response('upgrade required', { status: 400 })
    },
    websocket: {
      open(ws) {
        connected = true
        ws.send(JSON.stringify({ event: 'connected', client_id: 'c1', channel_filter: 'websocket', timestamp: new Date().toISOString() }))
        setTimeout(() => {
          ws.send(JSON.stringify({
            event: 'notification',
            id: 'evt-1',
            request_id: 'req-1',
            channel: 'websocket',
            title: '运维告警',
            content: 'CPU 使用率超过 90%',
            level: 'error',
            type: 'text',
            tags: ['ops'],
            mentions: ['dsh-pi'],
            metadata: { host: 'node-1' },
            timestamp: new Date().toISOString(),
          }))
          ws.send(JSON.stringify({
            event: 'notification',
            id: 'evt-1',
            request_id: 'req-1',
            channel: 'websocket',
            title: '运维告警',
            content: 'CPU 使用率超过 90%',
            level: 'error',
            type: 'text',
            tags: ['ops'],
            mentions: ['dsh-pi'],
            metadata: { host: 'node-1' },
            timestamp: new Date().toISOString(),
          }))
        }, 20)
      },
      message(ws, raw) {
        if (typeof raw !== 'string') return
        try {
          const parsed = JSON.parse(raw) as { event?: string }
          if (parsed.event === 'ping') ws.send(JSON.stringify({ event: 'pong', timestamp: new Date().toISOString() }))
        } catch {
          // Ignore unknown frames.
        }
      },
    },
  })
  const receiver = await startNotifyWebSocket({
    url: `ws://127.0.0.1:${String(server.port)}/ws`,
    token: 'ws-token',
    channel: 'websocket',
    onTask: (task) => {
      queue.enqueue({
        id: task.id,
        source: 'notify-websocket',
        prompt: task.prompt,
        title: task.title,
        metadata: task.metadata,
        tags: task.tags,
        mentions: task.mentions,
        replyTo: { kind: 'notify', requestId: task.requestId },
        receivedAt: task.receivedAt,
        idempotencyKey: `notify:${task.requestId}`,
      })
    },
  })
  try {
    const deadline = Date.now() + 5_000
    while (received.length === 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(connected, true)
    assert.deepEqual(received, ['evt-1:运维告警:运维告警\n\nCPU 使用率超过 90%'])
  } finally {
    await receiver.stop()
    queue.stop()
    await server.stop(true)
  }
})
