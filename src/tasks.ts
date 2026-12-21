/**
 * Shared inbound task contract and admission queue.
 *
 * Protocol adapters (HTTP webhook, Feishu events/long connection,
 * notification-hub WebSocket) normalize their events into {@link InboundTask}
 * and hand them to one queue. The queue owns cross-source idempotency, pending
 * admission while the active chat is busy, and bounded retries; adapters never
 * touch `ChatAutomation` or schedule their own retries.
 *
 * @module dsh-pi/tasks
 */

import type { LoggerLike } from './contracts.js'
import type { TaskQueueStore } from './task-store.js'

/** Default admission retry delays while the chat sink refuses tasks. */
export const DEFAULT_TASK_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000, 60_000, 60_000] as const
/** Default cross-source dedupe window for task ids. */
export const DEFAULT_TASK_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000
/** Default pending-task bound; oldest tasks drop with a warning beyond it. */
export const DEFAULT_TASK_MAX_PENDING = 512
/** Default persistence lifetime for queued tasks across restarts. */
export const DEFAULT_TASK_PERSIST_TTL_MS = 24 * 60 * 60 * 1000
const MAX_SEEN = 4_096

/** Where a task came from; used for notices, routing and reply selection. */
export type InboundTaskSource = 'webhook' | 'feishu' | 'notify-websocket' | string

/** Reply target carried with a task so results can return to the origin. */
export interface InboundReplyTarget {
  readonly kind: 'none' | 'feishu' | 'notify'
  readonly chatId?: string
  readonly messageId?: string
  readonly requestId?: string
}

/** One protocol-neutral task ready for chat admission. */
export interface InboundTask {
  /** Source event id (Feishu event id, webhook action id, notification id). */
  readonly id: string
  /** Adapter/source identifier. */
  readonly source: InboundTaskSource
  /** Prompt delivered to the active chat. */
  readonly prompt: string
  /** Short title shown in notices. */
  readonly title?: string
  /** Structured source metadata retained for routing/auditing. */
  readonly metadata?: Readonly<Record<string, unknown>>
  /** Source tags (notification-hub tags). */
  readonly tags?: readonly string[]
  /** Source mentions (notification-hub mentions). */
  readonly mentions?: readonly string[]
  /** Notification level (`info`/`success`/`warning`/`error`) when the source provides one. */
  readonly level?: string
  /** Reply target for returning a result to the origin. */
  readonly replyTo?: InboundReplyTarget
  /** Server-side receive time, ISO-8601. */
  readonly receivedAt: string
  /**
   * Cross-source idempotency key; defaults to `${source}:${id}`. A shared
   * notification request id lets multiple transports suppress the same alert.
   */
  readonly idempotencyKey?: string
  /** Optional per-task dedupe window override, in milliseconds. */
  readonly dedupeTtlMs?: number
}

/** Runtime guard for a task record crossing a callback boundary. */
export function isInboundTask(value: unknown): value is InboundTask {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (typeof record['id'] !== 'string' || typeof record['source'] !== 'string'
    || typeof record['prompt'] !== 'string' || typeof record['receivedAt'] !== 'string') return false
  const replyTo = record['replyTo']
  if (replyTo === undefined) return true
  return typeof replyTo === 'object' && replyTo !== null && !Array.isArray(replyTo)
    && typeof (replyTo as Record<string, unknown>)['kind'] === 'string'
}

/** Admission sink; false refuses the task so the queue retries. */
export type TaskSink = (task: InboundTask) => boolean | void | Promise<boolean | void>

/** Queue acceptance result; duplicate deliveries are acknowledged without a task. */
export type TaskQueueResult = 'accepted' | 'duplicate'

/** One task row shown in the terminal events/task list panel. */
export interface TaskQueueSnapshot {
  readonly key: string
  readonly task: InboundTask
  readonly state: 'queued' | 'accepted'
  readonly attempts: number
  readonly expiresAt: number
}

/** Options for one task queue. */
export interface TaskQueueOptions {
  /** Chat admission sink; attach later when a chat mounts. */
  readonly sink?: TaskSink
  /** Admission retry delays in milliseconds. */
  readonly retryDelaysMs?: readonly number[]
  /** Cross-source dedupe window in milliseconds. */
  readonly dedupeTtlMs?: number
  /** Maximum pending tasks; older tasks drop with a warning. */
  readonly maxPending?: number
  /** Optional SQLite persistence; omitted keeps the queue in memory only. */
  readonly store?: TaskQueueStore
  /** Persistence lifetime for queued/accepted tasks, in milliseconds. */
  readonly persistTtlMs?: number
  /** Clock override for dedupe and receive timestamps. */
  readonly now?: () => number
  /** Logger; only task ids, sources and attempt counts are passed. */
  readonly logger?: LoggerLike
  /** Called once when the sink accepts a task. */
  readonly onAccepted?: (task: InboundTask) => void
  /** Called when retries are exhausted or the pending bound evicts a task. */
  readonly onDropped?: (task: InboundTask, reason: string) => void
  /** Called for a duplicate delivery suppressed by the dedupe table. */
  readonly onDuplicate?: (task: InboundTask) => void
}

