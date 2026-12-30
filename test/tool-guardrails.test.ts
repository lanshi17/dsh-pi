/**
 * Model-capability tool restrictions and failed-edit recovery hints.
 * @module dsh-pi/test/tool-guardrails
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from '../src/app/index.ts'
import { activeBuiltinPlugins, builtinPlugin } from '../src/app/builtin-plugins.ts'
import { resolveConfig } from '../src/shared/config/config.ts'
import {
  IMAGE_INPUT_TOOLS,
  TOOL_FAILURE_HINTS,
  failureHintFor,
  registerToolGuardrails,
  routeSupportsImages,
} from '../src/tools/tool-guardrails.ts'
import { createFakeContext } from './helpers.ts'

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

test('the built-in tool guardrails plugin is enabled by default and configurable', () => {
  assert.equal(builtinPlugin('tool-guardrails')?.configKey, 'toolGuardrails')
  assert.equal(resolveConfig({}).toolGuardrails, true)
  assert.equal(resolveConfig({ toolGuardrails: false }).toolGuardrails, false)
  assert.equal(activeBuiltinPlugins(resolveConfig({})).has('tool-guardrails'), true)
  assert.equal(activeBuiltinPlugins(resolveConfig({ toolGuardrails: false })).has('tool-guardrails'), false)
})

test('image capability requires an explicit image modality', () => {
  assert.equal(routeSupportsImages(['text', 'image']), true)
  assert.equal(routeSupportsImages(['image']), true)
  assert.equal(routeSupportsImages(['text']), false)
  assert.equal(routeSupportsImages(undefined), false)
  assert.equal(failureHintFor('FS_EDIT_NOT_FOUND'), TOOL_FAILURE_HINTS['FS_EDIT_NOT_FOUND'])
  assert.equal(failureHintFor('FS_PATCH_MISMATCH'), TOOL_FAILURE_HINTS['FS_PATCH_MISMATCH'])
  assert.equal(failureHintFor('UNRELATED'), undefined)
  assert.equal(failureHintFor(undefined), undefined)
})

test('failed edit and patch results receive one recovery hint while preserving content', async () => {
  const fake = createFakeContext()
  registerToolGuardrails(fake.ctx, {})
  const listener = [...(fake.listeners.get('tools/post-execute') ?? [])][0] as (
    exec: unknown,
    result: unknown,
    next: () => Promise<unknown>,
  ) => Promise<{ readonly kind: string; readonly content?: readonly { readonly type: string; readonly text?: string }[] }>
  assert.ok(listener)
  const failed = {
    isError: true,
    content: [{ type: 'text', text: 'Error: old_string was not found in "a.ts"' }],
    error: { message: 'old_string was not found', info: { name: 'FsError', code: 'FS_EDIT_NOT_FOUND' } },
  }
  const decision = await listener({ name: 'edit' }, failed, async () => ({ kind: 'accept' }))
  assert.equal(decision.kind, 'accept')
  const text = decision.content?.map(block => block.text ?? '').join('\n') ?? ''
  assert.match(text, /Error: old_string was not found/u)
  assert.match(text, /Recovery: re-read the target file/u)

  const repeated = await listener({ name: 'edit' }, {
    ...failed,
    content: [{ type: 'text', text: 'Error: old_string was not found\n\nRecovery: re-read the target file' }],
  }, async () => ({ kind: 'accept' }))
  assert.equal(repeated.content, undefined, 'an already hinted result is not duplicated')

  const success = await listener({ name: 'edit' }, { isError: false, content: [] }, async () => ({ kind: 'accept' }))
  assert.deepEqual(success, { kind: 'accept' })

  const unrelated = await listener({ name: 'edit' }, {
    isError: true,
    content: [{ type: 'text', text: 'Error: changed since read' }],
    error: { message: 'changed since read', info: { name: 'FsError', code: 'FS_STALE_VERSION' } },
  }, async () => ({ kind: 'accept' }))
  assert.deepEqual(unrelated, { kind: 'accept' })
})

test('text-only routes hide image tools and model switches update the restriction', async () => {
  const restrictions: { readonly deny?: readonly string[] }[] = []
  let releases = 0
  const tools = {
    restrict(filter: { readonly deny?: readonly string[] }): () => void {
      restrictions.push(filter)
      return () => { releases += 1 }
    },
  }
  const llm = {
    resolveModelInfo: async (_provider: string, model: string) => ({
      inputModalities: model === 'vision' ? ['text', 'image'] : ['text'],
    }),
  }
  const fake = createFakeContext({ llm })
  registerToolGuardrails(fake.ctx, {})
  let route = { provider: 'fake', model: 'text-only' }
  const session = {}
  const agent = {
    session,
    ctx: { get: (name: string) => name === 'tools' ? tools : undefined },
    model: { current: () => route },
  }
  const created = [...(fake.listeners.get('agent/created') ?? [])][0] as (payload: { agent: unknown }) => unknown
  await created({ agent })
  assert.equal(restrictions.length, 1)
  assert.deepEqual(restrictions[0]?.deny, [...IMAGE_INPUT_TOOLS])

  const switchRoute = async (next: typeof route): Promise<void> => {
    route = next
    const listener = [...(fake.listeners.get('session/event') ?? [])][0] as (session: unknown, event: unknown) => unknown
    listener(session, { type: 'model/selection' })
    await tick()
  }
  await switchRoute({ provider: 'fake', model: 'vision' })
  assert.equal(releases, 1)
  assert.equal(restrictions.length, 1)
  await switchRoute({ provider: 'fake', model: 'text-only' })
  assert.equal(restrictions.length, 2)
  assert.equal(releases, 1)

  const disposed = [...(fake.listeners.get('agent/disposed') ?? [])][0] as (payload: { agent: unknown }) => unknown
  disposed({ agent })
  assert.equal(releases, 2)
})

test('only image tools currently offered are denied, so strict registries accept the filter', async () => {
  const restrictions: { readonly deny?: readonly string[] }[] = []
  const tools = {
    get: (name: string) => name === 'read_image' ? { name } : undefined,
    restrict(filter: { readonly deny?: readonly string[] }): () => void {
      restrictions.push(filter)
      return () => {}
    },
  }
  const llm = { resolveModelInfo: async () => ({ inputModalities: ['text'] }) }
  const fake = createFakeContext({ llm })
  registerToolGuardrails(fake.ctx, {})
  const agent = {
    session: {},
    ctx: { get: (name: string) => name === 'tools' ? tools : undefined },
    model: { current: () => ({ provider: 'fake', model: 'text-only' }) },
  }
  const created = [...(fake.listeners.get('agent/created') ?? [])][0] as (payload: { agent: unknown }) => unknown
  await created({ agent })
  assert.deepEqual(restrictions, [{ deny: ['read_image'] }])

  const none = {
    get: () => undefined,
    restrict(): () => void {
      throw new Error('a registry with no image tools needs no restriction')
    },
  }
  const empty = {
    session: {},
    ctx: { get: (name: string) => name === 'tools' ? none : undefined },
    model: { current: () => ({ provider: 'fake', model: 'text-only' }) },
  }
  await created({ agent: empty })
})

test('disabling tool guardrails installs no listeners', () => {
  const fake = createFakeContext()
  apply(fake.ctx, {
    toolGuardrails: false,
    magicKeywords: false,
    advisor: false,
    orchestration: false,
    rules: false,
  })
  assert.equal(fake.listeners.get('tools/post-execute'), undefined)
})
