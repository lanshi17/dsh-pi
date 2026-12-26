import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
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

test('auth failure after content has committed is not replayed', async () => {
  const fixture = rotationFixture({ keys: { ROUTE_KEY: 'key-one', ROUTE_KEY_2: 'key-two' } })
  const calls: string[] = []
  const next = (): AsyncIterable<StreamChunk> => (async function* () {
    calls.push('attempt')
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'expired', status: 401 } } }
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
