/**
 * Outbound WebSocket subscription to notification-hub's built-in realtime
 * channel (`wss://notify.lanshi.dev/ws?token=...&channel=websocket`).
 *
 * Notifications arrive as JSON `notification` events; validated messages queue
 * as chat tasks through the host sink. The bearer token stays in the DSH
 * credential store and is never logged; the URL query is never logged.
 *
 * @module dsh-pi/notify-websocket
 */

import type { LoggerLike } from './contracts.js'

/** Default realtime WebSocket endpoint. */
export const DEFAULT_NOTIFY_WEBSOCKET_URL = 'wss://notify.lanshi.dev/ws'
/** Default channel filter matching notification-hub's built-in channel. */
export const DEFAULT_NOTIFY_WEBSOCKET_CHANNEL = 'websocket'
/** Default heartbeat interval sent as `{"event":"ping"}`. */
export const DEFAULT_NOTIFY_WEBSOCKET_PING_MS = 30_000
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const MAX_TITLE_CHARS = 200
const MAX_CONTENT_CHARS = 5_000
const MAX_TAGS = 20
const MAX_MENTIONS = 20

/** One notification delivered over the WebSocket channel. */
export interface NotifyWebsocketNotification {
  readonly id: string
  readonly requestId: string
  readonly channel: string
  readonly title: string
  readonly content: string
  readonly level: string
  readonly type: string
  readonly tags: readonly string[]
  readonly mentions: readonly string[]
  readonly metadata: Readonly<Record<string, unknown>>
  readonly timestamp: string
}

/** Task queued into the active chat for one notification. */
export interface NotifyWebsocketTask {
  readonly id: string
  readonly requestId: string
  readonly title: string
  readonly prompt: string
  readonly level: string
  readonly tags: readonly string[]
  readonly mentions: readonly string[]
  readonly metadata: Readonly<Record<string, unknown>>
  readonly receivedAt: string
}

/** Result returned by the task sink; false rejects delivery for retry. */
export type NotifyWebsocketTaskHandler = (task: NotifyWebsocketTask) => boolean | void | Promise<boolean | void>

/** One running WebSocket subscription. */
export interface NotifyWebSocketReceiver {
  /** Resolves once the server sends its `connected` frame. */
  readonly ready: Promise<void>
  stop(): Promise<void>
}

/** Options for one WebSocket subscription. */
export interface NotifyWebSocketOptions {
  /** Base endpoint (`wss://.../ws`); token and channel are appended as query parameters. */
  readonly url: string
  /** notification-hub token used for `/notify` and `/ws`. */
  readonly token: string
  /** Optional channel filter; empty subscribes to every WebSocket channel. */
  readonly channel?: string
  /** Heartbeat interval; 0 disables client pings. */
  readonly pingIntervalMs?: number
  /** WebSocket constructor override for tests. */
  readonly WebSocketImpl?: typeof WebSocket
  /** Clock override for tests. */
  readonly now?: () => number
  /** Logger; only static reasons, ids and hostnames are passed, never tokens or URLs. */
  readonly logger?: LoggerLike
  /** Task sink. */
  readonly onTask: NotifyWebsocketTaskHandler
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function cleanStrings(value: unknown, maxItems: number): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed === '') continue
    result.push(trimmed.length > 100 ? trimmed.slice(0, 100) : trimmed)
    if (result.length >= maxItems) break
  }
  return result
}

/**
 * Build the authenticated WebSocket URL. The token is a query parameter
 * because browser-style WebSocket clients cannot set custom headers.
 * @param baseUrl - `wss://` endpoint or loopback `ws://` for local tests.
 * @param token - notification-hub token.
 * @param channel - optional channel filter; empty receives every WebSocket channel.
 * @returns the complete URL.
 */
export function buildNotifyWebsocketUrl(baseUrl: string, token: string, channel = DEFAULT_NOTIFY_WEBSOCKET_CHANNEL): string {
  const trimmedToken = token.trim()
  if (trimmedToken === '') throw new Error('Notification WebSocket token is required')
  const parsed = URL.parse(baseUrl.trim())
  if (parsed === null) throw new Error('Invalid notification WebSocket URL')
  const acceptable = parsed.protocol === 'wss:'
    || (parsed.protocol === 'ws:' && LOOPBACK_HOSTS.has(parsed.hostname))
  if (!acceptable) throw new Error('Notification WebSocket URL must use wss:, or loopback ws: for local tests')
  if (parsed.username !== '' || parsed.password !== '' || parsed.hash !== '') {
    throw new Error('Notification WebSocket URL must not contain credentials or a fragment')
  }
  const url = new URL(parsed.toString())
  url.searchParams.set('token', trimmedToken)
  const trimmedChannel = channel.trim()
  if (trimmedChannel === '') url.searchParams.delete('channel')
  else url.searchParams.set('channel', trimmedChannel)
  return url.toString()
}

