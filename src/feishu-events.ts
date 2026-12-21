/**
 * Loopback HTTP receiver for Feishu / Lark event subscriptions.
 *
 * Feishu posts signed (and optionally AES-encrypted) event callbacks to a
 * public HTTPS endpoint. This receiver verifies the signature, decrypts the
 * payload, answers URL challenges, deduplicates event ids and hands text
 * messages to the active terminal chat through the same task sink as the
 * generic webhook receiver. No request body, token, encrypt key or signature
 * is logged.
 *
 * @module dsh-pi/feishu-events
 */

import { createDecipheriv, createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { LoggerLike } from './contracts.js'

/** Default loopback port; the receiver is disabled unless feishuEvents is true. */
export const DEFAULT_FEISHU_EVENTS_PORT = 8790
/** Default event callback path. */
export const DEFAULT_FEISHU_EVENTS_PATH = '/feishu/events'
/** Environment variable used when feishuEncryptKey is empty. */
export const DEFAULT_FEISHU_ENCRYPT_KEY_ENV = 'DSH_PI_FEISHU_ENCRYPT_KEY'
/** Environment variable used when feishuVerificationToken is empty. */
export const DEFAULT_FEISHU_VERIFICATION_TOKEN_ENV = 'DSH_PI_FEISHU_VERIFICATION_TOKEN'
/** Environment variable used when feishuAppId is empty. */
export const DEFAULT_FEISHU_APP_ID_ENV = 'DSH_PI_FEISHU_APP_ID'
/** Default credential reference holding the Feishu App Secret for long connection mode. */
export const DEFAULT_FEISHU_APP_SECRET_ENV = 'DSH_PI_FEISHU_APP_SECRET'
/** Default event transport; `long-connection` needs only App ID and App Secret. */
export const DEFAULT_FEISHU_TRANSPORT: FeishuEventsTransport = 'webhook'
/** Accepted clock skew for X-Lark-Request-Timestamp, in seconds. */
export const DEFAULT_FEISHU_MAX_SKEW_SECONDS = 300
/** Largest accepted Feishu event request body. */
export const DEFAULT_FEISHU_MAX_BODY_BYTES = 1_048_576
/** How long a delivered event id suppresses duplicate deliveries. */
export const DEFAULT_FEISHU_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000
const FEISHU_HOST = '127.0.0.1'
const MAX_SEEN = 4_096
const EVENT_MESSAGE_RECEIVE = 'im.message.receive_v1'

/** Resolved profile/environment settings for the Feishu event receiver. */
export interface FeishuEventsSettings {
  readonly enabled: boolean
  readonly transport: FeishuEventsTransport
  readonly port: number
  readonly path: string
  readonly encryptKey: string
  readonly verificationToken: string
  readonly appId: string
  readonly appSecretEnv: string
  readonly allowedChats: readonly string[]
  readonly maxSkewSeconds: number
}

/** Event transport: loopback webhook receiver or Feishu SDK WebSocket long connection. */
export type FeishuEventsTransport = 'webhook' | 'long-connection'

/** One validated Feishu message ready for the chat task sink. */
export interface FeishuEventTask {
  /** Feishu event id, also used for retry deduplication. */
  readonly id: string
  /** Feishu event type, currently `im.message.receive_v1`. */
  readonly event: string
  /** Message text delivered to the active chat session. */
  readonly prompt: string
  /** Chat id that originated the message. */
  readonly chatId: string
  /** `p2p` or `group`. */
  readonly chatType: string
  /** Sender open id, when present. */
  readonly userId: string
  /** Feishu message id, when present. */
  readonly messageId: string
  /** Server-side receive time, ISO-8601. */
  readonly receivedAt: string
}

/** Result returned by the task sink; false rejects the delivery for retry. */
export type FeishuTaskHandler = (task: FeishuEventTask) => boolean | void | Promise<boolean | void>

/** One running Feishu event receiver. */
export interface FeishuEventsReceiver {
  /** Loopback endpoint URL; the public tunnel forwards here. */
  readonly url: string
  stop(): Promise<void>
}

/** Options for one receiver instance. */
export interface FeishuEventsServerOptions {
  /** Loopback port; 0 picks an ephemeral one. */
  readonly port?: number
  /** HTTP path; defaults to `/feishu/events`. */
  readonly path?: string
  /** Feishu Encrypt Key. Required. */
  readonly encryptKey: string
  /** Optional Verification Token checked against event headers/body. */
  readonly verificationToken?: string
  /** Chat ids allowed to trigger tasks; empty allows p2p and @-mentioned groups. */
  readonly allowedChats?: readonly string[]
  /** Maximum accepted request timestamp skew in seconds. */
  readonly maxSkewSeconds?: number
  /** Largest accepted body in bytes. */
  readonly maxBodyBytes?: number
  /** Dedupe window for event ids, in milliseconds. */
  readonly dedupeTtlMs?: number
  /** Clock override for deterministic tests, returning epoch milliseconds. */
  readonly now?: () => number
  /** Logger; only static reasons and event ids are passed, never bodies or secrets. */
  readonly logger?: LoggerLike
  /** Task sink. */
  readonly onTask: FeishuTaskHandler
}

const DEFAULT_SETTINGS: FeishuEventsSettings = Object.freeze({
  enabled: false,
  transport: DEFAULT_FEISHU_TRANSPORT,
  port: DEFAULT_FEISHU_EVENTS_PORT,
  path: DEFAULT_FEISHU_EVENTS_PATH,
  encryptKey: '',
  verificationToken: '',
  appId: '',
  appSecretEnv: DEFAULT_FEISHU_APP_SECRET_ENV,
  allowedChats: [],
  maxSkewSeconds: DEFAULT_FEISHU_MAX_SKEW_SECONDS,
})

let activeSettings: FeishuEventsSettings = DEFAULT_SETTINGS

function normalizePath(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_FEISHU_EVENTS_PATH
  const text = value.trim()
  if (text === '') return DEFAULT_FEISHU_EVENTS_PATH
  if (!text.startsWith('/') || text.length > 256 || /[?#\s]/u.test(text)) return DEFAULT_FEISHU_EVENTS_PATH
  return text
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) return fallback
  return value
}

function cleanStrings(value: readonly string[] | undefined): readonly string[] {
  if (!Array.isArray(value)) return []
  const unique: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed !== '' && !unique.includes(trimmed)) unique.push(trimmed)
  }
  return unique
}

