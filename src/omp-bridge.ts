import { createInterface } from 'node:readline'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-loop'
import type { PromptContentPart } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-commands'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { createUserMessage, errorChain, type ContentBlock, type LlmModelInfo, type MessageId, type ReasoningEffortId, type ToolCallId } from '@deepseek-ai/dsh-llm'
import { renderSkillContent, type SkillSummary } from '@deepseek-ai/dsh-skill'
import { isReplacementSurfaceEvent, SessionId, SessionLogOffset, type TurnEndReason } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-user-approval'
import { UserQuestionError } from '@deepseek-ai/dsh-user-questions'
import { discoverA2aAgents } from './a2a-client.js'
import { readA2aEndpoints } from './a2a-config.js'
import { mergeDeclaredModels, readDeclaredProviderModels } from './model-catalog.js'
import { closestMatches, joinChoices } from './suggest.js'
import { Questions } from './omp-bridge/questions.js'
import { readSessionList, readSessionPreview } from './omp-bridge/sessions.js'
import { readRequest, type BridgeA2aAgent, type BridgeModel, type BridgeSelection, type BridgeSkill, type HistoryMessage, type ModelAuthSetup, type Request, type Response } from './omp-bridge/protocol.js'
import { createTurnUsage, recordStepUsage, type TurnUsage } from './omp-bridge/usage.js'
import { matchesConfiguredIdentity } from './terminal/identity.js'

export const name = 'omp-bridge'
export const inject = ['agents', 'sessions', 'commands', 'userQuestions', 'agentDefaultModel']

interface Config {
  sessionId?: string
  workspaceLookup?: boolean
}

type ActivityRequest = Extract<Request, { type: 'prompt' | 'command' }>
type Done = Extract<Response, { type: 'done' }>

interface Activity {
  readonly request: ActivityRequest
  readonly controller: AbortController
  readonly tools: Map<ToolCallId, { name: string; arguments: string }>
  submitted: boolean
  messageId?: MessageId
  turn?: number
  end?: TurnEndReason
  failure?: unknown
  /** Provider usage of the steps this turn billed; absent until one reports. */
  usage?: TurnUsage
}

const AGENT_STARTUP_TIMEOUT_MS = 10_000
const ROOT_DISPOSE_TIMEOUT_MS = 5_000
const HISTORY_EVENT_LIMIT = 500
const HISTORY_CHARACTER_LIMIT = 128 * 1024

/**
 * Exact capacity of one route, as the adapter resolves it.
 *
 * The frontend registers its bridge model before DSH is up, so it can only
 * carry a placeholder window. This read replaces it with the adapter's own
 * number (catalog, profile override, or the adapter default) instead of
 * leaving the meter at that placeholder. A missing LLM service or an
 * unresolvable route keeps the caller's value.
 */
async function routeCapacity(
  ctx: Context,
  selection: ModelSelection | undefined,
): Promise<{ contextWindow?: number; maxTokens?: number }> {
  const llm = ctx.get('llm')
  if (llm === undefined || selection === undefined) return {}
  try {
    const info = await llm.resolveModelInfo(selection.provider, selection.model)
    return {
      ...info.context?.contextWindow === undefined ? {} : { contextWindow: info.context.contextWindow },
      ...info.defaultMaxTokens === undefined ? {} : { maxTokens: info.defaultMaxTokens },
    }
  } catch {
    return {}
  }
}

