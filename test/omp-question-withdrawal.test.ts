import assert from 'node:assert/strict'
import childProcess, { type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
// @ts-expect-error OMP loads this JavaScript extension directly, without declarations.
import { DshTransport } from '../omp/dsh-transport.mjs'
import { readRequest, type Request, type Response } from '../src/omp-bridge/protocol.js'
import { Questions } from '../src/omp-bridge/questions.js'

type Question = Extract<Response, { type: 'question' }>
type Prompt = Extract<Request, { type: 'prompt' }>
type Completion = Extract<Response, { type: 'done' }>

interface Transport {
  request(packet: Omit<Prompt, 'id'>, handlers: {
    onUpdate(packet: Response): void
    onQuestion(packet: Question, signal: AbortSignal): Promise<string>
  }): Promise<Completion>
  close(): Promise<void>
}

test('a shared abort withdraws only the question that reached the dialog', async () => {
  const frames: Response[] = []
  const questions = new Questions(frame => { frames.push(frame) })
  const timed = new AbortController()
  const first = questions.ask('turn', 'Displayed', ['Allow once', 'Deny'], timed.signal)
  const hidden = questions.ask('turn', 'Not displayed', [], timed.signal)
  const next = questions.ask('turn', 'Still waiting', ['Allow once', 'Deny'], new AbortController().signal)
  const shown = frames[0]
  assert.equal(shown?.type, 'question')
  timed.abort()

  const following = frames[2]
  assert.equal(following?.type, 'question')
  assert.equal(following.title, 'Still waiting')
  assert.deepEqual(frames, [shown, { type: 'question-withdrawn', id: 'turn', questionId: shown.questionId }, following])
  questions.answer('turn', shown.questionId, 'Allow once')
  questions.answer('turn', following.questionId, 'Deny')
  assert.deepEqual(await Promise.all([first, hidden, next]), [null, null, 'Deny'])
})

test('OMP keeps the turn alive when a question withdrawal crosses a late answer', async t => {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const received: (Request | Extract<Response, { type: 'error' }>)[] = []
  createInterface({ input: stdin }).on('line', line => { received.push(readRequest(line)) })
  const child = Object.assign(new EventEmitter(), {
    pid: 1, stdin, stdout, exitCode: null, signalCode: null,
    kill() { stdout.end(); child.emit('close', 1, null) },
  })
  stdin.once('finish', () => { stdout.end(); child.emit('close', 0, null) })
  const spawn = t.mock.method(childProcess, 'spawn', () => child as unknown as ChildProcess)
  syncBuiltinESMExports()
  const patch = process.env.DSH_PI_OMP_PATCH
  const executable = process.env.DSH_PI_DSH
  let transport: Transport
  try {
    process.env.DSH_PI_OMP_PATCH = 'unused.yml'
    process.env.DSH_PI_DSH = process.execPath
    transport = new DshTransport()
  } finally {
    spawn.mock.restore()
    syncBuiltinESMExports()
    if (patch === undefined) delete process.env.DSH_PI_OMP_PATCH
    else process.env.DSH_PI_OMP_PATCH = patch
    if (executable === undefined) delete process.env.DSH_PI_DSH
    else process.env.DSH_PI_DSH = executable
  }
  t.after(() => transport.close())
  const send = (frame: Response) => { stdout.write(`${JSON.stringify(frame)}\n`) }
  const dialogs: { questionId: string, signal: AbortSignal, resolve(value: string): void }[] = []
  const completion = transport.request({ type: 'prompt', content: [{ type: 'text', text: 'Continue' }] }, {
    onUpdate() {},
    onQuestion({ questionId }, signal) {
      const { promise, resolve } = Promise.withResolvers<string>()
      dialogs.push({ questionId, signal, resolve })
      return promise
    },
  })
  void completion.catch(() => {})
  send({ type: 'ready', sessionId: 'session' })
  await setImmediate()
  const prompt = received.shift()
  assert.equal(prompt?.type, 'prompt')
  const { id } = prompt
  const questions = new Questions(send)
  const ask = (title: string, controller: AbortController) => questions.ask(id, title, ['Allow once', 'Deny'], controller.signal)

  const firstController = new AbortController()
  const first = ask('Times out while open', firstController)
  const secondController = new AbortController()
  const second = ask('Times out after the UI answers', secondController)
  const third = ask('Still needs an answer', new AbortController())
  assert.equal(dialogs.length, 1)
  firstController.abort()
  const [oldDialog, crossedDialog] = dialogs
  assert.ok(oldDialog?.signal.aborted)
  assert.equal(crossedDialog?.signal.aborted, false)
  // An OMP operation that resolves late must not send an approval or clear the new dialog.
  oldDialog.resolve('Allow once')
  await setImmediate()
  assert.equal(received.length, 0)

  crossedDialog.resolve('Allow once')
  await setImmediate()
  const stale = received.shift()
  assert.deepEqual(stale, { type: 'answer', id, questionId: crossedDialog.questionId, value: 'Allow once' })
  // The wire answer was sent, but DSH withdraws before processing it.
  secondController.abort()
  assert.equal(stale?.type, 'answer')
  questions.answer(stale.id, stale.questionId, stale.value)
  const nextDialog = dialogs[2]
  assert.equal(nextDialog?.signal.aborted, false)
  nextDialog.resolve('Deny')
  await setImmediate()
  const answer = received.shift()
  assert.deepEqual(answer, { type: 'answer', id, questionId: nextDialog.questionId, value: 'Deny' })
  assert.equal(answer?.type, 'answer')
  questions.answer(answer.id, answer.questionId, answer.value)

  const lastController = new AbortController()
  const last = ask('Times out before completion', lastController)
  lastController.abort()
  const lastDialog = dialogs[3]
  assert.ok(lastDialog?.signal.aborted)
  const terminal = { type: 'done', id, reason: 'completed', text: 'Finished' } as const
  send(terminal)
  lastDialog.resolve('Allow once')
  assert.deepEqual(await completion, terminal)
  assert.deepEqual(await Promise.all([first, second, third, last]), [null, null, 'Deny', null])
  assert.equal(received.length, 0)
})
