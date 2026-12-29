import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmAdapter, type GenerateOptions, type LlmFailure, type StreamChunk } from '@deepseek-ai/dsh-llm'
import {
  addProviderKey,
  currentProviderKeyAttempt,
  describeProviderKeySlots,
  maskProviderKeyPrefix,
  parseProviderKeyRef,
  providerKeyRef,
  removeProviderKey,
  replaceProviderKeys,
  resolveProviderKeySlots,
  runWithProviderKeyAttempt,
} from '../src/providers/keys/provider-keys.ts'
import {
  ProviderKeyRotator,
  isProviderKeyAuthFailure,
  isProviderKeyRotationFailure,
  registerProviderKeyRotation,
} from '../src/providers/keys/provider-key-rotation.ts'
import { createFakeContext } from './helpers.ts'

function fakeCredentials(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    values,
    async resolve(ref: string) {
      const value = values.get(ref)
      return value === undefined ? undefined : { value, source: 'file' }
    },
    async describe(ref: string) {
      return { configured: values.has(ref), source: values.has(ref) ? 'file' : undefined }
    },
    async set(ref: string, value: string) { values.set(ref, value) },
    async unset(ref: string) { values.delete(ref) },
  }
}

test('key references derive numbered sibling credential variables', () => {
  assert.equal(providerKeyRef('OPENAI_API_KEY', 1), 'OPENAI_API_KEY')
  assert.equal(providerKeyRef('OPENAI_API_KEY', 2), 'OPENAI_API_KEY_2')
  assert.equal(providerKeyRef('OPENAI_API_KEY', 4), 'OPENAI_API_KEY_4')
  assert.deepEqual(parseProviderKeyRef('OPENAI_API_KEY_2'), { baseRef: 'OPENAI_API_KEY', index: 2 })
  assert.equal(parseProviderKeyRef('OPENAI_API_KEY'), undefined)
  assert.equal(parseProviderKeyRef('OPENAI_API_KEY_1'), undefined)
})

test('maskProviderKeyPrefix keeps only a short masked prefix', () => {
  assert.equal(maskProviderKeyPrefix(''), '')
  assert.equal(maskProviderKeyPrefix('short-key'), '••••••••')
  const preview = maskProviderKeyPrefix('sk-demo-key-1')
  assert.equal(preview, 'sk-••••••••')
  assert.equal(preview.includes('demo-key'), false)
})

test('describeProviderKeySlots includes masked previews without exposing values', async () => {
  const credentials = fakeCredentials({
    ROUTE_KEY: 'sk-demo-key-1',
    ROUTE_KEY_2: 'sk-demo-key-2',
  })
  const fake = createFakeContext({ credentials })
  const slots = await describeProviderKeySlots(fake.ctx, 'ROUTE_KEY')
  assert.deepEqual(slots.map(slot => ({ index: slot.index, ref: slot.ref, preview: slot.preview })), [
    { index: 1, ref: 'ROUTE_KEY', preview: 'sk-••••••••' },
    { index: 2, ref: 'ROUTE_KEY_2', preview: 'sk-••••••••' },
  ])
  assert.ok(slots.every(slot => slot.value === undefined))
})

test('addProviderKey stores keys in contiguous slots and describe reports them without values', async () => {
  const credentials = fakeCredentials()
  const fake = createFakeContext({ credentials })
  const first = await addProviderKey(fake.ctx, 'ROUTE_KEY', 'key-one')
  const second = await addProviderKey(fake.ctx, 'ROUTE_KEY', 'key-two')
  assert.deepEqual([first.index, first.ref, second.index, second.ref], [1, 'ROUTE_KEY', 2, 'ROUTE_KEY_2'])
  assert.deepEqual(credentials.values, new Map([['ROUTE_KEY', 'key-one'], ['ROUTE_KEY_2', 'key-two']]))
  const slots = await describeProviderKeySlots(fake.ctx, 'ROUTE_KEY')
  assert.deepEqual(slots.map(slot => ({ index: slot.index, ref: slot.ref })), [
    { index: 1, ref: 'ROUTE_KEY' },
    { index: 2, ref: 'ROUTE_KEY_2' },
  ])
  assert.ok(slots.every(slot => slot.value === undefined))
  const resolved = await resolveProviderKeySlots(fake.ctx, 'ROUTE_KEY')
  assert.deepEqual(resolved.map(slot => slot.value), ['key-one', 'key-two'])
})

