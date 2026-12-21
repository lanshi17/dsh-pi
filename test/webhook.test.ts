/**
 * Local HTTP webhook receiver: signature/timestamp checks, idempotency,
 * prompt conversion and task-sink outcomes.
 * @module dsh-pi/test/webhook
 */

import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { test, type TestContext } from 'node:test'
import {
  buildWebhookPrompt,
  getWebhookSettings,
  setWebhookSettings,
  webhookSignature,
  WebhookServer,
  type WebhookTask,
} from '../src/webhook.ts'

const SECRET = 'test-webhook-secret'
const NOW = Date.UTC(2026, 11, 21, 0, 2, 0)

function signedHeaders(timestamp: string, body: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    'x-notify-timestamp': timestamp,
    'x-notify-signature': `sha256=${webhookSignature(SECRET, timestamp, body)}`,
    ...extra,
  }
}

function rawRequest(
  url: string,
  options: {
    method?: string
    headers?: Record<string, string>
    body?: string
    host?: string
  } = {},
): Promise<{ status: number; body: string }> {
  const parsed = new URL(url)
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      hostname: parsed.hostname,
      port: parsed.port,
      path: `${parsed.pathname}${parsed.search}`,
      method: options.method ?? 'POST',
      headers: {
        ...options.headers,
        ...options.host === undefined ? {} : { Host: options.host },
      },
    }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    if (options.body !== undefined) req.write(options.body)
    req.end()
  })
}

test('accepts a signed notify.action callback, queues one task, and deduplicates retries', async () => {
  const tasks: WebhookTask[] = []
  const server = await WebhookServer.start({
    port: 0,
    secret: SECRET,
    now: () => NOW,
    onTask: (task) => {
      tasks.push(task)
      return true
    },
  })
  try {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/hooks\/notify$/u)
    const timestamp = String(Math.floor(NOW / 1000))
    const body = JSON.stringify({
      event: 'notify.action',
      action: {
        id: '8f0f0e70-1111-4222-8333-444455556666',
        request_id: 'req-1',
        title: '是否继续执行任务？',
        level: 'warning',
        channel: 'default',
        status: 'confirmed',
        decision: 'confirm',
        created_at: '2026-12-21T00:00:00.000Z',
        expires_at: '2026-12-21T00:10:00.000Z',
        decided_at: '2026-12-21T00:01:00.000Z',
      },
      timestamp: '2026-12-21T00:02:00.000Z',
    })
    const headers = {
      'content-type': 'application/json',
      ...signedHeaders(timestamp, body, {
        'x-notify-event': 'notify.action',
        'x-notify-action-id': '8f0f0e70-1111-4222-8333-444455556666',
      }),
    }
    const first = await rawRequest(server.url, { headers, body })
    assert.equal(first.status, 200)
    assert.deepEqual(JSON.parse(first.body), {
      ok: true,
      accepted: true,
      event: 'notify.action',
      id: '8f0f0e70-1111-4222-8333-444455556666',
      duplicate: false,
    })
    assert.equal(tasks.length, 1)
    const task = tasks[0]
    assert.ok(task)
    assert.equal(task.event, 'notify.action')
    assert.equal(task.id, '8f0f0e70-1111-4222-8333-444455556666')
    assert.equal(task.deduplicated, true)
    assert.match(task.prompt, /notify\.action/u)
    assert.match(task.prompt, /8f0f0e70-1111-4222-8333-444455556666/u)
    assert.match(task.prompt, /confirmed/u)
    assert.match(task.prompt, /是否继续执行任务？/u)

    const retry = await rawRequest(server.url, { headers, body })
    assert.equal(retry.status, 200)
    assert.match(retry.body, /"duplicate":true/u)
    assert.equal(tasks.length, 1, 'duplicate action id must not queue a second task')
  } finally {
    await server.stop()
  }
})

test('uses an explicit prompt field and accepts generic X-Webhook headers', async () => {
  const tasks: WebhookTask[] = []
  const server = await WebhookServer.start({
    port: 0,
    secret: SECRET,
    now: () => NOW,
    onTask: (task) => { tasks.push(task) },
  })
  try {
    const timestamp = String(Math.floor(NOW / 1000))
    const body = JSON.stringify({ prompt: '重启 nginx 并检查健康状态' })
    const response = await rawRequest(server.url, {
      headers: {
        'content-type': 'application/json',
        'x-webhook-timestamp': timestamp,
        'x-webhook-signature': `sha256=${webhookSignature(SECRET, timestamp, body)}`,
        'x-webhook-event': 'ops.alert',
      },
      body,
    })
    assert.equal(response.status, 200)
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0]?.prompt, '重启 nginx 并检查健康状态')
    assert.equal(tasks[0]?.event, 'ops.alert')
  } finally {
    await server.stop()
  }
})

