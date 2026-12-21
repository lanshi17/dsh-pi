/**
 * Host-owned inbound task service.
 *
 * Starts the configured protocol sources (loopback webhook receiver, Feishu
 * event receiver/long connection, notification-hub WebSocket subscription)
 * independently of any terminal session, persists accepted tasks through one
 * shared TaskQueue, and routes task replies through a ReplyRouter. Terminal
 * sessions only attach a chat admission sink and subscribe to status/task
 * notices; headless/RPC/ACP hosts keep sources alive and queue tasks for the
 * next chat mount.
 *
 * @module dsh-pi/inbound-service
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from './config.js'
import type { LoggerLike } from './contracts.js'
import { FeishuEventsServer, getFeishuSettings, type FeishuEventTask, type FeishuEventsSettings } from './feishu-events.js'
import { createFeishuReplyHandler } from './feishu-reply.js'
import { resolveRouteKey } from './model-catalog.js'
import {
  buildTaskReplyNotification,
  DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV,
  isValidNotifyWebhookUrl,
  readNotifyWebhookSettings,
  sendNotifyWebhook,
  type NotifyWebhookSettingsValues,
} from './notify-webhook.js'
import { startNotifyWebSocket, type NotifyWebsocketTask } from './notify-websocket.js'
import { getService } from './services.js'
import { messageOf } from './utils.js'
import { ReplyRouter, type ReplyRouteResult } from './reply-router.js'
import { openSqliteTaskStore, type TaskQueueStore } from './task-store.js'
import { TaskQueue, type InboundTask, type TaskQueueSnapshot, type TaskSink } from './tasks.js'
import {
  describeTriggers,
  evaluateTriggers,
  type TriggerAction,
  type TriggerRuleDescription,
} from './triggers.js'
import { getWebhookSettings, WebhookServer, type WebhookSettings, type WebhookTask } from './webhook.js'

/** Source categories owned by the host inbound service. */
export type InboundSourceKind = 'webhook' | 'feishu' | 'notify-websocket'

/** Stable status emitted for terminal notices and `/dsh config` style diagnostics. */
export interface InboundSourceStatus {
  readonly kind: InboundSourceKind
  readonly state: 'started' | 'warning' | 'failed'
  /** Loopback URL of an HTTP receiver, when applicable. */
  readonly url?: string
  /** Host shown for an outbound WebSocket subscription. */
  readonly host?: string
  /** Feishu transport when the Feishu source started. */
  readonly transport?: 'webhook' | 'long-connection'
  /** Warning code for a localised terminal notice. */
  readonly code?: 'no-secret' | 'no-key' | 'no-credentials' | 'no-token'
  /** Failure message for a failed source start. */
  readonly message?: string
}

/** Editable inbound source/trigger settings exposed to `/settings events`. */
export interface InboundSettingsValues {
  readonly webhook: boolean
  readonly webhookPath: string
  readonly feishuEvents: boolean
  readonly feishuEventsTransport: 'webhook' | 'long-connection'
  readonly notifyWebsocket: boolean
  readonly notifyWebsocketUrl: string
  readonly notifyWebsocketChannel: string
  readonly triggersDefaultAction: TriggerAction
  readonly triggerCount: number
}

/** Profile config keys the events settings panel may persist. */
export interface InboundSettingsPatch {
  readonly webhook?: boolean
  readonly webhookPath?: string
  readonly feishuEvents?: boolean
  readonly feishuEventsTransport?: 'webhook' | 'long-connection'
  readonly notifyWebsocket?: boolean
  readonly notifyWebsocketUrl?: string
  readonly notifyWebsocketChannel?: string
  readonly triggersDefaultAction?: TriggerAction
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    'dsh-pi/inbound-settings'(): {
      readonly values: InboundSettingsValues
      readonly save: (patch: InboundSettingsPatch) => Promise<void>
    }
  }
}

/** Events observed by attached terminal sessions. */
export type InboundServiceEvent =
  | { readonly type: 'source', readonly status: InboundSourceStatus }
  | { readonly type: 'task', readonly task: InboundTask }

