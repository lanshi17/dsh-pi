import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.js'
import type { PreStepDecisionLike } from '../src/shared/contracts/events.js'
import { apply } from '../src/app/index.js'
import {
  MAGIC_KEYWORDS,
  createNotice,
  detectMagicKeywords,
  keywordAvailability,
  maskNonProse,
  noticesFor,
} from '../src/tools/magic-keywords.js'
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
  assert.deepEqual(detectMagicKeywords('jevify the commit audit'), ['jevify'])
})

test('masks the non-prose regions oh-my-pi excludes', () => {
  // Variable-length fences and tildes.
  assert.deepEqual(detectMagicKeywords('````\nultrathink\n````'), [])
  assert.deepEqual(detectMagicKeywords('~~~\nchillax\n~~~'), [])
  assert.deepEqual(detectMagicKeywords('```\nultrathink'), [])
  // Matching inline backtick runs only.
  assert.deepEqual(detectMagicKeywords('``a `ultrathink` b``'), [])
  assert.deepEqual(detectMagicKeywords('`ultrathink`` stays prose'), ['ultrathink'])
  // Whole XML/HTML elements, including nested ones.
  assert.deepEqual(detectMagicKeywords('<div>ultrathink</div>'), [])
  assert.deepEqual(detectMagicKeywords('<div><span>chillax</span></div>'), [])
  assert.deepEqual(detectMagicKeywords('<a title="a>b">ultrathink</a>'), [])
  assert.deepEqual(detectMagicKeywords('<br/> ultrathink'), ['ultrathink'])
  assert.deepEqual(detectMagicKeywords('<div ultrathink'), ['ultrathink'])
  // Boundaries that bind a keyword into code rather than prose.
  assert.deepEqual(detectMagicKeywords('中文ultrathink'), [])
  assert.deepEqual(detectMagicKeywords('ultrathinké'), [])
  assert.deepEqual(detectMagicKeywords('docs/ultrathink'), [])
  assert.deepEqual(detectMagicKeywords('"ultrathink"'), ['ultrathink'])
  assert.deepEqual(detectMagicKeywords('ultrathink: now'), ['ultrathink'])
  // The mask preserves indices into the original text.
  assert.equal(maskNonProse('a `b` c').length, 'a `b` c'.length)
  assert.equal(maskNonProse('<b>x</b>').length, '<b>x</b>'.length)
})