/** Whether a base URL is a valid notification-hub WebSocket endpoint. */
export function isValidNotifyWebsocketUrl(baseUrl: string): boolean {
  try {
    buildNotifyWebsocketUrl(baseUrl, 'probe')
    return true
  } catch {
    return false
  }
}

/**
 * Parse a notification WebSocket frame.
 * @param raw - raw text frame.
 * @returns the notification, or undefined for non-notification frames.
 */
export function parseNotifyWebsocketNotification(raw: string): NotifyWebsocketNotification | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (!isRecord(parsed) || stringField(parsed['event']) !== 'notification') return undefined
  const id = stringField(parsed['id']) || stringField(parsed['request_id'])
  const title = stringField(parsed['title']).slice(0, MAX_TITLE_CHARS)
  const content = stringField(parsed['content']).slice(0, MAX_CONTENT_CHARS)
  if (id === '' || (title === '' && content === '')) return undefined
  const metadata = isRecord(parsed['metadata']) ? parsed['metadata'] : {}
  return {
    id,
    requestId: stringField(parsed['request_id']),
    channel: stringField(parsed['channel']) || DEFAULT_NOTIFY_WEBSOCKET_CHANNEL,
    title,
    content,
    level: stringField(parsed['level']) || 'info',
    type: stringField(parsed['type']) || 'text',
    tags: cleanStrings(parsed['tags'], MAX_TAGS),
    mentions: cleanStrings(parsed['mentions'], MAX_MENTIONS),
    metadata,
    timestamp: stringField(parsed['timestamp']),
  }
}

/** Build the task prompt for one notification. */
export function buildNotifyWebsocketPrompt(notification: Pick<NotifyWebsocketNotification, 'title' | 'content'>): string {
  const title = notification.title.trim()
  const content = notification.content.trim()
  if (title === '') return content
  if (content === '') return title
  return `${title}\n\n${content}`
}

/**
 * Connect to notification-hub's WebSocket channel and queue notifications as
 * chat tasks. Resolves after the server's `connected` frame; disconnects after
 * the first connection reconnect automatically with bounded backoff.
 * @param options - endpoint, token, filter, sink and limits.
 * @returns the running subscription.
 */
