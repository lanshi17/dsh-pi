/**
 * oh-my-pi advisor: a second-model reviewer for the turn that just finished.
 *
 * The advisor does not need a second routed model per step. `ctx.llm.stream()`
 * is a public one-shot call, so the reviewer runs on the session's own route
 * after a turn stops and its review is injected as a hidden notice at the next
 * turn's first step. Nothing is written to the transcript and nothing blocks
 * the turn: the review is fire-and-forget and only ever adds guidance.
 *
 * @module dsh-pi/advisor
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { ModelSelection, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { MessageId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ResolvedConfig } from './config.js'
import type { AdvisorControlLike, LoggerLike } from './contracts.js'
import type { PreStepDecisionLike, PreStepPayloadLike } from './events.js'
import { getService } from './services.js'

/** Producer source stamped on every advisor notice. */
export const ADVISOR_NOTICE_SOURCE = 'dsh-pi-advisor'

/** Most turn material sent to the reviewer, in characters. */
export const MAX_MATERIAL_CHARS = 6_000

/** Longest review injected back into the step, in characters. */
export const MAX_REVIEW_CHARS = 1_200

/** Bound on one review call. */
export const ADVISOR_TIMEOUT_MS = 60_000

/** Instructions for the reviewer. */
export const ADVISOR_SYSTEM = [
  'You review one turn of a coding agent for a second pair of eyes.',
  'Report only concrete problems: correctness bugs, unverified claims, scope drift, missed edge cases or risky commands.',
  'Do not praise and do not restate the work. At most five short bullets.',
  'If nothing is wrong, reply exactly: No issues.',
].join('\n')

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    'dsh-pi-advisor': {
      readonly kind: 'dsh-pi-advisor'
      readonly form: 'notice'
      readonly summary: string
    }
  }
}

/** A hidden, user-attributed advisor notice. */
export interface AdvisorNotice {
  readonly id: MessageId
  readonly role: 'user'
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  readonly source: {
    readonly kind: typeof ADVISOR_NOTICE_SOURCE
    readonly form: 'notice'
    readonly summary: string
  }
}

/** The LLM streaming seam the advisor needs. */
interface LlmStreamLike {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** The agent shape the advisor reads. */
interface AdvisorAgentLike {
  readonly session: { readonly snapshotEvents: () => readonly SessionEvent[] }
  readonly model?: { readonly current: () => Readonly<ModelSelection> | undefined }
}

/** Per-session advisor state. */
interface SessionAdvisorState {
  pending?: string
  /** Enablement generation the pending review belongs to. */
  pendingGeneration: number
  reviewing: boolean
  reviews: number
  lastError?: string
}

/** One review turn: what the reviewer is shown. */
export function reviewMaterial(events: readonly SessionEvent[]): string {
  let start = -1
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.type === 'turn/start') {
      start = index
      break
    }
  }
  const lines: string[] = []
  for (const event of events.slice(start + 1)) {
    if (event.type === 'user/message' || event.type === 'assistant/message' || event.type === 'tool/result') {
      const message = event.type === 'user/message' ? event.data : event.data.message
      for (const block of message.content) {
        if (block.type === 'text') {
          const text = collapse(block.text)
          if (text !== '') lines.push(`${speakerOf(event.type)}: ${text}`)
          continue
        }
        if (event.type === 'assistant/message' && block.type === 'tool-call') {
          lines.push(`Tool call ${block.name}: ${collapse(block.arguments)}`)
        }
      }
    }
  }
  let material = lines.join('\n')
  if (material.length > MAX_MATERIAL_CHARS) {
    material = `${material.slice(0, MAX_MATERIAL_CHARS)}\n… (truncated)`
  }
  return material
}

/** Speaker label for one reviewed event type. */
function speakerOf(type: string): string {
  if (type === 'user/message') return 'User'
  if (type === 'assistant/message') return 'Assistant'
  return 'Tool result'
}

