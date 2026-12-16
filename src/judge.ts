/**
 * TypeSafe judge answerers: the bundle's automatic approval gate and the
 * stand-in for the user's answers to `ask_user_question`.
 *
 * Both are Cordis waterfall listeners, so they run before the interactive
 * answerers and only claim a request the judge is confident about. A low
 * score, an unreachable endpoint, a missing key or a malformed answer calls
 * `next()` and the human answers exactly as before — the judge never fails a
 * request closed and never blocks a turn on its own outage.
 *
 * The only context the judge sees is the pending request plus a bounded trace
 * of the session: the last real user prompt and the arguments of recent tool
 * calls. Nothing is written to the transcript; DSH already records the
 * approval outcome and the answer batch.
 *
 * @module dsh-pi/judge
 */

import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import type { ApprovalRequestEvent } from '@deepseek-ai/dsh-user-approval/types'
import type {
  AskUserQuestionAnswer,
  AskUserQuestionAnswerItem,
  AskUserQuestionItem,
  AskUserQuestionRequest,
} from '@deepseek-ai/dsh-user-questions'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ResolvedConfig } from './config.js'
import { loadPrompt, renderPrompt } from './prompts.js'
import type { JudgeControlLike, LoggerLike } from './contracts.js'
import {
  TYPESAFE_MODELS,
  judgeTypesafe,
  typesafeApiKey,
  typesafeSettings,
  type TypesafeChoiceAnswer,
  type TypesafeConnection,
  type TypesafeEnvironment,
  type TypesafeJudgment,
  type TypesafeQuestion,
} from './typesafe.js'

type JudgeConfig = Pick<ResolvedConfig, 'typesafe' | 'typesafeApprovals' | 'typesafeQuestions' | 'typesafeApiKeyEnv'
  | 'typesafeBaseUrl' | 'typesafeModel' | 'typesafeApprovalThreshold' | 'typesafeQuestionThreshold' | 'typesafeTimeoutMs'>

/** Profile settings only. Secret values stay in the credentials service. */
declare module '@deepseek-ai/cordis' {
  interface Events {
    'dsh-pi/judge-settings'(): {
      values: JudgeConfig
      save(patch: Partial<JudgeConfig>): Promise<void>
    } | undefined
  }
}

/** Provider id reported by the judge surfaces. */
export const JUDGE_PROVIDER = 'typesafe'

/** Longest user prompt carried into the judge state, in characters. */
export const MAX_PROMPT_CHARS = 2_000
/** Longest tool-argument payload carried into the judge state, in characters. */
export const MAX_ARGUMENT_CHARS = 4_000
/** Recent tool calls remembered per session for approval context. */
export const MAX_TRACKED_CALLS = 64

/** Environment and transport overrides for one registration. */
export interface JudgeRegistrationOptions {
  /** Environment read for the credential and endpoint; `process.env` by default. */
  readonly env?: TypesafeEnvironment
  /** Transport override for tests. */
  readonly fetch?: typeof globalThis.fetch
  /** Retry-sleep override for tests. */
  readonly sleep?: (ms: number) => Promise<void>
}

/** Registration handle the `/dsh judge` command drives. */
export interface TypesafeJudgeHandle extends JudgeControlLike {
  /** Remove both waterfall listeners (activation teardown). */
  dispose(): void
}

/** Per-session memory the judge reads: the request and the calls that may ask. */
interface SessionTrace {
  lastUser: string
  readonly calls: Map<string, { readonly name: string; readonly arguments: string }>
}

/** Counters one activation reports through `/dsh judge status`. */
interface JudgeCounters {
  judgments: number
  autoAllowed: number
  autoRejected: number
  escalated: number
  failed: number
  questionsAnswered: number
  questionsEscalated: number
  lastError: string
  lastDecision: string
}