/** Options for constructing one host inbound service. */
export interface InboundTaskServiceOptions {
  /** Persistence override; `null` forces the in-memory queue. */
  readonly store?: TaskQueueStore | null
  /** Clock override for tests. */
  readonly now?: () => number
}

/** One running source receiver. */
interface SourceReceiver {
  stop(): Promise<void> | void
}

function webhookInboundTask(task: WebhookTask): InboundTask {
  return {
    id: task.id,
    source: 'webhook',
    prompt: task.prompt,
    title: task.event,
    metadata: { event: task.event, payload: task.payload, deduplicated: task.deduplicated },
    replyTo: { kind: 'none' },
    receivedAt: task.receivedAt,
  }
}

function feishuInboundTask(task: FeishuEventTask): InboundTask {
  return {
    id: task.id,
    source: 'feishu',
    prompt: task.prompt,
    title: task.event,
    metadata: {
      event: task.event,
      chatId: task.chatId,
      chatType: task.chatType,
      userId: task.userId,
      messageId: task.messageId,
    },
    replyTo: {
      kind: 'feishu',
      chatId: task.chatId,
      ...task.messageId === '' ? {} : { messageId: task.messageId },
    },
    receivedAt: task.receivedAt,
  }
}

function notifyInboundTask(task: NotifyWebsocketTask): InboundTask {
  return {
    id: task.id,
    source: 'notify-websocket',
    prompt: task.prompt,
    title: task.title,
    metadata: task.metadata,
    tags: task.tags,
    mentions: task.mentions,
    level: task.level,
    replyTo: {
      kind: 'notify',
      ...task.requestId === '' ? {} : { requestId: task.requestId },
    },
    receivedAt: task.receivedAt,
    ...task.requestId === '' ? {} : { idempotencyKey: `notify:${task.requestId}` },
  }
}

/**
 * Host-owned inbound sources, task queue and reply routing.
 */
export class InboundTaskService {
  private queue: TaskQueue | undefined
  private readonly replyRouter: ReplyRouter
  private readonly statuses = new Map<InboundSourceKind, InboundSourceStatus>()
  private readonly listeners = new Set<(event: InboundServiceEvent) => void>()
  private readonly receivers: SourceReceiver[] = []
  private readonly webhookSettings: () => WebhookSettings
  private readonly feishuSettings: () => FeishuEventsSettings
  private readonly notifySettings: () => NotifyWebhookSettingsValues
  private readonly storeOption: TaskQueueStore | null | undefined
  private readonly now: (() => number) | undefined
  private started = false
  private closed = false
  private sinkToken: symbol | undefined

  constructor(
    private readonly ctx: Context,
    private readonly config: ResolvedConfig,
    private readonly logger: LoggerLike,
    options: InboundTaskServiceOptions = {},
  ) {
    this.storeOption = options.store
    this.now = options.now
    this.webhookSettings = getWebhookSettings
    this.feishuSettings = getFeishuSettings
    this.notifySettings = () => readNotifyWebhookSettings(this.config)
    this.replyRouter = new ReplyRouter({ logger })
    this.replyRouter.register('feishu', createFeishuReplyHandler({
      credentials: async () => {
        const settings = this.feishuSettings()
        const appId = settings.appId.trim()
        if (appId === '') return undefined
        const appSecret = (await resolveRouteKey(this.ctx, settings.appSecretEnv))?.trim() ?? ''
        return appSecret === '' ? undefined : { appId, appSecret }
      },
      logger,
    }))
    this.replyRouter.register('notify', async (request) => {
      const values = this.notifySettings()
      if (!isValidNotifyWebhookUrl(values.url)) throw new Error('Notify webhook URL is not configured')
      const ref = values.tokenEnv.trim() || DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV
      const token = (await resolveRouteKey(this.ctx, ref))?.trim() ?? ''
      if (token === '') throw new Error('Notification token is not configured')
      await sendNotifyWebhook({
        url: values.url,
        token,
        timeoutMs: values.timeoutMs,
        message: buildTaskReplyNotification(request),
      })
    })
  }

