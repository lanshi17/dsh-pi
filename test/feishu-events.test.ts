/**
 * Feishu event receiver: challenge, SHA-256 signature, AES decryption,
 * message filtering, dedupe and task-sink outcomes.
 * @module dsh-pi/test/feishu-events
 */

import assert from 'node:assert/strict'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import {
  allowFeishuMessage,
  decryptFeishuEvent,
  extractFeishuMessageText,
  feishuEventSignature,
  FeishuEventsServer,
  getFeishuSettings,
  setFeishuSettings,
  type FeishuEventTask,
} from '../src/feishu-events.ts'

const ENCRYPT_KEY = 'feishu-encrypt-key'
const VERIFY_TOKEN = 'feishu-verify-token'
const NOW = Date.UTC(2026, 11, 21, 0, 2, 0)

function encryptPayload(key: string, payload: unknown): string {
  const plain = Buffer.from(JSON.stringify(payload), 'utf8')
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', createHash('sha256').update(key, 'utf8').digest(), iv)
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()])
  return JSON.stringify({ encrypt: Buffer.concat([iv, ciphertext]).toString('base64') })
}

function signedHeaders(
  body: string,
  options: { readonly timestamp?: string, readonly nonce?: string, readonly key?: string, readonly signature?: string } = {},
): Record<string, string> {
  const timestamp = options.timestamp ?? String(Math.floor(NOW / 1000))
  const nonce = options.nonce ?? 'nonce-1'
  const key = options.key ?? ENCRYPT_KEY
  return {
    'content-type': 'application/json',
    'x-lark-request-timestamp': timestamp,
    'x-lark-request-nonce': nonce,
    'x-lark-signature': options.signature ?? feishuEventSignature(key, timestamp, nonce, body),
  }
}

function messageEvent(overrides: {
  readonly eventId?: string
  readonly senderType?: string
  readonly chatId?: string
  readonly chatType?: string
  readonly text?: string
  readonly mentions?: readonly { readonly key: string, readonly name: string }[]
  readonly token?: string
  readonly messageType?: string
} = {}): Record<string, unknown> {
  return {
    schema: '2.0',
    header: {
      event_id: overrides.eventId ?? 'evt-1',
      event_type: 'im.message.receive_v1',
      token: overrides.token ?? VERIFY_TOKEN,
      app_id: 'cli_demo',
    },
    event: {
      sender: {
        sender_id: { open_id: 'ou_user_1' },
        sender_type: overrides.senderType ?? 'user',
      },
      message: {
        message_id: 'om_1',
        chat_id: overrides.chatId ?? 'oc_chat_1',
        chat_type: overrides.chatType ?? 'p2p',
        message_type: overrides.messageType ?? 'text',
        content: JSON.stringify({ text: overrides.text ?? '检查磁盘使用' }),
        ...overrides.mentions === undefined ? {} : { mentions: overrides.mentions },
      },
    },
  }
}

async function post(url: string, body: string, headers: Record<string, string>): Promise<{ status: number, json: Record<string, unknown> }> {
  const response = await fetch(url, { method: 'POST', headers, body })
  return { status: response.status, json: await response.json() as Record<string, unknown> }
}

test('Feishu payload decryption and mention stripping match the platform algorithms', () => {
  const encrypted = encryptPayload(ENCRYPT_KEY, { challenge: 'abc', type: 'url_verification' })
  const parsed = JSON.parse(encrypted) as { encrypt: string }
  assert.match(decryptFeishuEvent(ENCRYPT_KEY, parsed.encrypt), /"challenge":"abc"/u)
  assert.throws(() => decryptFeishuEvent(ENCRYPT_KEY, 'AAAA'))
  assert.equal(
    extractFeishuMessageText(JSON.stringify({ text: '@_user_1 检查  @_user_2 磁盘' }), [{ key: '@_user_1' }, { key: '@_user_2' }]),
    '检查 磁盘',
  )
  assert.equal(
    extractFeishuMessageText(JSON.stringify({ text: 'dsh-pi 运维告警触发测试\n\n<at user_id="">@dsh-pi</at>\n\nGPU 温度异常' })),
    'dsh-pi 运维告警触发测试\n\nGPU 温度异常',
  )
  assert.equal(extractFeishuMessageText(JSON.stringify({ image_key: 'img_1' })), '')
  assert.equal(extractFeishuMessageText('not json'), '')
})