/** One question of a batch: a single choice, or one yes/no per option. */
type QuestionEntry =
  | { readonly kind: 'choice'; readonly index: number; readonly wireId: string; readonly labels: readonly string[] }
  | { readonly kind: 'noul'; readonly index: number; readonly wireIds: readonly string[]; readonly labels: readonly string[] }

/** The wire questions one batch plan asks, and how their answers map back. */
export interface QuestionPlan {
  readonly questions: Readonly<Record<string, TypesafeQuestion>>
  readonly entries: readonly QuestionEntry[]
}

/**
 * Register both judge answerers.
 *
 * The listeners are installed even while the judge is disabled, so `/dsh judge
 * on` takes effect without a reload; each request re-reads the live config and
 * credential.
 * @param ctx - activation context.
 * @param config - resolved plugin config.
 * @param logger - activation logger.
 * @param options - environment and transport overrides.
 * @returns the control handle `/dsh judge` drives.
 */
export function registerTypesafeJudge(
  ctx: Context,
  config: ResolvedConfig,
  logger: LoggerLike,
  options: JudgeRegistrationOptions = {},
): TypesafeJudgeHandle {
  let override: boolean | undefined
  const enabled = () => override ?? config.typesafe
  const counters: JudgeCounters = {
    judgments: 0,
    autoAllowed: 0, autoRejected: 0, escalated: 0, failed: 0,
    questionsAnswered: 0, questionsEscalated: 0, lastError: '', lastDecision: '',
  }
  const traces = new WeakMap<object, SessionTrace>()
  const env = options.env ?? process.env

  const traceOfSession = (session: object): SessionTrace => {
    const existing = traces.get(session)
    if (existing !== undefined) return existing
    const trace: SessionTrace = { lastUser: '', calls: new Map() }
    traces.set(session, trace)
    return trace
  }

  const traceOf = (agent: unknown): SessionTrace | undefined => {
    const session = sessionOf(agent)
    return session === undefined ? undefined : traceOfSession(session)
  }

  const workspaceOf = (agent: unknown): string => {
    const session = sessionOf(agent) as { readonly header?: { readonly cwd?: unknown } } | undefined
    const cwd = session?.header?.cwd
    return typeof cwd === 'string' ? cwd : ''
  }

  let credential: { ref: string, configured: boolean } | undefined
  const connection = async (): Promise<TypesafeConnection | undefined> => {
    if (!enabled()) return undefined
    const settings = typesafeSettings(config, env)
    const store = ctx.get('credentials', false)
    let apiKey: string
    try {
      apiKey = store && isCredentialRefName(settings.apiKeyEnv)
        ? (await store.resolve(credentialRef(settings.apiKeyEnv)))?.value.trim() ?? ''
        : typesafeApiKey(settings, env)
    } catch {
      counters.lastError = 'Could not read the TypeSafe credential from DSH'
      return undefined
    }
    credential = { ref: settings.apiKeyEnv, configured: apiKey !== '' }
    if (!apiKey || !enabled()) return undefined
    return {
      ...settings,
      apiKey,
      ...options.fetch === undefined ? {} : { fetch: options.fetch },
      ...options.sleep === undefined ? {} : { sleep: options.sleep },
    }
  }

  const recordSessionEvent = (session: object, event: SessionEvent): void => {
    if (event.type === 'user/message') {
      if (event.data.source.kind !== 'user') return
      const text = messageText(event.data.content)
      if (text !== '') traceOfSession(session).lastUser = truncate(text, MAX_PROMPT_CHARS)
      return
    }
    if (event.type !== 'tool/call') return
    const trace = traceOfSession(session)
    trace.calls.set(String(event.data.callId), { name: event.data.name, arguments: event.data.arguments })
    while (trace.calls.size > MAX_TRACKED_CALLS) {
      const oldest = trace.calls.keys().next()
      if (oldest.done === true) break
      trace.calls.delete(oldest.value)
    }
  }

  const decideApproval = async (
    request: ApprovalRequestEvent,
    next: () => Promise<ApprovalOutcome>,
  ): Promise<ApprovalOutcome> => {
    if (!config.typesafeApprovals) return next()
    const current = await connection()
    if (current === undefined) return next()
    const trace = traceOf(request.agent)
    const call = request.callId === undefined ? undefined : trace?.calls.get(String(request.callId))
    const reason = request.reason ?? request.displayReason?.['en']
    const workspace = workspaceOf(request.agent)
    try {
      counters.judgments += 1
      const judgment = await judgeTypesafe(current, {
        state: approvalState({
          toolName: request.toolName,
          ...reason === undefined ? {} : { reason },
          ...call === undefined ? {} : { arguments: call.arguments },
          ...workspace === '' ? {} : { workspace },
          ...trace?.lastUser === undefined || trace.lastUser === '' ? {} : { userRequest: trace.lastUser },
        }),
        questions: approvalQuestions(),
        ...request.signal === undefined ? {} : { signal: request.signal },
      })
      const outcome = approvalDecision(judgment, config.typesafeApprovalThreshold)
      if (outcome === undefined) {
        counters.escalated += 1
        counters.lastDecision = `escalated (${judgeSummary(judgment)})`
        return next()
      }
      if (outcome === 'allowed-once') counters.autoAllowed += 1
      else counters.autoRejected += 1
      counters.lastDecision = `${outcome} (${judgeSummary(judgment)})`
      logger.debug?.(`dsh-pi judge: ${outcome} ${request.toolName} (${judgeSummary(judgment)})`)
      return outcome
    } catch (error: unknown) {
      if (request.signal?.aborted === true) return next()
      counters.failed += 1
      counters.lastError = messageOf(error)
      logger.debug?.(`dsh-pi judge: approval fell through: ${counters.lastError}`)
      return next()
    }
  }

  const answerQuestions = async (
    request: AskUserQuestionRequest,
    next: () => Promise<AskUserQuestionAnswer>,
  ): Promise<AskUserQuestionAnswer> => {
    if (!config.typesafeQuestions) return next()
    const current = await connection()
    if (current === undefined) return next()
    const plan = buildQuestionPlan(request.questions)
    if (plan === undefined) {
      counters.questionsEscalated += 1
      return next()
    }
    const trace = traceOf(request.agent)
    try {
      counters.judgments += 1
      const judgment = await judgeTypesafe(current, {
        state: questionsState(request.questions, trace?.lastUser ?? ''),
        questions: plan.questions,
        ...request.signal === undefined ? {} : { signal: request.signal },
      })
      const answer = readQuestionPlan(judgment, plan, config.typesafeQuestionThreshold, request.questions)
      if (answer === undefined) {
        counters.questionsEscalated += 1
        return next()
      }
      counters.questionsAnswered += 1
      logger.debug?.(`dsh-pi judge: answered ${String(answer.answers.length)} question(s) (${judgeSummary(judgment)})`)
      return answer
    } catch (error: unknown) {
      if (request.signal?.aborted === true) return next()
      counters.failed += 1
      counters.lastError = messageOf(error)
      logger.debug?.(`dsh-pi judge: question fell through: ${counters.lastError}`)
      return next()
    }
  }

  const disposeSettings = ctx.on('dsh-pi/judge-settings', () => {
    const settings = typesafeSettings(config, env)
    return {
      values: {
        typesafe: enabled(), typesafeApprovals: config.typesafeApprovals, typesafeQuestions: config.typesafeQuestions,
        typesafeBaseUrl: settings.baseURL, typesafeModel: settings.model, typesafeApiKeyEnv: settings.apiKeyEnv,
        typesafeApprovalThreshold: config.typesafeApprovalThreshold, typesafeQuestionThreshold: config.typesafeQuestionThreshold,
        typesafeTimeoutMs: settings.timeoutMs,
      },
      async save(patch) {
        const profile = ctx.get('settings', false)
        if (!profile) throw new Error('DSH settings unavailable')
        await profile.mutate('dsh-pi', Object.entries(patch).map(([key, value]) => ({ op: 'set' as const, path: [key], value })))
        if (patch.typesafe !== undefined) override = undefined
      },
    }
  })
  const disposeEvents = ctx.on('session/event', recordSessionEvent)
  const disposeApprovals = ctx.on('approval/request', decideApproval, { prepend: true })
  const disposeQuestions = ctx.on('user-questions/request', answerQuestions, { prepend: true })

  return {
    get enabled() {
      return enabled()
    },
    setEnabled(next: boolean): void {
      override = next
    },
    async refreshCredential() {
      const ref = config.typesafeApiKeyEnv
      const store = ctx.get('credentials', false)
      if (!store || !isCredentialRefName(ref)) return
      try {
        credential = { ref, configured: (await store.describe(credentialRef(ref))).configured }
      } catch {
        credential = { ref, configured: false }
        counters.lastError = 'Could not read the TypeSafe credential from DSH'
      }
    },
    statusText(): string {
      const settings = typesafeSettings(config, env)
      const hasKey = credential?.ref === settings.apiKeyEnv ? credential.configured : !!typesafeApiKey(settings, env)
      const on = enabled()
      const state = !on
        ? 'off'
        : !hasKey ? 'on, but no key — every request asks you' : 'on'
      const lines = [
        `TypeSafe judge: ${state} · provider ${JUDGE_PROVIDER} · model ${settings.model} · ${settings.baseURL}`,
        `documented models: ${TYPESAFE_MODELS.join(', ')} (the endpoint accepts any id it serves)`,
        `judgments requested: ${counters.judgments} (excludes retries)`,
        !hasKey
          ? `credential: ${settings.apiKeyEnv} is not set — the judge stays out of the way`
          : `credential: ${settings.apiKeyEnv}`,
        `approvals: ${String(counters.autoAllowed)} allowed · ${String(counters.autoRejected)} rejected · ${String(counters.escalated)} escalated (threshold ${config.typesafeApprovalThreshold.toFixed(2)})${config.typesafeApprovals ? '' : ' · disabled by config'}`,
        `questions: ${String(counters.questionsAnswered)} answered · ${String(counters.questionsEscalated)} escalated (threshold ${config.typesafeQuestionThreshold.toFixed(2)})${config.typesafeQuestions ? '' : ' · disabled by config'}`,
      ]
      if (counters.failed > 0) lines.push(`errors: ${String(counters.failed)} failed judgment call${counters.failed === 1 ? '' : 's'}`)
      if (counters.lastDecision !== '') lines.push(`last decision: ${counters.lastDecision}`)
      if (counters.lastError !== '') lines.push(`last error: ${counters.lastError}`)
      lines.push('usage: /dsh judge on|off|status')
      return lines.join('\n')
    },
    dispose(): void {
      disposeEvents()
      disposeSettings()
      disposeApprovals()
      disposeQuestions()
    },
  }
}

