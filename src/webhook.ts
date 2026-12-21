/**
 * Local HTTP webhook receiver for event-driven operations tasks.
 *
 * The receiver binds to loopback only, verifies HMAC-SHA256 signatures over
 * `X-Notify-Timestamp + "." + rawBody`, rejects stale timestamps, deduplicates
 * action ids for a bounded window, and hands validated events to an injected
 * task sink (the active terminal chat queues them through ChatAutomation).
 *
 * It is compatible with notification-hub callbacks (`X-Notify-*` headers and
 * `notify.action` payloads) and accepts generic JSON events signed the same
 * way. No request body, query string, signature or secret is logged.
 *
 * @module dsh-pi/webhook
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { LoggerLike } from './contracts.js'

/** Default loopback port; the receiver is disabled unless webhook is true. */
export const DEFAULT_WEBHOOK_PORT = 8788
/** Default callback path matching notification-hub examples. */
export const DEFAULT_WEBHOOK_PATH = '/hooks/notify'
/** Environment variable used when webhookSecret is empty. */
export const DEFAULT_WEBHOOK_SECRET_ENV = 'DSH_PI_WEBHOOK_SECRET'
/** Environment variable used when webhookToken is empty. */
export const DEFAULT_WEBHOOK_TOKEN_ENV = 'DSH_PI_WEBHOOK_TOKEN'
/** Accepted clock skew for X-Notify-Timestamp. */
export const DEFAULT_WEBHOOK_MAX_SKEW_SECONDS = 300
/** Largest accepted request body. */
export const DEFAULT_WEBHOOK_MAX_BODY_BYTES = 65_536
/** How long a delivered action id suppresses duplicate deliveries. */
export const DEFAULT_WEBHOOK_DEDUPE_TTL_MS = 10 * 60 * 1000
const WEBHOOK_HOST = '127.0.0.1'

/** Resolved host-row configuration for the local receiver. */
export interface WebhookSettings {
  readonly enabled: boolean
  readonly port: number
  readonly path: string
  readonly secret: string
  readonly token: string
  readonly requireLoopbackHost: boolean
  readonly maxSkewSeconds: number
}

/** One validated event ready for the task sink. */
export interface WebhookTask {
  /** Explicit action/delivery id, or a short hash of the raw body. */
  readonly id: string
  /** Event name from X-Notify-Event / X-Webhook-Event / body.event. */
  readonly event: string
  /** Prompt delivered to the active chat session. */
  readonly prompt: string
  /** Parsed JSON object payload. */
  readonly payload: Record<string, unknown>
  /** Server-side receive time, ISO-8601. */
  readonly receivedAt: string
  /** Whether an explicit action id was supplied (used for dedupe). */
  readonly deduplicated: boolean
}

/** Result returned by a task sink; false rejects the delivery for retry. */
export type WebhookTaskHandler = (task: WebhookTask) => boolean | void | Promise<boolean | void>

/** One running receiver. */
export interface WebhookReceiver {
  /** Base URL without secret material; signatures authenticate requests. */
  readonly url: string
  stop(): Promise<void>
}

/** Options for one receiver instance. */
export interface WebhookServerOptions {
  /** Loopback port; 0 picks an ephemeral one. */
  readonly port?: number
  /** HTTP path; defaults to `/hooks/notify`. */
  readonly path?: string
  /** HMAC-SHA256 signing secret; optional when a static bearer token is set. */
  readonly secret?: string
  /** Static bearer token accepted via `Authorization: Bearer` or `X-Notify-Token`. */
  readonly token?: string
  /** Reject non-loopback `Host` headers; disable for a public tunnel without host rewrite. */
  readonly requireLoopbackHost?: boolean
  /** Maximum accepted timestamp skew in seconds. */
  readonly maxSkewSeconds?: number
  /** Largest accepted body in bytes. */
  readonly maxBodyBytes?: number
  /** Dedupe window for explicit action ids, in milliseconds. */
  readonly dedupeTtlMs?: number
  /** Clock override for deterministic tests, returning epoch milliseconds. */
  readonly now?: () => number
  /** Logger; only static reasons and ids are passed, never secrets or bodies. */
  readonly logger?: LoggerLike
  /** Task sink. */
  readonly onTask: WebhookTaskHandler
}

const DEFAULT_SETTINGS: WebhookSettings = Object.freeze({
  enabled: false,
  port: DEFAULT_WEBHOOK_PORT,
  path: DEFAULT_WEBHOOK_PATH,
  secret: '',
  token: '',
  requireLoopbackHost: true,
  maxSkewSeconds: DEFAULT_WEBHOOK_MAX_SKEW_SECONDS,
})

