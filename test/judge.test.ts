/**
 * TypeSafe judge: the System One client, the approval and question policies,
 * and the waterfall answerers that fall through to the human.
 * @module dsh-pi/test/judge
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import type { ApprovalRequestEvent } from '@deepseek-ai/dsh-user-approval/types'
import type {
  AskUserQuestionAnswer,
  AskUserQuestionItem,
  AskUserQuestionRequest,
} from '@deepseek-ai/dsh-user-questions'
import {
  MAX_ARGUMENT_CHARS,
  approvalDecision,
  approvalQuestions,
  approvalState,
  buildQuestionPlan,
  readQuestionPlan,
  registerTypesafeJudge,
  type TypesafeJudgeHandle,
} from '../src/security/judge.ts'
import {
  TYPESAFE_DEFAULT_BASE_URL,
  TYPESAFE_DEFAULT_MODEL,
  TypesafeError,
  judgeTypesafe,
  typesafeApiKey,
  typesafeSettings,
  type TypesafeConnection,
  type TypesafeJudgment,
  type TypesafeQuestion,
} from '../src/security/typesafe.ts'
import { resolveConfig } from '../src/shared/config/config.ts'
import type { LoggerLike } from '../src/shared/contracts/contracts.ts'
import { createPiCommand, runPiCommand } from '../src/commands/command.ts'
import { apply } from '../src/app/index.ts'
import { createFakeContext, createFakeHost } from './helpers.ts'

const quietLogger: LoggerLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
}

/** One fetch double that records calls and replies from a queue of responses. */
function fetchQueue(replies: readonly (() => Response | Promise<Response>)[]): {
  readonly fetch: typeof globalThis.fetch
  readonly calls: { readonly url: string; readonly init: RequestInit }[]
} {
  const calls: { readonly url: string; readonly init: RequestInit }[] = []
  const fetch = (async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} })
    const next = replies[calls.length - 1]
    return next === undefined ? new Response('unexpected call', { status: 500 }) : next()
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

/** One JSON response. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const ALLOW_BODY = {
  model: 'jev-1.14.0',
  answers: { decision: { type: 'choice', choice: 'allow', confidence: 0.95, probabilities: { allow: 0.95, reject: 0.05 } } },
  usage: { input_tokens: 120, output_tokens: 4, cost: 0.001 },
}

const DECISION_QUESTIONS: Record<string, TypesafeQuestion> = approvalQuestions()

/** A resolved config the judge accepts. */
function judgeConfig(input: Record<string, unknown> = {}): ReturnType<typeof resolveConfig> {
  return resolveConfig({ typesafe: true, ...input })
}

/** One connection with a fetch double and no real timers. */
function connection(fetch: typeof globalThis.fetch, attempts = 1): TypesafeConnection {
  return { baseURL: 'https://judge.example', model: 'jev-latest', apiKeyEnv: 'TYPESAFE_API_KEY', timeoutMs: 1000, apiKey: 'k', fetch, attempts }
}

test('settings prefer the config, then the environment, then the public defaults', () => {
  const bare = resolveConfig({})
  assert.deepEqual(typesafeSettings(bare, {}), {
    baseURL: TYPESAFE_DEFAULT_BASE_URL,
    model: TYPESAFE_DEFAULT_MODEL,
    apiKeyEnv: 'TYPESAFE_API_KEY',
    timeoutMs: 10_000,
  })
  const env = { TYPESAFE_BASE_URL: 'https://gw.example/', TYPESAFE_DEFAULT_MODEL: 'jev-1.14.0' }
  assert.deepEqual(typesafeSettings(bare, env), {
    baseURL: 'https://gw.example',
    model: 'jev-1.14.0',
    apiKeyEnv: 'TYPESAFE_API_KEY',
    timeoutMs: 10_000,
  })
  const configured = resolveConfig({ typesafeBaseUrl: 'https://judge.example', typesafeModel: 'jev-latest', typesafeApiKeyEnv: 'JUDGE_KEY', typesafeTimeoutMs: 2_500 })
  assert.deepEqual(typesafeSettings(configured, env), {
    baseURL: 'https://judge.example',
    model: 'jev-latest',
    apiKeyEnv: 'JUDGE_KEY',
    timeoutMs: 2_500,
  })
  assert.equal(typesafeApiKey(typesafeSettings(configured, env), { JUDGE_KEY: '  secret  ' }), 'secret')
  assert.equal(typesafeApiKey(typesafeSettings(configured, env), {}), '')
})