test('encrypted Feishu message events are verified, decrypted, queued and deduplicated', async () => {
  const tasks: FeishuEventTask[] = []
  const server = await FeishuEventsServer.start({
    port: 0,
    encryptKey: ENCRYPT_KEY,
    verificationToken: VERIFY_TOKEN,
    now: () => NOW,
    onTask: (task) => {
      tasks.push(task)
      return true
    },
  })
  try {
    const challenge = await post(server.url, JSON.stringify({ challenge: 'c-1', token: VERIFY_TOKEN, type: 'url_verification' }), { 'content-type': 'application/json' })
    assert.deepEqual(challenge, { status: 200, json: { challenge: 'c-1' } })
    const wrongChallenge = await post(server.url, JSON.stringify({ challenge: 'c-1', token: 'wrong', type: 'url_verification' }), { 'content-type': 'application/json' })
    assert.equal(wrongChallenge.status, 401)

    const body = encryptPayload(ENCRYPT_KEY, messageEvent({
      text: '@_user_1 帮我检查磁盘',
      mentions: [{ key: '@_user_1', name: 'dsh' }],
    }))
    const accepted = await post(server.url, body, signedHeaders(body))
    assert.equal(accepted.status, 200)
    assert.deepEqual(accepted.json, {
      ok: true,
      accepted: true,
      duplicate: false,
      event: 'im.message.receive_v1',
      id: 'evt-1',
    })
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0]?.prompt, '帮我检查磁盘')
    assert.equal(tasks[0]?.chatId, 'oc_chat_1')
    assert.equal(tasks[0]?.chatType, 'p2p')
    assert.equal(tasks[0]?.userId, 'ou_user_1')
    assert.equal(tasks[0]?.messageId, 'om_1')

    const duplicate = await post(server.url, body, signedHeaders(body))
    assert.equal(duplicate.status, 200)
    assert.equal(duplicate.json['duplicate'], true)
    assert.equal(tasks.length, 1, 'a duplicate event id must not queue a second task')
  } finally {
    await server.stop()
  }
})

test('Feishu signatures, timestamps, tokens, sender and chat filters reject untrusted input', async () => {
  const tasks: FeishuEventTask[] = []
  const server = await FeishuEventsServer.start({
    port: 0,
    encryptKey: ENCRYPT_KEY,
    verificationToken: VERIFY_TOKEN,
    allowedChats: ['oc_allowed'],
    now: () => NOW,
    onTask: (task) => {
      tasks.push(task)
      return true
    },
  })
  try {
    const body = encryptPayload(ENCRYPT_KEY, messageEvent({ chatId: 'oc_allowed' }))
    const stale = await post(server.url, body, signedHeaders(body, { timestamp: String(Math.floor(NOW / 1000) - 600) }))
    assert.equal(stale.status, 401)
    const badSignature = await post(server.url, body, signedHeaders(body, { signature: '0'.repeat(64) }))
    assert.equal(badSignature.status, 401)
    const missingSignature = await post(server.url, body, { 'content-type': 'application/json' })
    assert.equal(missingSignature.status, 401)
    const wrongTokenBody = encryptPayload(ENCRYPT_KEY, messageEvent({ chatId: 'oc_allowed', token: 'bad' }))
    const wrongToken = await post(server.url, wrongTokenBody, signedHeaders(wrongTokenBody))
    assert.equal(wrongToken.status, 401)

    const rejectedChat = encryptPayload(ENCRYPT_KEY, messageEvent({ eventId: 'evt-chat', chatId: 'oc_other' }))
    const ignoredChat = await post(server.url, rejectedChat, signedHeaders(rejectedChat))
    assert.equal(ignoredChat.status, 200)
    assert.equal(ignoredChat.json['accepted'], false)
    assert.equal(ignoredChat.json['ignored'], true)

    const appBody = encryptPayload(ENCRYPT_KEY, messageEvent({ eventId: 'evt-app', senderType: 'app' }))
    const app = await post(server.url, appBody, signedHeaders(appBody))
    assert.equal(app.status, 200)
    assert.equal(app.json['accepted'], false)

    const allowed = encryptPayload(ENCRYPT_KEY, messageEvent({ eventId: 'evt-allowed', chatId: 'oc_allowed' }))
    const ok = await post(server.url, allowed, signedHeaders(allowed))
    assert.equal(ok.status, 200)
    assert.equal(ok.json['accepted'], true)
    assert.equal(tasks.length, 1)
  } finally {
    await server.stop()
  }
})

test('group messages from another bot trigger tasks without an @ mention (ops alert story)', async () => {
  const tasks: FeishuEventTask[] = []
  const server = await FeishuEventsServer.start({
    port: 0,
    encryptKey: ENCRYPT_KEY,
    verificationToken: VERIFY_TOKEN,
    now: () => NOW,
    onTask: (task) => {
      tasks.push(task)
      return true
    },
  })
  try {
    const body = encryptPayload(ENCRYPT_KEY, messageEvent({
      eventId: 'evt-ops',
      senderType: 'app',
      chatId: 'oc_ops_group',
      chatType: 'group',
      text: '【运维告警】服务器 CPU 使用率超过 90%',
    }))
    const response = await post(server.url, body, signedHeaders(body))
    assert.equal(response.status, 200)
    assert.equal(response.json['accepted'], true)
    assert.equal(tasks[0]?.prompt, '【运维告警】服务器 CPU 使用率超过 90%')
    assert.equal(tasks[0]?.chatId, 'oc_ops_group')
  } finally {
    await server.stop()
  }
})