/**
 * Record the profile's Feishu event receiver configuration. Called by the host
 * row; the terminal reads settings when it mounts a chat session.
 * @param settings - resolved host-row Feishu event fields.
 */
export function setFeishuSettings(settings: Partial<FeishuEventsSettings> = {}): void {
  const appSecretEnv = typeof settings.appSecretEnv === 'string' ? settings.appSecretEnv.trim() : ''
  activeSettings = Object.freeze({
    enabled: settings.enabled === true,
    transport: settings.transport === 'long-connection' ? 'long-connection' : DEFAULT_FEISHU_TRANSPORT,
    port: boundedInteger(settings.port, DEFAULT_FEISHU_EVENTS_PORT, 1, 65_535),
    path: normalizePath(settings.path),
    encryptKey: typeof settings.encryptKey === 'string' ? settings.encryptKey.trim() : '',
    verificationToken: typeof settings.verificationToken === 'string' ? settings.verificationToken.trim() : '',
    appId: typeof settings.appId === 'string' ? settings.appId.trim() : '',
    appSecretEnv: appSecretEnv === '' ? DEFAULT_FEISHU_APP_SECRET_ENV : appSecretEnv,
    allowedChats: Object.freeze(cleanStrings(settings.allowedChats)),
    maxSkewSeconds: boundedInteger(settings.maxSkewSeconds, DEFAULT_FEISHU_MAX_SKEW_SECONDS, 1, 3_600),
  })
}

/**
 * Read active receiver settings with environment fallbacks for secrets.
 * @returns the resolved settings.
 */
