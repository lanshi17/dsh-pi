/**
 * Outbound task-completion webhook notifications.
 *
 * Sends one JSON POST to a configured HTTPS (or loopback HTTP) receiver when a
 * turn completes. Payloads use the notification-hub / MagicPush shape
 * (`title`, `content`, `level`, `tags`, `metadata`) authenticated with
 * `Authorization: Bearer <token>`; the token stays in the DSH credential store
 * and is referenced by name, never stored in settings or logged.
 *
 * @module dsh-pi/notify-webhook
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from './config.js'
import type { ReplyRequest } from './reply-router.js'
import { getService } from './services.js'

/** Default credential reference used when `notifyWebhookTokenEnv` is unset. */
export const DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV = 'DSH_PI_NOTIFY_WEBHOOK_TOKEN'
/** Default network bound for one notification POST, in milliseconds. */
export const DEFAULT_NOTIFY_WEBHOOK_TIMEOUT_MS = 10_000
const MAX_URL_LENGTH = 2_048
const MAX_TITLE_CHARS = 200
const MAX_CONTENT_CHARS = 5_000
const MAX_ERROR_CHARS = 200
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Severity sent to notification-hub; maps to its `level` filters. */
export type NotifyWebhookLevel = 'info' | 'success' | 'warning' | 'error'

/** One outbound notification message. */
export interface NotifyWebhookMessage {
  readonly title: string
  readonly content: string
  readonly level: NotifyWebhookLevel
  readonly tags: readonly string[]
  readonly metadata: Readonly<Record<string, unknown>>
}

/** Profile values exposed to `/settings webhook`. */
export interface NotifyWebhookSettingsValues {
  readonly url: string
  readonly tokenEnv: string
  readonly timeoutMs: number
  readonly websocketEnabled: boolean
  readonly websocketUrl: string
  readonly websocketChannel: string
}

/** Host bridge consumed by the terminal settings panel. */
export interface NotifyWebhookSettingsBridge {
  readonly values: NotifyWebhookSettingsValues
  readonly save: (patch: NotifyWebhookSettingsPatch) => Promise<void>
}

/** Profile config keys the settings panel can persist. */
export interface NotifyWebhookSettingsPatch {
  readonly notifyWebhookUrl?: string
  readonly notifyWebhookTokenEnv?: string
  readonly notifyWebhookTimeoutMs?: number
  readonly notifyWebsocket?: boolean
  readonly notifyWebsocketUrl?: string
  readonly notifyWebsocketChannel?: string
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    'dsh-pi/notify-webhook-settings'(): NotifyWebhookSettingsBridge
  }
}

/** Result of one successful delivery attempt. */
export interface NotifyWebhookDelivery {
  readonly status: number
  readonly accepted: boolean
  readonly delivered: boolean
  readonly requestId?: string
}

/** Inputs for one outbound notification POST. */
export interface SendNotifyWebhookOptions {
  /** HTTPS receiver URL, or loopback HTTP for local tests. */
  readonly url: string
  /** Bearer token; omitted when empty. */
  readonly token?: string
  /** Message payload. */
  readonly message: NotifyWebhookMessage
  /** Network bound in milliseconds. */
  readonly timeoutMs?: number
  /** Fetch implementation override, for tests. */
  readonly fetch?: typeof fetch
  /** Optional caller cancellation signal. */
  readonly signal?: AbortSignal
}

/** Whether a value is an acceptable webhook destination. */
export function isValidNotifyWebhookUrl(value: string): boolean {
  if (value.length === 0 || value.length > MAX_URL_LENGTH) return false
  const url = URL.parse(value)
  return url !== null
    && url.username === ''
    && url.password === ''
    && url.search === ''
    && url.hash === ''
    && (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)))
}

