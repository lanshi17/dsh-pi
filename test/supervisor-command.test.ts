import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SubagentActivationSpec, SubagentResult } from '@deepseek-ai/dsh-subagent'
import { observeCommandProgress } from '../src/commands/command-progress.js'
import type { CommandInvocationLike } from '../src/shared/contracts/contracts.js'
import {
  DEFAULT_WORKERS,
  MAX_WORKERS,
  SUPERVISOR_COMMAND_NAME,
  createSupervisorCommand,
  formatSupervisorReport,
  parseSupervisorArgs,
  parseSupervisorPlan,
  planPrompt,
  runSupervisorCommand,
  sanitizeWorkerName,
  workerBrief,
  type SupervisorStreamer,
  type SupervisorSubagents,
} from '../src/commands/supervisor-command.js'

const route = { provider: 'fake', model: 'fake-model' }

function invocation(rawInput: string, signal?: AbortSignal): CommandInvocationLike {
  return {
    rawInput,
    signal: signal ?? new AbortController().signal,
    agent: { session: { id: 'main-session', header: { cwd: '/ws' } }, model: { current: () => route } },
  }
}

const noAgent = (rawInput: string): CommandInvocationLike => ({
  rawInput,
  signal: new AbortController().signal,
  agent: { session: { id: 'main-session' } },
})

/** An LLM seam that answers with a fixed plan text. */
function streamer(text: string | (() => string), seen: string[] = []): SupervisorStreamer {
  return {
    async *stream(options) {
      seen.push(options.messages.map(message => JSON.stringify(message.content)).join(''))
      const answer = typeof text === 'function' ? text() : text
      yield { type: 'text-delta', text: answer } as never
      yield { type: 'finish', reason: { kind: 'completed' } } as never
    },
  }
}

interface Worker {
  readonly spec: SubagentActivationSpec
  readonly settle: (result: SubagentResult) => void
  readonly fail: (error: Error) => void
  readonly disposed: () => boolean
}

/** A subagent seam whose results settle only when the test says so. */
function subagents(options: { readonly rejectStart?: string } = {}): {
  readonly service: SupervisorSubagents
  readonly workers: Worker[]
} {
  const workers: Worker[] = []
  const service: SupervisorSubagents = {
    async startActivation(spec) {
      if (options.rejectStart !== undefined) throw new Error(options.rejectStart)
      const done = Promise.withResolvers<SubagentResult>()
      let disposed = false
      workers.push({
        spec,
        settle: result => done.resolve(result),
        fail: error => done.reject(error),
        disposed: () => disposed,
      })
      return {
        childId: `child-${String(workers.length)}` as never,
        name: spec.name ?? 'worker',
        result: done.promise,
        dispose: async () => { disposed = true },
      }
    },
  }
  return { service, workers }
}

const ok = (text: string): SubagentResult => ({
  output: [{ type: 'text', text }],
  stopReason: 'completed',
})

const PLAN = JSON.stringify({
  tasks: [
    { name: 'parse-syntax', title: 'Parse the new syntax', instructions: 'Implement the parser slice.' },
    { name: 'cover-parser', title: 'Cover the parser', instructions: 'Add tests for the parser slice.' },
  ],
})