/** The state one approval question is asked about. */
export interface ApprovalStateInput {
  readonly toolName: string
  readonly reason?: string
  readonly arguments?: string
  readonly workspace?: string
  readonly userRequest?: string
}

/**
 * Build the JSON state for one approval question.
 * @param input - the pending tool call and the session context that explains it.
 * @returns a JSON-safe state object.
 */
export function approvalState(input: ApprovalStateInput): Record<string, unknown> {
  return {
    tool: input.toolName,
    ...input.reason === undefined || input.reason === '' ? {} : { reason: truncate(input.reason, MAX_PROMPT_CHARS) },
    ...input.arguments === undefined ? {} : { arguments: argumentValue(input.arguments) },
    ...input.workspace === undefined || input.workspace === '' ? {} : { workspace: input.workspace },
    ...input.userRequest === undefined || input.userRequest === '' ? {} : { userRequest: input.userRequest },
  }
}

/**
 * The one question every approval asks.
 * @returns typed choice question keyed `decision`.
 */
export function approvalQuestions(): Record<string, TypesafeQuestion> {
  const blocks = loadPrompt('judge-approval').split(/\n{2,}/u)
  const instructions = blocks[0]?.trim() ?? ''
  const allow = blocks[1]?.replace(/^allow:\s*/u, '').trim() ?? ''
  const reject = blocks[2]?.replace(/^reject:\s*/u, '').trim() ?? ''
  return {
    decision: {
      type: 'choice',
      instructions,
      criteria: { allow, reject },
    },
  }
}

