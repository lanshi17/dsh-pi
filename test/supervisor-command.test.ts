import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SubagentActivationSpec, SubagentResult } from '@deepseek-ai/dsh-subagent'
import type { A2aAgent, A2aDiscovery, A2aTaskResult } from '../src/a2a-client.js'
import type { CommandInvocationLike } from '../src/contracts.js'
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
} from '../src/supervisor-command.js'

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
  assert.equal(typeof parseSupervisorArgs(''), 'string')
  assert.deepEqual(parseSupervisorArgs('fix the bug'), { task: 'fix the bug', workers: DEFAULT_WORKERS, planOnly: false, list: false, agents: [] })
  assert.deepEqual(parseSupervisorArgs('--workers 2 fix it'), { task: 'fix it', workers: 2, planOnly: false, list: false, agents: [] })
  assert.deepEqual(parseSupervisorArgs('--workers=4 fix'), { task: 'fix', workers: 4, planOnly: false, list: false, agents: [] })
  assert.equal((parseSupervisorArgs('--workers 9 fix') as { workers: number }).workers, MAX_WORKERS, 'clamped to the cap')
  assert.deepEqual(parseSupervisorArgs('--plan do it'), { task: 'do it', workers: DEFAULT_WORKERS, planOnly: true, list: false, agents: [] })
  assert.deepEqual(parseSupervisorArgs('--workers 1 --plan x'), { task: 'x', workers: 1, planOnly: true, list: false, agents: [] })
  assert.equal(typeof parseSupervisorArgs('--workers 0 x'), 'string')
  assert.equal(typeof parseSupervisorArgs('--workers abc x'), 'string')
  assert.equal(typeof parseSupervisorArgs('--workers'), 'string')
  assert.equal(typeof parseSupervisorArgs('--bogus x'), 'string')
  assert.deepEqual(parseSupervisorArgs('-- --workers 2 x'), { task: '--workers 2 x', workers: DEFAULT_WORKERS, planOnly: false, list: false, agents: [] })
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

test('workers run concurrently: no result is awaited before every start is issued', async () => {
  const { service, workers } = subagents()
  const command = runSupervisorCommand(invocation('split the work'), {
    logger: {},
    probeSubagents: () => service,
    probeLlm: () => streamer(PLAN),
  })
  // A sequential implementation would wait for worker one's result while
  // worker two never starts; the command would then hang and this fails.
  await until(() => workers.length === 2, 'both workers to start')
  workers[0]?.settle(ok('first'))
  workers[1]?.settle(ok('second'))
  const result = await command
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /first/u)
  assert.match(result.text ?? '', /second/u)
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
  const empty = await runSupervisorCommand(invocation(''), {
    logger: {},
    probeSubagents: () => subagents().service,
    probeLlm: () => streamer(PLAN),
  })
  assert.equal(empty.kind, 'error')
  assert.match(empty.text ?? '', /Usage:/u)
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

const A2A_AGENTS: A2aAgent[] = [
  {
    key: 'reviewer',
    name: 'reviewer',
    card: { name: 'reviewer', description: 'Reviews pull requests', url: 'http://127.0.0.1:8080/rpc' },
    endpoint: { url: 'http://127.0.0.1:8080' },
  },
  {
    key: 'writer',
    name: 'writer',
    card: { name: 'writer', url: 'http://127.0.0.1:9090/rpc' },
    endpoint: { url: 'http://127.0.0.1:9090' },
  },
]

const discovery: A2aDiscovery = { agents: A2A_AGENTS, skipped: 1 }

/** A2A seams: discovery is fixed, sends settle when the test says so. */
function a2a(options: { readonly discovery?: A2aDiscovery } = {}): {
  readonly seams: { discoverA2a: () => Promise<A2aDiscovery>; sendA2a: (agent: A2aAgent, text: string) => Promise<A2aTaskResult> }
  readonly sends: { agent: A2aAgent; text: string; settle: (value: A2aTaskResult) => void; fail: (error: Error) => void }[]
} {
  const sends: { agent: A2aAgent; text: string; settle: (value: A2aTaskResult) => void; fail: (error: Error) => void }[] = []
  return {
    sends,
    seams: {
      discoverA2a: async () => options.discovery ?? discovery,
      sendA2a: (agent, text) => {
        const done = Promise.withResolvers<{ text: string; state: string }>()
        sends.push({ agent, text, settle: value => done.resolve(value), fail: error => done.reject(error) })
        return done.promise
      },
    },
  }
}

test('the listing shows only reachable A2A agents and how to dispatch', async () => {
  const { seams } = a2a()
  const listed = await runSupervisorCommand(noAgent('agents'), { logger: {}, ...seams })
  assert.equal(listed.kind, 'success')
  assert.match(listed.text ?? '', /A2A agents on this machine · 2 usable/u)
  assert.match(listed.text ?? '', /1 configured endpoint ignored/u)
  assert.match(listed.text ?? '', /1\. reviewer — Reviews pull requests/u)
  assert.match(listed.text ?? '', /--agent <n\|name\|url>/u)
  const empty = await runSupervisorCommand(noAgent('--list'), {
    logger: {},
    discoverA2a: async () => ({ agents: [], skipped: 2 }),
  })
  assert.match(empty.text ?? '', /No A2A agent answered on this machine/u)
  assert.match(empty.text ?? '', /a2a\.json/u)
  assert.match(empty.text ?? '', /fans the task out to concurrent local DSH subagents/u)
})

test('--agent selects by index, name or URL and runs over A2A', async () => {
  for (const ref of ['1', 'reviewer', 'REVIEWER', 'http://127.0.0.1:8080/rpc']) {
    const { seams, sends } = a2a()
    const command = runSupervisorCommand(noAgent(`--agent ${ref} review this`), { logger: {}, ...seams })
    await until(() => sends.length === 1, `a send for ${ref}`)
    sends[0]?.settle({ text: `answered ${ref}`, state: 'completed' })
    const result = await command
    assert.equal(result.kind, 'success', ref)
    assert.match(result.text ?? '', /A2A · reviewer/u)
    assert.match(result.text ?? '', /✓ reviewer — Reviews pull requests/u)
    assert.equal(sends[0]?.text, 'review this')
  }
  const unknown = await runSupervisorCommand(noAgent('--agent nope do it'), { logger: {}, ...a2a().seams })
  assert.equal(unknown.kind, 'error')
  assert.match(unknown.text ?? '', /No A2A agent matches "nope"/u)
})

test('--agent all dispatches concurrently and reports every agent', async () => {
  const { seams, sends } = a2a()
  const command = runSupervisorCommand(noAgent('--agent all audit'), { logger: {}, ...seams })
  await until(() => sends.length === 2, 'both A2A sends')
  sends[0]?.settle({ text: 'ok one', state: 'completed' })
  sends[1]?.settle({ text: 'ok two', state: 'completed' })
  const result = await command
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /2\/2 workers completed/u)
  assert.match(result.text ?? '', /A2A · 2 agents/u)
  assert.match(result.text ?? '', /ok one/u)
  assert.match(result.text ?? '', /ok two/u)
})