/** Read the official route's live credential reference without resolving its value or requesting a model. */
async function modelAuthSetup(ctx: Context, provider: string): Promise<ModelAuthSetup | undefined> {
  if (provider !== 'deepseek-official') return undefined
  try {
    const credentials = ctx.get('credentials')
    const directory = ctx.get('llm')?.listConfigurableProviders().find(route => route.provider === provider)
    if (credentials === undefined || directory === undefined || directory.settingsPath.length !== 0) return undefined
    // The provider directory exposes the local row id, not the Loader's qualified id.
    const loader = ctx.get('loader') as {
      entries(): Iterable<{ options: { id?: string; name?: string }; fiber?: { config: unknown } }>
    } | undefined
    let name: string | undefined
    for (const entry of loader?.entries() ?? []) {
      if (!entry.fiber || entry.options.id !== directory.settingsNs || entry.options.name !== '@deepseek-ai/dsh-llm-deepseek-api-key') continue
      const config = entry.fiber.config as { apiKeyEnv?: string | { get(): string } } | undefined
      const value = config?.apiKeyEnv
      name = (typeof value === 'string' ? value : value?.get()) ?? 'DEEPSEEK_API_KEY'
      break
    }
    if (name === undefined) return undefined
    const reference = credentialRef(name)
    return { reference, configured: (await credentials.describe(reference)).configured }
  } catch {
    // The real request owns credential errors; an unavailable check must not block the interface.
    return undefined
  }
}

/** Bound discovery so a broken skill provider cannot stall the frontend. */
const SKILL_LOOKUP_TIMEOUT_MS = 15_000

/** Project the agent's durable route without exposing internal projection state. */
function bridgeSelection(selection: Readonly<ModelSelection> | undefined): BridgeSelection | undefined {
  if (selection === undefined) return undefined
  return {
    provider: selection.provider,
    model: selection.model,
    ...selection.reasoningEffort === undefined ? {} : { reasoningEffort: String(selection.reasoningEffort) },
  }
}

/**
 * Read every route the DSH service has registered, with exact capability
 * metadata the selector can show.
 *
 * An adapter may list nothing for a provider that is configured: `llm-pi-ai`
 * answers `[]` while the route's credential does not resolve, and a rejected
 * catalog costs the provider's whole listing. The stored profile's declared
 * models are merged back in so `/models` shows every configured route; a
 * provider whose catalog never answers is only an error when nothing at all
 * could be read. The current route is always represented so the selector can
 * mark it.
 */
async function readModelCatalog(ctx: Context, agent: Agent): Promise<{ current?: BridgeSelection; models: BridgeModel[] }> {
  const llm = ctx.get('llm')
  if (llm === undefined) throw new Error('The DSH profile does not mount the LLM service, so no models can be listed.')
  const current = bridgeSelection(agent.model.current())
  const declared = readDeclaredProviderModels(ctx)
  let firstError: unknown
  const groups = await Promise.all(llm.listProviders().map(async (provider) => {
    const advertised = await llm.listModels(provider.id).catch((error: unknown) => {
      firstError ??= error
      return [] as readonly LlmModelInfo[]
    })
    const catalog = mergeDeclaredModels(provider.id, advertised, declared.get(provider.id))
    return await Promise.all(catalog.map(async (model): Promise<BridgeModel> => {
      const info = await llm.resolveModelInfo(provider.id, model.id).catch(() => undefined)
      const efforts = info?.reasoning?.efforts.map(effort => ({ id: String(effort.id), name: effort.name }))
      return {
        provider: provider.id,
        model: model.id,
        name: model.name === '' ? model.id : model.name,
        ...model.description === undefined ? {} : { description: model.description },
        ...info?.context?.contextWindow === undefined ? {} : { contextWindow: info.context.contextWindow },
        ...efforts === undefined || efforts.length === 0 ? {} : { reasoningEfforts: efforts },
        ...info?.reasoning?.defaultEffort === undefined ? {} : { defaultReasoningEffort: String(info.reasoning.defaultEffort) },
      }
    }))
  }))
  const models = groups.flat()
  if (current !== undefined && !models.some(model => model.provider === current.provider && model.model === current.model)) {
    models.unshift({ provider: current.provider, model: current.model, name: current.model })
  }
  if (models.length === 0 && firstError !== undefined) {
    throw new Error(`Could not read any DSH model catalog: ${errorChain(firstError)}`)
  }
  return { ...current === undefined ? {} : { current }, models }
}