interface PendingEntry {
  readonly task: InboundTask
  readonly key: string
  expiresAt: number
  attempts: number
  inFlight: boolean
  timer?: ReturnType<typeof setTimeout>
}

/**
 * In-memory admission queue shared by all inbound adapters of one chat
 * session. It can exist before a chat sink is attached, retries refused
 * admissions with bounded backoff and deduplicates source ids across adapters.
 */
export class TaskQueue {
  private sink: TaskSink | undefined
  private readonly retryDelays: readonly number[]
  private readonly dedupeTtlMs: number
  private readonly maxPending: number
  private readonly store: TaskQueueStore | undefined
  private readonly persistTtlMs: number
  private readonly now: () => number
  private readonly logger: LoggerLike | undefined
  private readonly onAccepted: ((task: InboundTask) => void) | undefined
  private readonly onDropped: ((task: InboundTask, reason: string) => void) | undefined
  private readonly onDuplicate: ((task: InboundTask) => void) | undefined
  private readonly seen = new Map<string, number>()
  private readonly pending: PendingEntry[] = []
  private stopped = false

  constructor(options: TaskQueueOptions = {}) {
    this.sink = options.sink
    this.retryDelays = options.retryDelaysMs ?? DEFAULT_TASK_RETRY_DELAYS_MS
    this.dedupeTtlMs = options.dedupeTtlMs ?? DEFAULT_TASK_DEDUPE_TTL_MS
    this.maxPending = Math.max(1, options.maxPending ?? DEFAULT_TASK_MAX_PENDING)
    this.store = options.store
    this.persistTtlMs = Number.isFinite(options.persistTtlMs) && options.persistTtlMs! > 0
      ? options.persistTtlMs!
      : DEFAULT_TASK_PERSIST_TTL_MS
    this.now = options.now ?? Date.now
    this.logger = options.logger
    this.onAccepted = options.onAccepted
    this.onDropped = options.onDropped
    this.onDuplicate = options.onDuplicate
    if (this.store !== undefined) {
      const nowMs = this.now()
      try {
        for (const row of this.store.loadSeen(nowMs)) this.seen.set(row.key, row.expiresAt)
        for (const row of this.store.loadPending(nowMs)) {
          const entry: PendingEntry = {
            task: row.task,
            key: row.key,
            expiresAt: row.expiresAt,
            attempts: row.attempts,
            inFlight: false,
          }
          this.pending.push(entry)
        }
      } catch (error: unknown) {
        this.logger?.warn?.('dsh-pi: inbound task store load failed', { error: error instanceof Error ? error.name : 'unknown error' })
      }
      for (const entry of [...this.pending]) this.pump(entry)
    }
  }

  /** Attach or replace the chat sink and drain already pending tasks. */
  attachSink(sink: TaskSink): void {
    this.sink = sink
    for (const entry of [...this.pending]) this.pump(entry)
  }

  /** Detach the chat sink; pending tasks wait for the next attachment or timer. */
  detachSink(): void {
    this.sink = undefined
  }

  /** Number of tasks waiting for admission or retry. */
  get pendingCount(): number {
    return this.pending.length
  }

  /**
   * Snapshot tasks for display: persisted rows when SQLite is in use
   * (queued and accepted), otherwise the in-memory pending tasks.
   */
  listTasks(limit = 100): readonly TaskQueueSnapshot[] {
    const max = Math.max(1, Math.min(500, Math.floor(limit)))
    if (this.store !== undefined) {
      try {
        return this.store.loadPending(this.now()).slice(0, max).map(row => ({
          key: row.key,
          task: row.task,
          state: row.state,
          attempts: row.attempts,
          expiresAt: row.expiresAt,
        }))
      } catch (error: unknown) {
        this.logger?.warn?.('dsh-pi: inbound task store list failed', { error: error instanceof Error ? error.name : 'unknown error' })
      }
    }
    return this.pending.slice(0, max).map(entry => ({
      key: entry.key,
      task: entry.task,
      state: 'queued',
      attempts: entry.attempts,
      expiresAt: entry.expiresAt,
    }))
  }

