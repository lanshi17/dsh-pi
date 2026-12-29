import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { installModelSelection, type Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { LlmAdapter, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { PersistedSessionDataService } from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { registerModelFailover } from '../src/providers/models/model-failover.ts'
import { registerProviderKeyRotation } from '../src/providers/keys/provider-key-rotation.ts'
import { currentProviderKeyAttempt } from '../src/providers/keys/provider-keys.ts'
import type { ModelFailoverNotice } from '../src/shared/contracts/events.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'

class KeyedAuthAdapter extends LlmAdapter {
  readonly requests: string[] = []
  private readonly keys: Readonly<Record<string, string>> = {
    p1: 'bad-key',
    p2: 'good-key',
  }

  constructor(private readonly reject: (provider: string, key: string) => boolean = provider => provider === 'p1') {
    super()
  }

  override async listModels(provider: string) {
    if (provider === 'p1' || provider === 'p2') {
      return [{ provider, id: 'm1', name: 'M1' }, { provider, id: 'm2', name: 'M2' }]
    }
    return []
  }

  override async resolveModel(provider: string, model: string) {
    return { provider, id: model, name: model }
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const attempt = currentProviderKeyAttempt()
    const key = attempt?.key ?? this.keys[options.provider] ?? 'none'
    this.requests.push(`${options.provider}/${options.model}/${key}`)
    if (this.reject(options.provider, key)) {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'invalid key', status: 401 } } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'recovered' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'recovered' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

class ScriptedAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  override async listModels(provider: string) {
    if (provider === 'p1') return [{ provider, id: 'm1', name: 'M1' }, { provider, id: 'm2', name: 'M2' }]
    if (provider === 'p2') return [{ provider, id: 'm1', name: 'M1' }]
    return []
  }
  override async resolveModel(provider: string, model: string) {
    return { provider, id: model, name: model }
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    if (options.provider === 'p1') {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'QUOTA', message: 'insufficient quota' } } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'recovered' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'recovered' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

test('real agent loop continues the turn after quota failover switches to the same model on another provider', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolsService)
  ctx.effect(() => ctx.tools.setRoot(new NativeToolRegistry()), 'test root')
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  const adapter = new ScriptedAdapter()
  ctx.llm.registerAdapter(['p1', 'p2'], adapter)
  registerModelFailover(ctx, ctx.logger)
  const notices: ModelFailoverNotice[] = []
  ctx.on('dsh-pi/model-failover', notice => { notices.push(notice) })
  const handle = await ctx.agents.create({
    sessionId: brandString<SessionId>('failover-int'),
    agentOptions: { provider: 'p1', model: 'm1' },
    setup: agentCtx => { installModelSelection(agentCtx) },
  })
  const agent: Agent = handle.agent
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  assert.equal(adapter.requests.length, 2)
  assert.equal(adapter.requests[0]?.provider, 'p1')
  assert.equal(adapter.requests[1]?.provider, 'p2')
  assert.equal(adapter.requests[1]?.model, 'm1')
  assert.ok(notices.length === 1)
  const events = agent.session.snapshotEvents()
  assert.deepEqual(events.filter(e => e.type === 'turn/end').map(e => e.data.reason.kind), ['error', 'completed'])
  const retries = events.filter(e => e.type === 'user/message' && e.data.source.kind === 'retry')
  assert.equal(retries.length, 1)
  assert.equal(events.filter(e => e.type === 'user/message' && e.data.source.kind === 'user').length, 1)
  assert.deepEqual(agent.model.current(), { provider: 'p2', model: 'm1' })
  assert.match(JSON.stringify(adapter.requests[1]?.messages), /model changed/u)
  assert.match(JSON.stringify(adapter.requests[1]?.messages), /recovered|hi/u)
  await handle.dispose()
})

test('real agent loop rotates every provider key for the same model, then switches to the next provider with that model', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolsService)
  ctx.effect(() => ctx.tools.setRoot(new NativeToolRegistry()), 'test root')
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.provide('settings' as never, {
    describe: () => [{
      ns: 'llm-pi-ai',
      value: {
        providers: {
          p1: { api: 'openai-completions', baseURL: 'https://p1.test/v1', apiKeyEnv: 'P1_KEY' },
          p2: { api: 'openai-completions', baseURL: 'https://p2.test/v1', apiKeyEnv: 'P2_KEY' },
        },
      },
    }],
  } as never)
  const values = new Map([
    ['P1_KEY', 'bad-one'],
    ['P1_KEY_2', 'bad-two'],
    ['P2_KEY', 'good-key'],
  ])
  ctx.provide('credentials' as never, {
    async resolve(ref: string) {
      const value = values.get(ref)
      return value === undefined ? undefined : { value, source: 'file' }
    },
    async describe(ref: string) {
      return { configured: values.has(ref), ...values.has(ref) ? { source: 'file' } : {} }
    },
  } as never)
  const adapter = new KeyedAuthAdapter()
  ctx.llm.registerAdapter(['p1', 'p2'], adapter)
  registerProviderKeyRotation(ctx, ctx.logger)
  registerModelFailover(ctx, ctx.logger)
  const notices: ModelFailoverNotice[] = []
  ctx.on('dsh-pi/model-failover', notice => { notices.push(notice) })
  const handle = await ctx.agents.create({
    sessionId: brandString<SessionId>('key-failover-int'),
    agentOptions: { provider: 'p1', model: 'm1' },
    setup: agentCtx => { installModelSelection(agentCtx) },
  })
  const agent: Agent = handle.agent
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  assert.deepEqual(adapter.requests, [
    'p1/m1/bad-one',
    'p1/m1/bad-two',
    'p2/m1/good-key',
  ])
  assert.deepEqual(agent.model.current(), { provider: 'p2', model: 'm1' })
  assert.equal(notices.length, 1)
  assert.equal(notices[0]?.reason, 'auth')
  const events = agent.session.snapshotEvents()
  const retries = events.filter(e => e.type === 'user/message' && e.data.source.kind === 'retry')
  assert.equal(retries.length, 1)
  assert.match(JSON.stringify(retries[0]?.data), /"reason":"auth"/u)
  assert.equal(events.filter(e => e.type === 'turn/end').map(e => e.data.reason.kind).at(-1), 'completed')
  await handle.dispose()
})