/**
 * Apply a route the user picked in the frontend. Exact capability resolution
 * validates the route before the session records it; the host's default-model
 * store then persists it for later sessions.
 */
async function selectModel(
  ctx: Context,
  agent: Agent,
  id: string,
  request: Extract<Request, { type: 'select-model' }>,
): Promise<Extract<Response, { type: 'model-selected' }>> {
  const llm = ctx.get('llm')
  if (llm === undefined) throw new Error('The DSH profile does not mount the LLM service, so the model cannot be changed.')
  const provider = llm.listProviders().find(candidate => candidate.id === request.provider)
  if (provider === undefined) {
    throw new Error(`Unknown DSH provider "${request.provider}". Run /model to list routes this profile advertises.`)
  }
  let info
  try {
    info = await llm.resolveModelInfo(request.provider, request.model)
  } catch (error: unknown) {
    throw new Error(`Unknown DSH model "${request.provider}/${request.model}": ${errorChain(error)}. Run /model to list available routes.`)
  }
  const efforts = info.reasoning?.efforts ?? []
  const requestedEffort = request.reasoningEffort
  const effort = requestedEffort === undefined ? undefined : efforts.find(candidate =>
    String(candidate.id) === requestedEffort || candidate.name.toLowerCase() === requestedEffort.toLowerCase())
  if (request.reasoningEffort !== undefined && effort === undefined) {
    const available = efforts.map(candidate => String(candidate.id)).join(', ')
    throw new Error(`Model "${request.provider}/${request.model}" does not advertise reasoning effort "${request.reasoningEffort}"${available === '' ? '' : `. Available: ${available}`}.`)
  }
  const selection: ModelSelection = {
    provider: info.provider,
    model: info.id,
    ...effort === undefined ? {} : { reasoningEffort: effort.id as ReasoningEffortId },
  }
  agent.model.select(selection)
  let warning: string | undefined
  try {
    await ctx.agentDefaultModel.saveSelection(selection)
  } catch (error: unknown) {
    warning = `The route is active for this session but could not be saved as the default: ${errorChain(error)}`
  }
  return {
    type: 'model-selected', id, selection, name: info.name,
    ...effort === undefined ? {} : { reasoningEffortName: effort.name },
    ...warning === undefined ? {} : { warning },
    ...info.context?.contextWindow === undefined ? {} : { contextWindow: info.context.contextWindow },
    ...info.defaultMaxTokens === undefined ? {} : { maxTokens: info.defaultMaxTokens },
  }
}

/** Project one registry summary into the frontend's listing row. */
function bridgeSkill(skill: SkillSummary): BridgeSkill {
  return {
    name: skill.name,
    description: skill.description,
    source: skill.source,
    provider: skill.provider,
    ...skill.path === undefined ? {} : { path: skill.path },
  }
}

/** Read the user-invocable skill catalog for this agent's workspace. */
async function readSkillCatalog(ctx: Context, agent: Agent): Promise<{ skills: BridgeSkill[]; complete: boolean }> {
  const skills = ctx.get('skills')
  if (skills === undefined) {
    throw new Error('The DSH profile does not mount the skill registry, so no skills can be listed. Enable the dsh-skill plugin in the profile.')
  }
  const snapshot = await skills.snapshot({
    cwd: agent.session.header.cwd ?? process.cwd(),
    signal: AbortSignal.timeout(SKILL_LOOKUP_TIMEOUT_MS),
    scope: agent,
  })
  return { complete: snapshot.complete, skills: snapshot.skills.filter(skill => skill.invocation.userInvocable).map(bridgeSkill) }
}

/**
 * Explain a skill lookup miss: near matches when the name is a typo, otherwise
 * the two catalog verbs the frontend implements.
 *
 * Any failure here is swallowed — the caller is already throwing the miss, and
 * a second fault must not replace that message.
 */
