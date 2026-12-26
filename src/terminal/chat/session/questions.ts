/**
 * Ask-user-question sub-machine for the interactive chat channel. Answers the
 * agent-scoped `user-questions/request` waterfall, presents one question
 * overlay at a time in FIFO order, and settles each request on answer, abort,
 * overlay error, or channel shutdown. Non-blocking timed requests can be
 * dismissed and reopened, including through the Session projection after their
 * foreground wait ends and the call becomes continued.
 * @module dsh-pi/terminal/chat/questions
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { errorChain, type ToolCallId } from '@deepseek-ai/dsh-llm'
import {
  UserQuestionError,
  type AskUserQuestionAnswer,
  type AskUserQuestionAnswerItem,
  type AskUserQuestionItem,
  type PendingUserQuestion,
  type UserQuestionProjectionView,
} from '@deepseek-ai/dsh-user-questions'
import type { AskUserQuestionRequestEvent } from '@deepseek-ai/dsh-user-questions/types'
import type { TuiOverlaySession } from '../../extension/types.ts'
import { QuestionDialog, type QuestionSelection } from '../../components/dialogs/dialogs.ts'
import { messages } from '../../core/i18n.ts'
import type { ChannelNotice, ChatChannelDeps } from '../shared/channel.ts'
import { watchQuestionTimeout, type QuestionCountdown } from './question-timeout.ts'

/** Shared presentation state for one question dialog sequence. */
interface QuestionFlow {
  readonly questions: readonly AskUserQuestionItem[]
  readonly dismissible: boolean
  timeout: QuestionCountdown | undefined
  readonly signal: AbortSignal | undefined
  index: number
  answers: AskUserQuestionAnswerItem[]
  overlay: TuiOverlaySession | undefined
}

/** One queued, active, or parked ask-user-question request and its running answers. */
interface PendingQuestion extends QuestionFlow {
  readonly request: AskUserQuestionRequestEvent
  readonly callId: ToolCallId | undefined
  resolve(answer: AskUserQuestionAnswer): void
  reject(error: unknown): void
  onAbort: () => void
}

/** One reopened question whose timed call has already continued. */
interface RecallQuestion extends QuestionFlow {
  readonly callId: ToolCallId
}

/** One answerable question selected for reopening. */
type AnswerableQuestion =
  | { readonly kind: 'open'; readonly pending: PendingQuestion }
  | { readonly kind: 'continued'; readonly row: PendingUserQuestion }

/** Callbacks a displayed question sequence reports to its owner. */
interface FlowHandlers {
  complete(): void
  dismiss(): void
  error(result: FlowErrorResult): void
}

/** Overlay failures the question queue turns back into a rejected request or notice. */
type FlowErrorResult =
  | { readonly reason: 'error'; readonly error: unknown }
  | { readonly reason: 'aborted' }

/** Collaborators the question queue needs from the chat channel. */
export interface QuestionQueueDeps extends ChatChannelDeps, ChannelNotice {
  /** Agent whose questions this terminal answers; other agents' requests fall through. */
  readonly agent: Agent
  /** Current row budget after reserving the editor. */
  questionMaxHeight(): number
}

/** Ask-user-question controller for one chat channel. */
export interface QuestionQueue {
  /** Reject the active and all queued questions and close a recall dialog (shutdown). */
  rejectAll(): void
  /** Remove the `user-questions/request` answerer. */
  unregister(): void
  /** Whether Shift+← has an open or continued question to reopen now. */
  hasPending(): boolean
  /**
   * Reopen the newest answerable question in the inline dialog.
   * @returns whether a dialog was opened.
   */
  reopen(): boolean
}

/** Whether a Host question deadline expired rather than the turn being aborted. */
function isQuestionTimeout(reason: unknown): boolean {
  if (typeof reason !== 'object' || reason === null || !('code' in reason)) return false
  return reason.code === 'ASK_TIMED_OUT'
}

/**
 * Build the ask-user-question queue for one chat channel.
 * @param deps - channel collaborators and overlay host.
 * @returns the controller used at shutdown to drain and unregister.
 */
