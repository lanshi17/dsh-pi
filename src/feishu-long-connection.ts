/**
 * Feishu / Lark event subscription over the official SDK WebSocket long
 * connection. Needs only App ID and App Secret: no public callback URL, tunnel,
 * Encrypt Key or Verification Token. Events are filtered with the same rules
 * as the HTTP receiver and handed to the shared task queue.
 *
 * @module dsh-pi/feishu-long-connection
 */

import { EventDispatcher, LoggerLevel, WSClient } from '@larksuiteoapi/node-sdk'
import {
  allowFeishuMessage,
  extractFeishuMessageText,
  type FeishuEventTask,
  type FeishuTaskHandler,
} from './feishu-events.js'
import type { LoggerLike } from './contracts.js'

/** One running Feishu long connection. */
export interface FeishuLongConnectionReceiver {
  stop(): Promise<void>
}

/** Options for one long-connection receiver. */
export interface FeishuLongConnectionOptions {
  /** Feishu App ID of the self-built app. */
  readonly appId: string
  /** Feishu App Secret; resolved from the credential store or environment by the caller. */
  readonly appSecret: string
  /** Chat ids allowed to trigger tasks; empty allows p2p, @ mentions and bot senders. */
  readonly allowedChats?: readonly string[]
  /** Clock override for deterministic tests. */
  readonly now?: () => number
  /** Logger; only static reasons and event ids are passed, never bodies or secrets. */
  readonly logger?: LoggerLike
  /** Task sink (normally the shared TaskQueue). */
  readonly onTask: FeishuTaskHandler
}

/** Parsed actionable message plus the facts used for group filtering. */
export interface ParsedFeishuLongConnectionMessage {
  readonly task: FeishuEventTask
  readonly senderType: string
  readonly mentionCount: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordField(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Convert one SDK `im.message.receive_v1` event into a task, ignoring
 * non-text messages, empty content and malformed events.
 * @param data - SDK event payload (untrusted).
 * @param now - receive timestamp source.
 * @returns parsed task and sender facts, or undefined when not actionable.
 */
export function parseFeishuLongConnectionMessage(
  data: unknown,
  now: () => number = Date.now,
): ParsedFeishuLongConnectionMessage | undefined {
  const root = recordField(data)
  const sender = recordField(root['sender'])
  const message = recordField(root['message'])
  if (stringField(message['message_type']) !== 'text') return undefined
  const chatId = stringField(message['chat_id'])
  if (chatId === '') return undefined
  const mentions = message['mentions']
  const prompt = extractFeishuMessageText(message['content'], mentions)
  if (prompt === '') return undefined
  const senderId = recordField(sender['sender_id'])
  const messageId = stringField(message['message_id'])
  const id = stringField(root['event_id']) || stringField(root['uuid']) || messageId
  if (id === '') return undefined
  const senderType = stringField(sender['sender_type']) || 'user'
  const nowMs = now()
  return {
    task: {
      id,
      event: 'im.message.receive_v1',
      prompt,
      chatId,
      chatType: stringField(message['chat_type']) || 'p2p',
      userId: stringField(senderId['open_id']) || stringField(senderId['user_id']),
      messageId,
      receivedAt: new Date(nowMs).toISOString(),
    },
    senderType,
    mentionCount: Array.isArray(mentions) ? mentions.length : 0,
  }
}

/**
 * Start the Feishu long connection and hand validated events to the shared
 * task sink. The sink (TaskQueue) owns deduplication and busy-chat retries.
 * @param options - App credentials, filters, logger and task sink.
 * @returns the running connection.
 */
export async function startFeishuLongConnection(options: FeishuLongConnectionOptions): Promise<FeishuLongConnectionReceiver> {
  const appId = options.appId.trim()
  const appSecret = options.appSecret.trim()
  if (appId === '' || appSecret === '') throw new Error('Feishu App ID and App Secret are required')
  const allowedChats = options.allowedChats ?? []
  const now = options.now ?? Date.now
  const logger = options.logger
  let stopped = false

  const deliver = (task: FeishuEventTask): void => {
    if (stopped) return
    try {
      const result = options.onTask(task)
      if (result !== null && typeof result === 'object' && typeof (result as Promise<boolean | void>).then === 'function') {
        void (result as Promise<boolean | void>).then(
          accepted => {
            if (accepted === false) logger?.warn?.('dsh-pi: feishu long connection task refused by sink', { eventId: task.id })
          },
          () => { logger?.warn?.('dsh-pi: feishu long connection task sink failed', { eventId: task.id }) },
        )
        return
      }
      if (result === false) logger?.warn?.('dsh-pi: feishu long connection task refused by sink', { eventId: task.id })
    } catch {
      logger?.warn?.('dsh-pi: feishu long connection task sink failed', { eventId: task.id })
    }
  }

  const dispatcher = new EventDispatcher({ loggerLevel: LoggerLevel.warn }).register({
    'im.message.receive_v1': (data) => {
      // Acknowledge immediately; the shared queue owns admission/retries.
      if (stopped) return
      const parsed = parseFeishuLongConnectionMessage(data, now)
      if (parsed === undefined) return
      if (!allowFeishuMessage({
        chatId: parsed.task.chatId,
        chatType: parsed.task.chatType,
        senderType: parsed.senderType,
        mentionCount: parsed.mentionCount,
      }, allowedChats)) {
        logger?.info?.('dsh-pi: feishu long connection event ignored by chat filter', { eventId: parsed.task.id })
        return
      }
      deliver(parsed.task)
    },
  })

  const wsClient = new WSClient({
    appId,
    appSecret,
    loggerLevel: LoggerLevel.warn,
    autoReconnect: true,
    onReady: () => logger?.info?.('dsh-pi: feishu long connection ready'),
    onError: (error: Error) => logger?.warn?.(`dsh-pi: feishu long connection error: ${error.message}`),
    onReconnecting: () => logger?.warn?.('dsh-pi: feishu long connection reconnecting'),
    onReconnected: () => logger?.info?.('dsh-pi: feishu long connection reconnected'),
  })
  try {
    await wsClient.start({ eventDispatcher: dispatcher })
  } catch (error: unknown) {
    try {
      wsClient.close()
    } catch {
      // A failed start has no live socket to close.
    }
    throw error instanceof Error ? error : new Error('Feishu long connection failed to start')
  }

  return {
    async stop() {
      if (stopped) return
      stopped = true
      wsClient.close()
    },
  }
}