test('real agent loop keeps the original auth error when every provider offering the same model is exhausted', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolsService)
  ctx.effect(() => ctx.tools.setRoot(new NativeToolRegistry()), 'test root')
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.provide('settings' as never, {
    describe: () => [{
      ns: 'llm-pi-ai',
      value: {
        providers: {
          p1: { api: 'openai-completions', baseURL: 'https://p1.test/v1', apiKeyEnv: 'P1_KEY' },
          p2: { api: 'openai-completions', baseURL: 'https://p2.test/v1', apiKeyEnv: 'P2_KEY' },
        },
      },
    }],
  } as never)
  const values = new Map([
    ['P1_KEY', 'bad-one'],
    ['P1_KEY_2', 'bad-two'],
    ['P2_KEY', 'good-key'],
  ])
  ctx.provide('credentials' as never, {
    async resolve(ref: string) {
      const value = values.get(ref)
      return value === undefined ? undefined : { value, source: 'file' }
    },
    async describe(ref: string) {
      return { configured: values.has(ref), ...values.has(ref) ? { source: 'file' } : {} }
    },
  } as never)
  const adapter = new KeyedAuthAdapter(() => true)
  ctx.llm.registerAdapter(['p1', 'p2'], adapter)
  registerProviderKeyRotation(ctx, ctx.logger)
  registerModelFailover(ctx, ctx.logger)
  const notices: ModelFailoverNotice[] = []
  ctx.on('dsh-pi/model-failover', notice => { notices.push(notice) })
  const handle = await ctx.agents.create({
    sessionId: brandString<SessionId>('key-failover-exhausted'),
    agentOptions: { provider: 'p1', model: 'm1' },
    setup: agentCtx => { installModelSelection(agentCtx) },
  })
  const agent: Agent = handle.agent
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  assert.deepEqual(adapter.requests, [
    'p1/m1/bad-one',
    'p1/m1/bad-two',
    'p2/m1/good-key',
  ])
  assert.deepEqual(agent.model.current(), { provider: 'p2', model: 'm1' }, 'the model stays m1 and no other model is selected')
  assert.equal(notices.length, 1, 'only the switch from p1 to p2 was emitted')
  assert.deepEqual(notices[0]?.to, { provider: 'p2', model: 'm1' })
  const events = agent.session.snapshotEvents()
  const lastEnd = events.filter(e => e.type === 'turn/end').at(-1)
  assert.equal(lastEnd?.data.reason.kind, 'error')
  assert.equal(lastEnd?.data.reason.kind === 'error' ? lastEnd.data.reason.error.code : undefined, 'AUTH')
  assert.equal(lastEnd?.data.reason.kind === 'error' ? lastEnd.data.reason.error.message : undefined, 'invalid key')
  assert.equal(events.filter(e => e.type === 'user/message' && e.data.source.kind === 'retry').length, 1)
  await handle.dispose()
})
