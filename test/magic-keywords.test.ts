import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveConfig } from '../src/config.js'
import type { PreStepDecisionLike } from '../src/events.js'
import { apply } from '../src/index.js'
import {
  createNotice,
  detectMagicKeywords,
  noticesFor,
  stripCodeRegions,
} from '../src/magic-keywords.js'
import { createFakeContext } from './helpers.js'

function userMessage(text: string, kind = 'user'): { role: 'user'; content: { type: 'text'; text: string }[]; source: { kind: string } } {
  return {
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind },
  }
}

test('detects standalone prose keywords and ignores code', () => {
  assert.deepEqual(detectMagicKeywords('ultrathink about the failure modes'), ['ultrathink'])
  assert.deepEqual(detectMagicKeywords('ok, chillax.'), ['chillax'])
  assert.deepEqual(detectMagicKeywords('ultrathink then chillax'), ['ultrathink', 'chillax'])
  assert.deepEqual(detectMagicKeywords('ultrathink then chillax', ['ultrathink']), ['ultrathink'])
  assert.deepEqual(detectMagicKeywords('orchestrate the migration'), ['orchestrate'])
  assert.deepEqual(detectMagicKeywords('workflowz an adversarial review'), ['workflowz'])
  assert.deepEqual(detectMagicKeywords('ultrathink, then orchestrate'), ['ultrathink', 'orchestrate'])
  assert.deepEqual(detectMagicKeywords('```\nultrathink\n```'), [])
  assert.deepEqual(detectMagicKeywords('run `ultrathink` now'), [])
  assert.deepEqual(detectMagicKeywords('<!-- chillax -->'), [])
  assert.deepEqual(detectMagicKeywords('ultrathink.ts and foo::chillax and chillax()'), [])
  assert.deepEqual(detectMagicKeywords('Ultrathink is not lowercase'), [])
  assert.equal(stripCodeRegions('a `b` c'), 'a   c')
})

test('creates one hidden user-attributed notice', () => {
  const notice = createNotice('ultrathink')
  assert.equal(notice.role, 'user')
  assert.equal(notice.source.kind, 'dsh-pi-magic-keyword')
  assert.equal(notice.source.keyword, 'ultrathink')
  assert.equal(notice.source.form, 'notice')
  assert.match(notice.content[0]?.text ?? '', /ultrathink/u)
  assert.match(notice.content[0]?.text ?? '', /<system-reminder>/u)
})

test('noticesFor gates on source and config', () => {
  const enabled = resolveConfig({})
  assert.equal(noticesFor([userMessage('ultrathink this')], enabled).length, 1)
  assert.equal(noticesFor([userMessage('ultrathink this', 'model')], enabled).length, 0)
  assert.equal(noticesFor([userMessage('ultrathink this')], resolveConfig({ magicKeywords: false })).length, 0)
  assert.equal(noticesFor([userMessage('ultrathink this')], resolveConfig({ magicKeywordsUltrathink: false })).length, 0)
  assert.equal(noticesFor([userMessage('chillax this')], resolveConfig({ magicKeywordsChillax: false })).length, 0)
  assert.deepEqual(
    noticesFor([userMessage('ultrathink, then chillax')], enabled).map(notice => notice.source.keyword),
    ['chillax'],
  )
  assert.deepEqual(
    noticesFor([userMessage('chillax, then orchestrate')], enabled, { orchestrate: true }).map(notice => notice.source.keyword),
    ['chillax', 'orchestrate'],
  )
  assert.equal(
    noticesFor([userMessage('ultrathink, then chillax')], resolveConfig({ magicKeywordsChillax: false }))[0]?.source.keyword,
    'ultrathink',
  )
  assert.equal(noticesFor([userMessage('orchestrate this')], enabled).length, 0)
  assert.equal(noticesFor([userMessage('orchestrate this')], enabled, { orchestrate: true }).length, 1)
  assert.equal(noticesFor([userMessage('orchestrate this')], resolveConfig({ magicKeywordsOrchestrate: false }), { orchestrate: true }).length, 0)
  assert.equal(noticesFor([userMessage('workflowz this')], enabled, { workflowz: true }).length, 1)
  assert.equal(noticesFor([userMessage('workflowz this')], enabled, {}).length, 0)
  assert.equal(noticesFor([userMessage('workflowz this')], resolveConfig({ magicKeywordsWorkflowz: false }), { workflowz: true }).length, 0)
})