let activeSettings: WebhookSettings = DEFAULT_SETTINGS

function normalizeWebhookPath(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_WEBHOOK_PATH
  const text = value.trim()
  if (text === '') return DEFAULT_WEBHOOK_PATH
  if (!text.startsWith('/') || text.length > 256 || /[?#\s]/u.test(text)) return DEFAULT_WEBHOOK_PATH
  return text
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) return fallback
  return value
}

/**
 * Record the profile's local webhook configuration. Called by the host row;
 * the terminal reads the settings when it mounts a chat session.
 * @param settings - resolved host-row webhook fields.
 */
export function setWebhookSettings(settings: Partial<WebhookSettings> = {}): void {
  activeSettings = Object.freeze({
    enabled: settings.enabled === true,
    port: boundedInteger(settings.port, DEFAULT_WEBHOOK_PORT, 1, 65_535),
    path: normalizeWebhookPath(settings.path),
    secret: typeof settings.secret === 'string' ? settings.secret : '',
    token: typeof settings.token === 'string' ? settings.token.trim() : '',
    requireLoopbackHost: settings.requireLoopbackHost !== false,
    maxSkewSeconds: boundedInteger(settings.maxSkewSeconds, DEFAULT_WEBHOOK_MAX_SKEW_SECONDS, 1, 3_600),
  })
}

/**
 * Read the active receiver settings, falling back to the process environment
 * for the signing secret when no explicit profile secret is configured.
 * @returns the resolved settings.
 */
export function getWebhookSettings(): WebhookSettings {
  const envSecret = (process.env[DEFAULT_WEBHOOK_SECRET_ENV] ?? '').trim()
  const envToken = (process.env[DEFAULT_WEBHOOK_TOKEN_ENV] ?? '').trim()
  const secret = activeSettings.secret || envSecret
  const token = activeSettings.token || envToken
  if (secret === activeSettings.secret && token === activeSettings.token) return activeSettings
  return Object.freeze({ ...activeSettings, secret, token })
}

/**
 * Compute the signature expected in X-Notify-Signature (hex digest without
 * the `sha256=` prefix).
 * @param secret - signing secret.
 * @param timestamp - X-Notify-Timestamp string or seconds number.
 * @param rawBody - exact request bytes.
 * @returns lowercase hexadecimal HMAC-SHA256 digest.
 */
export function webhookSignature(secret: string, timestamp: string | number, rawBody: Buffer | string): string {
  const prefix = Buffer.from(`${String(timestamp)}.`, 'utf8')
  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody
  return createHmac('sha256', secret).update(Buffer.concat([prefix, body])).digest('hex')
}

function headerValue(request: IncomingMessage, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = request.headers[name]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
    if (Array.isArray(value) && value[0] !== undefined && value[0].trim() !== '') return value[0].trim()
  }
  return undefined
}

function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (hostHeader === undefined || hostHeader === '') return true
  let parsed: URL
  try {
    parsed = new URL(`http://${hostHeader}`)
  } catch {
    return false
  }
  if (parsed.username !== '' || parsed.password !== '' || parsed.pathname !== '/') return false
  const host = parsed.hostname.toLowerCase()
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function deriveEvent(payload: Record<string, unknown>, header: string | undefined): string {
  const event = header ?? stringField(payload['event']) ?? 'webhook'
  return event.length > 128 ? event.slice(0, 128) : event
}

function deriveExplicitId(payload: Record<string, unknown>, header: string | undefined): string | undefined {
  const action = isPlainObject(payload['action']) ? payload['action'] : undefined
  const id = header
    ?? stringField(action?.['id'])
    ?? stringField(payload['id'])
    ?? stringField(payload['action_id'])
  if (id === undefined) return undefined
  return id.length > 256 ? id.slice(0, 256) : id
}

/**
 * Turn a validated webhook payload into the prompt queued for the agent.
 * @param event - event name.
 * @param payload - parsed JSON object.
 * @returns a non-empty task prompt.
 */
export function buildWebhookPrompt(event: string, payload: Record<string, unknown>): string {
  const explicit = stringField(payload['prompt']) ?? stringField(payload['task'])
  if (explicit !== undefined) return explicit
  let pretty: string
  try {
    pretty = JSON.stringify(payload, null, 2)
  } catch {
    pretty = String(payload)
  }
  return `Webhook event "${event}" received. Handle this operations event and report the outcome.\n\nPayload:\n${pretty}`
}