test('rejects invalid signatures, stale timestamps, bad routes and malformed bodies', async () => {
  const tasks: WebhookTask[] = []
  const server = await WebhookServer.start({
    port: 0,
    secret: SECRET,
    now: () => NOW,
    maxBodyBytes: 64,
    onTask: (task) => { tasks.push(task) },
  })
  try {
    const timestamp = String(Math.floor(NOW / 1000))
    const body = JSON.stringify({ prompt: 'check service' })
    const valid = signedHeaders(timestamp, body)

    assert.equal((await rawRequest(server.url, { method: 'GET' })).status, 405)
    assert.equal((await rawRequest(server.url.replace('/hooks/notify', '/other'), { headers: valid, body })).status, 404)
    assert.equal((await rawRequest(server.url, { headers: valid, body, host: 'evil.example' })).status, 403)

    assert.equal((await rawRequest(server.url, { headers: { 'x-notify-timestamp': timestamp }, body })).status, 401)
    assert.equal((await rawRequest(server.url, {
      headers: { 'x-notify-timestamp': timestamp, 'x-notify-signature': `sha256=${'0'.repeat(64)}` },
      body,
    })).status, 401)
    const stale = String(Math.floor(NOW / 1000) - 301)
    assert.equal((await rawRequest(server.url, { headers: signedHeaders(stale, body), body })).status, 401)
    const future = String(Math.floor(NOW / 1000) + 301)
    assert.equal((await rawRequest(server.url, { headers: signedHeaders(future, body), body })).status, 401)

    const invalidJson = '{not json'
    assert.equal((await rawRequest(server.url, {
      headers: signedHeaders(timestamp, invalidJson),
      body: invalidJson,
    })).status, 400)
    const arrayJson = '[]'
    assert.equal((await rawRequest(server.url, {
      headers: signedHeaders(timestamp, arrayJson),
      body: arrayJson,
    })).status, 400)

    const huge = JSON.stringify({ prompt: 'x'.repeat(100) })
    assert.equal((await rawRequest(server.url, {
      headers: signedHeaders(timestamp, huge),
      body: huge,
    })).status, 413)
    assert.equal(tasks.length, 0)
  } finally {
    await server.stop()
  }
})

test('a rejected or failing task sink allows the sender to retry the same action id', async () => {
  let calls = 0
  let accept = false
  const server = await WebhookServer.start({
    port: 0,
    secret: SECRET,
    now: () => NOW,
    onTask: () => {
      calls += 1
      return accept
    },
  })
  try {
    const timestamp = String(Math.floor(NOW / 1000))
    const body = JSON.stringify({ action: { id: 'retry-me' }, prompt: 'recover service' })
    const headers = {
      ...signedHeaders(timestamp, body),
      'x-notify-action-id': 'retry-me',
    }
    const rejected = await rawRequest(server.url, { headers, body })
    assert.equal(rejected.status, 503)
    assert.equal(calls, 1)
    accept = true
    const accepted = await rawRequest(server.url, { headers, body })
    assert.equal(accepted.status, 200)
    assert.match(accepted.body, /"accepted":true/u)
    assert.equal(calls, 2)
  } finally {
    await server.stop()
  }
})

test('signature helper matches HMAC-SHA256(timestamp + "." + rawBody) and prompt formatting is deterministic', () => {
  const timestamp = '1797681720'
  const body = '{"prompt":"restart nginx"}'
  const expected = createHmac('sha256', SECRET).update(`${timestamp}.${body}`).digest('hex')
  assert.equal(webhookSignature(SECRET, timestamp, body), expected)
  assert.equal(webhookSignature(SECRET, timestamp, Buffer.from(body)), expected)
  assert.match(
    buildWebhookPrompt('notify.action', { action: { id: 'a1', status: 'confirmed' } }),
    /Webhook event "notify\.action" received\.[\s\S]*"status": "confirmed"/u,
  )
})

