import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { reloadPlugins } from '../src/terminal/chat/marketplace/reload-plugins.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'

function host(services: Record<string, unknown>, running = false): Context {
  return {
    agents: { list: () => [{ status: running ? 'running' : 'idle' }] },
    get: (name: string) => services[name],
    bail: () => ({ commands: 3, bundled: 4 }),
  } as unknown as Context
}

test('plugin reload uses the new profile services, skips disabled and removed servers, and reports partial failure', async () => {
  setLocale('en')
  const restarted: string[] = []
  const services: Record<string, unknown> = {
    profileContext: {},
    hmr: {
      runExclusive: (job: () => Promise<unknown>) => job(),
      async reconcileProfile() {
        services.agentPresets = { list: async () => [{ id: 'reviewer' }] }
        services.mcpManager = {
          list: () => [
            { name: 'disabled', configured: true, status: { state: 'disabled' } },
            { name: 'removed', configured: false, status: { state: 'failed' } },
            { name: 'broken', configured: true, status: { state: 'failed', lastError: 'connection refused' } },
            { name: 'enabled', configured: true, status: { state: 'connected' } },
          ],
          async restart(name: string) { restarted.push(name) },
        }
        return { warnings: [], pending: [{}] }
      },
    },
  }
  const result = await reloadPlugins(host(services), '/project', new AbortController().signal)
  assert.equal(result.kind, 'error')
  assert.deepEqual(restarted, ['broken', 'enabled'])
  assert.match(result.text ?? '', /MCP broken · connection refused/u)
  assert.match(result.text ?? '', /MCP servers restarted: 1/u)
  assert.match(result.text ?? '', /Agent presets: 1/u)
  assert.match(result.text ?? '', /Restart needed/u)
})

test('an active agent prevents a plugin reload from replacing services', async () => {
  setLocale('en')
  const ctx = host({ loader: { entries: () => assert.fail('must not reload under a running agent') } }, true)
  const result = await reloadPlugins(ctx, '/project', new AbortController().signal)
  assert.equal(result.kind, 'error')
  assert.match(result.text ?? '', /all agents/u)
})