test('removeProviderKey unsets one slot without copying environment keys into the store', async () => {
  const credentials = fakeCredentials({ ROUTE_KEY: 'one', ROUTE_KEY_2: 'two', ROUTE_KEY_3: 'three' })
  const fake = createFakeContext({ credentials })
  await removeProviderKey(fake.ctx, 'ROUTE_KEY', 2)
  assert.deepEqual(credentials.values, new Map([['ROUTE_KEY', 'one'], ['ROUTE_KEY_3', 'three']]))
  await replaceProviderKeys(fake.ctx, 'ROUTE_KEY', ['only'])
  assert.deepEqual(credentials.values, new Map([['ROUTE_KEY', 'only']]))
  await assert.rejects(() => addProviderKey(fake.ctx, 'ROUTE_KEY', ''), /empty/u)

  const stored = new Map([['ROUTE_KEY_2', 'new-store-key']])
  const written: string[] = []
  const mixed = createFakeContext({
    credentials: {
      async resolve(ref: string) {
        if (ref === 'ROUTE_KEY') return { value: 'from-env', source: 'env' }
        const value = stored.get(ref)
        return value === undefined ? undefined : { value, source: 'file' }
      },
      async describe(ref: string) {
        if (ref === 'ROUTE_KEY') return { configured: true, source: 'env' }
        return { configured: stored.has(ref), source: stored.has(ref) ? 'file' : undefined }
      },
      async set(ref: string, value: string) { written.push(ref); stored.set(ref, value) },
      async unset(ref: string) { stored.delete(ref) },
    },
  })
  await removeProviderKey(mixed.ctx, 'ROUTE_KEY', 2)
  assert.equal(stored.has('ROUTE_KEY'), false)
  assert.deepEqual(written, [])
})

test('rotator tracks the last successful slot and picks untried slots after failure', () => {
  const rotator = new ProviderKeyRotator()
  assert.equal(rotator.slotIndex('K', 3), 0)
  rotator.setActive('K', 1)
  assert.equal(rotator.slotIndex('K', 3), 1)
  assert.equal(rotator.nextIndex('K', 3, new Set([1])), 2)
  assert.equal(rotator.nextIndex('K', 3, new Set([1, 2])), 0)
  assert.equal(rotator.nextIndex('K', 3, new Set([0, 1, 2])), undefined)
  rotator.reset('K')
  assert.equal(rotator.slotIndex('K', 3), 0)
})

test('isProviderKeyAuthFailure recognizes auth codes and HTTP 401/403 only', () => {
  assert.equal(isProviderKeyAuthFailure({ code: 'AUTH', message: 'bad', status: 401 }), true)
  assert.equal(isProviderKeyAuthFailure({ code: 'HTTP_403', message: 'forbidden' }), true)
  assert.equal(isProviderKeyAuthFailure({ code: 'RATE_LIMIT', message: 'slow', status: 429 }), false)
  assert.equal(isProviderKeyAuthFailure({ code: 'SERVER', message: 'busy', status: 500 }), false)
})

test('isProviderKeyRotationFailure rotates keys on auth, quota, rate limit and server failures only', () => {
  const rotatable: readonly Pick<LlmFailure, 'code' | 'message' | 'status'>[] = [
    { code: 'AUTH', message: 'bad key', status: 401 },
    { code: 'INVALID_CREDENTIAL', message: 'bad key' },
    { code: 'HTTP_403', message: 'forbidden' },
    { code: 'QUOTA', message: 'quota exhausted', status: 402 },
    { code: 'ACCOUNT_QUOTA', message: 'account quota exhausted' },
    { code: 'HTTP_402', message: 'payment required' },
    { code: 'RATE_LIMIT', message: 'too many requests', status: 429 },
    { code: 'HTTP_429', message: 'rate limited' },
    { code: 'SERVER', message: 'upstream overloaded', status: 503 },
    { code: 'HTTP_503', message: 'unavailable' },
    { code: 'UNKNOWN', message: 'You have insufficient quota' },
  ]
  for (const failure of rotatable) {
    assert.equal(isProviderKeyRotationFailure(failure), true, JSON.stringify(failure))
  }
  const nonRotatable: readonly Pick<LlmFailure, 'code' | 'message' | 'status'>[] = [
    { code: 'INVALID_REQUEST', message: 'bad request', status: 400 },
    { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'too long' },
    { code: 'MISSING_CREDENTIAL', message: 'no key' },
    { code: 'TIMEOUT', message: 'request timed out' },
    { code: 'TRANSPORT', message: 'socket closed' },
    { code: 'EMPTY_RESPONSE', message: 'no blocks' },
  ]
  for (const failure of nonRotatable) {
    assert.equal(isProviderKeyRotationFailure(failure), false, JSON.stringify(failure))
  }
})

