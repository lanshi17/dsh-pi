/**
 * `/btw`: one side question answered by the current route outside the
 * transcript.
 *
 * oh-my-pi asks a second model without touching the conversation. dsh-pi has
 * no second routed model per turn, but `ctx.llm.stream()` is a public one-shot
 * call: no tools, no session events, no transcript entry. The prompt carries a
 * bounded tail of the conversation so the question has context, and the answer
 * is shown in a panel.
 *
 * @module dsh-pi/terminal/chat/side-question
 */

import type { GenerateOptions, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** Most conversation text sent with one side question, in characters. */
export const MAX_CONTEXT_CHARS = 4_000

/** Longest one side question may take before the call is aborted. */
export const SIDE_QUESTION_TIMEOUT_MS = 120_000

/** Instructions for the one-shot call. */
export const SIDE_QUESTION_SYSTEM = [
  'You are answering a side question about the current coding session.',
  'You have no tools and cannot run commands or edit files.',
  'Answer concisely and concretely; say when the provided context is not enough.',
].join('\n')

/** The route one side question runs on. */
export interface SideQuestionRoute {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: GenerateOptions['reasoningEffort']
}

/** The streaming seam, injected so tests do not need the LLM service. */
export interface SideQuestionStreamer {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** One finished side answer. */
export interface SideAnswer {
  /** Visible answer text, trimmed; empty when the model produced none. */
  readonly text: string
  /** Provider-reported usage for the call, when the adapter sends it. */
  readonly usage?: TokenUsage
}

/** Text parts of one user or assistant event. */
function eventTexts(event: SessionEvent): string[] {
  if (event.type !== 'user/message' && event.type !== 'assistant/message') return []
  const data = (event as { readonly data?: unknown }).data
  if (typeof data !== 'object' || data === null) return []
  const record = data as Record<string, unknown>
  const message = event.type === 'user/message' ? record : record['message']
  if (typeof message !== 'object' || message === null) return []
  const content = (message as Record<string, unknown>)['content']
  if (!Array.isArray(content)) return []
  const texts: string[] = []
  for (const part of content) {
    if (typeof part !== 'object' || part === null) continue
    const record = part as Record<string, unknown>
    if (record['type'] !== 'text') continue
    const text = record['text']
    if (typeof text === 'string' && text.trim() !== '') texts.push(text)
  }
  return texts
}

/**
 * A bounded tail of the conversation, oldest dropped first.
 * @param events - durable session events in log order.
 * @param maxChars - size cap for the returned text.
 * @returns `You:`/`Assistant:` lines, newest last; empty without messages.
 */
export function recentConversation(events: readonly SessionEvent[], maxChars = MAX_CONTEXT_CHARS): string {
  const lines: string[] = []
  for (const event of events) {
    const speaker = event.type === 'user/message'
      ? ((event as { readonly data?: { readonly source?: { readonly kind?: unknown } } }).data?.source?.kind === 'user' ? 'You' : undefined)
      : event.type === 'assistant/message' ? 'Assistant' : undefined
    if (speaker === undefined) continue
    for (const text of eventTexts(event)) {
      const collapsed = text.replace(/\s+/gu, ' ').trim()
      if (collapsed !== '') lines.push(`${speaker}: ${collapsed}`)
    }
  }
  let kept = ''
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index] as string
    const next = kept === '' ? line : `${line}\n${kept}`
    if (next.length > maxChars) break
    kept = next
  }
  return kept
}

/**
 * Build the one user message for the side call.
 * @param conversation - bounded conversation tail, possibly empty.
 * @param question - the typed question.
 * @returns prompt text.
 */
export function buildSideQuestionPrompt(conversation: string, question: string): string {
  if (conversation === '') return `Side question (no conversation context yet):\n\n${question}`
  return `Conversation so far (most recent last):\n\n${conversation}\n\nSide question:\n\n${question}`
}

/**
 * Ask one side question on the given route and collect its text.
 * @param streamer - the LLM streaming seam.
 * @param route - provider/model/effort for the call.
 * @param question - the typed question.
 * @param options - conversation tail and cancellation.
 * @returns the answer text and usage.
 * @throws when the stream finishes with an error or an abort.
 */
export async function askSideQuestion(
  streamer: SideQuestionStreamer,
  route: SideQuestionRoute,
  question: string,
  options: { readonly conversation?: string, readonly signal?: AbortSignal } = {},
): Promise<SideAnswer> {
  const text: string[] = []
  let usage: TokenUsage | undefined
  const request: GenerateOptions = {
    provider: route.provider,
    model: route.model,
    ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort },
    system: SIDE_QUESTION_SYSTEM,
    messages: [{
      role: 'user',
      content: [{ type: 'text', text: buildSideQuestionPrompt(options.conversation ?? '', question) }],
    }],
    ...options.signal === undefined ? {} : { signal: options.signal },
  }
  for await (const chunk of streamer.stream(request)) {
    if (chunk.type === 'text-delta') {
      text.push(chunk.text)
      continue
    }
    if (chunk.type === 'usage') {
      usage = chunk.usage
      continue
    }
    if (chunk.type === 'finish') {
      if (chunk.reason.kind === 'error') throw new Error(`the model call failed: ${chunk.reason.failure.message}`)
      if (chunk.reason.kind === 'aborted') throw new Error('the side question was aborted')
    }
  }
  return { text: text.join('').trim(), ...usage === undefined ? {} : { usage } }
}