test('settings normalize paths/limits and fall back to the secret environment variable', (t: TestContext) => {
  const original = process.env['DSH_PI_WEBHOOK_SECRET']
  const originalToken = process.env['DSH_PI_WEBHOOK_TOKEN']
  t.after(() => {
    if (original === undefined) delete process.env['DSH_PI_WEBHOOK_SECRET']
    else process.env['DSH_PI_WEBHOOK_SECRET'] = original
    if (originalToken === undefined) delete process.env['DSH_PI_WEBHOOK_TOKEN']
    else process.env['DSH_PI_WEBHOOK_TOKEN'] = originalToken
    setWebhookSettings()
  })
  delete process.env['DSH_PI_WEBHOOK_SECRET']
  delete process.env['DSH_PI_WEBHOOK_TOKEN']
  setWebhookSettings({
    enabled: true,
    port: 9000,
    path: '/hooks/ops',
    secret: '',
    token: '',
    maxSkewSeconds: 60,
  })
  assert.deepEqual({ ...getWebhookSettings() }, {
    enabled: true,
    port: 9000,
    path: '/hooks/ops',
    secret: '',
    token: '',
    requireLoopbackHost: true,
    maxSkewSeconds: 60,
  })
  process.env['DSH_PI_WEBHOOK_SECRET'] = 'from-env'
  assert.equal(getWebhookSettings().secret, 'from-env')
  process.env['DSH_PI_WEBHOOK_TOKEN'] = 'token-from-env'
  assert.equal(getWebhookSettings().token, 'token-from-env')
  setWebhookSettings({ enabled: false, port: -1, path: 'not-a-path', secret: 'inline', maxSkewSeconds: 0 })
  assert.deepEqual({ ...getWebhookSettings() }, {
    enabled: false,
    port: 8788,
    path: '/hooks/notify',
    secret: 'inline',
    token: 'token-from-env',
    requireLoopbackHost: true,
    maxSkewSeconds: 300,
  })
})

test('a static trigger token lets a MagicPush-style Webhook channel enqueue tasks without HMAC headers', async () => {
  const tasks: WebhookTask[] = []
  const server = await WebhookServer.start({
    port: 0,
    token: 'trigger-token',
    requireLoopbackHost: false,
    now: () => NOW,
    onTask: (task) => { tasks.push(task); return true },
  })
  try {
    const timestamp = new Date(NOW).toISOString()
    const body = JSON.stringify({ event: 'notify.push', prompt: `服务告警\n\nCPU 使用率超过 90%（${timestamp}）` })
    const accepted = await rawRequest(server.url, {
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer trigger-token',
        'x-notify-event': 'notify.push',
        'x-notify-action-id': 'push-1',
      },
      body,
      host: 'hooks.lanshi.dev',
    })
    assert.equal(accepted.status, 200)
    assert.match(accepted.body, /"accepted":true/u)
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0]?.prompt, `服务告警\n\nCPU 使用率超过 90%（${timestamp}）`)
    assert.equal(tasks[0]?.event, 'notify.push')

    const duplicate = await rawRequest(server.url, {
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer trigger-token',
        'x-notify-action-id': 'push-1',
      },
      body,
      host: 'hooks.lanshi.dev',
    })
    assert.equal(duplicate.status, 200)
    assert.match(duplicate.body, /"duplicate":true/u)
    assert.equal(tasks.length, 1)

    const wrongToken = await rawRequest(server.url, {
      headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' },
      body,
      host: 'hooks.lanshi.dev',
    })
    assert.equal(wrongToken.status, 401)
    const noAuth = await rawRequest(server.url, {
      headers: { 'content-type': 'application/json' },
      body,
      host: 'hooks.lanshi.dev',
    })
    assert.equal(noAuth.status, 401)
  } finally {
    await server.stop()
  }
})

test('a trigger token alone is enough to start; no auth method is rejected', async () => {
  await assert.rejects(WebhookServer.start({ port: 0, onTask: () => {} }), /secret or token/u)
  const server = await WebhookServer.start({ port: 0, token: 'only-token', onTask: () => {} })
  try {
    const response = await rawRequest(server.url, {
      headers: { 'content-type': 'application/json', 'x-webhook-token': 'only-token' },
      body: JSON.stringify({ prompt: 'token header works' }),
    })
    assert.equal(response.status, 200)
  } finally {
    await server.stop()
  }
})

test('stop closes the receiver', async () => {
  const server = await WebhookServer.start({
    port: 0,
    secret: SECRET,
    onTask: () => {},
  })
  const url = server.url
  await server.stop()
  await assert.rejects(
    rawRequest(url, { headers: signedHeaders('1', '{}'), body: '{}' }),
    /ECONNREFUSED|connect/u,
  )
})