test('auto mode uses the configured OpenCode Zen free Jev judge', async () => {
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY)])
  const ctx = createFakeContext({
    settings: {
      describe: () => [{
        ns: 'llm-pi-ai',
        value: {
          providers: {
            'opencode-zen': {
              api: 'openai-completions',
              baseURL: 'https://opencode.ai/zen/v1',
              apiKeyEnv: 'OPENCODE_API_KEY',
              models: [{ id: 'claude-opus-5' }],
            },
          },
        },
      }],
    },
  })
  const judge = registerTypesafeJudge(ctx.ctx, resolveConfig({ typesafe: 'auto' }), quietLogger, {
    env: { OPENCODE_API_KEY: 'opencode-key' },
    fetch,
  })
  assert.equal(judge.enabled, true)
  assert.match(judge.statusText(), /TypeSafe judge: on · provider typesafe · model jev-1\.13-free · https:\/\/opencode\.ai\/zen/u)
  assert.match(judge.statusText(), /source: auto · opencode-zen/u)
  assert.equal(await listener<ApprovalListener>(ctx, 'approval/request')(approvalRequest, async () => 'rejected'), 'allowed-once')
  assert.equal(calls[0]?.url, 'https://opencode.ai/zen/v1/systemone')
  assert.equal(new Headers(calls[0]?.init.headers).get('Authorization'), 'Bearer opencode-key')
  const body = JSON.parse(String(calls[0]?.init.body)) as { model: string; state: { tool: string } }
  assert.equal(body.model, 'jev-1.13-free')
  assert.equal(body.state.tool, 'bash')
  judge.dispose()
})

test('auto mode uses the configured AntDigital MaaS free judge', async () => {
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY)])
  const ctx = createFakeContext({
    settings: {
      describe: () => [{
        ns: 'llm-pi-ai',
        value: {
          providers: {
            antdigital: {
              api: 'openai-completions',
              baseURL: 'https://maas-api.antdigital.com/v1',
              apiKeyEnv: 'ANTDIGITAL_API_KEY',
              models: [{ id: 'qwen3.6-plus' }],
            },
          },
        },
      }],
    },
  })
  const judge = registerTypesafeJudge(ctx.ctx, resolveConfig({ typesafe: 'auto' }), quietLogger, {
    env: { ANTDIGITAL_API_KEY: 'antdigital-key' },
    fetch,
  })
  assert.equal(judge.enabled, true)
  assert.match(judge.statusText(), /TypeSafe judge: on · provider typesafe · model lingdt-decision-1\.0 · https:\/\/maas-api\.antdigital\.com/u)
  assert.match(judge.statusText(), /source: auto · antdigital free judge/u)
  assert.equal(await listener<ApprovalListener>(ctx, 'approval/request')(approvalRequest, async () => 'rejected'), 'allowed-once')
  assert.equal(calls[0]?.url, 'https://maas-api.antdigital.com/v1/systemone')
  assert.equal(new Headers(calls[0]?.init.headers).get('Authorization'), 'Bearer antdigital-key')
  const body = JSON.parse(String(calls[0]?.init.body)) as { model: string; state: { tool: string } }
  assert.equal(body.model, 'lingdt-decision-1.0')
  assert.equal(body.state.tool, 'bash')
  judge.dispose()
})