test('bounds pathological markup and backtick runs without changing the mask length', () => {
  const tags = '<a>'.repeat(20_000)
  const started = performance.now()
  const maskedTags = maskNonProse(tags)
  assert.equal(maskedTags.length, tags.length)
  assert.ok(performance.now() - started < 1_000, '20k unclosed tags must not scan quadratically')

  const ticks = Array.from({ length: 200 }, (_, at) => `${'`'.repeat(at + 1)}x`).join('')
  const tickStart = performance.now()
  const maskedTicks = maskNonProse(ticks)
  assert.equal(maskedTicks.length, ticks.length)
  assert.ok(performance.now() - tickStart < 1_000, 'mixed backtick runs must stay bounded')

  // Normal nested markup still masks through its matching close.
  assert.equal(maskNonProse('<a><a></a></a> keep').trim(), 'keep')
})

test('every keyword carries a notice and a one-line summary', () => {
  assert.deepEqual([...MAGIC_KEYWORDS], ['ultrathink', 'chillax', 'orchestrate', 'workflowz', 'jevify'])
  for (const keyword of MAGIC_KEYWORDS) {
    const notice = createNotice(keyword)
    assert.equal(notice.source.keyword, keyword)
    assert.match(notice.source.summary, new RegExp(keyword, 'u'))
    assert.match(notice.content[0]?.text ?? '', new RegExp(keyword, 'u'))
  }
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
  const enabled = resolveConfig({ magicKeywords: true })
  assert.equal(noticesFor([userMessage('ultrathink this')], enabled).length, 1)
  assert.equal(noticesFor([userMessage('ultrathink this', 'model')], enabled).length, 0)
  assert.equal(noticesFor([userMessage('ultrathink this')], resolveConfig({ magicKeywords: false })).length, 0)
  assert.equal(noticesFor([userMessage('ultrathink this')], resolveConfig({ magicKeywords: true, magicKeywordsUltrathink: false })).length, 0)
  assert.equal(noticesFor([userMessage('chillax this')], resolveConfig({ magicKeywords: true, magicKeywordsChillax: false })).length, 0)
  assert.deepEqual(
    noticesFor([userMessage('ultrathink, then chillax')], enabled).map(notice => notice.source.keyword),
    ['chillax'],
  )
  assert.deepEqual(
    noticesFor([userMessage('chillax, then orchestrate')], enabled, { orchestrate: true }).map(notice => notice.source.keyword),
    ['chillax', 'orchestrate'],
  )
  assert.equal(
    noticesFor([userMessage('ultrathink, then chillax')], resolveConfig({ magicKeywords: true, magicKeywordsChillax: false }))[0]?.source.keyword,
    'ultrathink',
  )
  assert.equal(noticesFor([userMessage('orchestrate this')], enabled).length, 0)
  assert.equal(noticesFor([userMessage('orchestrate this')], enabled, { orchestrate: true }).length, 1)
  assert.equal(noticesFor([userMessage('orchestrate this')], resolveConfig({ magicKeywords: true, magicKeywordsOrchestrate: false }), { orchestrate: true }).length, 0)
  assert.equal(noticesFor([userMessage('workflowz this')], enabled, { workflowz: true }).length, 1)
  assert.equal(noticesFor([userMessage('workflowz this')], enabled, {}).length, 0)
  assert.equal(noticesFor([userMessage('workflowz this')], resolveConfig({ magicKeywords: true, magicKeywordsWorkflowz: false }), { workflowz: true }).length, 0)
  assert.equal(noticesFor([userMessage('jevify this')], enabled).length, 0)
  assert.equal(noticesFor([userMessage('jevify this')], enabled, { jevify: true }).length, 1)
  assert.equal(noticesFor([userMessage('jevify this')], resolveConfig({ magicKeywords: true, magicKeywordsJevify: false }), { jevify: true }).length, 0)
})

test('keywordAvailability gates each keyword on its own tools', () => {
  assert.deepEqual(keywordAvailability(['run_code']), { orchestrate: false, workflowz: true, jevify: true })
  assert.deepEqual(keywordAvailability(['subagent']), { orchestrate: true, workflowz: false, jevify: true })
  assert.deepEqual(keywordAvailability(['workflow']), { orchestrate: false, workflowz: false, jevify: false })
  assert.deepEqual(keywordAvailability(['read', 'bash']), { orchestrate: false, workflowz: false, jevify: false })
})

test('the pre-step listener appends a notice after next()', async () => {
  const fake = createFakeContext()
  apply(fake.ctx, { magicKeywords: true, advisor: false, orchestration: false })
  const listeners = [...(fake.listeners.get('agent/pre-step') ?? [])]
  assert.equal(listeners.length, 2)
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

test('disabling magic keywords and rules registers no listener', () => {
  const fake = createFakeContext()
  apply(fake.ctx, { magicKeywords: false, rules: false, advisor: false, orchestration: false })
  assert.equal(fake.listeners.get('agent/pre-step'), undefined)
})

test('orchestrate only fires when a delegation tool is visible', async () => {
  const tools = {
    getAll: () => [{ name: 'subagent' }, { name: 'read' }],
    register: () => () => {},
  }
  const withTools = createFakeContext({ tools })
  apply(withTools.ctx, { magicKeywords: true, advisor: false, orchestration: false })
  const listener = [...(withTools.listeners.get('agent/pre-step') ?? [])][0] as (
    payload: { messages: unknown[]; agent?: unknown },
    next: () => Promise<PreStepDecisionLike>,
  ) => Promise<PreStepDecisionLike>
  const message = userMessage('orchestrate the migration')
  const decision = await listener({ messages: [message], agent: {} }, async () => ({ kind: 'enter', messages: [message] }))
  assert.equal(decision.messages?.length, 2)
  assert.equal((decision.messages?.[1] as { source: { keyword: string } }).source.keyword, 'orchestrate')

  const withoutTools = createFakeContext()
  apply(withoutTools.ctx, { magicKeywords: true, advisor: false, orchestration: false })
  const bare = [...(withoutTools.listeners.get('agent/pre-step') ?? [])][0] as typeof listener
  const bareDecision = await bare({ messages: [message], agent: {} }, async () => ({ kind: 'enter', messages: [message] }))
  assert.equal(bareDecision.messages?.length, 1)
})

test('workflowz only fires when the PTC run_code tool is visible', async () => {
  const tools = {
    getAll: () => [{ name: 'run_code' }, { name: 'read' }],
    register: () => () => {},
  }
  const fake = createFakeContext({ tools })
  apply(fake.ctx, { magicKeywords: true, advisor: false, orchestration: false })
  const listener = [...(fake.listeners.get('agent/pre-step') ?? [])][0] as (
    payload: { messages: unknown[]; agent?: unknown },
    next: () => Promise<PreStepDecisionLike>,
  ) => Promise<PreStepDecisionLike>
  const message = userMessage('workflowz the migration review')
  const decision = await listener({ messages: [message], agent: {} }, async () => ({ kind: 'enter', messages: [message] }))
  assert.equal(decision.messages?.length, 2)
  assert.equal((decision.messages?.[1] as { source: { keyword: string } }).source.keyword, 'workflowz')
})

test('jevify only fires when a batch tool is visible', async () => {
  const tools = {
    getAll: () => [{ name: 'run_code' }, { name: 'read' }],
    register: () => () => {},
  }
  const fake = createFakeContext({ tools })
  apply(fake.ctx, { magicKeywords: true, advisor: false, orchestration: false })
  const listener = [...(fake.listeners.get('agent/pre-step') ?? [])][0] as (
    payload: { messages: unknown[]; agent?: unknown },
    next: () => Promise<PreStepDecisionLike>,
  ) => Promise<PreStepDecisionLike>
  const message = userMessage('jevify the audit for unrelated changes')
  const decision = await listener({ messages: [message], agent: {} }, async () => ({ kind: 'enter', messages: [message] }))
  assert.equal(decision.messages?.length, 2)
  assert.equal((decision.messages?.[1] as { source: { keyword: string } }).source.keyword, 'jevify')

  const withoutTools = createFakeContext()
  apply(withoutTools.ctx, { magicKeywords: true, advisor: false, orchestration: false })
  const bare = [...(withoutTools.listeners.get('agent/pre-step') ?? [])][0] as typeof listener
  const bareDecision = await bare({ messages: [message], agent: {} }, async () => ({ kind: 'enter', messages: [message] }))
  assert.equal(bareDecision.messages?.length, 1)
})