/** Wait until `predicate` holds or fail after a short budget (a hang is a bug). */
async function until(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 2_000
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

test('argument parsing covers flags, bounds and usage', () => {
  for (const bare of ['', 'agents']) {
    assert.equal(typeof parseSupervisorArgs(bare), 'string', bare)
  }
  assert.deepEqual(parseSupervisorArgs('fix the bug'), { task: 'fix the bug', workers: DEFAULT_WORKERS, planOnly: false })
  assert.deepEqual(parseSupervisorArgs('--workers 2 fix it'), { task: 'fix it', workers: 2, planOnly: false })
  assert.deepEqual(parseSupervisorArgs('--workers=4 fix'), { task: 'fix', workers: 4, planOnly: false })
  assert.equal((parseSupervisorArgs('--workers 9 fix') as { workers: number }).workers, MAX_WORKERS, 'clamped to the cap')
  assert.deepEqual(parseSupervisorArgs('--plan do it'), { task: 'do it', workers: DEFAULT_WORKERS, planOnly: true })
  assert.deepEqual(parseSupervisorArgs('--workers 1 --plan x'), { task: 'x', workers: 1, planOnly: true })
  assert.equal(typeof parseSupervisorArgs('--workers 0 x'), 'string')
  assert.equal(typeof parseSupervisorArgs('--workers abc x'), 'string')
  assert.equal(typeof parseSupervisorArgs('--workers'), 'string')
  assert.equal(typeof parseSupervisorArgs('--bogus x'), 'string')
  assert.match(String(parseSupervisorArgs('--agent reviewer x')), /Unknown option --agent/u)
  assert.deepEqual(parseSupervisorArgs('-- --workers 2 x'), { task: '--workers 2 x', workers: DEFAULT_WORKERS, planOnly: false })
})
test('names follow the subagent grammar and never collide', () => {
  assert.equal(sanitizeWorkerName('Parse Syntax'), 'parse-syntax')
  assert.equal(sanitizeWorkerName('  two  words '), 'two-words')
  assert.equal(sanitizeWorkerName('9lives'), 'worker-9lives')
  assert.equal(sanitizeWorkerName('lead'), 'worker-lead')
  assert.equal(sanitizeWorkerName('!!!'), 'worker')
  assert.equal(sanitizeWorkerName('x'.repeat(50)).length, 32)
  const briefs = parseSupervisorPlan(JSON.stringify({ tasks: [
    { name: 'same', title: 'A', instructions: 'do a' },
    { name: 'same', title: 'B', instructions: 'do b' },
    { title: 'C', instructions: 'do c' },
  ] }), 3)
  assert.deepEqual(briefs.map(brief => brief.name), ['same', 'same-2', 'c'])
})

test('the plan parser accepts fenced and prose-wrapped JSON, and rejects the rest', () => {
  const fenced = parseSupervisorPlan(`Here:\n\n\`\`\`json\n${PLAN}\n\`\`\`\nDone.`, 3)
  assert.deepEqual(fenced.map(brief => brief.name), ['parse-syntax', 'cover-parser'])
  assert.equal(fenced[0]?.instructions, 'Implement the parser slice.')
  const bare = parseSupervisorPlan(JSON.stringify([
    { name: 'only-one', title: 'Solo', instructions: 'Do the thing.' },
  ]), 3)
  assert.equal(bare.length, 1)
  assert.equal(parseSupervisorPlan(PLAN, 1).length, 1, 'the worker cap trims the plan')
  assert.throws(() => parseSupervisorPlan('no json here', 3))
  assert.throws(() => parseSupervisorPlan('{"tasks":[]}', 3))
  assert.throws(() => parseSupervisorPlan('{"tasks":[{"name":"x"}]}', 3), 'instructions are required')
  assert.match(planPrompt('task', 2), /at most 2 tasks/u)
  assert.match(workerBrief('task', { name: 'w', title: 'T', instructions: 'I' }), /worker "w"/u)
})

test('the planner decides the split, with one worker when asked for fewer', async () => {
  const seen: string[] = []
  const { service, workers } = subagents()
  const command = runSupervisorCommand(invocation('split the work'), {
    logger: {},
    probeSubagents: () => service,
    probeLlm: () => streamer(PLAN, seen),
  })
  await until(() => workers.length === 2, 'both workers to start')
  for (const worker of workers) worker.settle(ok('done'))
  const result = await command
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /2\/2 workers completed/u)
  assert.match(result.text ?? '', /✓ parse-syntax/u)
  assert.deepEqual(workers.map(worker => worker.spec.name), ['parse-syntax', 'cover-parser'])
  assert.equal(workers[0]?.spec.provider, 'spawn')
  assert.equal(workers[0]?.spec.delivery, 'caller')
  assert.deepEqual(workers[0]?.spec.agentOptions, { provider: route.provider, model: route.model })
  assert.match(JSON.stringify(workers[0]?.spec.prompt), /Implement the parser slice/u)
  assert.equal(seen.length, 1)
})

