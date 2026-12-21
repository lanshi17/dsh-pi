/**
 * Feishu / Lark reply delivery for inbound Feishu tasks.
 *
 * Uses the official Open Platform HTTP endpoints directly with the app's
 * tenant access token: replies to the originating message when a message id is
 * present, otherwise posts to the originating chat id. The token is cached per
 * app credential pair and never logged.
 *
 * @module dsh-pi/feishu-reply
 */

import type { LoggerLike } from './contracts.js'
import { buildTaskReplyText, type ReplyHandler, type ReplyRequest } from './reply-router.js'
import type { InboundReplyTarget } from './tasks.js'

/** Longest reply text sent to Feishu; longer answers are truncated. */
export const FEISHU_REPLY_MAX_CHARS = 30_000
const FEISHU_TOKEN_URL = 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal'
const FEISHU_MESSAGE_URL = 'https://open.feishu.cn/open-apis/im/v1/messages'
const FEISHU_REPLY_TIMEOUT_MS = 15_000
const TOKEN_EARLY_REFRESH_MS = 60_000

/** App credentials resolved on demand (for example from the DSH credential store). */
export interface FeishuReplyCredentials {
  readonly appId: string
  readonly appSecret: string
}

/** Options for one Feishu reply handler. */
export interface FeishuReplyHandlerOptions {
  /** Resolve the current app credentials; undefined leaves the reply unrouted. */
  readonly credentials: () => Promise<FeishuReplyCredentials | undefined> | FeishuReplyCredentials | undefined
  /** Fetch override for tests. */
  readonly fetch?: typeof fetch
  /** Per-request timeout in milliseconds. */
  readonly timeoutMs?: number
  /** Clock override for token caching tests. */
  readonly now?: () => number
  /** Logger; only static status details and task ids are passed. */
  readonly logger?: LoggerLike
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clipText(text: string): string {
  const trimmed = text.trim()
  return trimmed.length <= FEISHU_REPLY_MAX_CHARS
    ? trimmed
    : `${trimmed.slice(0, FEISHU_REPLY_MAX_CHARS - 1)}…`
}

/** Feishu reply sender with tenant-token caching. */
export class FeishuReplier {
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly now: () => number
  private readonly logger: LoggerLike | undefined
  private token: { readonly credentialKey: string; readonly value: string; readonly expiresAt: number } | undefined

  constructor(private readonly options: FeishuReplyHandlerOptions) {
    this.fetchImpl = options.fetch ?? fetch
    this.timeoutMs = options.timeoutMs ?? FEISHU_REPLY_TIMEOUT_MS
    this.now = options.now ?? Date.now
    this.logger = options.logger
  }

  private credentialKey(credentials: FeishuReplyCredentials): string {
    return `${credentials.appId}\u0000${credentials.appSecret}`
  }

  private async tokenFor(credentials: FeishuReplyCredentials): Promise<string> {
    const key = this.credentialKey(credentials)
    const nowMs = this.now()
    if (this.token !== undefined && this.token.credentialKey === key && this.token.expiresAt > nowMs) {
      return this.token.value
    }
    const response = await this.fetchImpl(FEISHU_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: credentials.appId, app_secret: credentials.appSecret }),
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    const body: unknown = await response.json().catch(() => undefined)
    const record = isRecord(body) ? body : undefined
    const token = typeof record?.['tenant_access_token'] === 'string' ? record['tenant_access_token'] : ''
    const code = typeof record?.['code'] === 'number' ? record['code'] : undefined
    if (!response.ok || code !== 0 || token === '') {
      throw new Error(`Feishu tenant token request failed (HTTP ${String(response.status)}${code === undefined ? '' : `, code ${String(code)}`})`)
    }
    const expireSeconds = typeof record?.['expire'] === 'number' && record['expire'] > 0 ? record['expire'] : 0
    const ttlMs = Math.max(0, expireSeconds * 1_000 - TOKEN_EARLY_REFRESH_MS)
    this.token = { credentialKey: key, value: token, expiresAt: nowMs + ttlMs }
    return token
  }

  /**
   * Send one text reply to a Feishu message or chat.
   * @param target - reply target carrying `messageId` and/or `chatId`.
   * @param text - reply text; clipped to the Feishu text cap.
   */
  async reply(target: InboundReplyTarget, text: string): Promise<void> {
    const messageId = target.messageId?.trim() ?? ''
    const chatId = target.chatId?.trim() ?? ''
    if (messageId === '' && chatId === '') throw new Error('Feishu reply target has neither messageId nor chatId')
    const credentials = await this.options.credentials()
    if (credentials === undefined || credentials.appId.trim() === '' || credentials.appSecret.trim() === '') {
      throw new Error('Feishu app credentials are not configured')
    }
    const token = await this.tokenFor(credentials)
    const content = JSON.stringify({ text: clipText(text) })
    const url = messageId === ''
      ? `${FEISHU_MESSAGE_URL}?receive_id_type=chat_id`
      : `${FEISHU_MESSAGE_URL}/${encodeURIComponent(messageId)}/reply`
    const body = messageId === ''
      ? { receive_id: chatId, msg_type: 'text', content }
      : { msg_type: 'text', content }
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    const parsed: unknown = await response.json().catch(() => undefined)
    const record = isRecord(parsed) ? parsed : undefined
    const code = typeof record?.['code'] === 'number' ? record['code'] : undefined
    if (!response.ok || code !== 0) {
      const message = typeof record?.['msg'] === 'string' ? record['msg'].slice(0, 200) : ''
      this.logger?.warn?.('dsh-pi: feishu reply delivery failed', {
        status: response.status,
        ...code === undefined ? {} : { code },
      })
      throw new Error(`Feishu reply failed (HTTP ${String(response.status)}${code === undefined ? '' : `, code ${String(code)}`})${message === '' ? '' : `: ${message}`}`)
    }
  }
}

/**
 * Create a ReplyRouter handler for `replyTo.kind === 'feishu'`.
 * @param options - credential resolver, fetch/logger overrides.
 * @returns reply handler.
 */
export function createFeishuReplyHandler(options: FeishuReplyHandlerOptions): ReplyHandler {
  const replier = new FeishuReplier(options)
  return async (request: ReplyRequest) => {
    const target = request.task.replyTo
    if (target === undefined || target.kind !== 'feishu') return
    await replier.reply(target, buildTaskReplyText(request))
  }
}