  /**
   * Accept one task into the queue. Returns `duplicate` when the source id was
   * already seen within its dedupe window; the adapter should still acknowledge
   * the sender.
   */
  enqueue(task: InboundTask): TaskQueueResult {
    if (this.stopped) return 'accepted'
    const nowMs = this.now()
    this.pruneSeen(nowMs)
    const key = (task.idempotencyKey?.trim() ?? '') || `${task.source}:${task.id}`
    const seenExpiresAt = this.seen.get(key)
    if (seenExpiresAt !== undefined && seenExpiresAt > nowMs) {
      this.onDuplicate?.(task)
      this.logger?.info?.('dsh-pi: inbound task duplicate ignored', { id: task.id, source: task.source })
      return 'duplicate'
    }
    const ttl = Number.isFinite(task.dedupeTtlMs) && task.dedupeTtlMs! >= 0 ? task.dedupeTtlMs! : this.dedupeTtlMs
    if (ttl > 0) this.seen.set(key, nowMs + ttl)
    while (this.pending.length >= this.maxPending) {
      const oldest = this.pending.shift()
      if (oldest === undefined) break
      if (oldest.timer !== undefined) clearTimeout(oldest.timer)
      this.seen.delete(oldest.key)
      this.persist(() => {
        this.store?.deleteTask(oldest.key)
        this.store?.deleteSeen(oldest.key)
      })
      this.onDropped?.(oldest.task, 'pending limit')
      this.logger?.warn?.('dsh-pi: inbound task dropped by pending limit', { id: oldest.task.id, source: oldest.task.source })
    }
    const taskExpiresAt = nowMs + this.persistTtlMs
    const entry: PendingEntry = { task, key, expiresAt: taskExpiresAt, attempts: 0, inFlight: false }
    this.persist(() => {
      this.store?.pruneSeen(nowMs)
      this.store?.saveTask(key, task, 'queued', 0, taskExpiresAt, nowMs)
      if (ttl > 0) this.store?.saveSeen(key, nowMs + ttl)
    })
    this.pending.push(entry)
    this.pump(entry)
    return 'accepted'
  }

  /** Drop pending tasks and cancel all retry timers. Queued sources should stop first. */
  stop(): void {
    if (this.stopped) return
    this.stopped = true
    for (const entry of this.pending) {
      if (entry.timer !== undefined) clearTimeout(entry.timer)
    }
    this.pending.length = 0
    this.seen.clear()
    this.sink = undefined
    this.persist(() => { this.store?.close() })
  }

  /** Mark a delivered task complete and remove its persisted row; dedupe remains until TTL. */
  complete(task: InboundTask): void {
    const key = (task.idempotencyKey?.trim() ?? '') || `${task.source}:${task.id}`
    const entry = this.pending.find(item => item.key === key)
    if (entry !== undefined) this.remove(entry)
    this.persist(() => { this.store?.deleteTask(key) })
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

  private pump(entry: PendingEntry): void {
    if (this.stopped || entry.inFlight || entry.timer !== undefined) return
    const sink = this.sink
    if (sink === undefined) return
    entry.inFlight = true
    let outcome: boolean | void | Promise<boolean | void>
    try {
      outcome = sink(entry.task)
    } catch {
      entry.inFlight = false
      this.retry(entry)
      return
    }
    if (outcome !== null && typeof outcome === 'object' && typeof (outcome as Promise<boolean | void>).then === 'function') {
      void (outcome as Promise<boolean | void>).then(
        accepted => { this.settle(entry, accepted !== false) },
        () => { entry.inFlight = false; this.retry(entry) },
      )
      return
    }
    this.settle(entry, outcome !== false)
  }

  private settle(entry: PendingEntry, accepted: boolean): void {
    entry.inFlight = false
    if (accepted) {
      this.remove(entry)
      this.persist(() => {
        this.store?.saveTask(
          entry.key,
          entry.task,
          'accepted',
          entry.attempts,
          entry.expiresAt,
          this.now(),
        )
      })
      this.onAccepted?.(entry.task)
      this.logger?.info?.('dsh-pi: inbound task accepted', { id: entry.task.id, source: entry.task.source })
      return
    }
    this.retry(entry)
  }

  private retry(entry: PendingEntry): void {
    if (this.stopped) return
    if (this.now() >= entry.expiresAt) {
      this.drop(entry, 'expired')
      return
    }
    if (entry.attempts >= this.retryDelays.length) {
      this.drop(entry, 'retries exhausted')
      return
    }
    const delay = this.retryDelays[entry.attempts]!
    entry.attempts += 1
    this.persist(() => {
      this.store?.saveTask(entry.key, entry.task, 'queued', entry.attempts, entry.expiresAt, this.now())
    })
    entry.timer = setTimeout(() => {
      entry.timer = undefined
      this.pump(entry)
    }, delay)
    entry.timer.unref?.()
  }

  private remove(entry: PendingEntry): void {
    if (entry.timer !== undefined) clearTimeout(entry.timer)
    entry.timer = undefined
    const index = this.pending.indexOf(entry)
    if (index >= 0) this.pending.splice(index, 1)
  }

  private drop(entry: PendingEntry, reason: string): void {
    this.remove(entry)
    this.seen.delete(entry.key)
    this.persist(() => {
      this.store?.deleteTask(entry.key)
      this.store?.deleteSeen(entry.key)
    })
    this.onDropped?.(entry.task, reason)
    this.logger?.warn?.('dsh-pi: inbound task dropped', { id: entry.task.id, source: entry.task.source, reason })
  }

  private persist(operation: () => void): void {
    if (this.store === undefined) return
    try {
      operation()
    } catch (error: unknown) {
      this.logger?.warn?.('dsh-pi: inbound task store operation failed', { error: error instanceof Error ? error.name : 'unknown error' })
    }
  }
}
