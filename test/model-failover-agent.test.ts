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
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'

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
  const notices: unknown[] = []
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
