/**
 * Model-generated prompt prediction (ghost text) for the terminal composer.
 *
 * Uses the same one-shot `ctx.llm.stream()` seam as `/btw`: no tools, no
 * session events, no transcript pollution. Predictions are best-effort and
 * strictly cancellable so a slow or failed route never blocks or disturbs the
 * interactive prompt.
 *
 * @module dsh-pi/terminal/chat/prompt-prediction
 */

import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { loadPrompt } from '../../../shared/text/prompts.ts'
import {
  recentConversation,
  type SideQuestionRoute,
  type SideQuestionStreamer,
} from '../session/side-question.ts'

/** Most conversation text sent with one prediction request, in characters. */
export const MAX_PREDICTION_CONTEXT_CHARS = 3_000

/** Longest one prediction call may run before being silently aborted. */
export const PROMPT_PREDICTION_TIMEOUT_MS = 12_000

/** Idle pause before requesting a continuation for an edited draft. */
export const PROMPT_PREDICTION_DEBOUNCE_MS = 650

/** Maximum accepted prediction length; longer multi-sentence replies are dropped. */
export const MAX_PREDICTION_CHARS = 120

/** Minimum draft length before triggering a draft-continuation request. */
export const MIN_DRAFT_PREDICTION_CHARS = 2

/** Maximum tokens requested from the model for one ghost prediction (leaves room for reasoning models before the 1-line output). */
const MAX_PREDICTION_TOKENS = 512

/** Static system prompt loaded from `prompts/prompt-predict.md`. */
export const PROMPT_PREDICTION_SYSTEM = loadPrompt('prompt-predict')

const LEADING_LABEL = /^(?:you|user|next|prompt|follow[- ]?up|用户|建议|下一句)\s*[:：]\s*/iu
const LEADING_BULLET = /^(?:[-*•>]\s+|\d+[.)]\s+)/u
const SURROUNDING_QUOTES: readonly [string, string][] = [
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
  ['“', '”'],
  ['「', '」'],
  ['『', '』'],
]

/**
 * Normalize raw model output into one clean single-line prompt prediction.
 *
 * @param raw - raw text collected from the model stream.
 * @param draft - current user draft (empty when predicting after a completed turn).
 * @returns normalized full predicted prompt, or an empty string when unusable.
 */
export function sanitizePrediction(raw: string, draft = ''): string {
  // Take only the first non-empty line so stray explanations cannot leak in.
  const firstLine = raw
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map(line => line.trim())
    .find(line => line !== '' && !line.startsWith('```'))
  if (firstLine === undefined) return ''

  let text = firstLine.replace(/\s+/gu, ' ').trim()
  text = text.replace(LEADING_LABEL, '').replace(LEADING_BULLET, '').trim()

  for (const [open, close] of SURROUNDING_QUOTES) {
    if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
      text = text.slice(open.length, text.length - close.length).trim()
    }
  }
  if (text === '') return ''

  // Never suggest slash/shell commands unless the user already started one.
  if ((text.startsWith('/') || text.startsWith('!')) && !draft.trimStart().startsWith(text[0]!)) {
    return ''
  }

  let full = text
  if (draft !== '') {
    const lowerDraft = draft.toLocaleLowerCase()
    const lowerText = text.toLocaleLowerCase()
    if (lowerText.startsWith(lowerDraft)) {
      // Preserve the user's exact typed prefix casing/characters.
      full = draft + text.slice(draft.length)
    } else {
      // Model returned only the continuation suffix; join seamlessly.
      const needsSpace = /[A-Za-z0-9]$/u.test(draft) && /^[A-Za-z0-9]/u.test(text)
      full = `${draft}${needsSpace ? ' ' : ''}${text}`
    }
  }

  if (full.length <= draft.length) return ''
  if (full.length > MAX_PREDICTION_CHARS) return ''
  return full
}

/**
 * Compute the remaining ghost suffix to display at the cursor for `draft`.
 *
 * @param prediction - full predicted prompt text.
 * @param draft - current editor text.
 * @returns the non-empty suffix to append at the cursor, or `undefined` when incompatible.
 */
export function ghostSuffix(prediction: string | undefined, draft: string): string | undefined {
  if (prediction === undefined || prediction === '') return undefined
  if (draft === '') return prediction
  if (draft.includes('\n')) return undefined
  const trimmed = draft.trimStart()
  if (trimmed.startsWith('/') || trimmed.startsWith('!')) return undefined
  if (prediction.length <= draft.length) return undefined
  if (prediction.startsWith(draft)) return prediction.slice(draft.length)
  if (prediction.toLocaleLowerCase().startsWith(draft.toLocaleLowerCase())) {
    return prediction.slice(draft.length)
  }
  return undefined
}

