/**
 * Same-model model failover: failure classification, candidate ranking,
 * live-catalog filtering, and the session-level switch continuation.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent, ModelSelection, RequestFinishAction } from '@deepseek-ai/dsh-agent'
import type { LlmFailure } from '@deepseek-ai/dsh-llm'
import type { ModelFailoverNotice } from '../src/shared/contracts/events.ts'
import { apply } from '../src/app/index.ts'
import {
  collectAvailableRoutes,
  failoverReason,
  isQuotaFailure,
  rankFailoverRoutes,
  registerModelFailover,
  routeKey,
  selectFailoverRoute,
  type LlmCatalogLike,
  type ModelRoute,
} from '../src/providers/models/model-failover.ts'
import { createFakeContext, type FakeContext } from './helpers.ts'

async function flush(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function runWaterfall(
  fake: FakeContext,
  payload: unknown,
  downstream: () => Promise<RequestFinishAction> = async () => undefined,
): Promise<RequestFinishAction> {
  const listeners = [...(fake.listeners.get('agent/request-finish') ?? [])]
  let index = 0
  const next = async (): Promise<RequestFinishAction> => {
    const listener = listeners[index++]
    if (listener === undefined) return downstream()
    return listener(payload, next) as Promise<RequestFinishAction>
  }
  return next()
}

function makeLlm(
  providers: readonly string[],
  models: Record<string, readonly string[]>,
  efforts: Record<string, readonly string[]> = {},
): LlmCatalogLike {
  return {
    listProviders: () => providers.map(id => ({ id })),
    listModels: async (provider) => (models[provider] ?? []).map(id => ({ id })),
    resolveModelInfo: async (provider, model) => {
      const available = efforts[`${provider}/${model}`]
      return available === undefined ? {} : { reasoning: { efforts: available.map(id => ({ id })) } }
    },
  }
}

interface AgentFixture {
  readonly agent: Agent
  readonly selections: ModelSelection[]
  readonly steered: unknown[]
  setStatus(status: 'idle' | 'running'): void
  setCurrent(selection: ModelSelection): void
}

function makeAgent(fake: FakeContext, initial: ModelSelection, options: {
  readonly services?: Record<string, unknown>
  readonly resolve?: (payload: unknown) => void
} = {}): AgentFixture {
  let current: ModelSelection | undefined = initial
  let status: 'idle' | 'running' = 'running'
  const selections: ModelSelection[] = []
  const steered: unknown[] = []
  const session = {
    id: 'session-1',
    requestHeader: () => current === undefined ? undefined : { config: current },
  }
  const agent = {
    session,
    model: {
      current: () => current,
      select: (selection: ModelSelection) => {
        current = { ...selection }
        selections.push({ ...selection })
      },
    },
    get status(): 'idle' | 'running' { return status },
    steer: (message: unknown) => {
      steered.push(message)
    },
    ctx: {
      get: (name: string) => name === 'subagentModelSelection' ? options.services?.[name] : undefined,
    },
  } as unknown as Agent
  options.resolve?.(agent)
  return {
    agent,
    selections,
    steered,
    setStatus(next) {
      status = next
      fake.emit('agent/status', { agent, status: next })
    },
    setCurrent(selection) {
      current = selection
    },
  }
}

function quotaFailure(code = 'QUOTA'): LlmFailure {
  return { code, message: 'insufficient quota' }
}

function errorPayload(agent: Agent, provider = 'p1', failure = quotaFailure()): unknown {
  return {
    agent,
    turn: 1,
    step: 1,
    config: { provider },
    reason: { kind: 'error', failure },
    retryPolicy: undefined,
    signal: new AbortController().signal,
  }
}

test('isQuotaFailure recognizes terminal quota codes, HTTP 402 and quota wording only', () => {
  assert.equal(isQuotaFailure(quotaFailure('QUOTA')), true)
  assert.equal(isQuotaFailure(quotaFailure('ACCOUNT_QUOTA')), true)
  assert.equal(isQuotaFailure({ code: 'HTTP_402', message: 'payment required' }), true)
  assert.equal(isQuotaFailure({ code: 'RATE_LIMIT', message: 'You have insufficient quota' }), true)
  assert.equal(isQuotaFailure({ code: 'RATE_LIMIT', message: 'too many requests', status: 429 }), false)
  assert.equal(isQuotaFailure({ code: 'AUTH', message: 'invalid key', status: 401 }), false)
})

test('failoverReason classifies quota and rejected API keys only', () => {
  assert.equal(failoverReason(quotaFailure()), 'quota')
  assert.equal(failoverReason({ code: 'AUTH', message: 'invalid key', status: 401 }), 'auth')
  assert.equal(failoverReason({ code: 'INVALID_CREDENTIAL', message: 'bad key' }), 'auth')
  assert.equal(failoverReason({ code: 'RATE_LIMIT', message: 'busy', status: 429 }), undefined)
})

test('rankFailoverRoutes returns only the same model on other providers in catalog order', () => {
  const failed: ModelRoute = { provider: 'p1', model: 'm1' }
  const available: ModelRoute[] = [
    { provider: 'p1', model: 'm1' },
    { provider: 'p1', model: 'm2' },
    { provider: 'p2', model: 'm2' },
    { provider: 'p2', model: 'm1' },
    { provider: 'p3', model: 'm1' },
    { provider: 'p2', model: 'm1' },
  ]
  assert.deepEqual(rankFailoverRoutes(failed, available).map(route => `${route.provider}/${route.model}`), [
    'p2/m1', 'p3/m1',
  ])
  assert.deepEqual(
    rankFailoverRoutes(failed, available, new Set([routeKey({ provider: 'p2', model: 'm1' })])).map(route => `${route.provider}/${route.model}`),
    ['p3/m1'],
  )
  assert.deepEqual(selectFailoverRoute(failed, available), { provider: 'p2', model: 'm1' })
  assert.equal(selectFailoverRoute(
    failed,
    [{ provider: 'p1', model: 'm2' }, { provider: 'p2', model: 'm2' }],
  ), undefined)
  assert.equal(selectFailoverRoute(
    failed,
    available,
    new Set(available.map(routeKey)),
  ), undefined)
})

test('collectAvailableRoutes reads each registered provider and skips catalog failures or invalid rows', async () => {
  const llm: LlmCatalogLike = {
    listProviders: () => [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }, { id: '' }],
    listModels: async (provider) => {
      if (provider === 'p2') throw new Error('catalog unavailable')
      if (provider === 'p3') return [{ id: 'ok' }, { id: '' }]
      return [{ id: 'm1' }, { id: 'm2' }]
    },
    resolveModelInfo: async () => ({}),
  }
  assert.deepEqual(await collectAvailableRoutes(llm), [
    { provider: 'p1', model: 'm1' },
    { provider: 'p1', model: 'm2' },
    { provider: 'p3', model: 'ok' },
  ])
})

test('registerModelFailover switches to the preferred route on idle and continues with an empty retry message', async () => {
  const fake = createFakeContext({
    llm: makeLlm(['p1', 'p2'], { p1: ['m1', 'm2'], p2: ['m1', 'm2'] }),
  })
  const notices: ModelFailoverNotice[] = []
  fake.ctx.on('dsh-pi/model-failover', (notice) => { notices.push(notice) })
  registerModelFailover(fake.ctx, fake.ctx.logger)
  const fixture = makeAgent(fake, { provider: 'p1', model: 'm1' })
  const result = await runWaterfall(fake, errorPayload(fixture.agent))
  assert.equal(result, undefined)
  assert.deepEqual(fixture.selections, [])
  assert.deepEqual(fixture.steered, [])

  fixture.setStatus('idle')
  await flush()

  assert.deepEqual(fixture.selections, [{ provider: 'p2', model: 'm1' }])
  assert.equal(fixture.steered.length, 1)
  assert.ok(fixture.steered[0])
  const message = fixture.steered[0] as { content: readonly unknown[]; source: Record<string, unknown> }
  assert.deepEqual(message.content, [])
  assert.equal(message.source['kind'], 'retry')
  assert.equal(typeof message.source['rpcId'], 'string')
  assert.deepEqual(message.source['modelFailover'], {
    reason: 'quota', from: 'p1/m1', to: 'p2/m1',
  })
  assert.equal(notices.length, 1)
  assert.equal(notices[0]?.from.provider, 'p1')
  assert.equal(notices[0]?.to.provider, 'p2')
  assert.equal(notices[0]?.to.model, 'm1')
  assert.equal(notices[0]?.failure.code, 'QUOTA')
  assert.equal(notices[0]?.reason, 'quota')
})

test('failover preserves a supported reasoning effort and drops an unsupported one', async () => {
  const fake = createFakeContext({
    llm: makeLlm(
      ['p1', 'p2', 'p3'],
      { p1: ['m1'], p2: ['m1'], p3: ['m2'] },
      { 'p1/m1': ['high'], 'p2/m1': ['high'], 'p3/m2': ['low'] },
    ),
  })
  registerModelFailover(fake.ctx, fake.ctx.logger)
  const supported = makeAgent(fake, { provider: 'p1', model: 'm1', reasoningEffort: 'high' as never })
  await runWaterfall(fake, errorPayload(supported.agent))
  supported.setStatus('idle')
  await flush()
  assert.deepEqual(supported.selections, [{ provider: 'p2', model: 'm1', reasoningEffort: 'high' }])

  const fake2 = createFakeContext({
    llm: makeLlm(['p1', 'p2'], { p1: ['m1'], p2: ['m1'] }, { 'p2/m1': ['low'] }),
  })
  registerModelFailover(fake2.ctx, fake2.ctx.logger)
  const dropped = makeAgent(fake2, { provider: 'p1', model: 'm1', reasoningEffort: 'high' as never })
  await runWaterfall(fake2, errorPayload(dropped.agent))
  dropped.setStatus('idle')
  await flush()
  assert.deepEqual(dropped.selections, [{ provider: 'p2', model: 'm1' }])
})

test('failover switches on rejected provider keys, keeps the model, and skips exhausted providers', async () => {
  const fake = createFakeContext({
    llm: makeLlm(['p1', 'p2', 'p3'], { p1: ['m1', 'm2'], p2: ['m1', 'm2'], p3: ['m1', 'm2'] }),
  })
  registerModelFailover(fake.ctx, fake.ctx.logger)
  const notices: ModelFailoverNotice[] = []
  fake.ctx.on('dsh-pi/model-failover', (notice) => { notices.push(notice) })
  const fixture = makeAgent(fake, { provider: 'p1', model: 'm1' })

  await runWaterfall(fake, errorPayload(fixture.agent, 'p1', { code: 'AUTH', message: 'all keys rejected', status: 401 }))
  fixture.setStatus('idle')
  await flush()
  assert.deepEqual(fixture.selections.at(-1), { provider: 'p2', model: 'm1' })
  assert.equal(notices.at(-1)?.reason, 'auth')

  fixture.setStatus('running')
  await runWaterfall(fake, errorPayload(fixture.agent, 'p2', { code: 'AUTH', message: 'all keys rejected', status: 401 }))
  fixture.setStatus('idle')
  await flush()
  assert.deepEqual(fixture.selections.at(-1), { provider: 'p3', model: 'm1' })

  fixture.setStatus('running')
  await runWaterfall(fake, errorPayload(fixture.agent, 'p3', { code: 'AUTH', message: 'all keys rejected', status: 401 }))
  fixture.setStatus('idle')
  await flush()
  assert.equal(fixture.selections.length, 2, 'all providers exhausted for m1, so no other model is selected')
  assert.ok(fake.warnings.some(args => String(args[0]).includes('no other provider offers model m1')))

  // A successful assistant message on p2/m1 clears that route's exhaustion.
  fake.emit('session/event', fixture.agent.session, {
    type: 'assistant/message',
    data: { message: { source: { kind: 'model', provider: 'p2', model: 'm1' } } },
  })
  fixture.setStatus('running')
  await runWaterfall(fake, errorPayload(fixture.agent, 'p3', { code: 'AUTH', message: 'all keys rejected', status: 401 }))
  fixture.setStatus('idle')
  await flush()
  assert.deepEqual(fixture.selections.at(-1), { provider: 'p2', model: 'm1' }, 'recovered p2/m1 becomes selectable again')
})

test('failover respects a mounted subagent route allowlist', async () => {
  const fake = createFakeContext({
    llm: makeLlm(['p1', 'p2', 'p3'], { p1: ['m1'], p2: ['m1', 'm2'], p3: ['m1'] }),
  })
  registerModelFailover(fake.ctx, fake.ctx.logger)
  const fixture = makeAgent(fake, { provider: 'p1', model: 'm1' }, {
    services: { subagentModelSelection: { allowedRoutes: () => [{ provider: 'p2', model: 'm1' }, { provider: 'p2', model: 'm2' }] } },
  })
  await runWaterfall(fake, errorPayload(fixture.agent, 'p1'))
  fixture.setStatus('idle')
  await flush()
  assert.deepEqual(fixture.selections, [{ provider: 'p2', model: 'm1' }])
})

test('failover yields to downstream retry, ignores non-failover/aborted failures, and reports no same-model provider', async () => {
  const fake = createFakeContext({
    llm: makeLlm(['p1', 'p2'], { p1: ['m1'], p2: ['m2'] }),
  })
  registerModelFailover(fake.ctx, fake.ctx.logger)
  const fixture = makeAgent(fake, { provider: 'p1', model: 'm1' })

  const retried = await runWaterfall(fake, errorPayload(fixture.agent), async () => ({ kind: 'retry' }))
  assert.deepEqual(retried, { kind: 'retry' })
  assert.deepEqual(fixture.selections, [])

  const rateLimited = await runWaterfall(fake, errorPayload(fixture.agent, 'p1', { code: 'RATE_LIMIT', message: 'busy' }))
  assert.equal(rateLimited, undefined)

  const aborted = new AbortController()
  aborted.abort()
  const abortedResult = await runWaterfall(fake, {
    ...(errorPayload(fixture.agent) as Record<string, unknown>),
    signal: aborted.signal,
  })
  assert.equal(abortedResult, undefined)

  const alwaysMode = await runWaterfall(fake, {
    ...(errorPayload(fixture.agent) as Record<string, unknown>),
    retryPolicy: { mode: 'always', initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 },
  })
  assert.equal(alwaysMode, undefined, 'provider always-retry policy keeps ownership of its route')

  const noAlternative = await runWaterfall(fake, errorPayload(fixture.agent, 'p1'))
  assert.equal(noAlternative, undefined)
  fixture.setStatus('idle')
  await flush()
  assert.deepEqual(fixture.selections, [], 'another model on the same or another provider is never selected')
  assert.ok(fake.warnings.some(args => String(args[0]).includes('no other provider offers model m1')))
})

test('the model-failover built-in plugin registers its listener only when enabled', () => {
  const enabled = createFakeContext()
  apply(enabled.ctx, { providerExtensions: false, modelFailover: true })
  assert.ok((enabled.listeners.get('agent/request-finish')?.size ?? 0) > 0)

  const disabled = createFakeContext()
  apply(disabled.ctx, { providerExtensions: false, modelFailover: false })
  assert.equal(disabled.listeners.get('agent/request-finish')?.size ?? 0, 0)
})