  /**
   * Start every enabled inbound source. Safe to call once; failures are logged
   * and reported as source status rather than rejecting activation.
   */
  /** Whether any configured source needs a running receiver on this host activation. */
  hasSources(): boolean {
    return this.webhookSettings().enabled
      || this.feishuSettings().enabled
      || this.notifySettings().websocketEnabled
  }

  async start(): Promise<void> {
    if (this.started || this.closed) return
    this.started = true
    const tasks: Promise<void>[] = []
    const webhook = this.webhookSettings()
    if (webhook.enabled) tasks.push(this.startWebhook(webhook))
    const feishu = this.feishuSettings()
    if (feishu.enabled) tasks.push(this.startFeishu(feishu))
    if (this.notifySettings().websocketEnabled) tasks.push(this.startNotifyWebsocket())
    await Promise.allSettled(tasks)
  }

  /** Attach the active chat admission sink; returns an identity-safe detach. */
  attachSink(sink: TaskSink): () => void {
    if (this.closed) return () => {}
    const queue = this.ensureQueue()
    queue.attachSink(sink)
    const token = Symbol('inbound-sink')
    this.sinkToken = token
    return () => {
      if (this.sinkToken !== token) return
      this.sinkToken = undefined
      this.queue?.detachSink()
    }
  }

  /** Current status of every source that reported one. */
  status(): readonly InboundSourceStatus[] {
    return [...this.statuses.values()]
  }

  /** Configured trigger rules plus default action for status panels. */
  triggerStatus(): { readonly defaultAction: TriggerAction; readonly rules: readonly TriggerRuleDescription[] } {
    return {
      defaultAction: this.config.triggersDefaultAction,
      rules: describeTriggers(this.config.triggers),
    }
  }

  /** Persisted/in-memory task snapshot for the task list panel. */
  listTasks(limit = 100): readonly TaskQueueSnapshot[] {
    return this.queue?.listTasks(limit) ?? []
  }