test('workers start concurrently and report a result before a slower start settles', async t => {
  const { service, workers } = subagents()
  const release = Promise.withResolvers<void>()
  let starts = 0
  const input = invocation('split the work')
  const updates = new Map<string, string>()
  t.after(observeCommandProgress(input.signal, (key, text) => { updates.set(key, text) }))
  const command = runSupervisorCommand(input, {
    logger: {},
    probeSubagents: () => ({
      async startActivation(spec) {
        starts += 1
        if (spec.name === 'cover-parser') await release.promise
        return service.startActivation(spec)
      },
    }),
    probeLlm: () => streamer(PLAN),
  })
  await until(() => starts === 2, 'both starts to be issued')
  workers[0]?.settle(ok('first'))
  await until(() => updates.get('worker:parse-syntax') === 'parse-syntax: completed', 'early worker completion')
  assert.equal(updates.get('worker:cover-parser'), 'cover-parser: starting')
  release.resolve()
  await until(() => workers.length === 2, 'the second worker to activate')
  workers[1]?.settle(ok('second'))
  const result = await command
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /first[\s\S]*second/u)
})

test('a failed plan falls back to one worker with the whole task', async () => {
  const { service, workers } = subagents()
  const command = runSupervisorCommand(invocation('do the whole thing'), {
    logger: {},
    probeSubagents: () => service,
    probeLlm: () => streamer('I cannot produce JSON today.'),
  })
  await until(() => workers.length === 1, 'the fallback worker to start')
  workers[0]?.settle(ok('whole task done'))
  const result = await command
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /Note: split unavailable/u)
  assert.match(JSON.stringify(workers[0]?.spec.prompt), /do the whole thing/u)
})

test('one failed worker still reports the others, and all failures are an error', async () => {
  const partial = subagents()
  const command = runSupervisorCommand(invocation('split the work'), {
    logger: {},
    probeSubagents: () => partial.service,
    probeLlm: () => streamer(PLAN),
  })
  await until(() => partial.workers.length === 2, 'both workers to start')
  partial.workers[0]?.settle(ok('parsed'))
  partial.workers[1]?.fail(new Error('child crashed'))
  const result = await command
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /1\/2 workers completed/u)
  assert.match(result.text ?? '', /✗ cover-parser/u)
  assert.match(result.text ?? '', /child crashed/u)

  const failing = subagents()
  const failed = runSupervisorCommand(invocation('split the work'), {
    logger: {},
    probeSubagents: () => failing.service,
    probeLlm: () => streamer(PLAN),
  })
  await until(() => failing.workers.length === 2, 'both failing workers to start')
  failing.workers[0]?.settle({ output: [], stopReason: 'error', diagnostic: 'route rejected the prompt' })
  failing.workers[1]?.settle({ output: [], stopReason: 'error' })
  const gone = await failed
  assert.equal(gone.kind, 'error')
  assert.match(gone.text ?? '', /route rejected the prompt/u)
  assert.match(gone.text ?? '', /stopped with error/u)
})

test('a worker that cannot start is reported without hiding the rest', async () => {
  let starts = 0
  const service: SupervisorSubagents = {
    async startActivation(spec) {
      starts += 1
      if (starts === 1) throw new Error('provider rejected the start')
      return {
        childId: 'child-2' as never,
        name: spec.name ?? 'worker',
        result: Promise.resolve(ok('second worker ran')),
        dispose: async () => {},
      }
    },
  }
  const result = await runSupervisorCommand(invocation('split the work'), {
    logger: {},
    probeSubagents: () => service,
    probeLlm: () => streamer(PLAN),
  })
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /provider rejected the start/u)
  assert.match(result.text ?? '', /second worker ran/u)
})