async function unknownSkillHint(ctx: Context, agent: Agent, name: string): Promise<string> {
  const verbs = 'Run /skills to list the skills this workspace and profile expose; /skills search <query> narrows them.'
  const skills = ctx.get('skills')
  if (skills === undefined) return verbs
  try {
    const snapshot = await skills.snapshot({
      cwd: agent.session.header.cwd ?? process.cwd(),
      signal: AbortSignal.timeout(SKILL_LOOKUP_TIMEOUT_MS),
      scope: agent,
    })
    const names = snapshot.skills.filter(skill => skill.invocation.userInvocable).map(skill => skill.name)
    const suggestions = closestMatches(name, names)
    if (suggestions.length === 0) return verbs
    return `Did you mean ${joinChoices(suggestions.map(candidate => `"${candidate}"`))}? ${verbs}`
  } catch {
    return verbs
  }
}

/** Load one user-invocable skill and render the canonical model-facing block. */
async function loadSkill(ctx: Context, agent: Agent, id: string, name: string): Promise<Extract<Response, { type: 'skill-content' }>> {
  const skills = ctx.get('skills')
  if (skills === undefined) {
    throw new Error('The DSH profile does not mount the skill registry, so skills cannot be loaded. Enable the dsh-skill plugin in the profile.')
  }
  const lookup = {
    cwd: agent.session.header.cwd ?? process.cwd(),
    signal: AbortSignal.timeout(SKILL_LOOKUP_TIMEOUT_MS),
    scope: agent,
  }
  const skill = await skills.get(name, lookup)
  if (skill === undefined) {
    throw new Error(`Unknown skill "${name}". ${await unknownSkillHint(ctx, agent, name)}`)
  }
  if (!skill.invocation.userInvocable) {
    throw new Error(`Skill "${name}" is not available for user invocation.`)
  }
  return { type: 'skill-content', id, name: skill.name, content: renderSkillContent(skill) }
}

function report(error: string): void {
  process.stderr.write(`${name}: ${error}\n`)
}

function done(activity: Activity, reason: Done['reason'], text?: string): Done {
  return {
    type: 'done', id: activity.request.id, reason,
    ...(text ? { text } : {}),
    ...(activity.usage === undefined ? {} : { usage: activity.usage }),
  }
}

async function admitPrompt(ctx: Context, content: PromptContentPart[]): Promise<ContentBlock[]> {
  if (content.every(part => part.type === 'text')) return content
  const store = ctx.get('attachments')
  if (store === undefined) throw new Error('The DSH profile does not provide image attachment storage.')
  return store.admitPromptContent(content)
}

function readHistory(agent: Agent): HistoryMessage[] {
  const { session } = agent
  const start = SessionLogOffset(Math.max(0, session.seq - HISTORY_EVENT_LIMIT))
  // The bounded live slice avoids reopening storage or allocating a second full log.
  const events = session.snapshotEvents(start)
  const history: HistoryMessage[] = []
  let remaining = HISTORY_CHARACTER_LIMIT
  for (let index = events.length - 1; index >= 0 && remaining > 0; index -= 1) {
    const event = events[index]
    if (event === undefined || isReplacementSurfaceEvent(event)) continue
    const message = event.type === 'assistant/message' ? event.data.message
      : event.type === 'user/message' && event.data.source.kind === 'user' ? event.data : undefined
    if (message === undefined) continue
    let text = ''
    for (let part = message.content.length - 1; part >= 0 && remaining > 0; part -= 1) {
      const block = message.content[part]
      if (block?.type !== 'text') continue
      const suffix = block.text.slice(-remaining)
      text = suffix + text
      remaining -= suffix.length
    }
    if (text !== '') history.push({ role: message.role, text })
  }
  return history.reverse()
}

