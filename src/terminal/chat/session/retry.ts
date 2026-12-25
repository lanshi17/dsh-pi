/**
 * `/retry`: find the original prompt content of the last failed turn, including
 * durable image and file attachments, so the terminal can queue it again.
 *
 * oh-my-pi's `session.retry()` continues the failed turn in place. DSH exposes
 * no seam for that: a turn's continuation belongs to the agent loop. What the
 * durable log does expose is the failure and the prompt that started it, so
 * `/retry` re-queues that prompt as a fresh turn and says so. Only `error` and
 * `interrupted` turns qualify — a completed turn, a user cancellation or a
 * token-limit stop is not a failure to retry.
 *
 * @module dsh-pi/terminal/chat/retry
 */

import type {} from '@deepseek-ai/dsh-agent'
import { createUserMessage, type ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, UserMessage } from '@deepseek-ai/dsh-session'
import { parseSkillCommand, SKILL_COMMAND_PREFIX } from '../workspace/skill-invocation.ts'

/** Result of looking for a retryable turn. */
export type RetryLookup =
  | {
    readonly kind: 'ready'
    readonly content: readonly ContentBlock[]
    readonly turn: number
    readonly attachedContext?: UserMessage
    readonly hadToolCalls?: true
  }
  | { readonly kind: 'refused'; readonly reason: string }

/** Turn-end reasons that count as a failure worth retrying. */
const RETRYABLE = new Set(['error', 'interrupted'])

/** Why one non-retryable turn end is refused. */
function refusalFor(kind: string): string {
  if (kind === 'completed') return 'The last turn completed; edit and resend the prompt if you want another pass.'
  if (kind === 'aborted') return 'The last turn was cancelled; send the prompt again to continue.'
  if (kind === 'max-tokens') return 'The last turn stopped at its output-token limit; edit and resend the prompt.'
  if (kind === 'blocked') return 'The last turn was blocked before it started; retrying it would be blocked again.'
  return `The last turn ended as "${kind}"; there is no failed turn to retry.`
}

/** Trace a claimed next-turn slot back through queue edits to the message that occupied it. */
function claimedPrompt(events: readonly SessionEvent[], claim: number): UserMessage | undefined {
  let slot = 0
  for (let index = claim - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'agent/inbox/spliced' || event.data.target !== 'next-turn') continue
    const { start, removedCount = 0, inserted } = event.data
    if (slot < start) continue
    if (slot < start + inserted.length) return inserted[slot - start]
    slot += removedCount - inserted.length
  }
  return undefined
}

/** DSH keeps the rendered mention in the prompt and the snapshot or skill body in a separate message. */
function belongsToPrompt(prompt: UserMessage, context: UserMessage): boolean {
  // Plugin-defined source kinds are absent from the core MessageSource union.
  const source = context.source as { kind: string; name?: string; references?: { label: string }[] }
  if (source.kind === 'session-reference') {
    const references = source.references
    return references !== undefined && references.length > 0 && references.every(({ label }) =>
      prompt.content.some(block => block.type === 'text' && block.text.includes(`@${label}`)))
  }
  const first = prompt.content[0]
  return source.kind === 'skill-invocation' && first?.type === 'text'
    && first.text.startsWith(SKILL_COMMAND_PREFIX) && parseSkillCommand(first.text).name === source.name
}

/** Only messages admitted to the first request can be the original input. */
function openingInput(events: readonly SessionEvent[], start: number, end: number, turn: number, hadToolCalls: boolean): RetryLookup {
  let prompt: UserMessage | undefined
  let attachedContext: UserMessage | undefined
  let claimed: UserMessage | undefined
  let claimedSteering = false
  for (let index = start + 1; index < end; index += 1) {
    const event = events[index]
    if (event === undefined || typeof event.surfaceOp === 'object') continue
    if (event.type === 'agent/inbox/spliced' && event.data.removedCount && !event.data.outcome) {
      // Inbox.claim drains next-step steering *before* the queued next-turn prompt.
      if (event.data.target === 'next-step') claimedSteering = true
      else claimed = claimedPrompt(events, index)
    }
    if (event.type === 'step/start' && (event.data.turn !== turn || event.data.step !== 1)) break
    if (event.type === 'step/end' || event.type === 'request/header' || event.type === 'assistant/message'
      || event.type === 'assistant/attempt' || event.type === 'tool/call' || event.type === 'tool/result') break
    if (event.type !== 'user/message') continue
    if (event.data.source.kind === 'user') {
      if (prompt !== undefined) break
      if (claimed !== undefined && event.data.id !== claimed.id) continue
      if (claimedSteering && claimed === undefined) break
      prompt = event.data
    } else if (prompt !== undefined && belongsToPrompt(prompt, event.data)) {
      // A new admission needs a fresh identity, even when the original snapshot is unchanged.
      const { content, source } = event.data
      attachedContext = createUserMessage({ content, source })
      break
    }
  }
  if (prompt === undefined || !prompt.content.some(block => block.type !== 'text' || block.text.trim())) {
    return { kind: 'refused', reason: 'The failed turn has no user prompt to retry.' }
  }
  return {
    kind: 'ready', content: prompt.content, turn,
    ...attachedContext === undefined ? {} : { attachedContext },
    ...hadToolCalls ? { hadToolCalls: true } : {},
  }
}

/**
 * Find the prompt that started the last failed turn.
 * @param events - durable session events in log order.
 * @returns the prompt to re-queue, or the reason there is none.
 */
export function retryablePrompt(events: readonly SessionEvent[]): RetryLookup {
  let end = -1
  let turn = 0
  let hadToolCalls = false
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/end') {
      if (end !== -1) break
      const { reason } = event.data
      if (!RETRYABLE.has(reason.kind)) return { kind: 'refused', reason: refusalFor(reason.kind) }
      end = index
      turn = event.data.turn
    } else if (event?.type === 'turn/start') {
      if (end === -1) return { kind: 'refused', reason: 'No finished turn to retry yet. The last turn is still open.' }
      if (event.data.turn !== turn) return { kind: 'refused', reason: 'The last turn has mismatched start and end records.' }
      return openingInput(events, index, end, turn, hadToolCalls)
    } else if (event?.type === 'tool/call' && event.data.turn === turn) {
      hadToolCalls = true
    }
  }
  return { kind: 'refused', reason: end === -1 ? 'No finished turn to retry yet.' : 'The failed turn has no recorded start.' }
}