type StreamHook = (options: GenerateOptions, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>

function rotationFixture(options: { readonly keys: Record<string, string>; readonly api?: string }) {
  const profile = { api: options.api ?? 'openai-completions', baseURL: 'https://example.test/v1', apiKeyEnv: 'ROUTE_KEY' }
  const credentials = fakeCredentials(options.keys)
  const fake = createFakeContext({
    settings: { describe: () => [{ ns: 'llm-pi-ai', value: { providers: { route: profile } } }] },
    credentials,
  })
  registerProviderKeyRotation(fake.ctx)
  const listener = [...fake.listeners.get('llm/stream')!][0] as StreamHook
  const request = [...fake.listeners.get('llm-pi-ai/request-headers')!][0] as (
    req: { provider: string; model: string; baseURL: string },
    headers: Headers,
    next: () => Headers,
  ) => Headers
  return { fake, listener, request, profile }
}

function requestOptions(): GenerateOptions {
  return { provider: 'route', model: 'm', messages: [] }
}

async function collect(iterable: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

test('an auth failure on key #1 transparently rotates to key #2 before any retry policy sees it', async () => {
  const fixture = rotationFixture({ keys: { ROUTE_KEY: 'key-one', ROUTE_KEY_2: 'key-two' } })
  const calls: string[] = []
  const next = (): AsyncIterable<StreamChunk> => (async function* () {
    const attempt = currentProviderKeyAttempt()
    calls.push(attempt?.key ?? 'none')
    if (attempt?.key === 'key-one') {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'bad key', status: 401 } } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
  const chunks = await collect(fixture.listener(requestOptions(), next))
  assert.deepEqual(calls, ['key-one', 'key-two'])
  assert.equal(chunks.some(chunk => chunk.type === 'finish' && chunk.reason.kind === 'error'), false)
  const last = chunks.at(-1)
  assert.equal(last?.type, 'finish')
  assert.equal(last?.type === 'finish' ? last.reason.kind : '', 'stop')

  calls.length = 0
  await collect(fixture.listener(requestOptions(), next))
  assert.deepEqual(calls, ['key-two'], 'later requests start on the key that worked')
})

test('catalog routes without a saved profile rotate environment keys', async () => {
  const credentials = fakeCredentials({ DEEPSEEK_API_KEY: 'key-one', DEEPSEEK_API_KEY_2: 'key-two' })
  const fake = createFakeContext({
    settings: { describe: () => [{ ns: 'llm-pi-ai', value: { providers: {} } }] },
    credentials,
  })
  registerProviderKeyRotation(fake.ctx)
  const listener = [...fake.listeners.get('llm/stream')!][0] as StreamHook
  const calls: string[] = []
  const next = (): AsyncIterable<StreamChunk> => (async function* () {
    const attempt = currentProviderKeyAttempt()
    calls.push(attempt?.key ?? 'none')
    if (attempt?.key === 'key-one') {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'bad key', status: 401 } } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
  const chunks = await collect(listener({ provider: 'deepseek', model: 'm', messages: [] }, next))
  assert.deepEqual(calls, ['key-one', 'key-two'])
  const last = chunks.at(-1)
  assert.equal(last?.type === 'finish' ? last.reason.kind : '', 'stop')
})

test('rotating stops after every key rejects and yields the last auth failure', async () => {
  const fixture = rotationFixture({ keys: { ROUTE_KEY: 'key-one', ROUTE_KEY_2: 'key-two' } })
  const calls: string[] = []
  const next = (): AsyncIterable<StreamChunk> => (async function* () {
    const attempt = currentProviderKeyAttempt()
    calls.push(attempt?.key ?? 'none')
    yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'bad key', status: 401 } } }
  })()
  const chunks = await collect(fixture.listener(requestOptions(), next))
  assert.deepEqual(calls, ['key-one', 'key-two'])
  assert.equal(chunks.length, 1)
  assert.equal(chunks[0]?.type === 'finish' && chunks[0]?.reason.kind === 'error' ? chunks[0]?.reason.failure.code : '', 'AUTH')
})

test('key rotation advances on quota, rate-limit and server failures, then succeeds on the next key', async () => {
  const failures: readonly LlmFailure[] = [
    { code: 'QUOTA', message: 'quota exhausted', status: 402 },
    { code: 'RATE_LIMIT', message: 'too many requests', status: 429 },
    { code: 'SERVER', message: 'upstream overloaded', status: 503 },
  ]
  for (const failure of failures) {
    const fixture = rotationFixture({ keys: { ROUTE_KEY: 'key-one', ROUTE_KEY_2: 'key-two' } })
    const calls: string[] = []
    const next = (): AsyncIterable<StreamChunk> => (async function* () {
      const attempt = currentProviderKeyAttempt()
      calls.push(attempt?.key ?? 'none')
      if (attempt?.key === 'key-one') {
        yield { type: 'finish', reason: { kind: 'error', failure } }
        return
      }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'ok' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
    const chunks = await collect(fixture.listener(requestOptions(), next))
    assert.deepEqual(calls, ['key-one', 'key-two'], failure.code)
    const last = chunks.at(-1)
    assert.equal(last?.type === 'finish' ? last.reason.kind : '', 'stop', failure.code)
  }
})

test('key rotation failure after content has committed is not replayed', async () => {
  const fixture = rotationFixture({ keys: { ROUTE_KEY: 'key-one', ROUTE_KEY_2: 'key-two' } })
  const calls: string[] = []
  const next = (): AsyncIterable<StreamChunk> => (async function* () {
    calls.push('attempt')
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'slow down', status: 429 } } }
  })()
  const chunks = await collect(fixture.listener(requestOptions(), next))
  assert.deepEqual(calls, ['attempt'])
  assert.equal(chunks.length, 2)
})