function verifySignature(secret: string, timestamp: string, rawBody: Buffer, header: string | undefined): boolean {
  if (secret === '') return false
  if (header === undefined) return false
  const match = /^sha256=([0-9a-fA-F]{64})$/u.exec(header)
  const hex = match?.[1]
  if (hex === undefined) return false
  const expected = webhookSignature(secret, timestamp, rawBody)
  const providedBuffer = Buffer.from(hex.toLowerCase(), 'hex')
  const expectedBuffer = Buffer.from(expected, 'hex')
  return providedBuffer.length === expectedBuffer.length && timingSafeEqual(providedBuffer, expectedBuffer)
}

function verifyStaticToken(request: IncomingMessage, token: string): boolean {
  if (token === '') return false
  const expected = Buffer.from(token, 'utf8')
  const candidates: string[] = []
  const direct = headerValue(request, ['x-notify-token', 'x-webhook-token'])
  if (direct !== undefined) candidates.push(direct)
  const authorization = headerValue(request, ['authorization'])
  if (authorization !== undefined) {
    const match = /^Bearer\s+(.+)$/iu.exec(authorization)
    if (match?.[1] !== undefined) candidates.push(match[1].trim())
  }
  return candidates.some(candidate => {
    const provided = Buffer.from(candidate, 'utf8')
    return provided.length === expected.length && timingSafeEqual(provided, expected)
  })
}