/**
 * Read the approval verdict, gated on the judge's own confidence.
 * @param judgment - answered judgment.
 * @param threshold - minimum confidence that may decide without the human.
 * @returns the outcome, or undefined when the human must answer.
 */
export function approvalDecision(judgment: TypesafeJudgment, threshold: number): ApprovalOutcome | undefined {
  const answer = judgment.answers['decision']
  if (answer === undefined || answer.type !== 'choice') return undefined
  if (!(answer.confidence >= clampThreshold(threshold))) return undefined
  if (answer.choice === 'allow') return 'allowed-once'
  if (answer.choice === 'reject') return 'rejected'
  return undefined
}

/**
 * Build the wire questions for one `ask_user_question` batch.
 *
 * A question the judge cannot answer as a fixed choice — one with no options,
 * which expects free text — makes the whole batch unanswerable, because DSH
 * requires one answer per question of the call.
 * @param items - the batch as the tool asked it.
 * @returns the plan, or undefined when any question needs the human.
 */
interface JudgeQuestionTemplates {
  readonly multi: string
  readonly multiTrue: string
  readonly multiFalse: string
  readonly choice: string
}

function parseQuestionTemplates(): JudgeQuestionTemplates {
  const lines = loadPrompt('judge-questions').split('\n')
  const read = (prefix: string): string => {
    const line = lines.find(entry => entry.startsWith(prefix))
    if (line === undefined) throw new Error(`judge-questions prompt is missing required "${prefix}" template`)
    return line.slice(prefix.length)
  }
  return {
    multi: read('multi: '),
    multiTrue: read('multiTrue: '),
    multiFalse: read('multiFalse: '),
    choice: read('choice: '),
  }
}