test('A2A failures are reported per agent, never hidden', async () => {
  const { seams, sends } = a2a()
  const command = runSupervisorCommand(noAgent('--agent all audit'), { logger: {}, ...seams })
  await until(() => sends.length === 2, 'both A2A sends')
  sends[0]?.settle({ text: '', state: 'failed' })
  sends[1]?.fail(new Error('connection reset'))
  const result = await command
  assert.equal(result.kind, 'error')
  assert.match(result.text ?? '', /failed/u)
  assert.match(result.text ?? '', /connection reset/u)

  const blocked = a2a()
  const blockedRun = runSupervisorCommand(noAgent('--agent reviewer audit'), { logger: {}, ...blocked.seams })
  await until(() => blocked.sends.length === 1, 'the blocked send')
  blocked.sends[0]?.settle({ text: '', state: 'auth-required' })
  const blockedResult = await blockedRun
  assert.equal(blockedResult.kind, 'error')
  assert.match(blockedResult.text ?? '', /needs input or authorization/u)
})

test('A2A flags reject a plan-only request and surface discovery failures', async () => {
  const plan = await runSupervisorCommand(noAgent('--plan --agent 1 do it'), { logger: {}, ...a2a().seams })
  assert.equal(plan.kind, 'error')
  assert.match(plan.text ?? '', /cannot be combined with --agent/u)
  const missing = await runSupervisorCommand(noAgent('--agent 1'), { logger: {}, ...a2a().seams })
  assert.equal(missing.kind, 'error')
  assert.match(missing.text ?? '', /Missing the task to send/u)
  const broken = await runSupervisorCommand(noAgent('agents'), {
    logger: {},
    discoverA2a: async () => { throw new Error('registry exploded') },
  })
  assert.equal(broken.kind, 'error')
  assert.match(broken.text ?? '', /A2A discovery failed: registry exploded/u)
})

test('without --agent the task fans out to DSH; --agent never starts a DSH worker', async () => {
  // Skipping the selection is the default path: DSH workers, no A2A traffic.
  const dsh = subagents()
  const a2aSeams = a2a()
  const dshRun = runSupervisorCommand(invocation('split the work'), {
    logger: {},
    ...a2aSeams.seams,
    probeSubagents: () => dsh.service,
    probeLlm: () => streamer(PLAN),
  })
  await until(() => dsh.workers.length === 2, 'DSH workers to start')
  dsh.workers[0]?.settle(ok('dsh one'))
  dsh.workers[1]?.settle(ok('dsh two'))
  const dshResult = await dshRun
  assert.equal(dshResult.kind, 'success')
  assert.equal(a2aSeams.sends.length, 0, 'a skipped selection must not reach A2A')

  // An explicit --agent selection dispatches over A2A only.
  const dshUntouched = subagents()
  const selected = a2a()
  const a2aRun = runSupervisorCommand(invocation('--agent reviewer review this'), {
    logger: {},
    ...selected.seams,
    probeSubagents: () => dshUntouched.service,
    probeLlm: () => streamer(PLAN),
  })
  await until(() => selected.sends.length === 1, 'the A2A send')
  selected.sends[0]?.settle({ text: 'remote answer', state: 'completed' })
  const a2aResult = await a2aRun
  assert.equal(a2aResult.kind, 'success')
  assert.equal(dshUntouched.workers.length, 0, 'an A2A selection must not spawn local workers')
  assert.match(a2aResult.text ?? '', /remote answer/u)
})