/**
 * Build the user message sent to the prediction model.
 *
 * @param conversation - bounded recent transcript (`You:`/`Assistant:` lines).
 * @param draft - optional partial user input.
 * @returns prompt text.
 */
export function buildPromptPredictionInput(conversation: string, draft = ''): string {
  const sections: string[] = []
  if (conversation !== '') {
    sections.push(`Recent conversation (most recent last):\n\n${conversation}`)
  }
  if (draft !== '') {
    sections.push(`Current partial user draft (complete this exact input):\n${draft}`)
  } else {
    sections.push('Predict the single most likely next user prompt.')
  }
  return sections.join('\n\n')
}

/**
 * Request one prompt prediction from the configured LLM route.
 *
 * Best-effort: returns `undefined` on abort, timeout, empty output, or provider
 * error so background prediction never surfaces an error to the user.
 */
export async function predictNextPrompt(
  streamer: SideQuestionStreamer,
  route: SideQuestionRoute,
  options: {
    readonly conversation?: string
    readonly draft?: string
    readonly sessionId?: GenerateOptions['sessionId']
    readonly signal?: AbortSignal
    readonly timeoutMs?: number
  } = {},
): Promise<string | undefined> {
  const conversation = options.conversation ?? ''
  const draft = options.draft ?? ''
  if (conversation === '' && draft.trim() === '') return undefined

  const timeoutMs = options.timeoutMs ?? PROMPT_PREDICTION_TIMEOUT_MS
  const controller = new AbortController()
  const onAbort = (): void => { controller.abort(options.signal?.reason) }
  if (options.signal?.aborted) return undefined
  options.signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)

  try {
    const request: GenerateOptions = {
      provider: route.provider,
      model: route.model,
      system: loadPrompt('prompt-predict'),
      messages: [{
        role: 'user',
        content: [{ type: 'text', text: buildPromptPredictionInput(conversation, draft) }],
      }],
      maxTokens: MAX_PREDICTION_TOKENS,
      ...options.sessionId === undefined ? {} : { sessionId: options.sessionId },
      signal: controller.signal,
    }
    const chunks: string[] = []
    for await (const chunk of streamer.stream(request)) {
      if (controller.signal.aborted) return undefined
      if (chunk.type === 'text-delta') {
        chunks.push(chunk.text)
        // Stop early once we have a complete first line or exceed the cap.
        const joined = chunks.join('')
        if (joined.includes('\n') && joined.trim() !== '') {
          controller.abort()
          break
        }
        if (joined.length > MAX_PREDICTION_CHARS * 2) {
          controller.abort()
          break
        }
      } else if (chunk.type === 'finish' && (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted')) {
        return undefined
      }
    }
    const cleaned = sanitizePrediction(chunks.join(''), draft)
    return cleaned === '' ? undefined : cleaned
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

/** Collaborators for {@link PromptPredictor}. */
export interface PromptPredictorDeps {
  readonly streamer: SideQuestionStreamer
  readonly route: () => SideQuestionRoute | undefined
  readonly sessionId?: () => GenerateOptions['sessionId']
  readonly events: () => readonly SessionEvent[]
  readonly draft: () => string
  readonly isBusy: () => boolean
  readonly onUpdate: () => void
  readonly debounceMs?: number
  readonly timeoutMs?: number
}

/**
 * Stateful lifecycle manager for composer ghost-text predictions.
 *
 * Schedules predictions after a turn completes or after a typing pause,
 * cancels stale work on new input/turns, and exposes the matching suffix for
 * the current editor buffer.
 */
export class PromptPredictor {
  private enabledFlag: boolean
  private prediction: string | undefined
  private generation = 0
  private inflight: AbortController | undefined
  private debounceTimer: ReturnType<typeof setTimeout> | undefined
  private disposed = false

  constructor(private readonly deps: PromptPredictorDeps, enabled = true) {
    this.enabledFlag = enabled
  }

  /** Whether model-generated prompt prediction is enabled. */
  get enabled(): boolean {
    return this.enabledFlag
  }

  /** Enable or disable predictions immediately. */
  setEnabled(enabled: boolean): void {
    this.enabledFlag = enabled
    if (!enabled) this.clear()
  }

  /** Active ghost suffix for `draft`, or `undefined` when none applies. */
  current(draft: string): string | undefined {
    if (!this.enabledFlag || this.disposed) return undefined
    return ghostSuffix(this.prediction, draft)
  }

  /** Cancel any pending debounce timer or in-flight LLM request. */
  cancel(): void {
    this.generation += 1
    if (this.debounceTimer !== undefined) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = undefined
    }
    if (this.inflight !== undefined) {
      this.inflight.abort()
      this.inflight = undefined
    }
  }

  /** Clear the displayed prediction and cancel any pending request. */
  clear(): void {
    const hadPrediction = this.prediction !== undefined
    this.prediction = undefined
    this.cancel()
    if (hadPrediction) this.deps.onUpdate()
  }

  /** Dismiss the currently visible prediction (e.g. on Esc). */
  dismiss(): boolean {
    if (this.prediction === undefined) return false
    this.clear()
    return true
  }

  /** Schedule a fresh next-prompt prediction right after a completed turn. */
  scheduleAfterTurn(): void {
    if (!this.enabledFlag || this.disposed || this.deps.isBusy()) return
    const draft = this.deps.draft()
    if (draft !== '') return
    this.clear()
    const conversation = recentConversation(this.deps.events(), MAX_PREDICTION_CONTEXT_CHARS)
    if (conversation === '') return
    this.launch(conversation, '')
  }

  /**
   * React to an editor text change: keep a matching prediction intact, or
   * clear and schedule a debounced continuation when the draft diverges.
   */
  onDraftChanged(draft: string): void {
    if (!this.enabledFlag || this.disposed) return
    if (this.deps.isBusy()) {
      this.clear()
      return
    }
    // Keep existing prediction smoothly narrowing while the user types its prefix.
    if (this.prediction !== undefined && ghostSuffix(this.prediction, draft) !== undefined) {
      if (this.debounceTimer !== undefined) {
        clearTimeout(this.debounceTimer)
        this.debounceTimer = undefined
      }
      return
    }
    // Draft diverged (or became empty / multi-line / command): drop stale ghost.
    const hadPrediction = this.prediction !== undefined
    this.prediction = undefined
    this.cancel()
    if (hadPrediction) this.deps.onUpdate()

    if (!this.canPredictForDraft(draft)) return
    const runId = this.generation
    const delay = this.deps.debounceMs ?? PROMPT_PREDICTION_DEBOUNCE_MS
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined
      if (this.disposed || !this.enabledFlag || runId !== this.generation || this.deps.isBusy()) return
      const currentDraft = this.deps.draft()
      if (currentDraft !== draft || !this.canPredictForDraft(currentDraft)) return
      const conversation = recentConversation(this.deps.events(), MAX_PREDICTION_CONTEXT_CHARS)
      this.launch(conversation, currentDraft)
    }, delay)
  }

  /** Dispose all timers and in-flight requests when the terminal unmounts. */
  dispose(): void {
    this.disposed = true
    this.prediction = undefined
    this.cancel()
  }

  private canPredictForDraft(draft: string): boolean {
    if (draft.includes('\n')) return false
    const trimmed = draft.trim()
    if (trimmed.length < MIN_DRAFT_PREDICTION_CHARS) return false
    if (trimmed.startsWith('/') || trimmed.startsWith('!') || trimmed.includes('@')) return false
    // Skip drafts containing collapsed paste attachment markers.
    if (/\[paste #\d+/u.test(draft)) return false
    return true
  }

  private launch(conversation: string, draft: string): void {
    const route = this.deps.route()
    if (route === undefined) return
    this.cancel()
    const runId = this.generation
    const controller = new AbortController()
    this.inflight = controller
    const sessionId = this.deps.sessionId?.()
    void predictNextPrompt(this.deps.streamer, route, {
      conversation,
      draft,
      ...sessionId === undefined ? {} : { sessionId },
      signal: controller.signal,
      ...this.deps.timeoutMs === undefined ? {} : { timeoutMs: this.deps.timeoutMs },
    }).then(result => {
      if (this.inflight === controller) this.inflight = undefined
      if (this.disposed || !this.enabledFlag || runId !== this.generation || this.deps.isBusy()) return
      if (result === undefined) return
      const currentDraft = this.deps.draft()
      if (ghostSuffix(result, currentDraft) === undefined) return
      this.prediction = result
      this.deps.onUpdate()
    })
  }
}