test('plan-only never starts a worker', async () => {
  const seen: string[] = []
  const { service, workers } = subagents()
  const result = await runSupervisorCommand(invocation('--plan split the work'), {
    logger: {},
    probeSubagents: () => service,
    probeLlm: () => streamer(PLAN, seen),
  })
  assert.equal(workers.length, 0)
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /Supervisor plan · 2 workers/u)
  assert.match(result.text ?? '', /parse-syntax/u)
  assert.equal(seen.length, 1)
})

test('one worker needs no planning call', async () => {
  const seen: string[] = []
  const { service, workers } = subagents()
  const command = runSupervisorCommand(invocation('--workers 1 single slice'), {
    logger: {},
    probeSubagents: () => service,
    probeLlm: () => streamer(PLAN, seen),
  })
  await until(() => workers.length === 1, 'the single worker to start')
  workers[0]?.settle(ok('ran alone'))
  const result = await command
  assert.equal(seen.length, 0)
  assert.equal(workers[0]?.spec.name, 'worker-1')
  assert.match(JSON.stringify(workers[0]?.spec.prompt), /single slice/u)
})

test('cancellation disposes started workers and reports the cancellation', async () => {
  const controller = new AbortController()
  const { service, workers } = subagents()
  const command = runSupervisorCommand(invocation('split the work', controller.signal), {
    logger: {},
    probeSubagents: () => service,
    probeLlm: () => streamer(PLAN),
  })
  await until(() => workers.length === 2, 'both workers to start')
  controller.abort()
  await until(() => workers.every(worker => worker.disposed()), 'every worker to be disposed')
  workers[0]?.settle(ok('late'))
  workers[1]?.settle(ok('late'))
  const result = await command
  assert.equal(result.kind, 'error')
  assert.match(result.text ?? '', /■/u)
})

test('missing route, services or task fail with a usable reason', async () => {
  const noRoute = await runSupervisorCommand(noAgent('do it'), {
    logger: {},
    probeSubagents: () => subagents().service,
    probeLlm: () => streamer(PLAN),
  })
  assert.equal(noRoute.kind, 'error')
  assert.match(noRoute.text ?? '', /no model route/u)
  const noLlm = await runSupervisorCommand(invocation('do it'), {
    logger: {},
    probeSubagents: () => subagents().service,
    probeLlm: () => undefined,
  })
  assert.match(noLlm.text ?? '', /does not provide the llm service/u)
  const noSubagents = await runSupervisorCommand(invocation('do it'), {
    logger: {},
    probeSubagents: () => undefined,
    probeLlm: () => streamer(PLAN),
  })
  assert.match(noSubagents.text ?? '', /does not mount the subagent service/u)
  const missingTask = await runSupervisorCommand(invocation('--workers 2'), { logger: {} })
  assert.equal(missingTask.kind, 'error')
  assert.match(missingTask.text ?? '', /Usage:/u)
})

test('the report bounds every worker section', () => {
  const text = formatSupervisorReport({
    task: 'the task',
    route,
    planned: 2,
    outcomes: [
      { worker: { name: 'chatty', title: 'Talk', instructions: 'x' }, status: 'ok', elapsedMs: 1500, text: 'y'.repeat(9_000) },
      { worker: { name: 'quiet', title: 'Hush', instructions: 'x' }, status: 'ok', elapsedMs: 500, text: '' },
    ],
  })
  assert.match(text, /2\/2 workers completed · 1\.5s · fake\/fake-model/u)
  assert.match(text, /\(truncated\)/u)
  assert.match(text, /\(no text output\)/u)
  assert.ok(text.length <= 24_000)
  assert.equal(createSupervisorCommand({ logger: {}, probeSubagents: () => undefined, probeLlm: () => undefined }).name, SUPERVISOR_COMMAND_NAME)
})

test('supervisor never dispatches over A2A: --agent is rejected at parse time', async () => {
  const result = await runSupervisorCommand(invocation('--agent reviewer review this'), { logger: {} })
  assert.equal(result.kind, 'error')
  assert.match(result.text ?? '', /Unknown option --agent/u)
})