test('the pre-step listener appends a notice after next()', async () => {
  const fake = createFakeContext()
  apply(fake.ctx, {})
  const listeners = [...(fake.listeners.get('agent/pre-step') ?? [])]
  assert.equal(listeners.length, 1)
  const listener = listeners[0] as (
    payload: { messages: unknown[] },
    next: () => Promise<PreStepDecisionLike>,
  ) => Promise<PreStepDecisionLike>

  const original = userMessage('ultrathink before editing')
  const decision = await listener({ messages: [original] }, async () => ({ kind: 'enter', messages: [original] }))
  assert.equal(decision.kind, 'enter')
  assert.equal(decision.messages?.length, 2)
  assert.equal((decision.messages?.[1] as { source: { kind: string } }).source.kind, 'dsh-pi-magic-keyword')

  const rejected = await listener({ messages: [original] }, async () => ({ kind: 'reject' }))
  assert.equal(rejected.kind, 'reject')
  assert.equal(rejected.messages, undefined)

  const plain = userMessage('just a normal request')
  const unchanged = await listener({ messages: [plain] }, async () => ({ kind: 'enter', messages: [plain] }))
  assert.equal(unchanged.messages?.length, 1)
})

test('disabling magic keywords registers no listener', () => {
  const fake = createFakeContext()
  apply(fake.ctx, { magicKeywords: false })
  assert.equal(fake.listeners.get('agent/pre-step'), undefined)
})

test('orchestrate only fires when a delegation tool is visible', async () => {
  const tools = {
    schemas: () => [{ name: 'subagent' }, { name: 'read' }],
    register: () => () => {},
  }
  const withTools = createFakeContext({ tools })
  apply(withTools.ctx, {})
  const listener = [...(withTools.listeners.get('agent/pre-step') ?? [])][0] as (
    payload: { messages: unknown[]; agent?: unknown },
    next: () => Promise<PreStepDecisionLike>,
  ) => Promise<PreStepDecisionLike>
  const message = userMessage('orchestrate the migration')
  const decision = await listener({ messages: [message], agent: {} }, async () => ({ kind: 'enter', messages: [message] }))
  assert.equal(decision.messages?.length, 2)
  assert.equal((decision.messages?.[1] as { source: { keyword: string } }).source.keyword, 'orchestrate')

  const withoutTools = createFakeContext()
  apply(withoutTools.ctx, {})
  const bare = [...(withoutTools.listeners.get('agent/pre-step') ?? [])][0] as typeof listener
  const bareDecision = await bare({ messages: [message], agent: {} }, async () => ({ kind: 'enter', messages: [message] }))
  assert.equal(bareDecision.messages?.length, 1)
})

test('workflowz only fires when the workflow tool is visible', async () => {
  const tools = {
    schemas: () => [{ name: 'workflow' }, { name: 'read' }],
    register: () => () => {},
  }
  const fake = createFakeContext({ tools })
  apply(fake.ctx, {})
  const listener = [...(fake.listeners.get('agent/pre-step') ?? [])][0] as (
    payload: { messages: unknown[]; agent?: unknown },
    next: () => Promise<PreStepDecisionLike>,
  ) => Promise<PreStepDecisionLike>
  const message = userMessage('workflowz the migration review')
  const decision = await listener({ messages: [message], agent: {} }, async () => ({ kind: 'enter', messages: [message] }))
  assert.equal(decision.messages?.length, 2)
  assert.equal((decision.messages?.[1] as { source: { keyword: string } }).source.keyword, 'workflowz')
})
