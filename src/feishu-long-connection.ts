/**
 * Feishu / Lark event subscription over the official SDK WebSocket long
 * connection. Needs only App ID and App Secret: no public callback URL, tunnel,
 * Encrypt Key or Verification Token. Events are filtered with the same rules
 * as the HTTP receiver and queued into the active chat task sink.
 *
 * @module dsh-pi/feishu-long-connection
 */

import { EventDispatcher, LoggerLevel, WSClient } from '@larksuiteoapi/node-sdk'
import {
  allowFeishuMessage,
  DEFAULT_FEISHU_DEDUPE_TTL_MS,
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
  /** Dedupe window for event ids, in milliseconds. */
  readonly dedupeTtlMs?: number
  /** Retry delays when the task sink is busy and refuses admission. */
  readonly retryDelaysMs?: readonly number[]
  /** Clock override for deterministic tests. */
  readonly now?: () => number
  /** Logger; only static reasons and event ids are passed, never bodies or secrets. */
  readonly logger?: LoggerLike
  /** Task sink. */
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
 * Start the Feishu long connection and deliver validated events to the task
 * sink. Sink refusals retry with bounded delays; duplicates are suppressed for
 * the dedupe window.
 * @param options - App credentials, filters, logger and task sink.
 * @returns the running connection.
 */
export async function startFeishuLongConnection(options: FeishuLongConnectionOptions): Promise<FeishuLongConnectionReceiver> {
  const appId = options.appId.trim()
  const appSecret = options.appSecret.trim()
  if (appId === '' || appSecret === '') throw new Error('Feishu App ID and App Secret are required')
  const dedupeTtlMs = Number.isSafeInteger(options.dedupeTtlMs) && options.dedupeTtlMs! >= 0 && options.dedupeTtlMs! <= 7 * 24 * 60 * 60 * 1000
    ? options.dedupeTtlMs!
    : DEFAULT_FEISHU_DEDUPE_TTL_MS
  const retryDelays = (options.retryDelaysMs ?? [2_000, 5_000, 10_000, 30_000, 60_000, 60_000])
    .filter(delay => Number.isFinite(delay) && delay >= 0)
  const allowedChats = options.allowedChats ?? []
  const now = options.now ?? Date.now
  const logger = options.logger
  const seen = new Map<string, number>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let stopped = false

  const pruneSeen = (nowMs: number): void => {
    for (const [key, expiresAt] of seen) {
      if (expiresAt <= nowMs) seen.delete(key)
    }
    while (seen.size >= 4_096) {
      const oldest = seen.keys().next().value
      if (oldest === undefined) break
      seen.delete(oldest)
    }
  }

  const scheduleRetry = (task: FeishuEventTask, attempt: number): void => {
    if (stopped) return
    if (attempt >= retryDelays.length) {
      seen.delete(task.id)
      logger?.warn?.('dsh-pi: feishu long connection task dropped after retries', { eventId: task.id })
      return
    }
    const delay = retryDelays[attempt]!
    const timer = setTimeout(() => {
      timers.delete(timer)
      void attemptDelivery(task, attempt + 1)
    }, delay)
    timer.unref?.()
    timers.add(timer)
  }

  const attemptDelivery = async (task: FeishuEventTask, attempt: number): Promise<void> => {
    if (stopped) return
    let accepted: boolean | void
    try {
      accepted = await options.onTask(task)
    } catch {
      logger?.warn?.('dsh-pi: feishu long connection task sink failed', { eventId: task.id, attempt })
      scheduleRetry(task, attempt)
      return
    }
    if (accepted === false) {
      scheduleRetry(task, attempt)
      return
    }
    logger?.info?.('dsh-pi: feishu long connection event accepted', { eventId: task.id })
  }

  const dispatcher = new EventDispatcher({ loggerLevel: LoggerLevel.warn }).register({
    'im.message.receive_v1': (data) => {
      // Acknowledge immediately; delivery/retry runs independently.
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
      const nowMs = now()
      pruneSeen(nowMs)
      const expiresAt = seen.get(parsed.task.id)
      if (expiresAt !== undefined && expiresAt > nowMs) {
        logger?.info?.('dsh-pi: feishu long connection duplicate ignored', { eventId: parsed.task.id })
        return
      }
      if (dedupeTtlMs > 0) seen.set(parsed.task.id, nowMs + dedupeTtlMs)
      void attemptDelivery(parsed.task, 0)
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
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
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
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      seen.clear()
      wsClient.close()
    },
  }
}
