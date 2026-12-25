/**
 * Quota failover for model requests.
 *
 * When a model request fails because the provider route or account quota is
 * exhausted (`QUOTA`, `ACCOUNT_QUOTA`, HTTP 402, or quota wording), switch the
 * session to the next available route and continue the failed turn. The next
 * route prefers the same model id on another provider, then other models on
 * the same provider, then other models on other providers. Routes already
 * exhausted in this session are skipped until one of them serves an assistant
 * message again.
 *
 * DSH fixes a step's model selection during pre-step preparation, so a
 * recovery action cannot change the current attempt's route. This plugin lets
 * the failed step close with its quota error, records the next route, and then
 * selects it and submits an empty retry message as soon as the agent is idle.
 * That keeps the switch durable (`model/selection`), produces the standard
 * model-switch notice on the next step, and shares one path across TUI, print,
 * RPC, SDK and ACP. Every route candidate is read from the live LLM catalog, so
 * a route whose credentials do not resolve is never selected.
 *
 * @module dsh-pi/model-failover
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection, RequestFinishAction } from '@deepseek-ai/dsh-agent'
import { createUserMessage, errorChain, isQuotaExceededError, type LlmFailure } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm/message'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { LoggerLike } from '../../shared/contracts/contracts.js'
import type { ModelFailoverNotice } from '../../shared/contracts/events.js'
import { getService } from '../../shared/contracts/services.js'

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    /** Empty continuation message written by dsh-pi after a quota failover. */
    'dsh-pi-model-failover': {
      readonly kind: 'retry'
      readonly rpcId: string
      readonly modelFailover: {
        readonly reason: 'quota'
        readonly from: string
        readonly to: string
      }
    }
  }
}

/** One provider/model route used by failover ranking and logs. */
export interface ModelRoute {
  readonly provider: string
  readonly model: string
}

