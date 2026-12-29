/**
 * Same-model provider failover for model requests.
 *
 * When a model request fails because all configured API keys of the provider
 * were rejected (`AUTH` / `INVALID_CREDENTIAL`, HTTP 401/403) or because the
 * provider route or account quota is exhausted (`QUOTA`, `ACCOUNT_QUOTA`,
 * HTTP 402, or quota wording), switch the session to the next provider that
 * offers the same model and continue the failed turn. API-key rotation happens
 * first inside the request, so a key failure reaches this plugin only after
 * every configured key of that provider was tried. Other models are never
 * selected. Providers already exhausted for that model in this session are
 * skipped until that route serves an assistant message again.
 *
 * DSH fixes a step's model selection during pre-step preparation, so a
 * recovery action cannot change the current attempt's route. This plugin lets
 * the failed step close with its error, records the next route, and then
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
import type {} from '@deepseek-ai/dsh-llm/types'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { LoggerLike } from '../../shared/contracts/contracts.js'
import type { ModelFailoverNotice } from '../../shared/contracts/events.js'
import { getService } from '../../shared/contracts/services.js'
import { sameRoute } from '../../shared/providers/provider-profiles.js'
import { isProviderKeyAuthFailure } from '../keys/provider-key-rotation.js'

/** Why a provider route could not serve the requested model. */
export type FailoverReason = 'quota' | 'auth'

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    /** Empty continuation message written by dsh-pi after a model failover. */
    'dsh-pi-model-failover': {
      readonly kind: 'retry'
      readonly rpcId: string
      readonly modelFailover: {
        readonly reason: FailoverReason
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

/** Why this failure should fail over to another provider for the same model. */
export function failoverReason(
  failure: Pick<LlmFailure, 'code' | 'message' | 'status'>,
): FailoverReason | undefined {
  if (isQuotaFailure(failure)) return 'quota'
  if (isProviderKeyAuthFailure(failure)) return 'auth'
  return undefined
}

/** Stable identity for one provider/model route. */
export function routeKey(route: ModelRoute): string {
  return JSON.stringify([route.provider, route.model])
}

function routeLabel(route: ModelRoute): string {
  return `${route.provider}/${route.model}`
}

/** Rank failover candidates: only the same model id on another provider, in catalog order; failed is the route that could not serve the model; available are live catalog routes across registered providers; exhausted are route keys already exhausted in this session; returns candidate routes in selection order, excluding the failed route, other models, and exhausted routes. */
export function rankFailoverRoutes(
  failed: ModelRoute,
  available: readonly ModelRoute[],
  exhausted: ReadonlySet<string> | readonly string[] = new Set(),
): ModelRoute[] {
  const wasExhausted = (key: string): boolean =>
    exhausted instanceof Set ? exhausted.has(key) : Array.isArray(exhausted) ? exhausted.includes(key) : false
  const seen = new Set<string>([routeKey(failed)])
  const routes: ModelRoute[] = []
  for (const candidate of available) {
    if (typeof candidate.provider !== 'string' || candidate.provider === ''
      || typeof candidate.model !== 'string' || candidate.model === '') continue
    if (candidate.model !== failed.model || candidate.provider === failed.provider) continue
    const route = { provider: candidate.provider, model: candidate.model }
    const key = routeKey(route)
    if (seen.has(key) || wasExhausted(key)) continue
    seen.add(key)
    routes.push(route)
  }
  return routes
}

/** Select the next route for one exhausted route, or undefined when none remains. */
export function selectFailoverRoute(
  failed: ModelRoute,
  available: readonly ModelRoute[],
  exhausted: ReadonlySet<string> | readonly string[] = new Set(),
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
  readonly reason: FailoverReason
  readonly turn: number
  readonly step: number
}

const FAILOVER_CAUSE: Readonly<Record<FailoverReason, string>> = {
  quota: 'model quota exhausted',
  auth: 'provider API keys failed',
}

function createContinuation(pending: PendingFailover): UserMessage {
  return createUserMessage({
    content: [],
    source: {
      kind: 'retry',
      rpcId: randomUUID(),
      modelFailover: {
        reason: pending.reason,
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
    reason: pending.reason,
    turn: pending.turn,
    step: pending.step,
  }
  try {
    ctx.emit('dsh-pi/model-failover', notice)
  } catch (error) {
    logger.warn?.(`dsh-pi: model failover notice failed: ${errorChain(error)}`)
  }
  logger.warn?.(`dsh-pi: ${FAILOVER_CAUSE[pending.reason]} on ${routeLabel(pending.from)}; switched to ${routeLabel(pending.to)} and continuing`)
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
    const reason = failoverReason(failure)
    if (reason === undefined) return downstream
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
        logger.warn?.(`dsh-pi: ${FAILOVER_CAUSE[reason]} on ${routeLabel(failed)}; no other provider offers model ${failed.model}`)
        return downstream
      }
      const to = await nextSelection(llm, failed, target, payload.signal)
      if (payload.signal.aborted || lifetime.signal.aborted) return downstream
      pendingBySession.set(agent.session, {
        agent,
        from: failed,
        to,
        failure,
        reason,
        turn: payload.turn,
        step: payload.step,
      })
    } catch (error) {
      logger.warn?.(`dsh-pi: model failover lookup failed: ${errorChain(error)}`)
    }
    return downstream
  })
}
