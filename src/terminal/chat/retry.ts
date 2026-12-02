/**
 * `/retry`: find the prompt of the last failed turn so the terminal can queue
 * it again.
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

import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** Result of looking for a retryable turn. */
export type RetryLookup =
  | { readonly kind: 'ready'; readonly prompt: string, readonly turn: number }
  | { readonly kind: 'refused', readonly reason: string }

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

/** The text blocks of one user message, joined and trimmed. */
function userText(event: SessionEvent): string {
  const data = (event as { readonly data?: unknown }).data
  if (typeof data !== 'object' || data === null) return ''
  const record = data as Record<string, unknown>
  const source = record['source']
  const kind = typeof source === 'object' && source !== null
    ? (source as Record<string, unknown>)['kind']
    : undefined
  if (kind !== 'user') return ''
  const content = record['content']
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const part of content) {
    if (typeof part !== 'object' || part === null) continue
    const block = part as Record<string, unknown>
    if (block['type'] !== 'text') continue
    const text = block['text']
    if (typeof text === 'string') parts.push(text)
  }
  return parts.join('').trim()
}

/**
 * Find the prompt that started the last failed turn.
 * @param events - durable session events in log order.
 * @returns the prompt to re-queue, or the reason there is none.
 */
export function retryablePrompt(events: readonly SessionEvent[]): RetryLookup {
  for (let end = events.length - 1; end >= 0; end -= 1) {
    const closing = events[end]
    if (closing?.type !== 'turn/end') continue
    const reason = closing.data.reason
    if (!RETRYABLE.has(reason.kind)) return { kind: 'refused', reason: refusalFor(reason.kind) }
    const turn = closing.data.turn
    // The turn's opening prompt is the first user-authored message appended
    // after its `turn/start` (runtime context and steering follow or precede).
    let start = -1
    for (let scan = end - 1; scan >= 0; scan -= 1) {
      if (events[scan]?.type === 'turn/start') {
        start = scan
        break
      }
    }
    if (start === -1) return { kind: 'refused', reason: 'The failed turn has no recorded start.' }
    for (let scan = start + 1; scan < end; scan += 1) {
      const event = events[scan]
      if (event?.type !== 'user/message') continue
      const prompt = userText(event)
      if (prompt !== '') return { kind: 'ready', prompt, turn }
    }
    return { kind: 'refused', reason: 'The failed turn has no user prompt to retry.' }
  }
  return { kind: 'refused', reason: 'No finished turn to retry yet.' }
}