test('nested webhook events with sender_type bot trigger group ops tasks', async () => {
  const tasks: FeishuEventTask[] = []
  const server = await FeishuEventsServer.start({
    port: 0,
    encryptKey: ENCRYPT_KEY,
    verificationToken: VERIFY_TOKEN,
    now: () => NOW,
    onTask: (task) => {
      tasks.push(task)
      return true
    },
  })
  try {
    const body = encryptPayload(ENCRYPT_KEY, {
      schema: '2.0',
      header: { event_id: 'evt-bot-ops', event_type: 'im.message.receive_v1', token: VERIFY_TOKEN },
      event: {
        sender: { sender_type: 'bot', sender_id: { open_id: 'ou_bot_1' } },
        message: {
          message_id: 'om_bot_1',
          chat_id: 'oc_auto_group',
          chat_type: 'group',
          message_type: 'text',
          content: JSON.stringify({ text: 'dsh-pi 原始事件形状探测\n\n用于检查 sender_type/chat_type 等字段' }),
        },
      },
    })
    const response = await post(server.url, body, signedHeaders(body))
    assert.equal(response.status, 200)
    assert.equal(response.json['accepted'], true)
    assert.equal(tasks[0]?.prompt, 'dsh-pi 原始事件形状探测\n\n用于检查 sender_type/chat_type 等字段')

    const allowed = allowFeishuMessage({
      chatId: 'oc_auto_group',
      chatType: 'group',
      senderType: 'bot',
      mentionCount: 0,
    }, [])
    assert.equal(allowed, true)
  } finally {
    await server.stop()
  }
})

test('group chats require an @ mention unless allowlisted; sink refusals retry and non-message events are ignored', async () => {
  let accept = false
  const tasks: FeishuEventTask[] = []
  const server = await FeishuEventsServer.start({
    port: 0,
    encryptKey: ENCRYPT_KEY,
    verificationToken: VERIFY_TOKEN,
    now: () => NOW,
    onTask: (task) => {
      tasks.push(task)
      return accept
    },
  })
  try {
    const plainGroup = encryptPayload(ENCRYPT_KEY, messageEvent({ eventId: 'evt-group', chatType: 'group' }))
    const group = await post(server.url, plainGroup, signedHeaders(plainGroup))
    assert.equal(group.status, 200)
    assert.equal(group.json['accepted'], false)

    const mentionGroup = encryptPayload(ENCRYPT_KEY, messageEvent({
      eventId: 'evt-mentioned',
      chatType: 'group',
      mentions: [{ key: '@_user_1', name: 'dsh' }],
    }))
    const rejected = await post(server.url, mentionGroup, signedHeaders(mentionGroup))
    assert.equal(rejected.status, 503)
    accept = true
    const retried = await post(server.url, mentionGroup, signedHeaders(mentionGroup))
    assert.equal(retried.status, 200)
    assert.equal(retried.json['accepted'], true)
    assert.equal(tasks.length, 2, 'sink refusal did not suppress the retry')

    const other = encryptPayload(ENCRYPT_KEY, {
      schema: '2.0',
      header: { event_id: 'evt-other', event_type: 'im.chat.updated', token: VERIFY_TOKEN },
    })
    const ignored = await post(server.url, other, signedHeaders(other))
    assert.equal(ignored.status, 200)
    assert.equal(ignored.json['accepted'], false)
    assert.equal(ignored.json['ignored'], true)
  } finally {
    await server.stop()
  }
})

test('Feishu settings read profile values and environment fallbacks', () => {
  const previousKey = process.env['DSH_PI_FEISHU_ENCRYPT_KEY']
  const previousToken = process.env['DSH_PI_FEISHU_VERIFICATION_TOKEN']
  try {
    process.env['DSH_PI_FEISHU_ENCRYPT_KEY'] = 'env-key'
    process.env['DSH_PI_FEISHU_VERIFICATION_TOKEN'] = 'env-token'
    process.env['DSH_PI_FEISHU_APP_ID'] = 'cli_env'
    setFeishuSettings({ enabled: true, port: 9001, path: '/feishu/events', allowedChats: ['oc 1', 'oc 1', ''] })
    const settings = getFeishuSettings()
    assert.equal(settings.enabled, true)
    assert.equal(settings.transport, 'webhook')
    assert.equal(settings.port, 9001)
    assert.equal(settings.encryptKey, 'env-key')
    assert.equal(settings.verificationToken, 'env-token')
    assert.equal(settings.appId, 'cli_env')
    assert.equal(settings.appSecretEnv, 'DSH_PI_FEISHU_APP_SECRET')
    assert.deepEqual(settings.allowedChats, ['oc 1'])
    setFeishuSettings()
    assert.equal(getFeishuSettings().enabled, false)
  } finally {
    delete process.env['DSH_PI_FEISHU_APP_ID']
    if (previousKey === undefined) delete process.env['DSH_PI_FEISHU_ENCRYPT_KEY']
    else process.env['DSH_PI_FEISHU_ENCRYPT_KEY'] = previousKey
    if (previousToken === undefined) delete process.env['DSH_PI_FEISHU_VERIFICATION_TOKEN']
    else process.env['DSH_PI_FEISHU_VERIFICATION_TOKEN'] = previousToken
    setFeishuSettings()
  }
})
