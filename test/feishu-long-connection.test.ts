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

  // Real Feishu long-connection events use sender_type "bot" for another bot.
  const realBotEvent = parseFeishuLongConnectionMessage({
    schema: '2.0',
    event_id: 'eb88888a63eeb117b7ab302442cdd9df',
    event_type: 'im.message.receive_v1',
    sender: { sender_type: 'bot', sender_id: { open_id: 'ou_a6c3d090ddbd5780d51043034d59aa34' } },
    message: {
      chat_id: 'oc_auto_group',
      chat_type: 'group',
      content: JSON.stringify({ text: 'dsh-pi 原始事件形状探测\n\n用于检查字段' }),
      message_id: 'om_x100b7da5d9b6cca8ddc99ca4687877c',
      message_type: 'text',
    },
  }, () => NOW_MS)!
  assert.equal(realBotEvent.senderType, 'bot')
  assert.equal(allowFeishuMessage({
    chatId: realBotEvent.task.chatId,
    chatType: realBotEvent.task.chatType,
    senderType: realBotEvent.senderType,
    mentionCount: realBotEvent.mentionCount,
  }, []), true)
})
