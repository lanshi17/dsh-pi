import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { LlmCallConfig, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { createModelOptions } from '../src/terminal/chat/providers/model-options.ts'
import { createFakeContext } from './helpers.ts'

const original = { provider: 'local', model: 'fast', reasoningEffort: 'high' as ReasoningEffortId }
const alternate = { provider: 'other', model: 'lab/slow' }

function setup(t: TestContext, path?: string) {
  const host = createFakeContext()
  const providers = new Map([['local', ['fast', 'shared']], ['other', ['lab/slow', 'shared']]])
  const efforts = [{ id: 'high', name: 'High' }]
  const llm = {
    listProviders: () => Array.from(providers.keys(), id => ({ id })),
    listModels: async (provider: string) => providers.get(provider)?.map(id => ({ id, name: id })) ?? [],
    resolveModelInfo: async () => ({ reasoning: { efforts } }),
  }
  if (!path) {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-options-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    path = dir
  }
  let selected: ModelSelection = original
  const persisted: ModelSelection[] = []
  const notices: string[] = []
  const agent = { session: {}, model: { current: () => selected } } as unknown as Agent
  const options = createModelOptions({
    ctx: Object.assign(host.ctx, { llm }), agent,
    select(selection, persist) {
      selected = selection
      if (persist) persisted.push(selection)
    },
    isDisposed: () => false,
    appendNotice: message => notices.push(message),
  }, path)
  t.after(() => options.detach())
  const event = (type: string, data: unknown): void => host.emit('session/event', agent.session, { type, data })
  const claim = (turn: number): void => host.emit('agent/inbox/claimed', { agent, turn })
  return {
    ...options, path, persisted, providers, efforts, notices, claim, event,
    current: () => selected,
    manual: (selection: ModelSelection) => { selected = selection },
    start(turn: number) {
      event('turn/start', { turn })
      claim(turn)
    },
    async request(config: LlmCallConfig, commit = true, subject: unknown = agent): Promise<LlmCallConfig> {
      const listener = host.listeners.get('agent/request')?.values().next().value
      assert.ok(listener)
      const proposed = await listener({ agent: subject }, async () => Object.freeze(config)) as LlmCallConfig
      if (commit && subject === agent) event('request/header', { header: { config: proposed } })
      return proposed
    },
  }
}

test('/sampling clears sticky request headers without losing host controls or leaking across agents', async t => {
  const h = setup(t)
  const baseline = { ...original, maxTokens: 4096 }
  await h.run('sampling', 'temperature=0 max_tokens=128')
  await h.run('sampling', 'stop ["--end--", "two words"]')
  assert.deepEqual(await h.request(baseline, false, {}), baseline)
  const first = await h.request(baseline)
  assert.deepEqual(first, { ...original, maxTokens: 128, temperature: 0, stop: ['--end--', 'two words'] })
  await h.run('sampling', 'clear maxTokens')
  const next = await h.request(structuredClone(first))
  assert.deepEqual(next, { ...baseline, temperature: 0, stop: ['--end--', 'two words'] })
  await h.run('sampling', 'clear')
  // Failed preparation does not stamp a new header. A retry must still remove the overrides.
  assert.deepEqual(await h.request(structuredClone(next), false), baseline)
  assert.deepEqual(await h.request(structuredClone(next)), baseline)
  assert.deepEqual(await h.request(alternate), alternate)
})

test('/sampling rejects invalid and unsupported fields atomically and respects changed middleware values', async t => {
  const h = setup(t)
  await h.run('sampling', 'temperature .3')
  for (const raw of ['temperature -1', 'temperature 2.01', 'temperature NaN', 'maxTokens 1.5', 'maxTokens 0',
    'stop []', 'stop [1]', 'temperature=1 topP=.4', 'clear bogus']) {
    assert.equal((await h.run('sampling', raw)).kind, 'error', raw)
  }
  assert.match((await h.run('sampling', '')).text ?? '', /temperature=0\.3/u)
  assert.deepEqual(await h.request(original), { ...original, temperature: 0.3 })
  await h.run('sampling', 'clear temperature')
  const changed = { ...original, temperature: 0.8 }
  assert.deepEqual(await h.request(changed), changed)
})

test('/modelpreset persists a named route, effort and overrides, replaces current controls, and deletes by name', async t => {
  const first = setup(t)
  await first.run('sampling', 'temperature 0.2')
  await first.run('modelpreset', 'save 精细')
  const h = setup(t, first.path)
  h.manual(alternate)
  await h.run('sampling', 'stop end')
  const prior = await h.request(alternate)
  assert.match((await h.run('modelpreset', 'list')).text ?? '', /精细: local\/fast · effort high · temperature=0\.2/u)
  assert.equal((await h.run('modelpreset', 'load 精细')).kind, 'success')
  assert.deepEqual(h.current(), original)
  assert.deepEqual(h.persisted, [original])
  assert.deepEqual(await h.request({ ...prior, ...h.current() }), { ...original, temperature: 0.2 })
  await h.run('modelpreset', 'delete 精细')
  assert.equal((await first.run('modelpreset', '精细')).kind, 'error')
  assert.deepEqual(h.current(), original)
})

test('stale preset model, provider or effort never replace current settings, and corrupt files survive saves', async t => {
  const h = setup(t)
  await h.run('modelpreset', 'save older')
  h.manual(alternate)
  await h.run('sampling', 'maxTokens 256')
  h.efforts.length = 0
  assert.equal((await h.run('modelpreset', 'older')).kind, 'error')
  h.providers.set('local', ['shared'])
  assert.equal((await h.run('modelpreset', 'load older')).kind, 'error')
  h.providers.delete('local')
  assert.equal((await h.run('modelpreset', 'load older')).kind, 'error')
  assert.deepEqual(h.persisted, [])
  assert.deepEqual(await h.request(h.current()), { ...alternate, maxTokens: 256 })
  const broken = '{"older":'
  const file = join(h.path, 'dsh-pi.sqlite')
  writeFileSync(file, broken)
  await assert.rejects(h.run('modelpreset', 'save another'), /not a database/u)
  assert.equal(readFileSync(file, 'utf8'), broken)
})

test('/prewalk hands only the next turn to a validated model, then restores the original effort before queued work', async t => {
  const h = setup(t)
  h.start(1)
  await h.run('prewalk', 'other/lab/slow')
  for (const raw of ['shared', 'unknown/lab/slow', 'other/nope']) {
    assert.equal((await h.run('prewalk', raw)).kind, 'error')
  }
  h.claim(1) // steering
  assert.deepEqual(h.current(), original)
  h.event('turn/end', { turn: 1 })
  h.start(2)
  assert.deepEqual(h.current(), alternate)
  h.claim(2)
  assert.deepEqual(h.current(), alternate)
  h.event('turn/end', { turn: 2, reason: { kind: 'error' } })
  await Promise.resolve()
  h.start(3)
  assert.deepEqual(h.current(), original)
  assert.deepEqual(h.persisted, [])
})

test('a removed provider skips the handoff, and closing an active handoff restores the original route', async t => {
  const h = setup(t)
  await h.run('prewalk', 'other/lab/slow')
  h.providers.delete('other')
  h.start(1)
  assert.deepEqual(h.current(), original)
  assert.match(h.notices[0] ?? '', /unavailable route other\/lab\/slow/u)
  h.providers.set('other', ['lab/slow'])
  await h.run('prewalk', 'restart')
  h.start(2)
  assert.deepEqual(h.current(), alternate)
  h.detach()
  assert.deepEqual(h.current(), original)
  assert.deepEqual(h.persisted, [])
})

test('/prewalk restart rechecks the catalog, cancel works before and during a turn, and manual switches win', async t => {
  const h = setup(t)
  await h.run('prewalk', 'other lab/slow')
  await h.run('prewalk', 'cancel')
  h.start(1)
  assert.deepEqual(h.current(), original)
  await h.run('prewalk', 'restart')
  h.start(2)
  assert.deepEqual(h.current(), alternate)
  await h.run('prewalk', 'cancel')
  assert.deepEqual(h.current(), original)
  await h.run('prewalk', 'reset')
  h.start(3)
  const manual = { provider: 'local', model: 'shared' }
  h.manual(manual)
  h.event('turn/end', { turn: 3 })
  await Promise.resolve()
  assert.deepEqual(h.current(), manual)
  h.providers.delete('other')
  assert.equal((await h.run('prewalk', 'restart')).kind, 'error')
  h.start(4)
  assert.deepEqual(h.current(), manual)
})
