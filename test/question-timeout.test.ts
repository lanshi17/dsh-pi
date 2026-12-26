/**
 * Blocking-question deadlines in the terminal: Host countdown observation,
 * hold-on-interaction, question rendering, and queue wiring.
 * @module dsh-pi/test/question-timeout
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AskUserQuestionAnswer } from '@deepseek-ai/dsh-user-questions'
import type { AskUserQuestionRequestEvent, QuestionTimeoutId } from '@deepseek-ai/dsh-user-questions/types'
import { QuestionDialog } from '../src/terminal/components/dialogs/dialogs.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { createQuestionQueue } from '../src/terminal/chat/session/questions.ts'
import { watchQuestionTimeout, type QuestionTimeoutService } from '../src/terminal/chat/session/question-timeout.ts'
import type { TuiOverlayManager } from '../src/terminal/extension/overlay-manager.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'

const AGENT = {
  id: 'agent-1',
  session: { id: 'session-1' },
  inbox: { nextStep: [], nextTurn: [] },
} as unknown as Agent
const TIMEOUT_ID = 'timeout-1' as QuestionTimeoutId

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

function waitingService(): {
  service: QuestionTimeoutService
  holds: () => number
  aborted: () => boolean
} {
  let holdCalls = 0
  let aborted = false
  const service: QuestionTimeoutService = {
    async *watchTimeout(_agent, _id, signal) {
      yield { remainingMs: 45_000 }
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          aborted = true
          resolve()
        }, { once: true })
      })
    },
    holdTimeout() {
      holdCalls += 1
      return true
    },
  }
  return { service, holds: () => holdCalls, aborted: () => aborted }
}

test('watchQuestionTimeout renders the Host countdown and holds on request', async () => {
  const { service, holds, aborted } = waitingService()
  let changes = 0
  const countdown = watchQuestionTimeout({
    service,
    agent: AGENT,
    id: TIMEOUT_ID,
    onChange: () => { changes += 1 },
  })
  await sleep(0)
  assert.equal(countdown.remainingSeconds(), 45)
  assert.ok(changes >= 1)
  countdown.hold()
  assert.equal(holds(), 1)
  await sleep(0)
  assert.equal(countdown.remainingSeconds(), undefined, 'a held deadline no longer shows a countdown')
  assert.equal(aborted(), true, 'holding stops the local deadline stream')
  countdown.hold()
  assert.equal(holds(), 1, 'repeat holds are no-ops')
  countdown.dispose()
})

test('watchQuestionTimeout clears the countdown when another observer holds it', async () => {
  const service: QuestionTimeoutService = {
    async *watchTimeout() {
      yield { remainingMs: 5_000 }
      yield { held: true }
    },
    holdTimeout() { return false },
  }
  const countdown = watchQuestionTimeout({
    service,
    agent: AGENT,
    id: TIMEOUT_ID,
    onChange: () => {},
  })
  await sleep(0)
  assert.equal(countdown.remainingSeconds(), undefined)
  countdown.dispose()
})

test('watchQuestionTimeout ticks once per displayed second and disposes cleanly', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let changes = 0
  let seenSignal: AbortSignal | undefined
  const service: QuestionTimeoutService = {
    async *watchTimeout(_agent, _id, signal) {
      seenSignal = signal
      yield { remainingMs: 2_100 }
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => { resolve() }, { once: true })
      })
    },
    holdTimeout() { return true },
  }
  const countdown = watchQuestionTimeout({
    service,
    agent: AGENT,
    id: TIMEOUT_ID,
    onChange: () => { changes += 1 },
  })
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(countdown.remainingSeconds(), 3)
  const initial = changes
  t.mock.timers.tick(1_000)
  assert.equal(countdown.remainingSeconds(), 2)
  assert.equal(changes, initial + 1)
  t.mock.timers.tick(2_000)
  assert.equal(countdown.remainingSeconds(), 0)
  countdown.dispose()
  await sleep(0)
  assert.equal(seenSignal?.aborted, true)
  countdown.dispose()
})

test('watchQuestionTimeout degrades safely on hosts without timeout methods', async () => {
  const service = {} as Partial<QuestionTimeoutService>
  const countdown = watchQuestionTimeout({
    service,
    agent: AGENT,
    id: TIMEOUT_ID,
    onChange: () => { throw new Error('must not notify') },
  })
  await sleep(0)
  assert.equal(countdown.remainingSeconds(), undefined)
  countdown.hold()
  countdown.dispose()
})

test('QuestionDialog shows the localized blocking countdown and holds on any key', () => {
  const palette = createPalette(false)
  let holds = 0
  const timeout = {
    remainingSeconds: () => 31,
    hold: () => { holds += 1 },
  }
  try {
    setLocale('zh')
    const dialog = new QuestionDialog(
      { id: 'q', question: 'Proceed?', options: [{ label: 'Yes' }, { label: 'No' }] },
      1,
      1,
      1,
      4,
      () => 20,
      palette,
      () => {},
      () => {},
      timeout,
    )
    const text = dialog.render(80).join('\n')
    assert.match(text, /31 秒后超时拒绝/u)
    dialog.handleInput('\u001B[A')
    assert.equal(holds, 1)

    setLocale('en')
    assert.match(dialog.render(80).join('\n'), /Rejecting in 31s/u)
  } finally {
    setLocale('en')
  }
})

test('the question queue observes, holds, and settles a timed request', async () => {
  const { service, holds } = waitingService()
  let answerer: ((request: AskUserQuestionRequestEvent, next: () => Promise<AskUserQuestionAnswer>) => Promise<AskUserQuestionAnswer>) | undefined
  const ctx = {
    get(name: string) {
      return name === 'userQuestions' ? service : undefined
    },
    on(event: string, listener: typeof answerer) {
      if (event === 'user-questions/request') answerer = listener
      return () => {}
    },
  } as unknown as Context
  let dialog: QuestionDialog | undefined
  const closed = Promise.withResolvers<void>()
  const overlayManager = {
    open(request: { create(host: unknown): QuestionDialog }) {
      dialog = request.create({
        signal: new AbortController().signal,
        viewport: { columns: 80, rows: 24 },
        theme: {},
        display: (value: string) => value,
        invalidate: () => {},
        close: () => {},
      })
      return {
        state: 'active' as const,
        closed: closed.promise.then(() => ({ reason: 'closed' as const })),
        async close() {
          closed.resolve()
          return { reason: 'closed' as const }
        },
      }
    },
  } as unknown as TuiOverlayManager
  const queue = createQuestionQueue({
    ctx,
    agent: AGENT,
    resolved: {
      maxQuestionOptions: 4,
      questionDialogWidth: 80,
      questionDialogMaxHeight: 20,
    } as never,
    palette: createPalette(false),
    overlayManager,
    appendNotice: () => {},
    requestRender: () => {},
    isDisposed: () => false,
    questionMaxHeight: () => 20,
  })
  assert.ok(answerer !== undefined)
  const request: AskUserQuestionRequestEvent = {
    questions: [{ id: 'q1', question: 'Proceed?', options: [{ label: 'Yes' }, { label: 'No' }] }],
    agent: AGENT,
    timeout: { id: TIMEOUT_ID },
  }
  const pending = answerer(request, async () => { throw new Error('must not delegate') })
  assert.ok(dialog !== undefined)
  await sleep(0)
  assert.match(dialog.render(80).join('\n'), /Rejecting in 45s/u)
  dialog.handleInput('\r')
  assert.equal(holds(), 1)
  assert.deepEqual(await pending, { answers: [{ id: 'q1', selected: ['Yes'] }] })
  queue.unregister()
})

test('the question queue rejects a pre-aborted request without hanging', async () => {
  let answerer: ((request: AskUserQuestionRequestEvent, next: () => Promise<AskUserQuestionAnswer>) => Promise<AskUserQuestionAnswer>) | undefined
  const ctx = {
    get() { return undefined },
    on(event: string, listener: typeof answerer) {
      if (event === 'user-questions/request') answerer = listener
      return () => {}
    },
  } as unknown as Context
  const queue = createQuestionQueue({
    ctx,
    agent: AGENT,
    resolved: {
      maxQuestionOptions: 4,
      questionDialogWidth: 80,
      questionDialogMaxHeight: 20,
    } as never,
    palette: createPalette(false),
    overlayManager: {
      open() { assert.fail('an aborted request must not open an overlay') },
    } as unknown as TuiOverlayManager,
    appendNotice: () => {},
    requestRender: () => {},
    isDisposed: () => false,
    questionMaxHeight: () => 20,
  })
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    answerer!({
      agent: AGENT,
      signal: controller.signal,
      questions: [{ id: 'q1', question: 'Proceed?', options: [{ label: 'Yes' }] }],
    }, async () => { throw new Error('must not delegate') }),
    /interrupted before the user answered/u,
  )
  queue.unregister()
})