function readBody(request: IncomingMessage, maxBytes: number): Promise<{ ok: true; body: Buffer } | { ok: false; status: number; error: string }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    let finished = false
    const finish = (result: { ok: true; body: Buffer } | { ok: false; status: number; error: string }): void => {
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

/** One loopback webhook receiver. */
export class WebhookServer implements WebhookReceiver {
  private readonly server: Server
  private readonly seen = new Map<string, number>()
  private stopped = false
  private port = 0

  private constructor(
    private readonly options: Required<Pick<WebhookServerOptions, 'port' | 'path' | 'secret' | 'token' | 'requireLoopbackHost' | 'maxSkewSeconds' | 'maxBodyBytes' | 'dedupeTtlMs'>> & {
      readonly now: () => number
      readonly logger?: LoggerLike
      readonly onTask: WebhookTaskHandler
    },
  ) {
    this.server = createServer((request, response) => {
      void this.handle(request, response)
    })
  }

  /**
   * Start the receiver on 127.0.0.1.
   * @param options - port, path, secret, limits and task sink.
   * @returns the running receiver.
   */
  static async start(options: WebhookServerOptions): Promise<WebhookServer> {
    const secret = typeof options.secret === 'string' ? options.secret.trim() : ''
    const token = typeof options.token === 'string' ? options.token.trim() : ''
    if (secret === '' && token === '') throw new Error('webhook secret or token is required')
    const path = normalizeWebhookPath(options.path)
    const config = {
      port: boundedInteger(options.port, DEFAULT_WEBHOOK_PORT, 0, 65_535),
      path,
      secret,
      token,
      requireLoopbackHost: options.requireLoopbackHost !== false,
      maxSkewSeconds: boundedInteger(options.maxSkewSeconds, DEFAULT_WEBHOOK_MAX_SKEW_SECONDS, 1, 3_600),
      maxBodyBytes: boundedInteger(options.maxBodyBytes, DEFAULT_WEBHOOK_MAX_BODY_BYTES, 1, 1_048_576),
      dedupeTtlMs: boundedInteger(options.dedupeTtlMs, DEFAULT_WEBHOOK_DEDUPE_TTL_MS, 0, 24 * 60 * 60 * 1000),
      now: options.now ?? Date.now,
      ...options.logger === undefined ? {} : { logger: options.logger },
      onTask: options.onTask,
    }
    const instance = new WebhookServer(config)
    await new Promise<void>((resolve, reject) => {
      instance.server.once('error', reject)
      instance.server.listen(config.port, WEBHOOK_HOST, () => {
        instance.server.off('error', reject)
        resolve()
      })
    })
    const address = instance.server.address()
    instance.port = typeof address === 'object' && address !== null ? address.port : config.port
    return instance
  }

  /** The local endpoint URL (authentication is via HMAC headers, not URL). */
  get url(): string {
    return `http://${WEBHOOK_HOST}:${String(this.port)}${this.options.path}`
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

  private reject(requestId: string | undefined, response: ServerResponse, status: number, reason: string, error: string): void {
    this.options.logger?.warn?.('dsh-pi: webhook request rejected', {
      ...requestId === undefined ? {} : { actionId: requestId },
      status,
      reason,
    })
    sendJson(response, status, { ok: false, error })
  }

  private pruneSeen(nowMs: number): void {
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt <= nowMs) this.seen.delete(key)
    }
    while (this.seen.size >= 1_024) {
      const oldest = this.seen.keys().next().value
      if (oldest === undefined) break
      this.seen.delete(oldest)
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      if (this.options.requireLoopbackHost && !isLoopbackHostHeader(request.headers.host)) {
        this.reject(undefined, response, 403, 'forbidden host', 'forbidden host')
        return
      }
      const method = request.method ?? 'GET'
      if (method !== 'POST') {
        sendJson(response, 405, { ok: false, error: 'method not allowed' }, { allow: 'POST' })
        return
      }
      const url = URL.parse(request.url ?? '/', `http://${WEBHOOK_HOST}`)
      if (url === null) {
        sendJson(response, 400, { ok: false, error: 'bad request' })
        return
      }
      if (url.pathname !== this.options.path) {
        sendJson(response, 404, { ok: false, error: 'not found' })
        return
      }

      const nowMs = this.options.now()
      const nowSeconds = Math.floor(nowMs / 1000)
      const tokenAuth = this.options.token !== '' && verifyStaticToken(request, this.options.token)
      const timestamp = headerValue(request, ['x-notify-timestamp', 'x-webhook-timestamp'])
      const signature = headerValue(request, ['x-notify-signature', 'x-webhook-signature'])
      if (!tokenAuth) {
        const timestampSeconds = timestamp !== undefined && /^\d{1,12}$/u.test(timestamp) ? Number(timestamp) : undefined
        if (timestamp === undefined || timestampSeconds === undefined || !Number.isSafeInteger(timestampSeconds)
          || Math.abs(nowSeconds - timestampSeconds) > this.options.maxSkewSeconds) {
          this.reject(undefined, response, 401, 'invalid or stale timestamp', 'invalid or stale timestamp')
          return
        }
      }

      const bodyResult = await readBody(request, this.options.maxBodyBytes)
      if (!bodyResult.ok) {
        this.reject(undefined, response, bodyResult.status, bodyResult.error, bodyResult.error)
        return
      }
      if (!tokenAuth && !verifySignature(this.options.secret, timestamp ?? '', bodyResult.body, signature)) {
        this.reject(undefined, response, 401, 'invalid signature', 'invalid signature')
        return
      }

      let parsed: unknown
      try {
        parsed = JSON.parse(bodyResult.body.toString('utf8'))
      } catch {
        sendJson(response, 400, { ok: false, error: 'body must be valid JSON' })
        return
      }
      if (!isPlainObject(parsed)) {
        sendJson(response, 400, { ok: false, error: 'body must be a JSON object' })
        return
      }

      const event = deriveEvent(parsed, headerValue(request, ['x-notify-event', 'x-webhook-event']))
      const explicitId = deriveExplicitId(parsed, headerValue(request, ['x-notify-action-id', 'x-webhook-id']))
      const id = explicitId ?? createHash('sha256').update(bodyResult.body).digest('hex').slice(0, 16)
      if (explicitId !== undefined) {
        this.pruneSeen(nowMs)
        const expiresAt = this.seen.get(explicitId)
        if (expiresAt !== undefined && expiresAt > nowMs) {
          sendJson(response, 200, { ok: true, accepted: true, event, id, duplicate: true })
          return
        }
        if (this.options.dedupeTtlMs > 0) this.seen.set(explicitId, nowMs + this.options.dedupeTtlMs)
      }

      const task: WebhookTask = {
        id,
        event,
        prompt: buildWebhookPrompt(event, parsed),
        payload: parsed,
        receivedAt: new Date(nowMs).toISOString(),
        deduplicated: explicitId !== undefined,
      }
      let accepted: boolean | void
      try {
        accepted = await this.options.onTask(task)
      } catch {
        if (explicitId !== undefined) this.seen.delete(explicitId)
        this.reject(id, response, 500, 'task handler failed', 'task handler failed')
        return
      }
      if (accepted === false) {
        if (explicitId !== undefined) this.seen.delete(explicitId)
        sendJson(response, 503, { ok: false, accepted: false, event, id, error: 'task sink rejected the event' })
        return
      }
      this.options.logger?.info?.('dsh-pi: webhook task accepted', { actionId: id, event })
      sendJson(response, 200, { ok: true, accepted: true, event, id, duplicate: false })
    } catch (error: unknown) {
      this.options.logger?.error?.('dsh-pi: webhook receiver error', {
        error: error instanceof Error ? error.name : 'unknown error',
      })
      if (!response.headersSent) sendJson(response, 500, { ok: false, error: 'internal error' })
      else response.destroy()
    }
  }
}