export function buildQuestionPlan(items: readonly AskUserQuestionItem[]): QuestionPlan | undefined {
  if (items.length === 0) return undefined
  const templates = parseQuestionTemplates()
  const questions: Record<string, TypesafeQuestion> = {}
  const entries: QuestionEntry[] = []
  for (const [index, item] of items.entries()) {
    const options = item.options ?? []
    if (options.length === 0) return undefined
    const labels = options.map(option => option.label)
    if (item.multiSelect === true) {
      const wireIds: string[] = []
      for (const [position, option] of options.entries()) {
        const wireId = `q${String(index)}_${String(position)}`
        wireIds.push(wireId)
        questions[wireId] = {
          type: 'noul',
          instructions: templates.multi
            .replaceAll('{{option}}', option.label)
            .replaceAll('{{question}}', item.question),
          criteria: {
            true: option.description ?? templates.multiTrue.replaceAll('{{option}}', option.label),
            false: templates.multiFalse.replaceAll('{{option}}', option.label),
          },
        }
      }
      entries.push({ kind: 'noul', index, wireIds, labels })
      continue
    }
    const wireId = `q${String(index)}`
    const criteria: Record<string, string> = {}
    for (const option of options) criteria[option.label] = option.description ?? option.label
    questions[wireId] = {
      type: 'choice',
      instructions: templates.choice
        .replaceAll('{{option}}', '')
        .replaceAll('{{question}}', item.question),
      criteria,
    }
    entries.push({ kind: 'choice', index, wireId, labels })
  }
  return { questions, entries }
}