test('auto mode routes OpenCode Go to the Console System One endpoint and prefers the active route', async () => {
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY)])
  const ctx = createFakeContext({
    settings: {
      describe: () => [{
        ns: 'llm-pi-ai',
        value: {
          providers: {
            'opencode-zen': {
              api: 'openai-completions',
              baseURL: 'https://opencode.ai/zen/v1',
              apiKeyEnv: 'OPENCODE_API_KEY',
            },
            'opencode-go': {
              api: 'openai-completions',
              baseURL: 'https://opencode.ai/inference/go/v1',
              apiKeyEnv: 'OPENCODE_API_KEY',
            },
          },
        },
      }],
    },
  })
  const judge = registerTypesafeJudge(ctx.ctx, resolveConfig({ typesafe: 'auto' }), quietLogger, {
    env: { OPENCODE_API_KEY: 'go-key' },
    fetch,
  })
  const request = {
    ...approvalRequest,
    agent: { model: { current: () => ({ provider: 'opencode-go', model: 'claude-haiku-5-5' }) }, session: { header: { cwd: '/work' } } },
  } as ApprovalRequestEvent
  assert.equal(await listener<ApprovalListener>(ctx, 'approval/request')(request, async () => 'rejected'), 'allowed-once')
  assert.equal(calls[0]?.url, 'https://opencode.ai/inference/systemone/v1/systemone')
  assert.equal(new Headers(calls[0]?.init.headers).get('Authorization'), 'Bearer go-key')
  judge.dispose()
})

test('auto mode stays off without an OpenCode route, honors explicit off, and fails open without a key', async () => {
  const bare = createFakeContext({})
  const off = registerTypesafeJudge(bare.ctx, resolveConfig({ typesafe: 'auto' }), quietLogger, {
    env: { OPENCODE_API_KEY: 'opencode-key' },
    fetch: fetchQueue([]).fetch,
  })
  assert.equal(off.enabled, false)
  assert.match(off.statusText(), /source: auto · no configured free judge provider route/u)
  assert.equal(await listener<ApprovalListener>(bare, 'approval/request')(approvalRequest, async () => 'rejected'), 'rejected')
  off.dispose()

  const settings = {
    describe: () => [{
      ns: 'llm-pi-ai',
      value: { providers: { 'opencode-zen': { api: 'openai-completions', baseURL: 'https://opencode.ai/zen/v1', apiKeyEnv: 'OPENCODE_API_KEY' } } },
    }],
  }
  const disabled = createFakeContext({ settings })
  const forcedOff = registerTypesafeJudge(disabled.ctx, resolveConfig({ typesafe: false }), quietLogger, {
    env: { OPENCODE_API_KEY: 'opencode-key' },
    fetch: fetchQueue([]).fetch,
  })
  assert.equal(forcedOff.enabled, false)
  assert.equal(await listener<ApprovalListener>(disabled, 'approval/request')(approvalRequest, async () => 'rejected'), 'rejected')
  forcedOff.dispose()

  const keyless = createFakeContext({ settings })
  const noKey = registerTypesafeJudge(keyless.ctx, resolveConfig({ typesafe: 'auto' }), quietLogger, { env: {}, fetch: fetchQueue([]).fetch })
  assert.equal(noKey.enabled, true)
  assert.match(noKey.statusText(), /OPENCODE_API_KEY is not set/u)
  assert.equal(await listener<ApprovalListener>(keyless, 'approval/request')(approvalRequest, async () => 'rejected'), 'rejected')
  noKey.dispose()
})

test('explicit TypeSafe mode keeps its configured endpoint over OpenCode auto mode', async () => {
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY)])
  const ctx = createFakeContext({
    settings: {
      describe: () => [{
        ns: 'llm-pi-ai',
        value: { providers: { 'opencode-zen': { api: 'openai-completions', baseURL: 'https://opencode.ai/zen/v1', apiKeyEnv: 'OPENCODE_API_KEY' } } },
      }],
    },
  })
  const judge = registerTypesafeJudge(ctx.ctx, resolveConfig({ typesafe: true }), quietLogger, {
    env: { OPENCODE_API_KEY: 'opencode-key', TYPESAFE_API_KEY: 'typesafe-key' },
    fetch,
  })
  assert.equal(await listener<ApprovalListener>(ctx, 'approval/request')(approvalRequest, async () => 'rejected'), 'allowed-once')
  assert.equal(calls[0]?.url, 'https://api.typesafe.ai/v1/systemone')
  assert.equal(new Headers(calls[0]?.init.headers).get('Authorization'), 'Bearer typesafe-key')
  judge.dispose()
})