export function getFeishuSettings(): FeishuEventsSettings {
  const envKey = (process.env[DEFAULT_FEISHU_ENCRYPT_KEY_ENV] ?? '').trim()
  const envToken = (process.env[DEFAULT_FEISHU_VERIFICATION_TOKEN_ENV] ?? '').trim()
  const envAppId = (process.env[DEFAULT_FEISHU_APP_ID_ENV] ?? '').trim()
  const encryptKey = activeSettings.encryptKey || envKey
  const verificationToken = activeSettings.verificationToken || envToken
  const appId = activeSettings.appId || envAppId
  if (
    encryptKey === activeSettings.encryptKey
    && verificationToken === activeSettings.verificationToken
    && appId === activeSettings.appId
  ) return activeSettings
  return Object.freeze({ ...activeSettings, encryptKey, verificationToken, appId })
}

/**
 * Feishu event signature: `sha256(timestamp + nonce + encrypt_key + rawBody)`.
 * @param encryptKey - Feishu Encrypt Key.
 * @param timestamp - `X-Lark-Request-Timestamp` value.
 * @param nonce - `X-Lark-Request-Nonce` value.
 * @param rawBody - exact request bytes.
 * @returns lowercase hexadecimal SHA-256 digest.
 */
export function feishuEventSignature(
  encryptKey: string,
  timestamp: string,
  nonce: string,
  rawBody: Buffer | string,
): string {
  const prefix = Buffer.from(`${timestamp}${nonce}${encryptKey}`, 'utf8')
  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody
  return createHash('sha256').update(Buffer.concat([prefix, body])).digest('hex')
}

/**
 * Decrypt one Feishu `encrypt` payload: AES-256-CBC, key = sha256(encryptKey),
 * IV = first 16 bytes of the decoded ciphertext, PKCS#7 padding.
 * @param encryptKey - Feishu Encrypt Key.
 * @param encrypted - Base64 ciphertext from the `encrypt` field.
 * @returns decrypted UTF-8 text (normally JSON).
 */
export function decryptFeishuEvent(encryptKey: string, encrypted: string): string {
  const key = createHash('sha256').update(encryptKey, 'utf8').digest()
  const raw = Buffer.from(encrypted, 'base64')
  if (raw.length < 32) throw new Error('Encrypted Feishu payload is too short')
  const iv = raw.subarray(0, 16)
  const decipher = createDecipheriv('aes-256-cbc', key, iv)
  return Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function recordField(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

/**
 * Extract plain text from a Feishu text message and strip mention placeholders.
 * @param content - JSON string from `message.content`.
 * @param mentions - optional `message.mentions` array carrying placeholder keys.
 * @returns cleaned text, or empty when the message has no usable text.
 */
export function extractFeishuMessageText(content: unknown, mentions?: unknown): string {
  if (typeof content !== 'string') return ''
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return ''
  }
  if (!isRecord(parsed) || typeof parsed['text'] !== 'string') return ''
  let text = parsed['text']
  if (Array.isArray(mentions)) {
    for (const mention of mentions) {
      if (
        isRecord(mention)
        && typeof mention['key'] === 'string'
        && mention['key'] !== ''
      ) {
        text = text.replaceAll(mention['key'], '')
      }
    }
  }
  return text
    .replace(/<at\s+[^>]*>[\s\S]*?<\/at>/giu, ' ')
    .replace(/<at\s+[^>]*\/>/giu, ' ')
    .replace(/@_user_\d+/gu, ' ')
    .replace(/[ \t]+/gu, ' ')
    .replace(/[ \t]*\n[ \t]*/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
}

/**
 * Decide whether one group/direct message may trigger a task.
 * @param message - chat id/type, sender type and mention count.
 * @param allowedChats - explicit chat allowlist; empty allows p2p, @ mentions and bot senders.
 * @returns true when the message is actionable.
 */
export function allowFeishuMessage(
  message: {
    readonly chatId: string
    readonly chatType: string
    readonly senderType: string
    readonly mentionCount: number
  },
  allowedChats: readonly string[],
): boolean {
  if (allowedChats.length > 0) return allowedChats.includes(message.chatId)
  if (message.chatType === 'group') {
    return message.senderType === 'app' || message.senderType === 'bot' || message.mentionCount > 0
  }
  return true
}

function verifySignature(
  encryptKey: string,
  timestamp: string,
  nonce: string,
  rawBody: Buffer,
  header: string | undefined,
): boolean {
  if (header === undefined || !/^[0-9a-fA-F]{64}$/u.test(header)) return false
  const expected = Buffer.from(feishuEventSignature(encryptKey, timestamp, nonce, rawBody), 'hex')
  const provided = Buffer.from(header, 'hex')
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

function readBody(request: IncomingMessage, maxBytes: number): Promise<{ ok: true, body: Buffer } | { ok: false, status: number, error: string }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    let finished = false
    const finish = (result: { ok: true, body: Buffer } | { ok: false, status: number, error: string }): void => {
      if (finished) return
      finished = true
      resolve(result)
    }
    request.on('data', (chunk: Buffer) => {
      if (tooLarge) return
      size += chunk.length
      if (size > maxBytes) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (tooLarge) finish({ ok: false, status: 413, error: 'payload too large' })
      else finish({ ok: true, body: Buffer.concat(chunks) })
    })
    request.on('error', () => finish({ ok: false, status: 400, error: 'request stream error' }))
    request.on('aborted', () => finish({ ok: false, status: 400, error: 'request aborted' }))
  })
}