export function createQuestionQueue(deps: QuestionQueueDeps): QuestionQueue {
  const { ctx, agent, resolved, palette, overlayManager } = deps
  const questionQueue: PendingQuestion[] = []
  const parked: PendingQuestion[] = []
  let activeRequest: PendingQuestion | undefined
  let activeContinued: RecallQuestion | undefined

  const projections = (): UserQuestionProjectionView | undefined => {
    const registry = ctx.get('sessionProjections', false)
    if (registry === undefined) return undefined
    return registry.getProjections(agent.session, ['userQuestions']).values.userQuestions
  }

  const replyQueued = (callId: ToolCallId): boolean => {
    for (const message of [...agent.inbox.nextStep, ...agent.inbox.nextTurn]) {
      const source: { readonly kind: string; readonly callId?: unknown } = message.source
      if (source.kind === 'user-question-reply' && source.callId === callId) return true
    }
    return false
  }

  const findAnswerable = (): AnswerableQuestion | undefined => {
    const parkedByCall = new Map<ToolCallId, PendingQuestion>()
    for (const pending of parked) {
      if (pending.callId !== undefined) parkedByCall.set(pending.callId, pending)
    }
    const view = projections()
    if (view !== undefined) {
      for (let index = view.active.length - 1; index >= 0; index -= 1) {
        const row = view.active[index]
        if (row === undefined) continue
        if (row.state === 'continued') {
          if (!replyQueued(row.callId)) return { kind: 'continued', row }
          continue
        }
        const pending = parkedByCall.get(row.callId)
        if (pending !== undefined) return { kind: 'open', pending }
      }
      return undefined
    }
    for (let index = parked.length - 1; index >= 0; index -= 1) {
      const pending = parked[index]
      if (pending !== undefined) return { kind: 'open', pending }
    }
    return undefined
  }

  const releasePending = (pending: PendingQuestion): void => {
    pending.signal?.removeEventListener('abort', pending.onAbort)
    pending.timeout?.dispose()
    pending.timeout = undefined
  }

  const closeOverlay = (flow: QuestionFlow): void => {
    const overlay = flow.overlay
    flow.overlay = undefined
    void overlay?.close()
  }

  const rejectQuestion = (pending: PendingQuestion): void => {
    closeOverlay(pending)
    releasePending(pending)
    pending.reject(new UserQuestionError(
      'ask_user_question was interrupted before the user answered',
      'ASK_ABORTED',
    ))
  }

  const showFlow = (flow: QuestionFlow, handlers: FlowHandlers): void => {
    const question = flow.questions[flow.index]
    if (question === undefined) {
      handlers.complete()
      return
    }
    const session = overlayManager.open({
      ...flow.signal === undefined ? {} : { signal: flow.signal },
      create: () => new QuestionDialog(
        question,
        flow.index + 1,
        flow.questions.length,
        flow.questions.length - flow.answers.length,
        resolved.maxQuestionOptions,
        () => deps.questionMaxHeight(),
        palette,
        (selection: QuestionSelection) => {
          flow.overlay = undefined
          void session.close()
          flow.answers.push({ id: question.id, ...selection })
          flow.index += 1
          showFlow(flow, handlers)
        },
        () => {
          if (flow.overlay !== session) return
          flow.overlay = undefined
          void session.close()
          handlers.dismiss()
        },
        flow.timeout,
        String(agent.session.id),
        flow.dismissible,
      ),
      options: {
        width: resolved.questionDialogWidth,
        maxHeight: resolved.questionDialogMaxHeight,
      },
    }, 'inline')
    flow.overlay = session
    void session.closed.then((result) => {
      if (flow.overlay !== session) return
      flow.overlay = undefined
      if (result.reason === 'error') handlers.error({ reason: 'error', error: result.error })
      else if (result.reason === 'aborted') handlers.error({ reason: 'aborted' })
    })
    deps.requestRender()
  }

  const submitContinuedAnswer = (recall: RecallQuestion): void => {
    const service = ctx.get('userQuestions', false)
    if (service === undefined || typeof service.answer !== 'function') {
      deps.appendNotice(messages().notices.questionUnavailable, 'warning')
      return
    }
    try {
      const accepted = service.answer(agent, recall.callId, { answers: recall.answers })
      if (!accepted) deps.appendNotice(messages().notices.questionGone, 'warning')
    } catch (error: unknown) {
      deps.appendNotice(messages().notices.questionAnswerFailed(errorChain(error)), 'error')
    }
  }

  const startNextQuestion = (): void => {
    if (activeRequest !== undefined || activeContinued !== undefined || deps.isDisposed()) return
    const pending = questionQueue.shift()
    if (pending === undefined) return
    activeRequest = pending
    showRequest(pending)
  }

  const showRequest = (pending: PendingQuestion): void => {
    showFlow(pending, {
      complete: () => {
        activeRequest = undefined
        releasePending(pending)
        pending.resolve({ answers: pending.answers })
        startNextQuestion()
      },
      dismiss: () => {
        activeRequest = undefined
        if (pending.dismissible) {
          if (!parked.includes(pending)) parked.push(pending)
          if (!deps.isDisposed()) deps.appendNotice(messages().notices.questionHidden)
          startNextQuestion()
          return
        }
        rejectQuestion(pending)
        startNextQuestion()
      },
      error: (result) => {
        activeRequest = undefined
        releasePending(pending)
        pending.reject(new UserQuestionError(
          result.reason === 'error'
            ? `ask_user_question TUI failed: ${errorChain(result.error)}`
            : 'ask_user_question was interrupted before the user answered',
          'ASK_ABORTED',
        ))
        startNextQuestion()
      },
    })
  }

  const showRecall = (recall: RecallQuestion): void => {
    showFlow(recall, {
      complete: () => {
        activeContinued = undefined
        submitContinuedAnswer(recall)
        startNextQuestion()
      },
      dismiss: () => {
        activeContinued = undefined
        startNextQuestion()
      },
      error: (result) => {
        activeContinued = undefined
        if (result.reason === 'error' && !deps.isDisposed()) {
          deps.appendNotice(messages().notices.questionDialogFailed(errorChain(result.error)), 'error')
        }
        startNextQuestion()
      },
    })
  }

  const abortPending = (pending: PendingQuestion): void => {
    const timedOut = isQuestionTimeout(pending.signal?.reason)
    if (activeRequest === pending) {
      activeRequest = undefined
      rejectQuestion(pending)
      if (timedOut && !deps.isDisposed()) deps.appendNotice(messages().notices.questionTimedOut)
      startNextQuestion()
      return
    }
    const parkedIndex = parked.indexOf(pending)
    if (parkedIndex >= 0) {
      parked.splice(parkedIndex, 1)
      rejectQuestion(pending)
      if (timedOut && !deps.isDisposed()) deps.appendNotice(messages().notices.questionTimedOut)
      return
    }
    // A non-active pending ask remains in the queue until this listener settles it.
    const queuedIndex = questionQueue.indexOf(pending)
    if (queuedIndex >= 0) questionQueue.splice(queuedIndex, 1)
    rejectQuestion(pending)
    if (timedOut && !deps.isDisposed()) deps.appendNotice(messages().notices.questionTimedOut)
  }

  // Answer only this terminal's agent. A request naming another agent belongs
  // to that agent's UI, and one naming no agent cannot be proven to be ours.
  const disposeAnswerer = ctx.on('user-questions/request', async (request, next) => {
    if (request.agent !== agent) return next()
    return new Promise<AskUserQuestionAnswer>((resolveAnswer, reject) => {
      if (request.signal?.aborted === true) {
        reject(new UserQuestionError(
          'ask_user_question was interrupted before the user answered',
          'ASK_ABORTED',
        ))
        return
      }
      const timeout = request.timeout === undefined ? undefined : watchQuestionTimeout({
        service: ctx.get('userQuestions', false),
        agent,
        id: request.timeout.id,
        onChange: () => {
          if (!deps.isDisposed()) deps.requestRender()
        },
      })
      const wait = request.wait
      const callId = wait === undefined ? undefined : wait.callId
      const pending: PendingQuestion = {
        request,
        questions: request.questions,
        callId,
        dismissible: wait?.timed === true && callId !== undefined,
        signal: request.signal,
        index: 0,
        answers: [],
        overlay: undefined,
        timeout,
        resolve: resolveAnswer,
        reject,
        onAbort: () => { abortPending(pending) },
      }
      request.signal?.addEventListener('abort', pending.onAbort, { once: true })
      questionQueue.push(pending)
      startNextQuestion()
    })
  })

  return {
    rejectAll(): void {
      if (activeRequest !== undefined) {
        const pending = activeRequest
        activeRequest = undefined
        rejectQuestion(pending)
      }
      if (activeContinued !== undefined) {
        const recall = activeContinued
        activeContinued = undefined
        closeOverlay(recall)
      }
      for (const pending of questionQueue.splice(0)) rejectQuestion(pending)
      for (const pending of parked.splice(0)) rejectQuestion(pending)
    },
    unregister(): void { disposeAnswerer() },
    hasPending(): boolean { return findAnswerable() !== undefined },
    reopen(): boolean {
      if (deps.isDisposed() || activeRequest !== undefined || activeContinued !== undefined) return false
      const target = findAnswerable()
      if (target === undefined) return false
      if (target.kind === 'open') {
        const position = parked.indexOf(target.pending)
        if (position >= 0) parked.splice(position, 1)
        activeRequest = target.pending
        showRequest(target.pending)
        return true
      }
      const recall: RecallQuestion = {
        callId: target.row.callId,
        questions: target.row.questions,
        dismissible: true,
        signal: undefined,
        timeout: undefined,
        index: 0,
        answers: [],
        overlay: undefined,
      }
      activeContinued = recall
      showRecall(recall)
      return true
    },
  }
}