test('a judgment posts the System One body and reads typed answers', async () => {
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY)])
  const judgment = await judgeTypesafe(connection(fetch), {
    state: { tool: 'bash' },
    questions: DECISION_QUESTIONS,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.url, 'https://judge.example/v1/systemone')
  assert.equal((calls[0]?.init.headers as Record<string, string>)['Authorization'], 'Bearer k')
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
    state: { tool: 'bash' },
    model: 'jev-latest',
    questions: DECISION_QUESTIONS,
  })
  assert.equal(judgment.model, 'jev-1.14.0')
  assert.deepEqual(judgment.answers['decision'], {
    type: 'choice', choice: 'allow', confidence: 0.95, probabilities: { allow: 0.95, reject: 0.05 },
  })
  assert.deepEqual(judgment.usage, { inputTokens: 120, outputTokens: 4, costUsd: 0.001 })
})

test('transient failures retry, terminal ones do not', async () => {
  const slept: number[] = []
  const transient = fetchQueue([() => json({ error: 'busy' }, 429), () => json({ error: 'down' }, 503), () => json(ALLOW_BODY)])
  const retried = await judgeTypesafe(
    { ...connection(transient.fetch, 3), sleep: async (ms) => { slept.push(ms) } },
    { state: {}, questions: DECISION_QUESTIONS },
  )
  assert.equal(retried.model, 'jev-1.14.0')
  assert.equal(slept.length, 2)
  assert.ok(slept[0]! > 0)

  const { fetch, calls } = fetchQueue([() => json({ error: 'bad key' }, 401)])
  await assert.rejects(
    judgeTypesafe(connection(fetch, 3), { state: {}, questions: DECISION_QUESTIONS }),
    (error: unknown) => error instanceof TypesafeError && error.status === 401 && /bad key/u.test(error.message),
  )
  assert.equal(calls.length, 1)
})

test('a malformed or incomplete answer is an error, never a guess', async () => {
  const badChoice = { answers: { decision: { type: 'choice', choice: 'maybe', confidence: 0.99 } } }
  await assert.rejects(
    judgeTypesafe(connection(fetchQueue([() => json(badChoice)]).fetch), { state: {}, questions: DECISION_QUESTIONS }),
    (error: unknown) => error instanceof TypesafeError && /not an offered option/u.test(error.message),
  )
  await assert.rejects(
    judgeTypesafe(connection(fetchQueue([() => json({ answers: {} })]).fetch), { state: {}, questions: DECISION_QUESTIONS }),
    (error: unknown) => error instanceof TypesafeError && /did not answer/u.test(error.message),
  )
  await assert.rejects(
    judgeTypesafe(connection(fetchQueue([() => new Response('not json', { status: 200 })]).fetch), { state: {}, questions: DECISION_QUESTIONS }),
    (error: unknown) => error instanceof TypesafeError && /not JSON/u.test(error.message),
  )
})

test('a timed-out attempt is terminal, not retried', async () => {
  let calls = 0
  const timeout = (async () => {
    calls += 1
    throw new DOMException('The operation timed out.', 'TimeoutError')
  }) as typeof globalThis.fetch
  await assert.rejects(
    judgeTypesafe({ ...connection(timeout, 3), sleep: async () => {} }, { state: {}, questions: DECISION_QUESTIONS }),
    (error: unknown) => error instanceof TypesafeError && /did not answer/u.test(error.message),
  )
  assert.equal(calls, 1)
})

test('an answer without a confidence cannot settle anything', async () => {
  const noConfidence = { answers: { decision: { type: 'choice', choice: 'allow', probabilities: { allow: 1, reject: 0 } } } }
  const judgment = await judgeTypesafe(connection(fetchQueue([() => json(noConfidence)]).fetch), { state: {}, questions: DECISION_QUESTIONS })
  assert.equal(judgment.answers['decision']?.type === 'choice' ? judgment.answers['decision'].confidence : -1, 0)
  assert.equal(approvalDecision(judgment, 0), undefined)
})

test('an aborted request is not sent', async () => {
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY)])
  const controller = new AbortController()
  controller.abort(new Error('user cancelled'))
  await assert.rejects(
    judgeTypesafe(connection(fetch), { state: {}, questions: DECISION_QUESTIONS, signal: controller.signal }),
    /user cancelled/u,
  )
  assert.equal(calls.length, 0)
})