/** Collapse whitespace so one block stays on one review line. */
function collapse(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

/** The user message shown to the reviewer. */
export function buildReviewPrompt(material: string): string {
  return [
    'Review the turn below. Reply with concrete problems only, or exactly "No issues".',
    '',
    material,
  ].join('\n')
}

/**
 * Normalize one reviewer answer.
 * @param text - raw streamed answer.
 * @returns the review to inject, or `undefined` when there is nothing to say.
 */
export function parseReview(text: string): string | undefined {
  const trimmed = text.trim().replace(/^```[a-z]*\s*/iu, '').replace(/```$/u, '').trim()
  if (trimmed === '') return undefined
  if (/^no (?:issues?|problems?|concerns?)[.!]?$/iu.test(trimmed)) return undefined
  const characters = [...trimmed]
  return characters.length <= MAX_REVIEW_CHARS
    ? trimmed
    : `${characters.slice(0, MAX_REVIEW_CHARS - 1).join('')}…`
}

/**
 * Build the hidden notice for one review.
 * @param review - normalized review text.
 * @returns a frozen user-role notice.
 */
export function createAdvisorNotice(review: string): AdvisorNotice {
  const safe = review.replace(/<\/system-reminder>/giu, '<\\/system-reminder>')
  return Object.freeze({
    id: MessageId(randomUUID()),
    role: 'user' as const,
    content: Object.freeze([Object.freeze({
      type: 'text' as const,
      text: `<system-reminder>\nAdvisor review of the previous turn:\n${safe}\n</system-reminder>`,
    })]),
    source: Object.freeze({
      kind: ADVISOR_NOTICE_SOURCE,
      form: 'notice' as const,
      summary: 'advisor · previous turn',
    }),
  })
}

/** Controller plus the listener disposer. */
export interface AdvisorHandle extends AdvisorControlLike {
  /** Review one finished turn now; resolves after the review settles. */
  review(agent: unknown): Promise<void>
  dispose(): void
}

/**
 * Install the advisor listeners and return the runtime control.
 * @param ctx - host row activation.
 * @param config - resolved plugin config (the initial on/off state).
 * @param logger - host logger for soft warnings.
 * @returns the control surface plus its disposer.
 */
export function registerAdvisor(ctx: Context, config: ResolvedConfig, logger: LoggerLike): AdvisorHandle {
  let enabled = config.advisor
  // Bumped on every disable: a review that settles while the advisor is off
  // belongs to the previous generation and is dropped instead of injected
  // after a later `/pi advisor on`.
  let generation = 0
  const states = new WeakMap<object, SessionAdvisorState>()

  const stateOf = (session: object): SessionAdvisorState => {
    const existing = states.get(session)
    if (existing !== undefined) return existing
    const state: SessionAdvisorState = { pendingGeneration: generation, reviewing: false, reviews: 0 }
    states.set(session, state)
    return state
  }

  const review = async (agent: unknown): Promise<void> => {
    if (!enabled) return
    const candidate = typeof agent === 'object' && agent !== null ? agent as AdvisorAgentLike : undefined
    const session = candidate?.session
    if (candidate === undefined || typeof session?.snapshotEvents !== 'function') return
    const state = stateOf(session as object)
    if (state.reviewing) return
    const llm = getService<LlmStreamLike>(ctx, 'llm')
    if (llm === undefined) {
      state.lastError = 'the llm service is not mounted'
      return
    }
    const route = candidate.model?.current()
    if (route === undefined) {
      state.lastError = 'no model route is selected'
      return
    }
    let material: string
    try {
      material = reviewMaterial(session.snapshotEvents())
    } catch (error: unknown) {
      state.lastError = messageOf(error)
      return
    }
    if (material === '') return
    state.reviewing = true
    state.lastError = undefined
    const reviewGeneration = generation
    try {
      const answer = await askReview(llm, route, material)
      const parsed = parseReview(answer)
      if (parsed !== undefined) {
        state.pending = parsed
        state.pendingGeneration = reviewGeneration
        state.reviews += 1
      }
    } catch (error: unknown) {
      state.lastError = messageOf(error)
      logger.warn?.(`dsh-pi: advisor review failed: ${state.lastError}`)
    } finally {
      state.reviewing = false
    }
  }

  // Listeners are installed on first enable: a disabled advisor costs the
  // composition nothing, and `/pi advisor on` installs them without a reload.
  let disposers: (() => void) | undefined
  const install = (): void => {
    if (disposers !== undefined) return
    const disposeTurn = ctx.on('agent/turn-stopping', (payload: { readonly agent?: unknown }) => {
      void review(payload.agent)
    })
    const disposePreStep = ctx.on('agent/pre-step', async (
      payload: PreStepPayloadLike,
      next: () => Promise<PreStepDecision>,
    ): Promise<PreStepDecision> => {
      const decision = await next()
      if (decision.kind === 'reject' || !enabled) return decision
      const agent = payload.agent as AdvisorAgentLike | undefined
      const session = agent?.session
      if (session === undefined) return decision
      const state = states.get(session as object)
      if (state?.pending === undefined) return decision
      const reviewText = state.pending
      state.pending = undefined
      if (state.pendingGeneration !== generation) return decision
      return { ...decision, messages: [...(decision.messages ?? []), createAdvisorNotice(reviewText)] }
    })
    disposers = () => {
      disposeTurn()
      disposePreStep()
      disposers = undefined
    }
  }
  if (enabled) install()

  return {
    get enabled() {
      return enabled
    },
    setEnabled(next: boolean): void {
      enabled = next
      if (next) install()
      else generation += 1
    },
    statusText(agent?: unknown): string {
      const candidate = typeof agent === 'object' && agent !== null ? agent as AdvisorAgentLike : undefined
      const session = candidate?.session
      const state = session === undefined ? undefined : states.get(session as object)
      const parts = [enabled ? 'Advisor: on' : 'Advisor: off']
      if (state !== undefined) {
        parts.push(`${String(state.reviews)} review${state.reviews === 1 ? '' : 's'}`)
        if (state.reviewing) parts.push('reviewing')
        else if (state.pending !== undefined && state.pendingGeneration === generation) parts.push('review pending for the next step')
        if (state.lastError !== undefined) parts.push(`last error: ${state.lastError}`)
      }
      parts.push('usage: /pi advisor on|off|status')
      return parts.join(' · ')
    },
    review,
    dispose(): void {
      disposers?.()
    },
  }
}

/** Ask the reviewer and collect its answer. */
async function askReview(
  llm: LlmStreamLike,
  route: Readonly<ModelSelection>,
  material: string,
): Promise<string> {
  const text: string[] = []
  const request: GenerateOptions = {
    provider: route.provider,
    model: route.model,
    ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort },
    system: ADVISOR_SYSTEM,
    messages: [{ role: 'user', content: [{ type: 'text', text: buildReviewPrompt(material) }] }],
    signal: AbortSignal.timeout(ADVISOR_TIMEOUT_MS),
  }
  for await (const chunk of llm.stream(request)) {
    if (chunk.type === 'text-delta') {
      text.push(chunk.text)
      continue
    }
    if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
      throw new Error(chunk.reason.failure.message)
    }
  }
  return text.join('')
}

/** Error text for one thrown value. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