function sendJson(response: ServerResponse, status: number, payload: Record<string, unknown>, extraHeaders: Record<string, string> = {}): void {
  if (response.headersSent || response.writableEnded) return
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  })
  response.end(body)
}

function headerValue(request: IncomingMessage, name: string): string {
  const value = request.headers[name]
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value) && value[0] !== undefined) return value[0].trim()
  return ''
}

/** One loopback Feishu event receiver. */
export class FeishuEventsServer implements FeishuEventsReceiver {
  private readonly server: Server
  private readonly seen = new Map<string, number>()
  private stopped = false
  private port = 0

  private constructor(
    private readonly options: {
      readonly port: number
      readonly path: string
      readonly encryptKey: string
      readonly verificationToken: string
      readonly allowedChats: readonly string[]
      readonly maxSkewSeconds: number
      readonly maxBodyBytes: number
      readonly dedupeTtlMs: number
      readonly now: () => number
      readonly logger?: LoggerLike
      readonly onTask: FeishuTaskHandler
    },
  ) {
    this.server = createServer((request, response) => {
      void this.handle(request, response)
    })
  }

  /**
   * Start the receiver on 127.0.0.1.
   * @param options - port, path, secrets, limits and task sink.
   * @returns the running receiver.
   */
  static async start(options: FeishuEventsServerOptions): Promise<FeishuEventsServer> {
    const encryptKey = typeof options.encryptKey === 'string' ? options.encryptKey.trim() : ''
    if (encryptKey === '') throw new Error('Feishu Encrypt Key is required')
    const config = {
      port: boundedInteger(options.port, DEFAULT_FEISHU_EVENTS_PORT, 0, 65_535),
      path: normalizePath(options.path),
      encryptKey,
      verificationToken: typeof options.verificationToken === 'string' ? options.verificationToken.trim() : '',
      allowedChats: Object.freeze(cleanStrings(options.allowedChats)),
      maxSkewSeconds: boundedInteger(options.maxSkewSeconds, DEFAULT_FEISHU_MAX_SKEW_SECONDS, 1, 3_600),
      maxBodyBytes: boundedInteger(options.maxBodyBytes, DEFAULT_FEISHU_MAX_BODY_BYTES, 1, 4 * 1_048_576),
      dedupeTtlMs: boundedInteger(options.dedupeTtlMs, DEFAULT_FEISHU_DEDUPE_TTL_MS, 0, 7 * 24 * 60 * 60 * 1000),
      now: options.now ?? Date.now,
      ...options.logger === undefined ? {} : { logger: options.logger },
      onTask: options.onTask,
    }
    const instance = new FeishuEventsServer(config)
    await new Promise<void>((resolve, reject) => {
      instance.server.once('error', reject)
      instance.server.listen(config.port, FEISHU_HOST, () => {
        instance.server.off('error', reject)
        resolve()
      })
    })
    const address = instance.server.address()
    instance.port = typeof address === 'object' && address !== null ? address.port : config.port
    return instance
  }