test('approval state carries the call, its arguments and the user request', () => {
  const state = approvalState({
    toolName: 'bash',
    reason: 'run the suite',
    arguments: '{"command":"pnpm test"}',
    workspace: '/work',
    userRequest: 'make the tests pass',
  })
  assert.deepEqual(state, {
    tool: 'bash',
    reason: 'run the suite',
    arguments: { command: 'pnpm test' },
    workspace: '/work',
    userRequest: 'make the tests pass',
  })
  assert.deepEqual(approvalState({ toolName: 'bash', arguments: '{"a":1}' }), { tool: 'bash', arguments: { a: 1 } })
  const raw = approvalState({ toolName: 'bash', arguments: 'x'.repeat(MAX_ARGUMENT_CHARS + 10) })
  assert.equal(typeof raw['arguments'], 'string')
  assert.ok(String(raw['arguments']).endsWith('…'))
  assert.equal(typeof approvalState({ toolName: 'bash' }).workspace, 'undefined')
})

test('the approval verdict only settles above the confidence gate', () => {
  const judgment = (confidence: number, choice = 'allow'): TypesafeJudgment => ({
    model: 'jev-latest',
    answers: { decision: { type: 'choice', choice, confidence, probabilities: {} } },
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
  })
  assert.equal(approvalDecision(judgment(0.95), 0.9), 'allowed-once')
  assert.equal(approvalDecision(judgment(0.95, 'reject'), 0.9), 'rejected')
  assert.equal(approvalDecision(judgment(0.85), 0.9), undefined)
  assert.equal(approvalDecision(judgment(1), 1), 'allowed-once')
  assert.equal(approvalDecision({ model: 'm', answers: {}, usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } }, 0.9), undefined)
})

test('a question batch becomes one typed question per option', () => {
  const items: AskUserQuestionItem[] = [
    { id: 'db', question: 'Which database?', options: [{ label: 'Postgres', description: 'the deployed one' }, { label: 'SQLite' }] },
  ]
  const plan = buildQuestionPlan(items)
  assert.ok(plan !== undefined)
  assert.deepEqual(Object.keys(plan.questions), ['q0'])
  assert.equal(plan.questions['q0']?.type, 'choice')
  assert.deepEqual((plan.questions['q0'] as { criteria: Record<string, string> }).criteria, {
    Postgres: 'the deployed one',
    SQLite: 'SQLite',
  })

  const multi = buildQuestionPlan([
    { id: 'checks', question: 'Which checks?', multiSelect: true, options: [{ label: 'lint' }, { label: 'types' }] },
  ])
  assert.ok(multi !== undefined)
  assert.deepEqual(Object.keys(multi.questions), ['q0_0', 'q0_1'])
  assert.equal(multi.questions['q0_0']?.type, 'noul')

  assert.equal(buildQuestionPlan([{ id: 'free', question: 'Anything else?' }]), undefined)
  assert.equal(buildQuestionPlan([]), undefined)
})