function truncate(text: string, max: number): string {
  const flat = text.replace(/[\r\n\t]+/gu, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

function truncateContent(text: string, max: number): string {
  const trimmed = text.replace(/\r\n/gu, '\n').trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? truncate(error.message, MAX_ERROR_CHARS) : 'unknown error'
}

/** Payload fields accepted by notification-hub / MagicPush `POST /notify`. */
export function buildNotifyWebhookPayload(message: NotifyWebhookMessage): Record<string, unknown> {
  return {
    title: truncate(message.title, MAX_TITLE_CHARS),
    content: truncateContent(message.content, MAX_CONTENT_CHARS),
    level: message.level,
    tags: [...message.tags],
    metadata: message.metadata,
  }
}

/** Build the task-completion notification body. */
export function buildTurnCompleteNotification(
  input: { readonly sessionTitle?: string; readonly cwd?: string; readonly answer?: string } = {},
): NotifyWebhookMessage {
  const sessionTitle = input.sessionTitle?.trim() ?? ''
  const name = sessionTitle === '' ? 'DeepSeek Harness' : sessionTitle
  const answer = input.answer?.trim() ?? ''
  const header = `Turn complete · ${name}${input.cwd === undefined || input.cwd === '' ? '' : `\n${input.cwd}`}`
  return {
    title: name,
    content: answer === '' ? header : `${header}\n\n${answer}`,
    level: 'info',
    tags: ['dsh-pi', 'turn-complete'],
    metadata: {
      service: 'dsh-pi',
      event: 'turn-complete',
      ...sessionTitle === '' ? {} : { sessionTitle },
      ...input.cwd === undefined || input.cwd === '' ? {} : { cwd: input.cwd },
      ...answer === '' ? {} : { answerChars: answer.length },
    },
  }
}

/** Build a small notification for the `/settings webhook` test action. */
export function buildTestNotification(): NotifyWebhookMessage {
  return {
    title: 'dsh-pi webhook test',
    content: 'Test notification from dsh-pi. Webhook delivery is configured.',
    level: 'info',
    tags: ['dsh-pi', 'test'],
    metadata: { service: 'dsh-pi', event: 'test' },
  }
}

/** Build the reply notification for a task that originated from a notification channel. */
export function buildTaskReplyNotification(request: ReplyRequest): NotifyWebhookMessage {
  const answer = request.answer.trim()
  const title = request.task.title?.trim() || 'dsh-pi task reply'
  const content = request.outcome === 'completed'
    ? (answer === '' ? 'Task completed.' : answer)
    : `Task stopped: ${request.outcome}${answer === '' ? '' : `\n\n${answer}`}`
  const requestId = request.task.replyTo?.requestId?.trim() ?? ''
  return {
    title,
    content,
    level: request.outcome === 'completed' ? 'success' : 'warning',
    tags: ['dsh-pi', 'task-reply'],
    metadata: {
      service: 'dsh-pi',
      event: 'task-reply',
      taskId: request.task.id,
      source: request.task.source,
      outcome: request.outcome,
      ...requestId === '' ? {} : { requestId },
    },
  }
}

/**
 * POST one notification. Network, HTTP and notification-hub refusal outcomes
 * all throw so callers can log one warning without leaking the token.
 * @param options - destination, credential, message and limits.
 * @returns delivery facts from the receiver response.
 */
export async function sendNotifyWebhook(options: SendNotifyWebhookOptions): Promise<NotifyWebhookDelivery> {
  if (!isValidNotifyWebhookUrl(options.url)) {
    throw new Error('Webhook URL must be HTTPS, or loopback HTTP, without credentials, query or fragment')
  }
  const requestedTimeout = options.timeoutMs ?? DEFAULT_NOTIFY_WEBHOOK_TIMEOUT_MS
  const timeoutMs = Number.isSafeInteger(requestedTimeout) && requestedTimeout >= 100 && requestedTimeout <= 60_000
    ? requestedTimeout
    : DEFAULT_NOTIFY_WEBHOOK_TIMEOUT_MS
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout])
  const token = options.token?.trim() ?? ''
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token !== '') headers.authorization = `Bearer ${token}`
  const fetchImpl = options.fetch ?? fetch
  let response: Response
  try {
    response = await fetchImpl(options.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildNotifyWebhookPayload(options.message)),
      signal,
    })
  } catch (error: unknown) {
    throw new Error(`Webhook request failed: ${errorMessageOf(error)}`)
  }
  const text = await response.text().catch(() => '')
  let record: Record<string, unknown> | undefined
  if (text !== '') {
    try {
      const parsed: unknown = JSON.parse(text)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) record = parsed as Record<string, unknown>
    } catch {
      // A non-JSON success body still counts when HTTP succeeded.
    }
  }
  const refused = record?.['accepted'] === false || record?.['delivered'] === false || record?.['success'] === false
  if (!response.ok || refused) {
    const detail = typeof record?.['error'] === 'string'
      ? truncate(record['error'], MAX_ERROR_CHARS)
      : response.statusText === '' ? `HTTP ${String(response.status)}` : response.statusText
    throw new Error(`Webhook request failed (${String(response.status)}): ${detail}`)
  }
  const requestId = typeof record?.['request_id'] === 'string' && record['request_id'] !== '' ? record['request_id'] : undefined
  return {
    status: response.status,
    accepted: record?.['accepted'] !== false,
    delivered: record?.['delivered'] !== false,
    ...requestId === undefined ? {} : { requestId },
  }
}

/** Read current outbound webhook profile settings. */
export function readNotifyWebhookSettings(
  config: Pick<ResolvedConfig, 'notifyWebhookUrl' | 'notifyWebhookTokenEnv' | 'notifyWebhookTimeoutMs'
    | 'notifyWebsocket' | 'notifyWebsocketUrl' | 'notifyWebsocketChannel'>,
): NotifyWebhookSettingsValues {
  return {
    url: config.notifyWebhookUrl,
    tokenEnv: config.notifyWebhookTokenEnv,
    timeoutMs: config.notifyWebhookTimeoutMs,
    websocketEnabled: config.notifyWebsocket,
    websocketUrl: config.notifyWebsocketUrl,
    websocketChannel: config.notifyWebsocketChannel,
  }
}

/** Register the host-side `dsh-pi/notify-webhook-settings` bridge for `/settings webhook`. */
export function registerNotifyWebhookSettings(ctx: Context, config: ResolvedConfig): void {
  ctx.on('dsh-pi/notify-webhook-settings', () => ({
    values: readNotifyWebhookSettings(config),
    save: async (patch: NotifyWebhookSettingsPatch) => {
      const settings = getService<{
        mutate(ns: string, ops: readonly { op: 'set', path: string[], value: unknown }[]): Promise<void>
      }>(ctx, 'settings')
      if (!settings) throw new Error('Settings service unavailable')
      const ops = Object.entries(patch)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => ({ op: 'set' as const, path: [key], value }))
      if (ops.length === 0) return
      await settings.mutate('dsh-pi', ops)
    },
  }))
}