/** Live LLM catalog slice this module reads; mirrors the DSH service contract. */
export interface LlmCatalogLike {
  listProviders(): readonly { readonly id: string }[]
  listModels(provider: string): Promise<readonly { readonly id: string }[]>
  resolveModelInfo(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<{ readonly reasoning?: { readonly efforts: readonly { readonly id: string }[] } }>
}

/** Optional subagent route authorization service, when the host mounts one. */
interface SubagentModelSelectionLike {
  allowedRoutes(): readonly ModelRoute[] | undefined
}

const QUOTA_FAILURE_CODES = new Set(['QUOTA', 'ACCOUNT_QUOTA'])

/** Whether one normalized request failure means the route's quota is exhausted. */
export function isQuotaFailure(failure: Pick<LlmFailure, 'code' | 'message' | 'status'>): boolean {
  return QUOTA_FAILURE_CODES.has(failure.code)
    || failure.code === 'HTTP_402'
    || failure.status === 402
    || isQuotaExceededError(failure.message)
}

/** Stable identity for one provider/model route. */
export function routeKey(route: ModelRoute): string {
  return JSON.stringify([route.provider, route.model])
}

/** Compare two routes by provider and model. */
export function sameRoute(left: ModelRoute | undefined, right: ModelRoute | undefined): boolean {
  return left !== undefined && right !== undefined
    && left.provider === right.provider && left.model === right.model
}

function routeLabel(route: ModelRoute): string {
  return `${route.provider}/${route.model}`
}

function candidateRank(failed: ModelRoute, candidate: ModelRoute): number {
  if (candidate.provider !== failed.provider && candidate.model === failed.model) return 0
  if (candidate.provider === failed.provider) return 1
  return 2
}

/**
 * Rank failover candidates: same model id on another provider first, then
 * other models on the same provider, then other models on other providers.
 * Input order breaks ties within a rank.
 * @param failed - route whose quota is exhausted.
 * @param available - live catalog routes across registered providers.
 * @param exhausted - route keys already exhausted in this session.
 * @returns candidate routes in selection order, excluding the failed route and exhausted routes.
 */
export function rankFailoverRoutes(
  failed: ModelRoute,
  available: readonly ModelRoute[],
  exhausted: ReadonlySet<string> = new Set(),
): ModelRoute[] {
  const seen = new Set<string>([routeKey(failed)])
  const entries: { readonly route: ModelRoute; readonly index: number; readonly rank: number }[] = []
  for (const [index, candidate] of available.entries()) {
    if (typeof candidate.provider !== 'string' || candidate.provider === ''
      || typeof candidate.model !== 'string' || candidate.model === '') continue
    const route = { provider: candidate.provider, model: candidate.model }
    const key = routeKey(route)
    if (seen.has(key) || exhausted.has(key)) continue
    seen.add(key)
    entries.push({ route, index, rank: candidateRank(failed, route) })
  }
  entries.sort((left, right) => left.rank - right.rank || left.index - right.index)
  return entries.map(entry => entry.route)
}

/** Select the next route for one exhausted route, or undefined when none remains. */
export function selectFailoverRoute(
  failed: ModelRoute,
  available: readonly ModelRoute[],
  exhausted: ReadonlySet<string> = new Set(),
): ModelRoute | undefined {
  return rankFailoverRoutes(failed, available, exhausted)[0]
}

/** Read the live model catalog across every registered provider. */
export async function collectAvailableRoutes(llm: LlmCatalogLike): Promise<ModelRoute[]> {
  let providers: readonly { readonly id: string }[]
  try {
    providers = llm.listProviders()
  } catch {
    return []
  }
  const groups = await Promise.all(providers.map(async (provider) => {
    if (typeof provider.id !== 'string' || provider.id === '') return []
    try {
      const models = await llm.listModels(provider.id)
      return models.flatMap((model) => {
        if (typeof model.id !== 'string' || model.id === '') return []
        return [{ provider: provider.id, model: model.id }]
      })
    } catch {
      return []
    }
  }))
  return groups.flat()
}

function failedSelection(agent: Agent, provider: string): ModelSelection | undefined {
  const header = agent.session.requestHeader()?.config
  const current = agent.model.current()
  const model = header?.provider === provider ? header.model : current?.model
  if (typeof model !== 'string' || model === '') return undefined
  const effort = header?.provider === provider
    ? header.reasoningEffort
    : current?.provider === provider ? current.reasoningEffort : undefined
  return {
    provider,
    model,
    ...effort === undefined ? {} : { reasoningEffort: effort },
  }
}

function allowedRoutes(agent: Agent): ModelRoute[] | undefined {
  try {
    const service = getService<SubagentModelSelectionLike>(agent.ctx, 'subagentModelSelection')
    const routes = service?.allowedRoutes()
    if (routes === undefined) return undefined
    return routes.map(route => ({ provider: route.provider, model: route.model }))
  } catch {
    return undefined
  }
}

async function nextSelection(
  llm: LlmCatalogLike,
  failed: ModelSelection,
  target: ModelRoute,
  signal: AbortSignal,
): Promise<ModelSelection> {
  const selection: ModelSelection = { provider: target.provider, model: target.model }
  const effort = failed.reasoningEffort
  if (effort === undefined) return selection
  try {
    const info = await llm.resolveModelInfo(target.provider, target.model, signal)
    const supported = info.reasoning?.efforts.some(item => item.id === effort) ?? false
    return supported ? { ...selection, reasoningEffort: effort } : selection
  } catch {
    return selection
  }
}

interface PendingFailover {
  readonly agent: Agent
  readonly from: ModelSelection
  readonly to: ModelSelection
  readonly failure: LlmFailure
  readonly turn: number
  readonly step: number
}

function createContinuation(pending: PendingFailover): UserMessage {
  return createUserMessage({
    content: [],
    source: {
      kind: 'retry',
      rpcId: randomUUID(),
      modelFailover: {
        reason: 'quota',
        from: routeLabel(pending.from),
        to: routeLabel(pending.to),
      },
    },
  })
}

function continueFailover(
  ctx: Context,
  logger: LoggerLike,
  lifetimeSignal: AbortSignal,
  pending: PendingFailover,
): void {
  if (lifetimeSignal.aborted) return
  const { agent } = pending
  const current = agent.model.current()
  if (current !== undefined && !sameRoute(current, pending.from)) {
    logger.warn?.(`dsh-pi: model changed to ${routeLabel(current)} before quota failover completed; keeping the new selection`)
    return
  }
  try {
    agent.model.select(pending.to)
  } catch (error) {
    logger.warn?.(`dsh-pi: model quota failover could not select ${routeLabel(pending.to)}: ${errorChain(error)}`)
    return
  }
  const notice: ModelFailoverNotice = {
    agent,
    from: pending.from,
    to: pending.to,
    failure: pending.failure,
    turn: pending.turn,
    step: pending.step,
  }
  try {
    ctx.emit('dsh-pi/model-failover', notice)
  } catch (error) {
    logger.warn?.(`dsh-pi: model failover notice failed: ${errorChain(error)}`)
  }
  logger.warn?.(`dsh-pi: model quota exhausted on ${routeLabel(pending.from)}; switched to ${routeLabel(pending.to)} and continuing`)
  if (agent.status !== 'idle') return
  try {
    agent.steer(createContinuation(pending))
  } catch (error) {
    logger.warn?.(`dsh-pi: model failover could not continue the turn: ${errorChain(error)}`)
  }
}

/**
 * Install the quota failover listeners on the host row.
 * @param ctx - host activation context owning listeners and the lifetime signal.
 * @param logger - host logger for soft diagnostics and switch notices.
 */
export function registerModelFailover(ctx: Context, logger: LoggerLike): void {
  const lifetime = new AbortController()
  const exhaustedBySession = new WeakMap<object, Set<string>>()
  const pendingBySession = new WeakMap<object, PendingFailover>()
  let effectInstalled = false
  const ensureLifetime = (): void => {
    if (effectInstalled) return
    effectInstalled = true
    ctx.effect(() => () => {
      lifetime.abort(new Error('dsh-pi model failover disposed'))
    }, 'dsh-pi model failover')
  }

  const exhaustedFor = (session: object): Set<string> => {
    let exhausted = exhaustedBySession.get(session)
    if (exhausted === undefined) {
      exhausted = new Set()
      exhaustedBySession.set(session, exhausted)
    }
    return exhausted
  }

  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') {
      pendingBySession.delete(session)
      return
    }
    if (event.type !== 'assistant/message') return
    const exhausted = exhaustedBySession.get(session)
    if (exhausted === undefined || exhausted.size === 0) return
    const source = event.data.message.source
    exhausted.delete(routeKey({ provider: source.provider, model: source.model }))
  })

  ctx.on('agent/disposed', ({ agent }): undefined => {
    pendingBySession.delete(agent.session)
    return undefined
  })

  ctx.on('agent/status', ({ agent, status }): undefined => {
    if (status !== 'idle') return undefined
    const pending = pendingBySession.get(agent.session)
    if (pending === undefined || pending.agent !== agent) return undefined
    pendingBySession.delete(agent.session)
    queueMicrotask(() => {
      continueFailover(ctx, logger, lifetime.signal, pending)
    })
    return undefined
  })

  ctx.on('agent/request-finish', async (payload, next): Promise<RequestFinishAction> => {
    const downstream = await next()
    if (downstream?.kind === 'retry') return downstream
    if (payload.signal.aborted || lifetime.signal.aborted) return downstream
    if (payload.retryPolicy?.mode === 'always') return downstream
    if (payload.reason.kind !== 'error' && payload.reason.kind !== 'aborted') return downstream
    const failure = payload.reason.failure
    if (!isQuotaFailure(failure)) return downstream
    const { agent } = payload
    const failed = failedSelection(agent, payload.config.provider)
    if (failed === undefined) return downstream
    ensureLifetime()
    const exhausted = exhaustedFor(agent.session)
    exhausted.add(routeKey(failed))
    const llm = getService<LlmCatalogLike>(ctx, 'llm')
    if (llm === undefined) return downstream
    try {
      const available = await collectAvailableRoutes(llm)
      if (payload.signal.aborted || lifetime.signal.aborted) return downstream
      const allowed = allowedRoutes(agent)
      const candidates = allowed === undefined
        ? available
        : available.filter(route => allowed.some(item => sameRoute(item, route)))
      const target = selectFailoverRoute(failed, candidates, exhausted)
      if (target === undefined) {
        logger.warn?.(`dsh-pi: model quota exhausted on ${routeLabel(failed)}; no alternative model is available`)
        return downstream
      }
      const to = await nextSelection(llm, failed, target, payload.signal)
      if (payload.signal.aborted || lifetime.signal.aborted) return downstream
      pendingBySession.set(agent.session, {
        agent,
        from: failed,
        to,
        failure,
        turn: payload.turn,
        step: payload.step,
      })
    } catch (error) {
      logger.warn?.(`dsh-pi: model failover lookup failed: ${errorChain(error)}`)
    }
    return downstream
  })
}