test('pi-ai request headers replace the auth bearer with the attempt key', () => {
  const fixture = rotationFixture({ keys: { ROUTE_KEY: 'key-one', ROUTE_KEY_2: 'key-two' } })
  const headers = runWithProviderKeyAttempt(
    { baseRef: 'ROUTE_KEY', index: 2, key: 'key-two' },
    () => fixture.request(
      { provider: 'route', model: 'm', baseURL: 'https://example.test/v1' },
      new Headers({ authorization: 'Bearer key-one' }),
      () => new Headers({ authorization: 'Bearer key-one' }),
    ),
  )
  assert.equal(headers.get('authorization'), 'Bearer key-two')

  const anthropic = rotationFixture({ keys: { ROUTE_KEY: 'key-one', ROUTE_KEY_2: 'key-two' }, api: 'anthropic-messages' })
  const official = runWithProviderKeyAttempt(
    { baseRef: 'ROUTE_KEY', index: 2, key: 'key-two' },
    () => anthropic.request(
      { provider: 'route', model: 'm', baseURL: 'https://api.anthropic.com' },
      new Headers(),
      () => new Headers(),
    ),
  )
  assert.equal(official.get('x-api-key'), 'key-two')
})

class RealKeyAdapter extends LlmAdapter {
  readonly calls: string[] = []

  constructor(
    private readonly credentials: { resolve(ref: string): Promise<{ value: string } | undefined> },
    private readonly refs: Readonly<Record<string, string>>,
    private readonly reject: (provider: string, key: string) => boolean,
  ) {
    super()
  }