test('a planned answer maps back to option labels and question ids', () => {
  const items: AskUserQuestionItem[] = [
    { id: 'db', question: 'Which database?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] },
    { id: 'checks', question: 'Which checks?', multiSelect: true, options: [{ label: 'lint' }, { label: 'types' }] },
  ]
  const plan = buildQuestionPlan(items)
  assert.ok(plan !== undefined)
  const judgment: TypesafeJudgment = {
    model: 'jev-latest',
    answers: {
      q0: { type: 'choice', choice: 'SQLite', confidence: 0.92, probabilities: {} },
      q1_0: { type: 'noul', noul: 0.9 },
      q1_1: { type: 'noul', noul: 0.1 },
    },
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
  }
  assert.deepEqual(readQuestionPlan(judgment, plan, 0.8, items), {
    answers: [
      { id: 'db', selected: ['SQLite'] },
      { id: 'checks', selected: ['lint'] },
    ],
  })
  const unsure: TypesafeJudgment = { ...judgment, answers: { ...judgment.answers, q0: { type: 'choice', choice: 'SQLite', confidence: 0.6, probabilities: {} } } }
  assert.equal(readQuestionPlan(unsure, plan, 0.8, items), undefined)
  const ambiguous: TypesafeJudgment = { ...judgment, answers: { ...judgment.answers, q1_0: { type: 'noul', noul: 0.5 } } }
  assert.equal(readQuestionPlan(ambiguous, plan, 0.8, items), undefined)
})

/** One fake context with the judge registered; returns the listeners it installed. */
function registerJudge(input: Record<string, unknown>, env: Record<string, string>, fetch: typeof globalThis.fetch): {
  readonly ctx: ReturnType<typeof createFakeContext>
  readonly handle: TypesafeJudgeHandle
} {
  const ctx = createFakeContext({})
  // Retries are exercised in the transport tests; the answerers must not wait.
  const handle = registerTypesafeJudge(ctx.ctx, judgeConfig(input), quietLogger, { env, fetch, sleep: async () => {} })
  return { ctx, handle }
}

/** Pull the single listener registered for one event. */
function listener<T>(ctx: ReturnType<typeof createFakeContext>, event: string): T {
  const set = ctx.listeners.get(event)
  assert.ok(set !== undefined && set.size === 1, `expected one ${event} listener`)
  return [...set][0] as T
}

type ApprovalListener = (request: ApprovalRequestEvent, next: () => Promise<ApprovalOutcome>) => Promise<ApprovalOutcome>
type QuestionListener = (request: AskUserQuestionRequest, next: () => Promise<AskUserQuestionAnswer>) => Promise<AskUserQuestionAnswer>

const approvalRequest = {
  agent: { session: { header: { cwd: '/work' } } },
  toolName: 'bash',
  callId: 'c1',
  reason: 'run the suite',
} as unknown as ApprovalRequestEvent

test('a confident approval is granted without the human', async () => {
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY)])
  const { ctx, handle } = registerJudge({}, { TYPESAFE_API_KEY: 'k' }, fetch)
  const session = (approvalRequest.agent as unknown as { session: object }).session
  ctx.emit('session/event', session, {
    type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'make the tests pass' }] },
  })
  ctx.emit('session/event', session, {
    type: 'tool/call', data: { callId: 'c1', name: 'bash', arguments: '{"command":"pnpm test"}' },
  })
  const outcome = await listener<ApprovalListener>(ctx, 'approval/request')(approvalRequest, async () => 'rejected')
  assert.equal(outcome, 'allowed-once')
  const body = JSON.parse(String(calls[0]?.init.body)) as { state: Record<string, unknown> }
  assert.deepEqual(body.state, {
    tool: 'bash',
    reason: 'run the suite',
    arguments: { command: 'pnpm test' },
    workspace: '/work',
    userRequest: 'make the tests pass',
  })
  assert.match(handle.statusText(), /1 allowed/u)
  handle.dispose()
})

test('an unsure, unreachable or keyless judge falls through to the human', async () => {
  const unsure = { ...ALLOW_BODY, answers: { decision: { type: 'choice', choice: 'allow', confidence: 0.4, probabilities: {} } } }
  const caseOne = registerJudge({}, { TYPESAFE_API_KEY: 'k' }, fetchQueue([() => json(unsure)]).fetch)
  assert.equal(await listener<ApprovalListener>(caseOne.ctx, 'approval/request')(approvalRequest, async () => 'unavailable'), 'unavailable')

  const offline = (async () => { throw new Error('offline') }) as typeof globalThis.fetch
  const caseTwo = registerJudge({}, { TYPESAFE_API_KEY: 'k' }, offline)
  assert.equal(await listener<ApprovalListener>(caseTwo.ctx, 'approval/request')(approvalRequest, async () => 'rejected'), 'rejected')
  assert.match(caseTwo.handle.statusText(), /offline/u)

  const keyless = registerJudge({}, {}, fetchQueue([]).fetch)
  assert.equal(await listener<ApprovalListener>(keyless.ctx, 'approval/request')(approvalRequest, async () => 'rejected'), 'rejected')
  assert.match(keyless.handle.statusText(), /TYPESAFE_API_KEY is not set/u)

  const disabled = registerJudge({ typesafe: false }, { TYPESAFE_API_KEY: 'k' }, fetchQueue([]).fetch)
  assert.equal(await listener<ApprovalListener>(disabled.ctx, 'approval/request')(approvalRequest, async () => 'rejected'), 'rejected')
})