/** One discovery pass, projected for the frontend's supervisor picker. */
async function readA2aAgentList(): Promise<{ agents: BridgeA2aAgent[]; skipped: number }> {
  const discovery = await discoverA2aAgents(readA2aEndpoints())
  return {
    skipped: discovery.skipped,
    agents: discovery.agents.map(agent => ({
      key: agent.key,
      name: agent.card.name,
      url: agent.card.url,
      ...agent.card.description === undefined ? {} : { description: agent.card.description },
      ...agent.card.version === undefined ? {} : { version: agent.card.version },
      ...agent.card.skills === undefined ? {} : { skills: agent.card.skills.map(skill => skill.name ?? skill.id) },
      ...agent.card.capabilities?.streaming === true ? { streaming: true } : {},
    })),
  }
}

/** Inspect the persisted header without creating or claiming an Agent. */
function lookupWorkspace(ctx: Context, sessionId: string | undefined): void {
  const appReady = ctx.get('appReady')
  const exit = ctx.get('appExit')
  if (appReady === undefined || exit === undefined) throw new Error('Workspace lookup requires the DSH launcher.')
  if (sessionId === undefined) throw new Error('Workspace lookup requires a DSH session id.')
  const off = appReady.onReady(() => {
    void Promise.resolve().then(() => {
      const persistence = ctx.get('sessionPersistence')
      if (persistence === undefined) throw new Error('Workspace lookup requires the DSH session store.')
      return persistence.stat(SessionId(sessionId))
    }).then(snapshot => {
      if (snapshot === undefined) throw new Error(`DSH session ${JSON.stringify(sessionId)} does not exist.`)
      const cwd = snapshot.header.cwd
      if (cwd === undefined) throw new Error(`DSH session ${JSON.stringify(sessionId)} has no saved workspace.`)
      process.stdout.write(`${JSON.stringify(cwd)}\n`, error => {
        if (error) report(errorChain(error))
        exit(error ? 1 : 0)
      })
    }).catch(error => {
      report(errorChain(error))
      exit(1)
    })
  })
  ctx.effect(() => off, 'omp-bridge workspace lookup')
}

