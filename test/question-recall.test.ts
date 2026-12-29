/**
 * Non-blocking ask-user-question recall: hiding a timed dialog, reopening an
 * open request through its parked waterfall, and answering a continued call
 * through `ctx.userQuestions.answer`.
 * @module dsh-pi/test/question-recall
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type {
  AskUserQuestionAnswer,
  AskUserQuestionItem,
  UserQuestionProjectionView,
} from '@deepseek-ai/dsh-user-questions'
import type { AskUserQuestionRequestEvent } from '@deepseek-ai/dsh-user-questions/types'
import { QuestionDialog } from '../src/terminal/components/dialogs/dialogs.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { messages, setLocale } from '../src/terminal/core/i18n.ts'
import { createQuestionQueue } from '../src/terminal/chat/session/questions.ts'
import type { TuiOverlayManager } from '../src/terminal/extension/overlay-manager.ts'

const AGENT = {
  id: 'agent-1',
  session: { id: 'session-1' },
  inbox: { nextStep: [], nextTurn: [] },
} as unknown as Agent

const QUESTION: AskUserQuestionItem = {
  id: 'q1',
  header: 'Confirm',
  question: 'Pick one',
  options: [{ label: 'Yes' }, { label: 'No' }],
}

const RESOLVED = {
  maxQuestionOptions: 4,
  questionDialogWidth: 80,
  questionDialogMaxHeight: 20,
} as never

function callId(value: string): ToolCallId {
  return value as ToolCallId
}

type QuestionListener = (
  request: AskUserQuestionRequestEvent,
  next: () => Promise<AskUserQuestionAnswer>,
) => Promise<AskUserQuestionAnswer>

interface AnswerCall {
  agent: Agent
  callId: ToolCallId
  answer: AskUserQuestionAnswer
}

function createHarness(options: {
  projection?: () => UserQuestionProjectionView | undefined
  answer?: (agent: Agent, id: ToolCallId, answer: AskUserQuestionAnswer) => boolean
} = {}) {
  let listener: QuestionListener | undefined
  const answerCalls: AnswerCall[] = []
  const service = options.answer === undefined
    ? undefined
    : {
      answer(agent: Agent, id: ToolCallId, answer: AskUserQuestionAnswer): boolean {
        answerCalls.push({ agent, callId: id, answer })
        return options.answer!(agent, id, answer)
      },
    }
  const ctx = {
    get(name: string) {
      if (name === 'sessionProjections') {
        if (options.projection === undefined) return undefined
        return {
          getProjections() {
            return { values: { userQuestions: options.projection?.() } }
          },
        }
      }
      if (name === 'userQuestions') return service
      return undefined
    },
    on(event: string, handler: QuestionListener) {
      if (event === 'user-questions/request') listener = handler
      return () => {}
    },
  } as unknown as Context
  const dialogs: QuestionDialog[] = []
  const overlayManager = {
    open(request: { create(host: unknown): QuestionDialog }) {
      const dialog = request.create({
        signal: new AbortController().signal,
        viewport: { columns: 80, rows: 24 },
        theme: {},
        display: (value: string) => value,
        invalidate: () => {},
        close: () => {},
      })
      dialogs.push(dialog)
      const deferred = Promise.withResolvers<{ reason: 'closed' }>()
      const session = {
        state: 'active' as 'active' | 'closed',
        closed: deferred.promise,
        async close() {
          session.state = 'closed'
          deferred.resolve({ reason: 'closed' })
          return { reason: 'closed' as const }
        },
      }
      return session
    },
  } as unknown as TuiOverlayManager
  const notices: { message: string; kind: string }[] = []
  const queue = createQuestionQueue({
    ctx,
    agent: AGENT,
    resolved: RESOLVED,
    palette: createPalette(false),
    overlayManager,
    appendNotice: (message, kind = 'info') => { notices.push({ message, kind }) },
    requestRender: () => {},
    isDisposed: () => false,
    questionMaxHeight: () => 20,
  })
  return {
    ask: (request: AskUserQuestionRequestEvent): Promise<AskUserQuestionAnswer> => {
      assert.ok(listener !== undefined)
      return listener(request, async () => { throw new Error('must not delegate') })
    },
    answerCalls,
    dialogs,
    queue,
    notices,
    current: (): QuestionDialog => {
      const dialog = dialogs.at(-1)
      assert.ok(dialog !== undefined)
      return dialog
    },
  }
}

test('a timed question hides on Esc and reopens through its open waterfall', async () => {
  const id = callId('call-open')
  let projection: UserQuestionProjectionView = {
    active: [{ callId: id, questions: [QUESTION], state: 'open' }],
    settled: [],
  }
  const harness = createHarness({ projection: () => projection })
  const pending = harness.ask({
    agent: AGENT,
    questions: [QUESTION],
    wait: { callId: id, timed: true },
  })
  let settled = false
  void pending.then(() => { settled = true }, () => { settled = true })
  setLocale('en')
  assert.match(harness.current().render(80).join('\n'), /Esc close/u)
  harness.current().handleInput('\x1b')
  await Promise.resolve()
  assert.equal(settled, false, 'closing the timed dialog leaves the request open')
  assert.deepEqual(harness.notices, [{ message: messages().notices.questionHidden, kind: 'info' }])
  assert.equal(harness.queue.hasPending(), true)
  assert.equal(harness.queue.reopen(), true)
  assert.equal(harness.dialogs.length, 2)
  harness.current().handleInput('\r')
  assert.deepEqual(await pending, { answers: [{ id: 'q1', selected: ['Yes'] }] })
  assert.equal(harness.answerCalls.length, 0, 'an open waterfall settles through the request')
  projection = { active: [], settled: [{ callId: id, answers: [] }] }
  assert.equal(harness.queue.hasPending(), false)
  harness.queue.unregister()
})

test('Esc still cancels a blocking question', async () => {
  const harness = createHarness()
  const pending = harness.ask({ agent: AGENT, questions: [QUESTION] })
  harness.current().handleInput('\x1b')
  await assert.rejects(pending, /interrupted before the user answered/u)
  assert.equal(harness.queue.hasPending(), false)
  harness.queue.unregister()
})

test('a timed-out question reopens as continued and answers through userQuestions.answer', async () => {
  const id = callId('call-continued')
  let projection: UserQuestionProjectionView = {
    active: [{ callId: id, questions: [QUESTION], state: 'open' }],
    settled: [],
  }
  const harness = createHarness({
    projection: () => projection,
    answer: (_agent, _id, answer) => {
      projection = { active: [], settled: [{ callId: id, answers: answer.answers }] }
      return true
    },
  })
  const controller = new AbortController()
  const pending = harness.ask({
    agent: AGENT,
    questions: [QUESTION],
    signal: controller.signal,
    wait: { callId: id, timed: true },
  })
  controller.abort(Object.assign(new Error('ask_user_question timed out'), { code: 'ASK_TIMED_OUT' }))
  await assert.rejects(pending, /interrupted before the user answered/u)
  assert.deepEqual(harness.notices, [{ message: messages().notices.questionTimedOut, kind: 'info' }])
  projection = {
    active: [{ callId: id, questions: [QUESTION], state: 'continued' }],
    settled: [],
  }
  assert.equal(harness.queue.hasPending(), true)
  assert.equal(harness.queue.reopen(), true)
  assert.equal(harness.dialogs.length, 2)
  harness.current().handleInput('\r')
  assert.deepEqual(harness.answerCalls, [{
    agent: AGENT,
    callId: id,
    answer: { answers: [{ id: 'q1', selected: ['Yes'] }] },
  }])
  assert.equal(harness.queue.hasPending(), false)
  harness.queue.unregister()
})

test('a continued question with a queued late reply is not reopened', () => {
  const id = callId('call-queued')
  const projection: UserQuestionProjectionView = {
    active: [{ callId: id, questions: [QUESTION], state: 'continued' }],
    settled: [],
  }
  const harness = createHarness({ projection: () => projection })
  const agent = AGENT as Agent & { inbox: { nextStep: unknown[]; nextTurn: unknown[] } }
  agent.inbox.nextStep.push({ source: { kind: 'user-question-reply', callId: id, outcome: 'answered' } })
  try {
    assert.equal(harness.queue.hasPending(), false)
    assert.equal(harness.queue.reopen(), false)
  } finally {
    agent.inbox.nextStep.length = 0
    harness.queue.unregister()
  }
})

test('a failed continued answer reports the Host error and keeps the call answerable', () => {
  const id = callId('call-error')
  const projection: UserQuestionProjectionView = {
    active: [{ callId: id, questions: [QUESTION], state: 'continued' }],
    settled: [],
  }
  const harness = createHarness({
    projection: () => projection,
    answer: () => { throw new Error('a reply is already queued for this question') },
  })
  assert.equal(harness.queue.reopen(), true)
  harness.current().handleInput('\r')
  assert.equal(harness.notices.length, 1)
  assert.equal(harness.notices[0]?.kind, 'error')
  assert.match(harness.notices[0]?.message ?? '', /Could not send the question answer: a reply is already queued/u)
  assert.equal(harness.queue.hasPending(), true)
  harness.queue.unregister()
})

test('dismissing a continued recall closes it without sending an answer', () => {
  const id = callId('call-dismiss')
  const projection: UserQuestionProjectionView = {
    active: [{ callId: id, questions: [QUESTION], state: 'continued' }],
    settled: [],
  }
  const harness = createHarness({
    projection: () => projection,
    answer: () => true,
  })
  assert.equal(harness.queue.reopen(), true)
  harness.current().handleInput('\x1b')
  assert.equal(harness.answerCalls.length, 0)
  assert.equal(harness.queue.hasPending(), true)
  harness.queue.unregister()
})

test('a parked timed question reopens without a Session projection', async () => {
  const id = callId('call-no-projection')
  const harness = createHarness()
  const pending = harness.ask({
    agent: AGENT,
    questions: [QUESTION],
    wait: { callId: id, timed: true },
  })
  harness.current().handleInput('\x1b')
  assert.equal(harness.queue.hasPending(), true)
  assert.equal(harness.queue.reopen(), true)
  harness.current().handleInput('\r')
  assert.deepEqual(await pending, { answers: [{ id: 'q1', selected: ['Yes'] }] })
  harness.queue.unregister()
})
