/**
 * Feishu long-connection event parsing and filtering (no network).
 * @module dsh-pi/test/feishu-long-connection
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allowFeishuMessage } from '../src/feishu-events.ts'
import { parseFeishuLongConnectionMessage } from '../src/feishu-long-connection.ts'

const NOW_MS = Date.UTC(2026, 11, 21, 0, 2, 0)

function messageData(overrides: {
  readonly eventId?: string
  readonly senderType?: string
  readonly chatType?: string
  readonly messageType?: string
  readonly text?: string
  readonly mentions?: readonly { readonly key: string }[]
} = {}): Record<string, unknown> {
  return {
    event_id: overrides.eventId ?? 'evt_1',
    sender: {
      sender_id: { open_id: 'ou_user_1' },
      sender_type: overrides.senderType ?? 'user',
    },
    message: {
      message_id: 'om_1',
      chat_id: 'oc_ops',
      chat_type: overrides.chatType ?? 'group',
      message_type: overrides.messageType ?? 'text',
      content: JSON.stringify({ text: overrides.text ?? '@_user_1 检查磁盘' }),
      mentions: overrides.mentions ?? [],
    },
  }
}

test('long-connection parser accepts text messages and strips mention placeholders', () => {
  const parsed = parseFeishuLongConnectionMessage(messageData({
    text: '@_user_1 检查磁盘',
    mentions: [{ key: '@_user_1' }],
  }), () => NOW_MS)
  assert.ok(parsed)
  assert.equal(parsed.task.id, 'evt_1')
  assert.equal(parsed.task.event, 'im.message.receive_v1')
  assert.equal(parsed.task.prompt, '检查磁盘')
  assert.equal(parsed.task.chatId, 'oc_ops')
  assert.equal(parsed.task.chatType, 'group')
  assert.equal(parsed.task.userId, 'ou_user_1')
  assert.equal(parsed.task.receivedAt, new Date(NOW_MS).toISOString())
  assert.equal(parsed.senderType, 'user')
  assert.equal(parsed.mentionCount, 1)
  assert.equal(parseFeishuLongConnectionMessage(messageData({ messageType: 'image' })), undefined)
  assert.equal(parseFeishuLongConnectionMessage(messageData({ text: '' })), undefined)
  assert.equal(parseFeishuLongConnectionMessage({}), undefined)
})

test('long-connection filtering triggers auto-created group ops alerts but ignores ordinary group chatter', () => {
  const opsAlert = parseFeishuLongConnectionMessage(messageData({
    senderType: 'app',
    text: '【运维告警】服务器 CPU 使用率超过 90%',
  }))!
  assert.equal(allowFeishuMessage({
    chatId: opsAlert.task.chatId,
    chatType: opsAlert.task.chatType,
    senderType: opsAlert.senderType,
    mentionCount: opsAlert.mentionCount,
  }, []), true)

  const groupChatter = parseFeishuLongConnectionMessage(messageData({ senderType: 'user' }))!
  assert.equal(allowFeishuMessage({
    chatId: groupChatter.task.chatId,
    chatType: groupChatter.task.chatType,
    senderType: groupChatter.senderType,
    mentionCount: groupChatter.mentionCount,
  }, []), false)

  const mentioned = parseFeishuLongConnectionMessage(messageData({
    senderType: 'user',
    mentions: [{ key: '@_user_1' }],
  }))!
  assert.equal(allowFeishuMessage({
    chatId: mentioned.task.chatId,
    chatType: mentioned.task.chatType,
    senderType: mentioned.senderType,
    mentionCount: mentioned.mentionCount,
  }, []), true)

  assert.equal(allowFeishuMessage({
    chatId: 'oc_other',
    chatType: 'p2p',
    senderType: 'user',
    mentionCount: 0,
  }, ['oc_allowed']), false)
  assert.equal(allowFeishuMessage({
    chatId: 'oc_allowed',
    chatType: 'group',
    senderType: 'user',
    mentionCount: 0,
  }, ['oc_allowed']), true)
})