  override async resolveModel(provider: string, model: string) {
    return { provider, id: model, name: model }
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const attempt = currentProviderKeyAttempt()
    const ref = this.refs[options.provider]
    const key = attempt !== undefined && attempt.baseRef === ref
      ? attempt.key
      : ref === undefined ? undefined : (await this.credentials.resolve(ref))?.value
    this.calls.push(`${options.provider}:${key ?? 'none'}`)
    if (key !== undefined && this.reject(options.provider, key)) {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'bad key', status: 401 } } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function realRotationRuntime(options: {
  readonly profiles: Record<string, Record<string, unknown>>
  readonly values: Readonly<Record<string, string>>
  readonly providers: readonly string[]
  readonly refs: Readonly<Record<string, string>>
  readonly reject: (provider: string, key: string) => boolean
}): Promise<{ readonly ctx: Context; readonly adapter: RealKeyAdapter }> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  ctx.provide('settings' as never, {
    describe: () => [{ ns: 'llm-pi-ai', value: { providers: options.profiles } }],
  } as never)
  const values = new Map(Object.entries(options.values))
  const credentials = {
    async resolve(ref: string) {
      const value = values.get(ref)
      return value === undefined ? undefined : { value, source: 'file' }
    },
    async describe(ref: string) {
      return { configured: values.has(ref), ...values.has(ref) ? { source: 'file' } : {} }
    },
  }
  ctx.provide('credentials' as never, credentials as never)
  const adapter = new RealKeyAdapter(credentials, options.refs, options.reject)
  ctx.llm.registerAdapter([...options.providers], adapter)
  registerProviderKeyRotation(ctx)
  return { ctx, adapter }
}

test('real Cordis streams rotate to the next key and remember the successful slot', async t => {
  const { ctx, adapter } = await realRotationRuntime({
    profiles: {
      route: { api: 'openai-completions', baseURL: 'https://example.test/v1', apiKeyEnv: 'ROUTE_KEY' },
    },
    values: { ROUTE_KEY: 'key-one', ROUTE_KEY_2: 'key-two' },
    providers: ['route'],
    refs: { route: 'ROUTE_KEY' },
    reject: (_provider, key) => key === 'key-one',
  })
  t.after(() => ctx.fiber.dispose())
  const request = (): GenerateOptions => ({ provider: 'route', model: 'm', messages: [] })
  const prepared = await ctx.llm.prepareCall({ provider: 'route', model: 'm' })
  const chunks = await collect(prepared.stream(request()))
  assert.deepEqual(adapter.calls, ['route:key-one', 'route:key-two'])
  const last = chunks.at(-1)
  assert.equal(last?.type === 'finish' ? last.reason.kind : '', 'stop')

  adapter.calls.length = 0
  await collect(ctx.llm.stream(request()))
  assert.deepEqual(adapter.calls, ['route:key-two'], 'later requests start on the successful key')
})

test('a route rewrite during key retry rotates the replacement route keys, not the original route', async () => {
  for (const asyncRewrite of [false, true]) {
    const { ctx, adapter } = await realRotationRuntime({
      profiles: {
        routeA: { api: 'openai-completions', baseURL: 'https://a.test/v1', apiKeyEnv: 'A_KEY' },
        routeB: { api: 'openai-completions', baseURL: 'https://b.test/v1', apiKeyEnv: 'B_KEY' },
      },
      values: {
        A_KEY: 'a-one', A_KEY_2: 'a-two',
        B_KEY: 'b-one', B_KEY_2: 'b-two',
      },
      providers: ['routeA', 'routeB'],
      refs: { routeA: 'A_KEY', routeB: 'B_KEY' },
      reject: (_provider, key) => key === 'a-one' || key === 'b-one',
    })
    try {
      if (asyncRewrite) {
        ctx.on('llm/stream', async function* (options, next) {
          options.provider = 'routeB'
          yield* next()
        })
      } else {
        ctx.on('llm/stream', (options, next) => {
          options.provider = 'routeB'
          return next()
        })
      }
      const chunks = await collect(ctx.llm.stream({ provider: 'routeA', model: 'm', messages: [] }))
      assert.deepEqual(adapter.calls, ['routeB:b-one', 'routeB:b-two'], asyncRewrite ? 'async rewrite' : 'sync rewrite')
      const last = chunks.at(-1)
      assert.equal(last?.type === 'finish' ? last.reason.kind : '', 'stop')
    } finally {
      await ctx.fiber.dispose()
    }
  }
})