test('the DSH store supplies rotated judge credentials and a failed lookup asks the user', async () => {
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY), () => json(ALLOW_BODY)])
  let value = 'first'
  const ctx = createFakeContext({ credentials: {
    resolve: async (ref: string) => {
      assert.equal(ref, 'JUDGE_REF')
      if (!value) throw new Error('unavailable')
      return { value, source: 'file' }
    },
  } })
  const judge = registerTypesafeJudge(ctx.ctx, judgeConfig({ typesafeApiKeyEnv: 'JUDGE_REF' }), quietLogger, { env: { JUDGE_REF: 'fallback' }, fetch })
  const approval = listener<ApprovalListener>(ctx, 'approval/request')
  assert.equal(await approval(approvalRequest, async () => 'rejected'), 'allowed-once')
  value = 'second'
  assert.equal(await approval(approvalRequest, async () => 'rejected'), 'allowed-once')
  value = ''
  assert.equal(await approval(approvalRequest, async () => 'rejected'), 'rejected')
  assert.deepEqual(calls.map(call => new Headers(call.init.headers).get('Authorization')), ['Bearer first', 'Bearer second'])
  assert.doesNotMatch(judge.statusText(), /first|second|fallback/u)
  judge.dispose()
})

test('a choice question is answered for the user, with its option labels', async () => {
  const body = { answers: { q0: { type: 'choice', choice: 'SQLite', confidence: 0.93, probabilities: {} } } }
  const { fetch } = fetchQueue([() => json(body)])
  const { ctx, handle } = registerJudge({}, { TYPESAFE_API_KEY: 'k' }, fetch)
  const request = {
    agent: { session: { header: { cwd: '/work' } } },
    questions: [{ id: 'db', question: 'Which database?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }],
  } as unknown as AskUserQuestionRequest
  const answer = await listener<QuestionListener>(ctx, 'user-questions/request')(request, async () => ({ answers: [] }))
  assert.deepEqual(answer, { answers: [{ id: 'db', selected: ['SQLite'] }] })
  assert.match(handle.statusText(), /1 answered/u)
  handle.dispose()
})

test('the runtime toggle and the per-surface switches both fall through', async () => {
  const { fetch } = fetchQueue([() => json(ALLOW_BODY)])
  const { ctx, handle } = registerJudge({}, { TYPESAFE_API_KEY: 'k' }, fetch)
  handle.setEnabled(false)
  assert.equal(await listener<ApprovalListener>(ctx, 'approval/request')(approvalRequest, async () => 'rejected'), 'rejected')
  handle.setEnabled(true)

  const approvalsOff = registerJudge({ typesafeApprovals: false }, { TYPESAFE_API_KEY: 'k' }, fetch)
  assert.equal(await listener<ApprovalListener>(approvalsOff.ctx, 'approval/request')(approvalRequest, async () => 'rejected'), 'rejected')
  handle.dispose()
})

test('runtime opt-in enables default approvals, respects surface opt-outs and reports real failures', async () => {
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY), () => json({ error: 'bad key' }, 401)])
  const env: Record<string, string> = {}
  const config = resolveConfig({ typesafeQuestions: false })
  const ctx = createFakeContext({})
  const judge = registerTypesafeJudge(ctx.ctx, config, quietLogger, { env, fetch })
  const approval = listener<ApprovalListener>(ctx, 'approval/request')
  const human = async (): Promise<ApprovalOutcome> => 'rejected'
  const command = (rawInput: string) => runPiCommand({ rawInput, signal: new AbortController().signal }, { config, logger: quietLogger, judge })
  assert.match(command('judge on').text ?? '', /on, but no key/u)
  assert.equal(await approval(approvalRequest, human), 'rejected')
  assert.equal(calls.length, 0)
  env.TYPESAFE_API_KEY = 'test-key'
  const question = { questions: [{ id: 'q', question: 'Pick', options: [{ label: 'Yes' }, { label: 'No' }] }] } as AskUserQuestionRequest
  assert.deepEqual(await listener<QuestionListener>(ctx, 'user-questions/request')(question, async () => ({ answers: [] })), { answers: [] })
  assert.equal(calls.length, 0)
  assert.equal(await approval(approvalRequest, human), 'allowed-once')
  assert.equal(await approval(approvalRequest, human), 'rejected')
  assert.match(judge.statusText(), /judgments requested: 2.*errors: 1.*last error: typesafe 401/su)
  command('judge off')
  assert.equal(await approval(approvalRequest, human), 'rejected')
  assert.equal(calls.length, 2)
  judge.dispose()
})

