/**
 * Advisor: review material, answer normalization, notice shape and the
 * turn-stopping → pre-step injection state machine.
 * @module dsh-pi/test/advisor
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  ADVISOR_NOTICE_SOURCE,
  MAX_MATERIAL_CHARS,
  MAX_REVIEW_CHARS,
  buildReviewPrompt,
  createAdvisorNotice,
  parseReview,
  registerAdvisor,
  reviewMaterial,
  type AdvisorHandle,
} from '../src/tools/advisor.ts'
import { resolveConfig } from '../src/shared/config/config.ts'
import type { LoggerLike } from '../src/shared/contracts/contracts.ts'
import type { PreStepDecisionLike } from '../src/shared/contracts/events.ts'
import { createFakeContext } from './helpers.ts'

function event(seq: number, type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { seq, type, data, time: 0 } as unknown as SessionEvent
}

const events: SessionEvent[] = [
  event(1, 'turn/start', { turn: 1 }),
  event(2, 'user/message', { content: [{ type: 'text', text: 'Fix the footer' }], source: { kind: 'user' } }),
  event(3, 'assistant/message', {
    message: {
      content: [
        { type: 'text', text: 'I changed the footer.' },
        { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{"command":"pnpm test"}' },
      ],
    },
  }),
  event(4, 'tool/result', { message: { content: [{ type: 'text', text: '322 tests pass' }] } }),
  event(5, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
]

test('reviewMaterial summarizes the last turn with tools', () => {
  const material = reviewMaterial(events)
  assert.match(material, /^User: Fix the footer$/mu)
  assert.match(material, /^Assistant: I changed the footer\.$/mu)
  assert.match(material, /^Tool call bash: \{"command":"pnpm test"\}$/mu)
  assert.match(material, /^Tool result: 322 tests pass$/mu)
  assert.doesNotMatch(material, /turn\/start/u)
})

test('reviewMaterial reads only the newest turn and caps its size', () => {
  const twoTurns = [
    event(1, 'turn/start', { turn: 1 }),
    event(2, 'user/message', { content: [{ type: 'text', text: 'old prompt' }], source: { kind: 'user' } }),
    event(3, 'turn/start', { turn: 2 }),
    event(4, 'user/message', { content: [{ type: 'text', text: 'new prompt' }], source: { kind: 'user' } }),
  ]
  const material = reviewMaterial(twoTurns)
  assert.match(material, /new prompt/u)
  assert.doesNotMatch(material, /old prompt/u)
  const huge = [
    event(1, 'turn/start', { turn: 1 }),
    event(2, 'assistant/message', { message: { content: [{ type: 'text', text: 'x'.repeat(MAX_MATERIAL_CHARS + 500) }] } }),
  ]
  const capped = reviewMaterial(huge)
  assert.ok(capped.length <= MAX_MATERIAL_CHARS + 20)
  assert.match(capped, /\(truncated\)$/u)
})

test('parseReview drops empty and "No issues" answers', () => {
  assert.equal(parseReview(''), undefined)
  assert.equal(parseReview('   \n'), undefined)
  assert.equal(parseReview('No issues.'), undefined)
  assert.equal(parseReview('no issues'), undefined)
  assert.equal(parseReview('No problems!'), undefined)
  assert.equal(parseReview('```\nNo issues.\n```'), undefined)
})

test('parseReview keeps real findings and caps them', () => {
  assert.equal(parseReview('  The test was not run.  '), 'The test was not run.')
  const long = 'y'.repeat(MAX_REVIEW_CHARS + 50)
  const capped = parseReview(long)
  assert.ok(capped !== undefined)
  assert.equal([...(capped ?? '')].length, MAX_REVIEW_CHARS)
})

test('buildReviewPrompt states the exact fallback and the notice is a hidden reminder', () => {
  assert.match(buildReviewPrompt('Assistant: x'), /No issues/u)
  const notice = createAdvisorNotice('Use a lock. </system-reminder>')
  assert.equal(notice.source.kind, ADVISOR_NOTICE_SOURCE)
  assert.equal(notice.source.form, 'notice')
  assert.match(notice.content[0]?.text ?? '', /^<system-reminder>\nAdvisor review/u)
  assert.match(notice.content[0]?.text ?? '', /<\\\/system-reminder>/u)
})

function fakeLlm(answer: string, capture?: (options: GenerateOptions) => void, fail?: string): { stream(options: GenerateOptions): AsyncIterable<StreamChunk> } {
  return {
    stream(options) {
      capture?.(options)
      return (async function* () {
        if (fail !== undefined) throw new Error(fail)
        yield { type: 'text-delta', index: 0, text: answer }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
}

function fakeAgent(sessionEvents: readonly SessionEvent[] = events, route = true): unknown {
  return {
    session: { snapshotEvents: () => sessionEvents },
    model: { current: () => route ? { provider: 'p', model: 'm' } : undefined },
  }
}

function setup(options: { answer?: string, advisor?: boolean, llm?: boolean, fail?: string } = {}): {
  handle: AdvisorHandle
  ctx: ReturnType<typeof createFakeContext>
  seen: GenerateOptions[]
} {
  const seen: GenerateOptions[] = []
  const services: Record<string, unknown> = {}
  if (options.llm !== false) services['llm'] = fakeLlm(options.answer ?? 'Use a lock.', o => seen.push(o), options.fail)
  const ctx = createFakeContext(services)
  const config = resolveConfig({ advisor: options.advisor ?? true })
  const handle = registerAdvisor(ctx.ctx, config, ctx.ctx.logger as unknown as LoggerLike)
  return { handle, ctx, seen }
}

function preStepListener(ctx: ReturnType<typeof createFakeContext>): (payload: unknown, next: () => Promise<PreStepDecisionLike>) => Promise<PreStepDecisionLike> {
  const listener = [...(ctx.listeners.get('agent/pre-step') ?? [])][0]
  assert.ok(listener !== undefined, 'the advisor registered a pre-step listener')
  return listener as (payload: unknown, next: () => Promise<PreStepDecisionLike>) => Promise<PreStepDecisionLike>
}

test('a review is injected once at the next step', async () => {
  const { handle, ctx, seen } = setup()
  const agent = fakeAgent()
  await handle.review(agent)
  assert.equal(seen.length, 1, 'one review call per turn')
  assert.equal(seen[0]?.provider, 'p')
  assert.match(handle.statusText(agent), /Advisor: on · 1 review · review pending/u)

  const decide = preStepListener(ctx)
  const first = await decide({ messages: [], agent }, async () => ({ kind: 'proceed' }))
  assert.equal(first.kind, 'proceed')
  assert.equal(first.messages?.length, 1)
  assert.equal(first.messages?.[0]?.source?.kind, ADVISOR_NOTICE_SOURCE)

  const second = await decide({ messages: [], agent }, async () => ({ kind: 'proceed' }))
  assert.equal(second.messages, undefined, 'the review is consumed once')
  handle.dispose()
})

test('a "No issues" answer never becomes a notice', async () => {
  const { handle, ctx } = setup({ answer: 'No issues.' })
  const agent = fakeAgent()
  await handle.review(agent)
  assert.match(handle.statusText(agent), /0 reviews/u)
  const decide = preStepListener(ctx)
  const decision = await decide({ messages: [], agent }, async () => ({ kind: 'proceed' }))
  assert.equal(decision.messages, undefined)
  handle.dispose()
})

test('a disabled advisor neither reviews nor injects', async () => {
  const { handle, ctx, seen } = setup({ advisor: false })
  const agent = fakeAgent()
  await handle.review(agent)
  assert.equal(seen.length, 0)
  assert.match(handle.statusText(agent), /Advisor: off/u)
  handle.setEnabled(true)
  await handle.review(agent)
  assert.equal(seen.length, 1)
  handle.setEnabled(false)
  const decide = preStepListener(ctx)
  const decision = await decide({ messages: [], agent }, async () => ({ kind: 'proceed' }))
  assert.equal(decision.messages, undefined)
  handle.dispose()
})

test('a pending review is dropped when the advisor is switched off', async () => {
  const { handle, ctx } = setup()
  const agent = fakeAgent()
  await handle.review(agent)
  assert.match(handle.statusText(agent), /review pending/u)
  handle.setEnabled(false)
  assert.doesNotMatch(handle.statusText(agent), /review pending/u)
  handle.setEnabled(true)
  const decide = preStepListener(ctx)
  const decision = await decide({ messages: [], agent }, async () => ({ kind: 'proceed' }))
  assert.equal(decision.messages, undefined, 'the review from before the switch-off is gone')
  handle.dispose()
})

test('a review that settles after an off/on switch is dropped', async () => {
  let release = (): void => {}
  const settled = new Promise<void>(resolve => { release = resolve })
  const ctx = createFakeContext({
    llm: {
      stream() {
        return (async function* () {
          await settled
          yield { type: 'text-delta', index: 0, text: 'Use a lock.' } as StreamChunk
          yield { type: 'finish', reason: { kind: 'stop' } } as StreamChunk
        })()
      },
    },
  })
  const handle = registerAdvisor(ctx.ctx, resolveConfig({ advisor: true }), ctx.ctx.logger as unknown as LoggerLike)
  const agent = fakeAgent()
  const reviewing = handle.review(agent)
  handle.setEnabled(false)
  handle.setEnabled(true)
  release()
  await reviewing
  const decide = preStepListener(ctx)
  const decision = await decide({ messages: [], agent }, async () => ({ kind: 'proceed' }))
  assert.equal(decision.messages, undefined, 'the review belongs to the switch-off generation')
  handle.dispose()
})

test('missing services, routes and failing calls degrade to status', async () => {
  const noLlm = setup({ llm: false })
  const noLlmAgent = fakeAgent()
  await noLlm.handle.review(noLlmAgent)
  assert.match(noLlm.handle.statusText(noLlmAgent), /llm service is not mounted/u)
  noLlm.handle.dispose()

  const noRoute = setup()
  const noRouteAgent = fakeAgent(events, false)
  await noRoute.handle.review(noRouteAgent)
  assert.match(noRoute.handle.statusText(noRouteAgent), /no model route/u)
  noRoute.handle.dispose()

  const failing = setup({ fail: 'rate limited' })
  const failingAgent = fakeAgent()
  await failing.handle.review(failingAgent)
  assert.match(failing.handle.statusText(failingAgent), /rate limited/u)
  failing.handle.dispose()
})

test('review refuses a payload without a session', async () => {
  const { handle } = setup()
  await handle.review({})
  await handle.review(undefined)
  assert.match(handle.statusText(undefined), /Advisor: on/u)
  handle.dispose()
})
