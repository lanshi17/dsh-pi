/**
 * Outbound task-completion webhook notifications: URL validation, payload
 * shape, bearer authentication and delivery failure handling.
 * @module dsh-pi/test/notify-webhook
 */

import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { test } from 'node:test'
import {
  buildNotifyWebhookPayload,
  buildTestNotification,
  buildTurnCompleteNotification,
  isValidNotifyWebhookUrl,
  readNotifyWebhookSettings,
  sendNotifyWebhook,
} from '../src/notify-webhook.ts'

async function startReceiver(
  respond: (request: IncomingMessage, body: string, response: ServerResponse) => void,
): Promise<{ readonly url: string, readonly close: () => Promise<void>, readonly requests: { headers: IncomingMessage['headers'], body: string }[] }> {
  const requests: { headers: IncomingMessage['headers'], body: string }[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      requests.push({ headers: request.headers, body })
      respond(request, body, response)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(typeof address === 'object' && address !== null)
  return {
    url: `http://127.0.0.1:${String(address.port)}/notify`,
    requests,
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}

test('webhook URLs require HTTPS or loopback HTTP without credentials, query or fragment', () => {
  assert.equal(isValidNotifyWebhookUrl('https://notify.lanshi.dev/notify'), true)
  assert.equal(isValidNotifyWebhookUrl('http://127.0.0.1:8788/notify'), true)
  assert.equal(isValidNotifyWebhookUrl('http://localhost:9000/hooks/notify'), true)
  assert.equal(isValidNotifyWebhookUrl('http://notify.lanshi.dev/notify'), false)
  assert.equal(isValidNotifyWebhookUrl('https://user:pass@notify.lanshi.dev/notify'), false)
  assert.equal(isValidNotifyWebhookUrl('https://notify.lanshi.dev/notify?token=1'), false)
  assert.equal(isValidNotifyWebhookUrl('https://notify.lanshi.dev/notify#x'), false)
  assert.equal(isValidNotifyWebhookUrl(''), false)
  assert.equal(isValidNotifyWebhookUrl(`https://example.com/${'a'.repeat(2_100)}`), false)
})

test('turn-complete payload matches notification-hub fields and caps lengths', () => {
  const message = buildTurnCompleteNotification({
    sessionTitle: `Title\n${'x'.repeat(260)}`,
    cwd: '/workspace/app',
    answer: 'Line one\nLine two',
  })
  const payload = buildNotifyWebhookPayload(message)
  assert.equal(payload['level'], 'info')
  assert.deepEqual(payload['tags'], ['dsh-pi', 'turn-complete'])
  assert.equal(String(payload['title']).length, 200)
  assert.equal((payload['metadata'] as Record<string, unknown>)['service'], 'dsh-pi')
  assert.equal((payload['metadata'] as Record<string, unknown>)['event'], 'turn-complete')
  assert.equal((payload['metadata'] as Record<string, unknown>)['cwd'], '/workspace/app')
  assert.equal((payload['metadata'] as Record<string, unknown>)['answerChars'], 17)
  assert.match(String(payload['content']), /Turn complete/u)
  assert.match(String(payload['content']), /Line one\nLine two/u)
})

test('POSTs a bearer-authenticated JSON notification and reports delivery facts', async () => {
  const receiver = await startReceiver((_request, _body, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ accepted: true, delivered: true, request_id: 'req-123' }))
  })
  try {
    const delivery = await sendNotifyWebhook({
      url: receiver.url,
      token: 'nh_test_token',
      message: buildTestNotification(),
    })
    assert.deepEqual(delivery, { status: 200, accepted: true, delivered: true, requestId: 'req-123' })
    assert.equal(receiver.requests.length, 1)
    const request = receiver.requests[0]!
    assert.equal(request.headers.authorization, 'Bearer nh_test_token')
    assert.match(String(request.headers['content-type']), /^application\/json/u)
    const body = JSON.parse(request.body) as Record<string, unknown>
    assert.equal(body['title'], 'dsh-pi webhook test')
    assert.equal(body['level'], 'info')
    assert.deepEqual(body['tags'], ['dsh-pi', 'test'])
    assert.equal((body['metadata'] as Record<string, unknown>)['event'], 'test')
  } finally {
    await receiver.close()
  }
})

test('delivery throws on HTTP failures and notification-hub refusals without leaking the token', async () => {
  const rejecting = await startReceiver((_request, _body, response) => {
    response.writeHead(401, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ accepted: false, delivered: false, error: 'token invalid' }))
  })
  try {
    await assert.rejects(
      sendNotifyWebhook({ url: rejecting.url, token: 'nh_secret_token', message: buildTestNotification() }),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.match(error.message, /401/u)
        assert.match(error.message, /token invalid/u)
        assert.equal(error.message.includes('nh_secret_token'), false)
        return true
      },
    )
  } finally {
    await rejecting.close()
  }

  const refused = await startReceiver((_request, _body, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ accepted: true, delivered: false, error: 'channel failed' }))
  })
  try {
    await assert.rejects(
      sendNotifyWebhook({ url: refused.url, token: 'nh_secret_token', message: buildTestNotification() }),
      /channel failed/u,
    )
  } finally {
    await refused.close()
  }

  await assert.rejects(
    sendNotifyWebhook({ url: 'http://example.com/notify', token: 'x', message: buildTestNotification() }),
    /Webhook URL must be HTTPS/u,
  )
})

test('settings values mirror the resolved profile config', () => {
  assert.deepEqual(readNotifyWebhookSettings({
    notifyWebhookUrl: 'https://notify.lanshi.dev/notify',
    notifyWebhookTokenEnv: 'CUSTOM_TOKEN',
    notifyWebhookTimeoutMs: 8_000,
    notifyWebsocket: false,
    notifyWebsocketUrl: 'wss://notify.lanshi.dev/ws',
    notifyWebsocketChannel: 'websocket',
  }), {
    url: 'https://notify.lanshi.dev/notify',
    tokenEnv: 'CUSTOM_TOKEN',
    timeoutMs: 8_000,
    websocketEnabled: false,
    websocketUrl: 'wss://notify.lanshi.dev/ws',
    websocketChannel: 'websocket',
  })
})