export async function startNotifyWebSocket(options: NotifyWebSocketOptions): Promise<NotifyWebSocketReceiver> {
  const token = options.token.trim()
  if (token === '') throw new Error('Notification WebSocket token is required')
  const wsUrl = buildNotifyWebsocketUrl(options.url, token, options.channel ?? DEFAULT_NOTIFY_WEBSOCKET_CHANNEL)
  const safeHost = URL.parse(wsUrl)?.host ?? 'notification-hub'
  const WebSocketCtor = options.WebSocketImpl ?? WebSocket
  const now = options.now ?? Date.now
  const logger = options.logger
  const reconnectDelays = [1_000, 2_000, 5_000, 10_000, 30_000]
    .filter(delay => Number.isFinite(delay) && delay >= 0)
  const pingIntervalMs = Number.isSafeInteger(options.pingIntervalMs) && options.pingIntervalMs! >= 0
    ? options.pingIntervalMs!
    : DEFAULT_NOTIFY_WEBSOCKET_PING_MS
  let stopped = false
  let socket: WebSocket | undefined
  let pingTimer: ReturnType<typeof setTimeout> | undefined
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0

  let resolveReady!: () => void
  let rejectReady!: (error: Error) => void
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  ready.catch(() => {})

  const deliver = (task: NotifyWebsocketTask): void => {
    if (stopped) return
    try {
      const result = options.onTask(task)
      if (result !== null && typeof result === 'object' && typeof (result as Promise<boolean | void>).then === 'function') {
        void (result as Promise<boolean | void>).then(
          accepted => {
            if (accepted === false) logger?.warn?.('dsh-pi: notify websocket task refused by sink', { id: task.id })
          },
          () => { logger?.warn?.('dsh-pi: notify websocket task sink failed', { id: task.id }) },
        )
        return
      }
      if (result === false) logger?.warn?.('dsh-pi: notify websocket task refused by sink', { id: task.id })
    } catch {
      logger?.warn?.('dsh-pi: notify websocket task sink failed', { id: task.id })
    }
  }

  const handleNotification = (notification: NotifyWebsocketNotification): void => {
    const nowMs = now()
    const task: NotifyWebsocketTask = {
      id: notification.id,
      requestId: notification.requestId,
      title: notification.title,
      prompt: buildNotifyWebsocketPrompt(notification),
      level: notification.level,
      tags: notification.tags,
      mentions: notification.mentions,
      metadata: notification.metadata,
      receivedAt: new Date(nowMs).toISOString(),
    }
    deliver(task)
  }

  const clearPing = (): void => {
    if (pingTimer !== undefined) clearTimeout(pingTimer)
    pingTimer = undefined
  }

  const schedulePing = (): void => {
    clearPing()
    if (stopped || pingIntervalMs <= 0) return
    pingTimer = setTimeout(() => {
      pingTimer = undefined
      if (stopped) return
      try {
        if (socket !== undefined && socket.readyState === 1) socket.send(JSON.stringify({ event: 'ping' }))
      } catch {
        // The close handler owns reconnection.
      }
      schedulePing()
    }, pingIntervalMs)
    pingTimer.unref?.()
  }

  const scheduleReconnect = (): void => {
    if (stopped || reconnectTimer !== undefined) return
    const delay = reconnectDelays[Math.min(attempt, Math.max(0, reconnectDelays.length - 1))] ?? 5_000
    attempt += 1
    logger?.warn?.(`dsh-pi: notify websocket reconnecting in ${String(delay)}ms`, { host: safeHost })
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      connect()
    }, delay)
    reconnectTimer.unref?.()
  }

  const connect = (): void => {
    if (stopped) return
    let ws: WebSocket
    try {
      ws = new WebSocketCtor(wsUrl)
    } catch (error: unknown) {
      rejectReady(error instanceof Error ? error : new Error('WebSocket connection failed'))
      scheduleReconnect()
      return
    }
    socket = ws
    let connected = false
    ws.onmessage = (event: MessageEvent) => {
      if (stopped) return
      const raw = typeof event.data === 'string' ? event.data : ''
      if (raw === '') return
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        return
      }
      if (!isRecord(parsed)) return
      const eventName = stringField(parsed['event'])
      if (eventName === 'connected') {
        connected = true
        attempt = 0
        resolveReady()
        logger?.info?.('dsh-pi: notify websocket connected', { host: safeHost })
        schedulePing()
        return
      }
      if (eventName === 'notification') {
        const notification = parseNotifyWebsocketNotification(raw)
        if (notification !== undefined) handleNotification(notification)
      }
    }
    ws.onerror = () => {
      if (!connected) {
        logger?.warn?.('dsh-pi: notify websocket connection error', { host: safeHost })
      }
    }
    ws.onclose = () => {
      clearPing()
      if (socket === ws) socket = undefined
      if (stopped) return
      if (!connected) {
        rejectReady(new Error('Notification WebSocket connection failed'))
        scheduleReconnect()
        return
      }
      logger?.warn?.('dsh-pi: notify websocket disconnected', { host: safeHost })
      scheduleReconnect()
    }
  }

  connect()

  let startTimer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      ready,
      new Promise<never>((_, reject) => {
        startTimer = setTimeout(() => reject(new Error('Notification WebSocket connection timed out')), 15_000)
        startTimer.unref?.()
      }),
    ])
  } catch (error: unknown) {
    stopped = true
    clearPing()
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer)
    try {
      socket?.close()
    } catch {
      // Already closed.
    }
    throw error instanceof Error ? error : new Error('Notification WebSocket connection failed')
  } finally {
    if (startTimer !== undefined) clearTimeout(startTimer)
  }

  return {
    ready,
    async stop() {
      if (stopped) return
      stopped = true
      clearPing()
      if (reconnectTimer !== undefined) clearTimeout(reconnectTimer)
      reconnectTimer = undefined
      try {
        socket?.close()
      } catch {
        // Already closed.
      }
      socket = undefined
    },
  }
}