  /** The local endpoint URL (authentication is via Feishu signature, not URL). */
  get url(): string {
    return `http://${FEISHU_HOST}:${String(this.port)}${this.options.path}`
  }

  /** Stop accepting requests and close active connections. */
  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    this.seen.clear()
    await new Promise<void>(resolve => {
      this.server.close(() => resolve())
      this.server.closeAllConnections()
    })
  }

  private reject(response: ServerResponse, status: number, reason: string, error: string, requestId?: string): void {
    this.options.logger?.warn?.('dsh-pi: feishu event rejected', {
      ...requestId === undefined ? {} : { eventId: requestId },
      status,
      reason,
    })
    sendJson(response, status, { ok: false, error })
  }

  private pruneSeen(nowMs: number): void {
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt <= nowMs) this.seen.delete(key)
    }
    while (this.seen.size >= MAX_SEEN) {
      const oldest = this.seen.keys().next().value
      if (oldest === undefined) break
      this.seen.delete(oldest)
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const method = request.method ?? 'GET'
      if (method !== 'POST') {
        sendJson(response, 405, { ok: false, error: 'method not allowed' }, { allow: 'POST' })
        return
      }
      const url = URL.parse(request.url ?? '/', `http://${FEISHU_HOST}`)
      if (url === null || url.pathname !== this.options.path) {
        sendJson(response, 404, { ok: false, error: 'not found' })
        return
      }
      const bodyResult = await readBody(request, this.options.maxBodyBytes)
      if (!bodyResult.ok) {
        this.reject(response, bodyResult.status, bodyResult.error, bodyResult.error)
        return
      }
      let raw: unknown
      try {
        raw = JSON.parse(bodyResult.body.toString('utf8'))
      } catch {
        this.reject(response, 400, 'invalid json', 'body must be valid JSON')
        return
      }
      if (!isRecord(raw)) {
        this.reject(response, 400, 'invalid body', 'body must be a JSON object')
        return
      }
      let payload: Record<string, unknown> = raw
      if (typeof raw['encrypt'] === 'string') {
        try {
          const decrypted: unknown = JSON.parse(decryptFeishuEvent(this.options.encryptKey, raw['encrypt']))
          if (!isRecord(decrypted)) throw new Error('decrypted body is not an object')
          payload = decrypted
        } catch {
          this.reject(response, 400, 'decrypt failed', 'body could not be decrypted')
          return
        }
      }

      const timestamp = headerValue(request, 'x-lark-request-timestamp')
      const nonce = headerValue(request, 'x-lark-request-nonce')
      const signature = headerValue(request, 'x-lark-signature')
      const nowMs = this.options.now()
      const nowSeconds = Math.floor(nowMs / 1000)
      const timestampSeconds = /^\d{1,12}$/u.test(timestamp) ? Number(timestamp) : undefined
      const hasSignature = signature !== '' || timestamp !== '' || nonce !== ''
      let signatureOk = false
      if (hasSignature) {
        if (
          timestampSeconds === undefined
          || !Number.isSafeInteger(timestampSeconds)
          || Math.abs(nowSeconds - timestampSeconds) > this.options.maxSkewSeconds
        ) {
          this.reject(response, 401, 'invalid or stale timestamp', 'invalid or stale timestamp')
          return
        }
        if (!verifySignature(this.options.encryptKey, timestamp, nonce, bodyResult.body, signature)) {
          this.reject(response, 401, 'invalid signature', 'invalid signature')
          return
        }
        signatureOk = true
      }

      if (payload['type'] === 'url_verification') {
        const challenge = stringField(payload['challenge'])
        const token = stringField(payload['token'])
        if (challenge === '') {
          this.reject(response, 400, 'missing challenge', 'missing challenge')
          return
        }
        const headerToken = stringField(payload['header'] === undefined ? undefined : recordField(payload['header'])['token'])
        const providedToken = token !== '' ? token : headerToken
        if (
          !signatureOk
          && this.options.verificationToken !== ''
          && providedToken !== this.options.verificationToken
        ) {
          this.reject(response, 401, 'invalid verification token', 'invalid verification token')
          return
        }
        sendJson(response, 200, { challenge })
        return
      }

      if (!signatureOk) {
        this.reject(response, 401, 'missing signature', 'missing signature')
        return
      }
      const header = recordField(payload['header'])
      const eventType = stringField(header['event_type']) || stringField(payload['event_type'])
      const eventIdHeader = stringField(header['event_id'])
      const eventId = eventIdHeader !== ''
        ? eventIdHeader
        : createHash('sha256').update(bodyResult.body).digest('hex').slice(0, 16)
      if (this.options.verificationToken !== '') {
        const token = stringField(header['token']) || stringField(payload['token'])
        if (token !== this.options.verificationToken) {
          this.reject(response, 401, 'invalid verification token', 'invalid verification token', eventId)
          return
        }
      }

      if (eventType !== EVENT_MESSAGE_RECEIVE) {
        sendJson(response, 200, { ok: true, accepted: false, ignored: true, event: eventType === '' ? 'unknown' : eventType })
        return
      }

      const event = recordField(payload['event'])
      const sender = recordField(event['sender'])
      const senderType = stringField(sender['sender_type'])
      const message = recordField(event['message'])
      if (stringField(message['message_type']) !== 'text') {
        sendJson(response, 200, { ok: true, accepted: false, ignored: true, event: eventType, id: eventId })
        return
      }
      const chatId = stringField(message['chat_id'])
      const chatType = stringField(message['chat_type'])
      if (chatId === '') {
        this.reject(response, 400, 'missing chat id', 'missing chat id', eventId)
        return
      }
      const mentions = message['mentions']
      const text = extractFeishuMessageText(message['content'], mentions)
      if (text === '') {
        sendJson(response, 200, { ok: true, accepted: false, ignored: true, event: eventType, id: eventId })
        return
      }
      const mentionCount = Array.isArray(mentions) ? mentions.length : 0
      const allowed = allowFeishuMessage({ chatId, chatType, senderType, mentionCount }, this.options.allowedChats)
      if (!allowed) {
        sendJson(response, 200, { ok: true, accepted: false, ignored: true, event: eventType, id: eventId })
        return
      }

      this.pruneSeen(nowMs)
      const expiresAt = this.seen.get(eventId)
      if (expiresAt !== undefined && expiresAt > nowMs) {
        sendJson(response, 200, { ok: true, accepted: true, duplicate: true, event: eventType, id: eventId })
        return
      }
      if (this.options.dedupeTtlMs > 0) this.seen.set(eventId, nowMs + this.options.dedupeTtlMs)

      const senderId = recordField(sender['sender_id'])
      const userId = stringField(senderId['open_id']) || stringField(senderId['user_id'])
      const task: FeishuEventTask = {
        id: eventId,
        event: eventType,
        prompt: text,
        chatId,
        chatType,
        userId,
        messageId: stringField(message['message_id']),
        receivedAt: new Date(nowMs).toISOString(),
      }
      let accepted: boolean | void
      try {
        accepted = await this.options.onTask(task)
      } catch {
        this.seen.delete(eventId)
        this.reject(response, 500, 'task handler failed', 'task handler failed', eventId)
        return
      }
      if (accepted === false) {
        this.seen.delete(eventId)
        sendJson(response, 503, {
          ok: false,
          accepted: false,
          event: eventType,
          id: eventId,
          error: 'task sink rejected the event',
        })
        return
      }
      this.options.logger?.info?.('dsh-pi: feishu event accepted', { eventId, event: eventType })
      sendJson(response, 200, { ok: true, accepted: true, duplicate: false, event: eventType, id: eventId })
    } catch (error: unknown) {
      this.options.logger?.error?.('dsh-pi: feishu event receiver error', {
        error: error instanceof Error ? error.name : 'unknown error',
      })
      if (!response.headersSent) sendJson(response, 500, { ok: false, error: 'internal error' })
      else response.destroy()
    }
  }
}
