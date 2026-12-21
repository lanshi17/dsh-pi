/**
 * Reply routing for inbound tasks.
 *
 * Handlers register by reply kind (`feishu`, `notify`). Each completion of a
 * task that carried an {@link InboundReplyTarget} is offered to the matching
 * handler; the router is best-effort, logs failures without throwing and
 * returns whether the reply was routed so callers can fall back to their
 * configured task notification transport.
 *
 * @module dsh-pi/reply-router
 */

import type { LoggerLike } from './contracts.js'
import type { InboundTask } from './tasks.js'

/** One task completion offered to a reply handler. */
export interface ReplyRequest {
  /** Originating normalized task. */
  readonly task: InboundTask
  /** `completed` or the stop/error reason string. */
  readonly outcome: string
  /** Final assistant answer, when any. */
  readonly answer: string
}

/** Handler for one reply kind. */
export type ReplyHandler = (request: ReplyRequest) => void | Promise<void>

/** Result of one reply attempt. */
export interface ReplyRouteResult {
  /** True when a registered handler completed successfully. */
  readonly routed: boolean
  /** Reply target kind considered (`none` when the task had no target). */
  readonly kind: string
  /** Failure reason when a handler existed but failed. */
  readonly error?: string
}

/** Options for one router. */
export interface ReplyRouterOptions {
  /** Logger; only kinds, task ids and error names are passed. */
  readonly logger?: LoggerLike
}

/** Build the human-readable reply text for one task completion. */
export function buildTaskReplyText(request: ReplyRequest): string {
  const title = request.task.title?.trim() ?? ''
  const answer = request.answer.trim()
  let body: string
  if (request.outcome === 'completed') {
    body = answer === '' ? 'Task completed.' : answer
  } else {
    body = `Task stopped: ${request.outcome}${answer === '' ? '' : `\n\n${answer}`}`
  }
  return title === '' ? body : `${title}\n\n${body}`
}

/**
 * Router holding one handler per reply kind.
 */
export class ReplyRouter {
  private readonly handlers = new Map<string, ReplyHandler>()
  private readonly logger: LoggerLike | undefined

  constructor(options: ReplyRouterOptions = {}) {
    this.logger = options.logger
  }

  /**
   * Register or replace a handler for one reply kind.
   * @returns an unregister function.
   */
  register(kind: string, handler: ReplyHandler): () => void {
    this.handlers.set(kind, handler)
    return () => {
      if (this.handlers.get(kind) === handler) this.handlers.delete(kind)
    }
  }

  /** Whether a handler is registered for a reply kind. */
  has(kind: string): boolean {
    return this.handlers.has(kind)
  }

  /**
   * Offer one completion to its reply handler. Never throws.
   * @param request - task, outcome and answer.
   * @returns routed status and the considered kind.
   */
  async reply(request: ReplyRequest): Promise<ReplyRouteResult> {
    const target = request.task.replyTo
    if (target === undefined || target.kind === 'none') return { routed: false, kind: 'none' }
    const handler = this.handlers.get(target.kind)
    if (handler === undefined) {
      this.logger?.info?.('dsh-pi: reply target has no handler', { kind: target.kind, id: request.task.id })
      return { routed: false, kind: target.kind, error: 'no handler' }
    }
    try {
      await handler(request)
      return { routed: true, kind: target.kind }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger?.warn?.('dsh-pi: task reply failed', { kind: target.kind, id: request.task.id, error: message })
      return { routed: false, kind: target.kind, error: message }
    }
  }
}
