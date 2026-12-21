/**
 * Feishu reply delivery: tenant-token caching, reply-to-message vs chat post,
 * error handling and reply text clipping.
 * @module dsh-pi/test/feishu-reply
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFeishuReplyHandler, FEISHU_REPLY_MAX_CHARS, FeishuReplier } from '../src/feishu-reply.ts'
import type { InboundTask } from '../src/tasks.ts'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

test('replies to the originating message with a cached tenant token', async () => {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  const fetchMock: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    calls.push({ url, init })
    if (url.endsWith('/tenant_access_token/internal')) {
      return jsonResponse({ code: 0, tenant_access_token: 't-cached', expire: 7200 })
    }
    return jsonResponse({ code: 0, data: { message_id: 'om_reply' } })
  }
  let now = Date.UTC(2026, 11, 21, 0, 0, 0)
  const replier = new FeishuReplier({
    credentials: () => ({ appId: 'cli_test', appSecret: 'secret-test' }),
    fetch: fetchMock,
    now: () => now,
  })
  await replier.reply({ kind: 'feishu', chatId: 'oc_1', messageId: 'om_1' }, '第一条回复')
  now += 1_000
  await replier.reply({ kind: 'feishu', chatId: 'oc_1', messageId: 'om_2' }, '第二条回复')

  assert.equal(calls.length, 3, 'one token request plus two message replies')
  const tokenCall = calls[0]!
  assert.equal(tokenCall.url, 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal')
  assert.deepEqual(JSON.parse(String(tokenCall.init?.body)), { app_id: 'cli_test', app_secret: 'secret-test' })
  const firstReply = calls[1]!
  assert.equal(firstReply.url, 'https://open.feishu.cn/open-apis/im/v1/messages/om_1/reply')
  assert.equal((firstReply.init?.headers as Record<string, string>).authorization, 'Bearer t-cached')
  const firstBody = JSON.parse(String(firstReply.init?.body)) as { msg_type: string; content: string }
  assert.equal(firstBody.msg_type, 'text')
  assert.deepEqual(JSON.parse(firstBody.content), { text: '第一条回复' })
  const secondReply = calls[2]!
  assert.equal(secondReply.url, 'https://open.feishu.cn/open-apis/im/v1/messages/om_2/reply')
})

test('falls back to posting to the chat when no message id is present and clips long text', async () => {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  const replier = new FeishuReplier({
    credentials: () => ({ appId: 'cli_test', appSecret: 'secret-test' }),
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      calls.push({ url, init })
      return url.endsWith('/tenant_access_token/internal')
        ? jsonResponse({ code: 0, tenant_access_token: 't', expire: 7200 })
        : jsonResponse({ code: 0 })
    },
  })
  await replier.reply({ kind: 'feishu', chatId: 'oc_chat' }, 'x'.repeat(FEISHU_REPLY_MAX_CHARS + 20))
  const post = calls[1]!
  assert.equal(post.url, 'https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id')
  const body = JSON.parse(String(post.init?.body)) as { receive_id: string; content: string }
  assert.equal(body.receive_id, 'oc_chat')
  const content = JSON.parse(body.content) as { text: string }
  assert.equal(content.text.length, FEISHU_REPLY_MAX_CHARS)
  assert.match(content.text, /…$/u)
})

test('reports token and reply failures, missing credentials and missing targets', async () => {
  const missing = new FeishuReplier({ credentials: () => undefined, fetch: async () => jsonResponse({}) })
  await assert.rejects(missing.reply({ kind: 'feishu', chatId: 'oc_1' }, 'hello'), /credentials are not configured/u)
  await assert.rejects(
    new FeishuReplier({
      credentials: () => ({ appId: 'cli', appSecret: 'secret' }),
      fetch: async () => jsonResponse({}),
    }).reply({ kind: 'feishu' }, 'hello'),
    /neither messageId nor chatId/u,
  )
  await assert.rejects(
    new FeishuReplier({
      credentials: () => ({ appId: 'cli', appSecret: 'secret' }),
      fetch: async () => jsonResponse({ code: 10003, msg: 'invalid app_secret' }),
    }).reply({ kind: 'feishu', chatId: 'oc_1' }, 'hello'),
    /Feishu tenant token request failed/u,
  )
  let tokenRequests = 0
  const replyFailure = new FeishuReplier({
    credentials: () => ({ appId: 'cli', appSecret: 'secret' }),
    fetch: async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.endsWith('/tenant_access_token/internal')) {
        tokenRequests += 1
        return jsonResponse({ code: 0, tenant_access_token: 't', expire: 7200 })
      }
      return jsonResponse({ code: 230002, msg: 'bot not in chat' }, 400)
    },
  })
  await assert.rejects(
    replyFailure.reply({ kind: 'feishu', chatId: 'oc_1' }, 'hello'),
    /Feishu reply failed \(HTTP 400, code 230002\): bot not in chat/u,
  )
  assert.equal(tokenRequests, 1)
})

test('createFeishuReplyHandler builds the task reply text and ignores other kinds', async () => {
  const calls: string[] = []
  const handler = createFeishuReplyHandler({
    credentials: () => ({ appId: 'cli', appSecret: 'secret' }),
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      calls.push(url)
      return url.endsWith('/tenant_access_token/internal')
        ? jsonResponse({ code: 0, tenant_access_token: 't', expire: 7200 })
        : (() => {
            const body = JSON.parse(String(init?.body)) as { content: string }
            const parsed = JSON.parse(body.content) as { text: string }
            calls.push(parsed.text)
            return jsonResponse({ code: 0 })
          })()
    },
  })
  const task: InboundTask = {
    id: 'evt-1',
    source: 'feishu',
    prompt: '检查磁盘',
    title: '磁盘告警',
    replyTo: { kind: 'feishu', chatId: 'oc_1', messageId: 'om_1' },
    receivedAt: new Date(0).toISOString(),
  }
  await handler({ task, outcome: 'completed', answer: '已清理 20GB' })
  assert.equal(calls.at(-1), '磁盘告警\n\n已清理 20GB')
  const before = calls.length
  await handler({ task: { ...task, replyTo: { kind: 'none' } }, outcome: 'completed', answer: 'x' })
  assert.equal(calls.length, before)
})