/** Bind stdio to the profile-owned agent without starting a second runtime. */
export function apply(ctx: Context, config: Config = {}): void {
  const configured = config.sessionId ?? 'main'
  const resume = process.env.DSH_RESUME_SESSION || undefined
  if (config.workspaceLookup === true) {
    lookupWorkspace(ctx, resume)
    return
  }
  const isTarget = (id: string): boolean => resume === undefined ? matchesConfiguredIdentity(configured, id) : id === resume
  const reader = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity })
  let active: Activity | undefined
  let candidate: Agent | undefined
  let resumed = resume !== undefined
  let booted = false
  let starting = false
  let ready = false
  let startupTimer: NodeJS.Timeout | undefined
  let closing = false
  let detachReady: (() => void) | undefined
  const questions = new Questions((response) => { send(response) })

  function send(response: Response): void {
    if (closing) return
    try {
      process.stdout.write(`${JSON.stringify(response)}\n`)
    } catch (error: unknown) {
      transportFailed(error)
    }
  }

  function cancel(activity: Activity): void {
    if (activity.controller.signal.aborted) return
    activity.controller.abort()
    if (activity.submitted && candidate?.status === 'running') candidate.cancel({ kind: 'user' })
  }

  function disconnect(): void {
    if (closing) return
    closing = true
    clearTimeout(startupTimer)
    detachReady?.()
    reader.close()
    process.stdin.destroy()
    if (active !== undefined) {
      try {
        cancel(active)
      } catch (error: unknown) {
        report(errorChain(error))
      }
    }
  }

  function shutdown(code: number): void {
    if (closing) return
    const exit = ctx.get('appExit')
    disconnect()
    if (exit !== undefined) {
      exit(code)
      return
    }
    const timeout = setTimeout(() => { process.exit(code || 1) }, ROOT_DISPOSE_TIMEOUT_MS)
    timeout.unref()
    void ctx.root.fiber.dispose().then(
      () => { clearTimeout(timeout); process.exitCode = code },
      (error: unknown) => { clearTimeout(timeout); report(errorChain(error)); process.exitCode = 1 },
    )
  }

  function transportFailed(error: unknown): void {
    if (closing) return
    report(errorChain(error))
    shutdown(1)
  }

  function startupFailed(error: unknown): void {
    if (closing) return
    const message = errorChain(error)
    report(message)
    send({ type: 'error', message })
    shutdown(1)
  }

  async function announce(agent: Agent): Promise<void> {
    // The agent/created serial hook owns initialization; wait only after its
    // listener has returned, and never return this promise to the factory.
    await agent.whenIdle()
    if (closing) return
    const history = resumed || agent.session.firstLiveSeq > 0 ? readHistory(agent) : undefined
    let route = agent.model.current()
    if (route === undefined) {
      route = ctx.agentDefaultModel.currentSelection()
      agent.model.select(route)
    }
    const auth = await modelAuthSetup(ctx, route.provider)
    const capacity = await routeCapacity(ctx, route)
    if (closing) return
    clearTimeout(startupTimer)
    ready = true
    send({
      type: 'ready', sessionId: agent.session.id,
      model: `${route.provider}/${route.model}`,
      providers: ctx.get('llm')?.listProviders().map(provider => provider.id) ?? [],
      commands: ctx.commands.list(agent).map(({ name, description }) => ({ name, description })),
      ...(auth === undefined ? {} : { auth }),
      ...(history === undefined ? {} : { history }),
      ...(capacity.contextWindow === undefined ? {} : { contextWindow: capacity.contextWindow }),
      ...(capacity.maxTokens === undefined ? {} : { maxTokens: capacity.maxTokens }),
    })
  }

  function maybeAnnounce(): void {
    if (!booted || starting || closing || candidate === undefined) return
    starting = true
    void announce(candidate).catch(startupFailed)
  }

  ctx.on('agent/created', ({ agent, source }) => {
    if (!isTarget(agent.id) || candidate !== undefined) return undefined
    candidate = agent
    resumed ||= source === 'resume'
    maybeAnnounce()
    return undefined
  })
  ctx.on('agent-loop/config-start-failed', ({ sessionId, error }) => {
    if (isTarget(sessionId)) startupFailed(new Error(`DSH session "${sessionId}" failed to start.`, { cause: error }))
  })
  ctx.on('agent/disposed', ({ agent }) => {
    if (candidate === agent) startupFailed(new Error(`DSH session "${agent.id}" was disposed.`))
  })
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (candidate === agent && active?.messageId === message.id) active.turn = turn
  })
  ctx.on('agent/error', ({ agent, turn, error }) => {
    if (candidate === agent && active?.submitted && (active.turn === undefined || active.turn === turn)) active.failure = error
  })
  ctx.on('session/event', (session, event) => {
    if (closing || candidate?.session !== session || active === undefined) return
    const activity = active
    if (event.type === 'turn/start' && activity.request.type === 'command' && activity.submitted && activity.turn === undefined) {
      activity.turn = event.data.turn
    }
    if (event.type !== 'assistant/message' && event.type !== 'tool/call' && event.type !== 'tool/result' && event.type !== 'turn/end') return
    if (event.data.turn !== activity.turn) return
    const id = activity.request.id
    // Failed/retried attempts never committed an assistant/message. Taking only
    // committed step content avoids replay or rollback of already displayed text.
    switch (event.type) {
      case 'assistant/message':
        if (isReplacementSurfaceEvent(event)) break
        // Usage settles with the committed message; folding it here keeps the
        // frontend's meter on DSH's numbers instead of a tokenizer guess.
        if (event.data.usage !== undefined) {
          activity.usage ??= createTurnUsage()
          recordStepUsage(activity.usage, event.data.usage)
        }
        for (const block of event.data.message.content) {
          if (block.type === 'text' && block.text !== '') {
            send({ type: 'text', id, text: block.text })
          } else if (block.type === 'reasoning' && block.text !== '') {
            send({ type: 'thinking', id, text: block.text })
          }
        }
        break
      case 'tool/call':
        activity.tools.set(event.data.callId, event.data)
        send({ type: 'tool', id, name: event.data.name, status: 'start' })
        break
      case 'tool/result': {
        const callId = event.data.message.toolCallId
        const tool = activity.tools.get(callId)
        if (tool !== undefined) {
          activity.tools.delete(callId)
          send({ type: 'tool', id, name: tool.name, status: event.data.message.isError === true ? 'error' : 'done' })
        }
        break
      }
      case 'turn/end':
        activity.end = event.data.reason
        break
    }
  })
  ctx.on('user-questions/request', async (request, next) => {
    if (candidate === undefined || request.agent !== candidate) return next()
    const activity = active
    if (closing || activity === undefined) throw new UserQuestionError('No interactive OMP request can answer this question', 'ASK_CANCELLED')
    const requestSignal = activity.controller.signal
    const signal = request.signal === undefined ? requestSignal : AbortSignal.any([requestSignal, request.signal])
    return questions.answerBatch(activity.request.id, request.questions, signal)
  })
  ctx.on('approval/request', async (request, next) => {
    if (candidate === undefined || request.agent !== candidate) return next()
    const activity = active
    if (closing || activity === undefined) return 'unavailable'
    const requestSignal = activity.controller.signal
    const signal = request.signal === undefined ? requestSignal : AbortSignal.any([requestSignal, request.signal])
    const call = request.callId === undefined ? undefined : activity.tools.get(request.callId)
    const title = [`Allow ${request.toolName}?`, request.reason ?? request.displayReason?.en, call?.arguments].filter(Boolean).join('\n\n')
    const value = await questions.ask(activity.request.id, title, ['Reject', 'Allow once'], signal)
    if (value === null || signal.aborted) return 'cancelled'
    return value === 'Allow once' ? 'allowed-once' : 'rejected'
  })

  async function run(agent: Agent, activity: Activity): Promise<Done> {
    const request = activity.request
    const signal = activity.controller.signal
    let commandText: string | undefined
    let commandError: { reason: unknown } | undefined
    if (request.type === 'prompt') {
      const content = await admitPrompt(ctx, request.content)
      if (signal.aborted) return done(activity, 'cancelled')
      const message = createUserMessage({ content, source: { kind: 'user' } })
      activity.messageId = message.id
      activity.submitted = true
      agent.followup(message)
    } else {
      activity.submitted = true
      try {
        const execution = await ctx.commands.execute(agent, request.input, [], signal)
        if (execution === undefined) throw new Error(`Unknown DSH command: ${request.input.split(/\s/u, 1)[0]}`)
        if (execution.result.kind === 'error') throw new Error(execution.result.text)
        commandText = execution.result.text
      } catch (error: unknown) {
        commandError = { reason: error }
      }
    }
    await agent.whenIdle()
    if (closing) return done(activity, 'cancelled')
    // A tool or model request checkpoints its *preceding* events. Flush the
    // final batch too so observing done implies a resumable turn or abort.
    if (!await ctx.sessions.flush(agent.session)) throw new Error('The DSH profile did not checkpoint this session.')
    if (commandError !== undefined) {
      if (signal.aborted) return done(activity, 'cancelled')
      throw commandError.reason
    }
    const end = activity.end
    if (end === undefined) {
      if (signal.aborted) return done(activity, 'cancelled')
      if (activity.failure !== undefined) throw activity.failure
      if (request.type === 'command' && activity.turn === undefined) return done(activity, 'completed', commandText)
      throw new Error('The DSH request did not commit a turn result.')
    }
    switch (end.kind) {
      case 'aborted': return done(activity, 'cancelled')
      case 'completed': return done(activity, 'completed', commandText)
      case 'max-tokens': throw new Error('The DSH model reached its output-token limit before completing the turn.')
      case 'error': throw new Error(end.error.message)
      case 'blocked': throw new Error('DSH blocked the turn before completion.')
      default: throw new Error(`DSH turn ended without completion: ${end.kind}.`)
    }
  }

  function onLine(line: string): void {
    if (closing || line.trim() === '') return
    const request = readRequest(line)
    if (request.type === 'error') { send(request); return }
    if (request.type === 'close') { shutdown(0); return }
    if (request.type === 'answer') { questions.answer(request.id, request.questionId, request.value); return }
    if (request.type === 'cancel') {
      if (active?.request.id === request.id) {
        try { cancel(active) } catch (error: unknown) { transportFailed(error) }
      }
      return
    }
    // Catalog, selection, skill and session reads answer immediately: they never
    // start a turn, so they stay usable while the session is busy or idle.
    if (request.type === 'models' || request.type === 'select-model' || request.type === 'skills'
      || request.type === 'skill' || request.type === 'sessions' || request.type === 'a2a-agents'
      || request.type === 'preview') {
      const subject = candidate
      if (!ready || subject === undefined) {
        send({ type: 'error', id: request.id, message: 'The DSH session is not ready.' })
        return
      }
      const reply = (work: Promise<Response>): void => {
        void work.then(send, (error: unknown) => send({ type: 'error', id: request.id, message: errorChain(error) }))
      }
      switch (request.type) {
        case 'models':
          reply(readModelCatalog(ctx, subject).then(result => ({ type: 'models', id: request.id, ...result })))
          return
        case 'select-model':
          reply(selectModel(ctx, subject, request.id, request))
          return
        case 'skills':
          reply(readSkillCatalog(ctx, subject).then(result => ({ type: 'skills', id: request.id, ...result })))
          return
        case 'skill':
          reply(loadSkill(ctx, subject, request.id, request.name))
          return
        case 'sessions':
          reply(readSessionList(ctx).then(result => ({ type: 'sessions', id: request.id, ...result })))
          return
        case 'a2a-agents':
          reply(readA2aAgentList().then(result => ({ type: 'a2a-agents', id: request.id, ...result })))
          return
        case 'preview':
          reply(readSessionPreview(ctx, request.sessionId).then(lines =>
            ({ type: 'preview', id: request.id, sessionId: request.sessionId, lines })))
          return
      }
    }
    const agent = candidate
    if (!ready || agent === undefined || active !== undefined || agent.status !== 'idle') {
      send({ type: 'error', id: request.id, message: ready ? 'The DSH session is busy.' : 'The DSH session is not ready.' })
      return
    }
    const activity: Activity = { request, controller: new AbortController(), tools: new Map(), submitted: false }
    active = activity
    void run(agent, activity).then(
      (response) => { active = undefined; activity.controller.abort(); send(response) },
      (error: unknown) => {
        active = undefined
        activity.controller.abort()
        send({ type: 'error', id: request.id, message: errorChain(error) })
      },
    )
  }

  reader.on('line', onLine)
  reader.once('close', () => { shutdown(0) })
  reader.on('error', transportFailed)
  process.stdout.on('error', transportFailed)
  ctx.effect(() => () => {
    disconnect()
    process.stdout.off('error', transportFailed)
  }, 'omp-bridge stdio')

  function onBooted(): void {
    if (closing) return
    booted = true
    try {
      candidate ??= ctx.agents.list().find(agent => isTarget(agent.id))
      startupTimer = setTimeout(() => {
        startupFailed(new Error(`DSH session "${resume ?? configured}" did not become ready; check the profile's agent-loop configuration and resume id.`))
      }, AGENT_STARTUP_TIMEOUT_MS)
      maybeAnnounce()
    } catch (error: unknown) {
      startupFailed(error)
    }
  }

  const appReady = ctx.get('appReady')
  if (appReady === undefined) queueMicrotask(onBooted)
  else detachReady = appReady.onReady(onBooted)
}