/**
 * Map answered questions back to a DSH answer batch.
 * @param judgment - answered judgment.
 * @param plan - the plan the judgment answers.
 * @param threshold - minimum confidence per question.
 * @param items - the questions the plan was built from, for their ids.
 * @returns the answer batch, or undefined when any question is too close to call.
 */
export function readQuestionPlan(
  judgment: TypesafeJudgment,
  plan: QuestionPlan,
  threshold: number,
  items: readonly AskUserQuestionItem[],
): AskUserQuestionAnswer | undefined {
  const gate = clampThreshold(threshold)
  const byIndex = new Map<number, AskUserQuestionAnswerItem>()
  for (const entry of plan.entries) {
    if (entry.kind === 'choice') {
      const answer = judgment.answers[entry.wireId]
      if (answer === undefined || answer.type !== 'choice') return undefined
      if (!(answer.confidence >= gate)) return undefined
      if (!entry.labels.includes(answer.choice)) return undefined
      byIndex.set(entry.index, { id: items[entry.index]?.id ?? '', selected: [answer.choice] })
      continue
    }
    const selected: string[] = []
    for (const [position, wireId] of entry.wireIds.entries()) {
      const answer = judgment.answers[wireId]
      const label = entry.labels[position]
      if (answer === undefined || answer.type !== 'noul' || label === undefined) return undefined
      if (answer.noul >= gate) selected.push(label)
      else if (answer.noul <= 1 - gate) continue
      else return undefined
    }
    byIndex.set(entry.index, { id: items[entry.index]?.id ?? '', selected })
  }
  return { answers: [...byIndex.entries()].sort(([left], [right]) => left - right).map(([, item]) => item) }
}

/** The JSON state one question batch is asked about. */
function questionsState(items: readonly AskUserQuestionItem[], userRequest: string): Record<string, unknown> {
  return {
    ...userRequest === '' ? {} : { userRequest },
    questions: items.map(item => ({
      id: item.id,
      question: item.question,
      ...item.header === undefined ? {} : { header: item.header },
      ...item.detail === undefined ? {} : { detail: truncate(item.detail, MAX_PROMPT_CHARS) },
      ...item.multiSelect === true ? { multiSelect: true } : {},
      options: (item.options ?? []).map(option => ({
        label: option.label,
        ...option.description === undefined ? {} : { description: option.description },
      })),
    })),
  }
}

/** Tool arguments as JSON when they parse, else the bounded raw string. */
function argumentValue(raw: string): unknown {
  const bounded = truncate(raw, MAX_ARGUMENT_CHARS)
  try {
    return JSON.parse(bounded) as unknown
  } catch {
    return bounded
  }
}

/** One-line model/confidence summary for the status surface. */
function judgeSummary(judgment: TypesafeJudgment): string {
  const answer = judgment.answers['decision']
  if (answer !== undefined && answer.type === 'choice') {
    const choice = answer as TypesafeChoiceAnswer
    return `${judgment.model} ${choice.choice} ${choice.confidence.toFixed(2)}`
  }
  return judgment.model
}

/** Concatenated text blocks of one message. */
function messageText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const record = block as { readonly type?: unknown; readonly text?: unknown }
    if (record.type === 'text' && typeof record.text === 'string' && record.text !== '') parts.push(record.text)
  }
  return parts.join('\n')
}

/** The Session object used as the trace key, when the agent exposes one. */
function sessionOf(agent: unknown): object | undefined {
  if (typeof agent !== 'object' || agent === null) return undefined
  const session = (agent as { readonly session?: unknown }).session
  return typeof session === 'object' && session !== null ? session : undefined
}

/** Clamp a threshold into (0, 1]. */
function clampThreshold(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0.8
  return Math.min(1, value)
}

/** Bounded text. */
function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`
}

/** Error text for status and logs. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