test('live master changes take effect until a process override is selected', async () => {
  let active = false
  const { fetch, calls } = fetchQueue([() => json(ALLOW_BODY)])
  const { ctx, handle } = registerJudge({ typesafe: { get: () => active } }, { TYPESAFE_API_KEY: 'test' }, fetch)
  const approval = listener<ApprovalListener>(ctx, 'approval/request')
  assert.equal(await approval(approvalRequest, async () => 'rejected'), 'rejected')
  active = true
  assert.equal(await approval(approvalRequest, async () => 'rejected'), 'allowed-once')
  handle.setEnabled(false)
  assert.equal(await approval(approvalRequest, async () => 'rejected'), 'rejected')
  assert.equal(calls.length, 1)
  handle.dispose()
})

test('/dsh judge reports the provider and flips the judge', () => {
  const { ctx, handle } = registerJudge({}, { TYPESAFE_API_KEY: 'k' }, fetchQueue([]).fetch)
  const invocation = { rawInput: 'judge status', signal: new AbortController().signal }
  const status = runPiCommand(invocation, { config: judgeConfig(), logger: quietLogger, judge: handle })
  assert.equal(status.kind, 'success')
  assert.match(status.text ?? '', /TypeSafe judge: on · provider typesafe · model jev-latest/u)
  assert.match(status.text ?? '', /credential: TYPESAFE_API_KEY/u)

  const off = runPiCommand({ ...invocation, rawInput: 'judge off' }, { config: judgeConfig(), logger: quietLogger, judge: handle })
  assert.equal(off.kind, 'success')
  assert.equal(handle.enabled, false)

  const on = runPiCommand({ ...invocation, rawInput: 'judge on' }, { config: judgeConfig(), logger: quietLogger, judge: handle })
  assert.equal(on.kind, 'success')
  assert.equal(handle.enabled, true)

  const unknown = runPiCommand({ ...invocation, rawInput: 'judge wat' }, { config: judgeConfig(), logger: quietLogger, judge: handle })
  assert.equal(unknown.kind, 'error')
  assert.match(unknown.text, /Usage: \/dsh judge/u)
  handle.dispose()

  const missing = runPiCommand({ ...invocation, rawInput: 'judge' }, { config: judgeConfig(), logger: quietLogger })
  assert.equal(missing.kind, 'error')
  ctx.disposeAll()
})

test('the command handler refreshes credentials before judge status regardless of verb case', async () => {
  let refreshed = 0
  const command = createPiCommand({
    config: judgeConfig(),
    logger: quietLogger,
    judge: {
      enabled: true,
      setEnabled() {},
      statusText: () => 'status',
      async refreshCredential() { refreshed += 1 },
    },
  })
  const result = await command.handler({ rawInput: ' JUDGE status', signal: new AbortController().signal })
  assert.equal(refreshed, 1)
  assert.equal(result.kind, 'success')
  const status = await command.handler({ rawInput: ' status', signal: new AbortController().signal })
  assert.equal(status.kind, 'success')
  assert.equal(refreshed, 1)
})

test('the bundle activation mounts the judge answerers', () => {
  const host = createFakeHost()
  const ctx = createFakeContext(host.services)
  apply(ctx.ctx, { typesafe: true, modelFailover: false })
  assert.equal(ctx.listeners.get('approval/request')?.size, 1)
  assert.equal(ctx.listeners.get('user-questions/request')?.size, 1)
  assert.ok((ctx.listeners.get('session/event')?.size ?? 0) >= 1, 'judge records session events')
  ctx.disposeAll()
})