  /** Subscribe to source status changes and accepted tasks. */
  subscribe(listener: (event: InboundServiceEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Enqueue one normalized inbound task after declarative trigger routing. */
  enqueue(task: InboundTask): ReturnType<TaskQueue['enqueue']> | 'ignored' {
    const routed = this.routeTask(task)
    if (routed === undefined) return 'ignored'
    return this.ensureQueue().enqueue(routed)
  }

  private routeTask(task: InboundTask): InboundTask | undefined {
    let decision: ReturnType<typeof evaluateTriggers>
    try {
      decision = evaluateTriggers(task, this.config.triggers, this.config.triggersDefaultAction)
    } catch (error: unknown) {
      this.logger.warn?.(`dsh-pi: trigger routing failed; queueing raw prompt: ${messageOf(error)}`)
      decision = {
        action: 'enqueue',
        prompt: task.prompt,
        ...task.replyTo === undefined ? {} : { replyTo: task.replyTo },
      }
    }
    if (decision.action === 'ignore') {
      this.logger.info?.('dsh-pi: inbound task ignored by trigger rule', { id: task.id, source: task.source, ruleId: decision.ruleId ?? '' })
      return undefined
    }
    const replyTo = decision.replyTo ?? task.replyTo
    return {
      ...task,
      prompt: decision.prompt ?? task.prompt,
      ...replyTo === undefined ? {} : { replyTo },
      ...decision.ruleId === undefined ? {} : { metadata: { ...(task.metadata ?? {}), triggerId: decision.ruleId } },
    }
  }

  /**
   * Route one completed task result to its origin and remove its persisted
   * queue row. Never throws.
   */
  async completeTask(task: InboundTask, outcome: string, answer: string): Promise<ReplyRouteResult> {
    const result = await this.replyRouter.reply({ task, outcome, answer })
    this.queue?.complete(task)
    return result
  }

  /** Stop sources and close the persistent queue. */
  async stop(): Promise<void> {
    if (this.closed) return
    this.closed = true
    for (const receiver of this.receivers.splice(0)) {
      try {
        await receiver.stop()
      } catch (error: unknown) {
        this.logger.warn?.(`dsh-pi: inbound source stop failed: ${messageOf(error)}`)
      }
    }
    this.queue?.stop()
    this.queue = undefined
    this.listeners.clear()
    this.sinkToken = undefined
  }

  private ensureQueue(): TaskQueue {
    if (this.queue !== undefined) return this.queue
    const store = this.storeOption === null
      ? undefined
      : this.storeOption ?? openSqliteTaskStore({ logger: this.logger })
    this.queue = new TaskQueue({
      store,
      ...this.now === undefined ? {} : { now: this.now },
      logger: this.logger,
      onAccepted: task => { this.emit({ type: 'task', task }) },
    })
    return this.queue
  }

  private setStatus(status: InboundSourceStatus): void {
    this.statuses.set(status.kind, status)
    this.emit({ type: 'source', status })
  }

  private emit(event: InboundServiceEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch (error: unknown) {
        this.logger.warn?.(`dsh-pi: inbound service listener failed: ${messageOf(error)}`)
      }
    }
  }

  private async startWebhook(settings: WebhookSettings): Promise<void> {
    if (settings.secret === '' && settings.token === '') {
      this.logger.warn?.('dsh-pi: webhook receiver enabled without a secret or token')
      this.setStatus({ kind: 'webhook', state: 'warning', code: 'no-secret' })
      return
    }
    try {
      const receiver = await WebhookServer.start({
        port: settings.port,
        path: settings.path,
        secret: settings.secret,
        token: settings.token,
        requireLoopbackHost: settings.requireLoopbackHost,
        maxSkewSeconds: settings.maxSkewSeconds,
        logger: this.logger,
        onTask: (task) => {
          if (this.closed) return false
          this.enqueue(webhookInboundTask(task))
          return true
        },
      })
      if (this.closed) {
        await receiver.stop()
        return
      }
      this.receivers.push(receiver)
      this.setStatus({ kind: 'webhook', state: 'started', url: receiver.url })
    } catch (error: unknown) {
      const message = messageOf(error)
      this.logger.warn?.(`dsh-pi: webhook receiver failed: ${message}`)
      this.setStatus({ kind: 'webhook', state: 'failed', message })
    }
  }

  private async startFeishu(settings: FeishuEventsSettings): Promise<void> {
    if (settings.transport === 'long-connection') {
      const appId = settings.appId.trim()
      const appSecret = appId === '' ? '' : (await resolveRouteKey(this.ctx, settings.appSecretEnv))?.trim() ?? ''
      if (appId === '' || appSecret === '') {
        this.logger.warn?.('dsh-pi: feishu long connection enabled without app credentials')
        this.setStatus({ kind: 'feishu', state: 'warning', code: 'no-credentials', transport: 'long-connection' })
        return
      }
      try {
        const { startFeishuLongConnection } = await import('./feishu-long-connection.js')
        const receiver = await startFeishuLongConnection({
          appId,
          appSecret,
          allowedChats: settings.allowedChats,
          logger: this.logger,
          onTask: (task) => {
            if (this.closed) return false
            this.enqueue(feishuInboundTask(task))
            return true
          },
        })
        if (this.closed) {
          await receiver.stop()
          return
        }
        this.receivers.push(receiver)
        this.setStatus({ kind: 'feishu', state: 'started', transport: 'long-connection' })
      } catch (error: unknown) {
        const message = messageOf(error)
        this.logger.warn?.(`dsh-pi: feishu long connection failed: ${message}`)
        this.setStatus({ kind: 'feishu', state: 'failed', transport: 'long-connection', message })
      }
      return
    }
    if (settings.encryptKey === '') {
      this.logger.warn?.('dsh-pi: feishu webhook receiver enabled without Encrypt Key')
      this.setStatus({ kind: 'feishu', state: 'warning', code: 'no-key', transport: 'webhook' })
      return
    }
    try {
      const receiver = await FeishuEventsServer.start({
        port: settings.port,
        path: settings.path,
        encryptKey: settings.encryptKey,
        verificationToken: settings.verificationToken,
        allowedChats: settings.allowedChats,
        maxSkewSeconds: settings.maxSkewSeconds,
        logger: this.logger,
        onTask: (task) => {
          if (this.closed) return false
          this.enqueue(feishuInboundTask(task))
          return true
        },
      })
      if (this.closed) {
        await receiver.stop()
        return
      }
      this.receivers.push(receiver)
      this.setStatus({ kind: 'feishu', state: 'started', transport: 'webhook', url: receiver.url })
    } catch (error: unknown) {
      const message = messageOf(error)
      this.logger.warn?.(`dsh-pi: feishu events receiver failed: ${message}`)
      this.setStatus({ kind: 'feishu', state: 'failed', transport: 'webhook', message })
    }
  }

  private async startNotifyWebsocket(): Promise<void> {
    const values = this.notifySettings()
    const ref = values.tokenEnv.trim() || DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV
    const token = (await resolveRouteKey(this.ctx, ref))?.trim() ?? ''
    if (token === '') {
      this.logger.warn?.('dsh-pi: notify websocket enabled without token')
      this.setStatus({ kind: 'notify-websocket', state: 'warning', code: 'no-token' })
      return
    }
    try {
      const receiver = await startNotifyWebSocket({
        url: values.websocketUrl,
        token,
        channel: values.websocketChannel,
        logger: this.logger,
        onTask: (task) => {
          if (this.closed) return false
          this.enqueue(notifyInboundTask(task))
          return true
        },
      })
      if (this.closed) {
        await receiver.stop()
        return
      }
      this.receivers.push(receiver)
      const host = URL.parse(values.websocketUrl)?.host ?? values.websocketUrl
      this.setStatus({ kind: 'notify-websocket', state: 'started', host })
    } catch (error: unknown) {
      const message = messageOf(error)
      this.logger.warn?.(`dsh-pi: notify websocket failed: ${message}`)
      this.setStatus({ kind: 'notify-websocket', state: 'failed', message })
    }
  }
}

let activeInboundService: InboundTaskService | undefined

/** Record the host activation's inbound service for terminal rows in the same process. */
export function setActiveInboundTaskService(service: InboundTaskService | undefined): void {
  activeInboundService = service
}

/** Read the host activation's inbound service, when one is mounted. */
export function getActiveInboundTaskService(): InboundTaskService | undefined {
  return activeInboundService
}

/**
 * Read the editable inbound settings from the live resolved config.
 * @param config - resolved host row config.
 * @returns values for `/settings events`.
 */
export function readInboundSettings(config: ResolvedConfig): InboundSettingsValues {
  return {
    webhook: config.webhook,
    webhookPath: config.webhookPath,
    feishuEvents: config.feishuEvents,
    feishuEventsTransport: config.feishuEventsTransport,
    notifyWebsocket: config.notifyWebsocket,
    notifyWebsocketUrl: config.notifyWebsocketUrl,
    notifyWebsocketChannel: config.notifyWebsocketChannel,
    triggersDefaultAction: config.triggersDefaultAction,
    triggerCount: config.triggers.length,
  }
}

/**
 * Create, start and register the host inbound task service. Source startup is
 * tied to the host activation, independent of whether a terminal mounts.
 */
export function registerInboundTaskService(
  ctx: Context,
  config: ResolvedConfig,
  logger: LoggerLike,
): InboundTaskService {
  const service = new InboundTaskService(ctx, config, logger)
  setActiveInboundTaskService(service)
  ctx.on('dsh-pi/inbound-settings', () => ({
    values: readInboundSettings(config),
    save: async (patch) => {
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
  if (service.hasSources()) {
    ctx.effect(() => {
      void service.start()
      return () => {
        if (activeInboundService === service) activeInboundService = undefined
        void service.stop()
      }
    }, 'dsh-pi inbound task service')
  }
  return service
}
