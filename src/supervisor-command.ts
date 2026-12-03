/**
 * `/supervisor`: fan one task out to several subagents, run them concurrently,
 * and report what each returned.
 *
 * DSH owns both halves the command needs. The current route plans the split in
 * one one-shot `ctx.llm.stream()` call (a hand-built request, no tools, no
 * session events), and every slice is started through `ctx.subagents` with the
 * `spawn` provider and `delivery: 'caller'`, so the workers run in parallel,
 * inherit the parent's policy and workspace, and do not wake the parent model
 * with their results. The command joins them with one `Promise.allSettled` —
 * a slow or failing worker never serializes the others.
 *
 * A task that does not need splitting, a plan that does not parse, and a
 * one-worker request all collapse to the same safe behaviour: one worker gets
 * the whole task. Splitting is an optimization, never the thing that decides
 * whether the work happens.
 *
 * @module dsh-pi/supervisor-command
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { discoverA2aAgents, sendA2aTask, BLOCKED_TASK_STATES, type A2aAgent, type A2aDiscovery, type A2aTaskResult } from './a2a-client.js'
import { A2A_ENDPOINTS_ENV, a2aConfigPath, readA2aEndpoints, type A2aEndpoint } from './a2a-config.js'
import type { ContentBlock, GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SubagentActivation, SubagentActivationSpec, SubagentResult } from '@deepseek-ai/dsh-subagent'
import type { CommandDefinitionLike, CommandInvocationLike, CommandResultLike, CommandsLike, LoggerLike } from './contracts.js'
import { getService } from './services.js'

/** Command name. */
export const SUPERVISOR_COMMAND_NAME = 'supervisor'
/** Workers started when `--workers` is not given. */
export const DEFAULT_WORKERS = 3
/** Hard cap; the subagent service's own capacity is the real limit. */
export const MAX_WORKERS = 5
/** Task text sent to the planner and each worker. */
export const MAX_TASK_CHARS = 8_000
/** One worker's output in the report. */
export const MAX_WORKER_OUTPUT_CHARS = 4_000
/** Whole report text, so a chatty fan-out cannot flood the transcript. */
export const MAX_REPORT_CHARS = 24_000

const USAGE = [
  'Usage:',
  '  /supervisor [--workers N] [--plan] <task>          fan out to local DSH subagents',
  '  /supervisor agents                                 list the A2A agents on this machine',
  '  /supervisor --agent <n|name|url|all> <task>        send the task over A2A instead',
  '',
  `Without --agent the task goes to up to N DSH subagents (default ${DEFAULT_WORKERS}, max ${MAX_WORKERS})`,
  'that run concurrently in this workspace; --plan shows that decomposition only.',
  'A2A agents come from ~/.dsh-pi/a2a.json (or ' + A2A_ENDPOINTS_ENV + ') and only appear once',
  'their Agent Card answers, so every listed agent is one this process reached.',
].join('\n')

/** The planner's instructions; the JSON contract lives here and nowhere else. */
export const SUPERVISOR_PLAN_SYSTEM = [
  'You are the supervisor of a coding session. Split one task into slices that',
  'separate coding agents can do concurrently in the same repository.',
  '',
  'Return JSON only, no prose, with this shape:',
  '{"tasks":[{"name":"kebab-case-name","title":"one line","instructions":"what this worker must do"}]}',
  '',
  'Rules:',
  '- Use at most the requested number of tasks; fewer is better than a fake split.',
  '- Slices must not depend on each other: never assign two slices the same file,',
  '  directory, generated artifact, or shared configuration.',
  '- Never defer work ("later", "after the other worker") and never plan.',
  '- Each instruction stands alone: the worker sees the original task and its own',
  '  slice, not the other slices.',
  '- Tests belong to the slice that owns the code they exercise.',
].join('\n')

/** One worker the command will start. */
export interface SupervisorWorker {
  readonly name: string
  readonly title: string
  readonly instructions: string
}

/** Parsed command line. */
export interface SupervisorInvocation {
  readonly task: string
  readonly workers: number
  readonly planOnly: boolean
  /** Bare `agents` / `--list`: print the discovered A2A agents and stop. */
  readonly list: boolean
  /** `--agent` references, resolved against the current discovery. */
  readonly agents: readonly string[]
}

/** The route the planner call runs on. */
export interface SupervisorRoute {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

/** One-shot LLM seam; `ctx.llm` satisfies it. */
export interface SupervisorStreamer {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** Subagent seam; `ctx.subagents` satisfies it. */
export interface SupervisorSubagents {
  startActivation(spec: SubagentActivationSpec): Promise<SubagentActivation>
}

/** Dependencies the command closes over. */
export interface SupervisorCommandOptions {
  readonly logger: LoggerLike
  /** Read the subagent service lazily; absent in minimal compositions. */
  readonly probeSubagents?: () => SupervisorSubagents | undefined
  /** Read the LLM service lazily; absent in minimal compositions. */
  readonly probeLlm?: () => SupervisorStreamer | undefined
  /** Discover A2A agents; defaults to the configured endpoints, verified by card. */
  readonly discoverA2a?: (signal?: AbortSignal) => Promise<A2aDiscovery>
  /** Send one A2A task; defaults to the JSON-RPC client. */
  readonly sendA2a?: (agent: A2aAgent, text: string, signal?: AbortSignal) => Promise<A2aTaskResult>
}

/** The default discovery: configured endpoints whose Agent Card answers. */
async function defaultDiscoverA2a(signal?: AbortSignal): Promise<A2aDiscovery> {
  return discoverA2aAgents(readA2aEndpoints(), signal === undefined ? {} : { signal })
}

/** The default dispatch: one JSON-RPC task against the agent's card URL. */
async function defaultSendA2a(agent: A2aAgent, text: string, signal?: AbortSignal): Promise<A2aTaskResult> {
  return sendA2aTask(agent, text, signal === undefined ? {} : { signal })
}

/** One worker's outcome, as the report needs it. */
interface WorkerOutcome {
  readonly worker: SupervisorWorker
  readonly status: 'ok' | 'failed' | 'cancelled'
  readonly elapsedMs: number
  readonly text?: string
  readonly diagnostic?: string
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Parse `/supervisor` arguments.
 * @param raw - text after the command name.
 * @returns the parsed invocation, or a user-facing error string.
 */
export function parseSupervisorArgs(raw: string): SupervisorInvocation | string {
  const trimmed = raw.trim()
  // A bare `agents` (or `--list`) is the listing verb; the same word inside a
  // task is just text, so only the whole input counts.
  if (trimmed === 'agents' || trimmed === '--list' || trimmed === '--agents') {
    return { task: '', workers: DEFAULT_WORKERS, planOnly: false, list: true, agents: [] }
  }
  const words = trimmed.split(/\s+/u).filter(word => word !== '')
  let workers = DEFAULT_WORKERS
  let planOnly = false
  let task = ''
  const agents: string[] = []
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] as string
    if (word === '--') {
      task = words.slice(index + 1).join(' ')
      break
    }
    if (word === '--plan' || word === '--dry') {
      planOnly = true
      continue
    }
    if (word === '--agent') {
      const value = words[index + 1]
      if (value === undefined || value === '') return `Missing value for --agent.\n\n${USAGE}`
      agents.push(value)
      index += 1
      continue
    }
    if (word.startsWith('--agent=')) {
      const value = word.slice('--agent='.length)
      if (value === '') return `Missing value for --agent.\n\n${USAGE}`
      agents.push(value)
      continue
    }
    if (word === '--workers' || word === '-w') {
      const value = words[index + 1]
      if (value === undefined) return `Missing value for ${word}.\n\n${USAGE}`
      if (!/^\d+$/u.test(value)) return `--workers expects a number, got "${value}".\n\n${USAGE}`
      const parsed = Number(value)
      if (parsed < 1) return '--workers must be at least 1.'
      workers = Math.min(MAX_WORKERS, parsed)
      index += 1
      continue
    }
    if (/^--workers=/u.test(word)) {
      const value = word.slice('--workers='.length)
      if (!/^\d+$/u.test(value)) return `--workers expects a number, got "${value}".\n\n${USAGE}`
      const parsed = Number(value)
      if (parsed < 1) return '--workers must be at least 1.'
      workers = Math.min(MAX_WORKERS, parsed)
      continue
    }
    if (word.startsWith('--')) return `Unknown option ${word}.\n\n${USAGE}`
    task = words.slice(index).join(' ')
    break
  }
  if (agents.length > 0) {
    if (planOnly) return `--plan decomposes a DSH fan-out and cannot be combined with --agent.\n\n${USAGE}`
    if (task === '') return `Missing the task to send.\n\n${USAGE}`
    return { task: task.slice(0, MAX_TASK_CHARS), workers, planOnly, list: false, agents }
  }
  if (task === '') return USAGE
  return { task: task.slice(0, MAX_TASK_CHARS), workers, planOnly, list: false, agents: [] }
}

/** The user message of the planning call. */
export function planPrompt(task: string, workers: number): string {
  return `Task:\n\n${task}\n\nReturn at most ${String(workers)} task${workers === 1 ? '' : 's'}.`
}

/**
 * Turn the planner's answer into worker briefs.
 *
 * Only a `tasks` array with at least one usable entry is accepted; anything
 * else throws so the caller can fall back to one worker instead of losing the
 * task. Names are sanitized to the subagent grammar (lower-case letters,
 * digits and hyphens, starting with a letter, at most 32 characters) and made
 * unique, because the provider rejects a duplicate sibling name.
 *
 * @param text - raw planner output, possibly fenced or padded with prose.
 * @param workers - maximum number of briefs to keep.
 * @returns usable worker briefs, in the planner's order.
 * @throws when the answer holds no usable task.
 */
export function parseSupervisorPlan(text: string, workers: number): SupervisorWorker[] {
  const body = text.trim().replace(/^```(?:json)?\s*/iu, '').replace(/```$/u, '').trim()
  // A bare array parses as-is but its braces would be mistaken for one object,
  // so the whole body is tried first and only prose-wrapped answers are cut
  // down to their outermost braces.
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  const candidates = [body]
  if (start >= 0 && end > start) candidates.push(body.slice(start, end + 1))
  let parsed: unknown
  for (const candidate of candidates) {
    try {
      parsed = JSON.parse(candidate)
      break
    } catch {
      // Try the next candidate; a body with no JSON at all throws below.
    }
  }
  if (parsed === undefined) throw new Error('the planner did not return JSON')
  const raw = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { tasks?: unknown }).tasks)
      ? (parsed as { tasks: unknown[] }).tasks
      : undefined
  if (raw === undefined) throw new Error('the planner returned no task list')
  const used = new Set<string>()
  const briefs: SupervisorWorker[] = []
  for (const entry of raw) {
    if (briefs.length >= Math.max(1, Math.min(MAX_WORKERS, workers))) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as { name?: unknown; title?: unknown; instructions?: unknown }
    const instructions = typeof record.instructions === 'string' ? record.instructions.trim() : ''
    if (instructions === '') continue
    const title = typeof record.title === 'string' && record.title.trim() !== ''
      ? record.title.trim()
      : firstLine(instructions)
    let name = sanitizeWorkerName(typeof record.name === 'string' ? record.name : title)
    for (let suffix = 2; used.has(name); suffix += 1) {
      name = `${sanitizeWorkerName(typeof record.name === 'string' ? record.name : title).slice(0, 28)}-${String(suffix)}`
    }
    used.add(name)
    briefs.push({ name, title: title.slice(0, 120), instructions })
  }
  if (briefs.length === 0) throw new Error('the planner returned no usable task')
  return briefs
}

/**
 * Coerce one label into the subagent name grammar.
 * @param value - planner-provided name or title.
 * @returns a valid, non-reserved sibling name.
 */
export function sanitizeWorkerName(value: string): string {
  const base = value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 32)
  if (base === '') return 'worker'
  if (!/^[a-z]/u.test(base)) return `worker-${base}`.slice(0, 32)
  if (base === 'lead') return 'worker-lead'
  return base
}

function firstLine(text: string): string {
  const line = text.split('\n', 1)[0] ?? ''
  return line.trim() === '' ? 'worker' : line.trim()
}

/** The user message one worker receives. */
export function workerBrief(task: string, worker: SupervisorWorker): string {
  return [
    `You are worker "${worker.name}" in a supervised fan-out.`,
    '',
    'Original task:',
    task,
    '',
    `Your slice — ${worker.title}:`,
    worker.instructions,
    '',
    'Work only on this slice. Other workers run at the same time on the other',
    'slices: do not start, wait for, or coordinate with them, and do not edit',
    'files outside your slice. Finish the slice, then report what you changed',
    'and anything the supervisor must know.',
  ].join('\n')
}

/** Block text of one subagent result, joined. */
export function resultText(content: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text' && block.text.trim() !== '') parts.push(block.text)
  }
  return parts.join('\n\n').trim()
}

/** Clip one report section, keeping the report honest about the cut. */
function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  return `${text.slice(0, Math.max(0, limit - 24))}… (truncated)`
}

/**
 * Render the final report.
 * @param input - task, route, outcomes and the planning note.
 * @returns the command's text, bounded by {@link MAX_REPORT_CHARS}.
 */
export function formatSupervisorReport(input: {
  readonly task: string
  readonly route: SupervisorRoute
  readonly outcomes: readonly WorkerOutcome[]
  readonly note?: string
  readonly planned: number
  /** Overrides the `provider/model` suffix; A2A dispatches have no single route. */
  readonly target?: string
}): string {
  const completed = input.outcomes.filter(outcome => outcome.status === 'ok').length
  const elapsed = input.outcomes.reduce((total, outcome) => Math.max(total, outcome.elapsedMs), 0)
  const heading = input.outcomes.length === 0
    ? 'Supervisor · no workers'
    : `Supervisor · ${String(completed)}/${String(input.outcomes.length)} worker${input.outcomes.length === 1 ? '' : 's'} completed`
  const lines = [
    `${heading} · ${(elapsed / 1000).toFixed(1)}s · ${input.target ?? `${input.route.provider}/${input.route.model}`}`,
    `Task: ${clip(firstLine(input.task), 200)}`,
  ]
  if (input.planned !== input.outcomes.length) {
    lines.push(`Planned ${String(input.planned)} slice${input.planned === 1 ? '' : 's'}, started ${String(input.outcomes.length)}.`)
  }
  if (input.note !== undefined && input.note !== '') lines.push(`Note: ${input.note}`)
  for (const outcome of input.outcomes) {
    lines.push('')
    const mark = outcome.status === 'ok' ? '✓' : outcome.status === 'cancelled' ? '■' : '✗'
    lines.push(`${mark} ${outcome.worker.name} — ${outcome.worker.title} (${(outcome.elapsedMs / 1000).toFixed(1)}s)`)
    if (outcome.status === 'ok') {
      lines.push(clip(outcome.text === undefined || outcome.text === '' ? '(no text output)' : outcome.text, MAX_WORKER_OUTPUT_CHARS))
    } else if (outcome.diagnostic !== undefined && outcome.diagnostic !== '') {
      lines.push(clip(`failed: ${outcome.diagnostic}`, MAX_WORKER_OUTPUT_CHARS))
    } else {
      lines.push(outcome.status === 'cancelled' ? 'cancelled before completion' : 'failed without a diagnostic')
    }
  }
  return clip(lines.join('\n'), MAX_REPORT_CHARS)
}

/**
 * Ask the current route for a decomposition; the whole task when it cannot.
 * @param streamer - LLM seam.
 * @param route - provider/model/effort of the calling session.
 * @param task - bounded task text.
 * @param workers - maximum slices.
 * @param signal - cancellation for the planning call.
 * @returns worker briefs and a note when the split had to fall back.
 */
async function planWorkers(
  streamer: SupervisorStreamer,
  route: SupervisorRoute,
  task: string,
  workers: number,
  signal: AbortSignal,
): Promise<{ workers: SupervisorWorker[]; note?: string }> {
  if (workers === 1) {
    return { workers: [{ name: 'worker-1', title: firstLine(task), instructions: task }] }
  }
  const chunks: string[] = []
  const request: GenerateOptions = {
    provider: route.provider,
    model: route.model,
    ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort as GenerateOptions['reasoningEffort'] },
    system: SUPERVISOR_PLAN_SYSTEM,
    messages: [{ role: 'user', content: [{ type: 'text', text: planPrompt(task, workers) }] }],
    maxTokens: 2_000,
    signal,
  }
  try {
    for await (const chunk of streamer.stream(request)) {
      if (chunk.type === 'text-delta') chunks.push(chunk.text)
      if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
        throw new Error(chunk.reason.failure.message)
      }
    }
    return { workers: parseSupervisorPlan(chunks.join(''), workers) }
  } catch (error: unknown) {
    return {
      workers: [{ name: 'worker-1', title: firstLine(task), instructions: task }],
      note: `split unavailable (${messageOf(error)}); ran one worker with the whole task`,
    }
  }
}

/**
 * Render the discovery result as the selectable list the user asked for.
 * @param discovery - usable agents and how many endpoints were ignored.
 * @returns command text.
 */
export function formatA2aAgents(discovery: A2aDiscovery): string {
  if (discovery.agents.length === 0) {
    return [
      'No A2A agent answered on this machine.',
      '',
      `Configure endpoints in ${a2aConfigPath()} (or the ${A2A_ENDPOINTS_ENV} environment variable):`,
      '  {"agents":[{"url":"http://127.0.0.1:8080"}]}',
      '',
      'Only endpoints whose Agent Card answers appear here; without --agent,',
      '/supervisor <task> still fans the task out to concurrent local DSH subagents.',
    ].join('\n')
  }
  const ignored = discovery.skipped === 0
    ? ''
    : ` · ${String(discovery.skipped)} configured endpoint${discovery.skipped === 1 ? '' : 's'} ignored (no A2A card)`
  const lines = [`A2A agents on this machine · ${String(discovery.agents.length)} usable${ignored}`, '']
  discovery.agents.forEach((agent, index) => {
    const detail = [
      agent.card.url,
      agent.card.version === undefined ? undefined : `v${agent.card.version}`,
      agent.card.skills === undefined || agent.card.skills.length === 0
        ? undefined
        : `skills: ${agent.card.skills.map(skill => skill.name ?? skill.id).join(', ')}`,
      agent.card.capabilities?.streaming === true ? 'streaming' : undefined,
    ].filter(part => part !== undefined).join(' · ')
    lines.push(`${String(index + 1)}. ${agent.key}${agent.card.name === agent.key ? '' : ` (${agent.card.name})`}`
      + `${agent.card.description === undefined ? '' : ` — ${firstLine(agent.card.description)}`}`)
    lines.push(`   ${detail}`)
  })
  lines.push('', 'Dispatch: /supervisor --agent <n|name|url> <task> · --agent all for every agent.')
  lines.push('Without --agent the task fans out to concurrent local DSH subagents.')
  return lines.join('\n')
}

/**
 * Resolve `--agent` references against one discovery: a 1-based index from the
 * listing, a key or card name (case-insensitive), an endpoint URL, or `all`.
 * @param refs - references in command order.
 * @param discovery - discovered agents.
 * @returns the selected agents, or an error naming what was available.
 */
export function resolveA2aAgents(
  refs: readonly string[],
  discovery: A2aDiscovery,
): { readonly agents: A2aAgent[] } | { readonly error: string } {
  if (discovery.agents.length === 0) {
    return { error: formatA2aAgents(discovery) }
  }
  if (refs.length === 1 && refs[0]?.toLocaleLowerCase() === 'all') {
    return { agents: [...discovery.agents] }
  }
  const selected: A2aAgent[] = []
  const seen = new Set<string>()
  for (const ref of refs) {
    const wanted = ref.trim()
    if (wanted === '') continue
    const byIndex = /^\d+$/u.test(wanted) ? discovery.agents[Number(wanted) - 1] : undefined
    const byRef = byIndex ?? discovery.agents.find((agent) => {
      const normalized = wanted.toLocaleLowerCase()
      return agent.key.toLocaleLowerCase() === normalized
        || agent.name.toLocaleLowerCase() === normalized
        || agent.card.name.toLocaleLowerCase() === normalized
        || agent.card.url.toLocaleLowerCase() === normalized
        || agent.endpoint.url.toLocaleLowerCase() === normalized
    })
    if (byRef === undefined) {
      return {
        error: `No A2A agent matches "${wanted}". Available: ${discovery.agents.map(agent => agent.key).join(', ')}.`,
      }
    }
    if (seen.has(byRef.key)) continue
    seen.add(byRef.key)
    selected.push(byRef)
  }
  return selected.length === 0 ? { error: 'Select at least one --agent.' } : { agents: selected }
}

/**
 * Dispatch one task to the selected A2A agents concurrently and report each.
 * @param invocation - command invocation (task text and cancellation).
 * @param options - seams.
 * @param parsed - parsed invocation with `--agent` references.
 * @returns the report as success, or an error when nothing completed.
 */
export async function runA2aDispatch(
  invocation: CommandInvocationLike,
  options: SupervisorCommandOptions,
  parsed: SupervisorInvocation,
): Promise<CommandResultLike> {
  const discover = options.discoverA2a ?? defaultDiscoverA2a
  const send = options.sendA2a ?? defaultSendA2a
  let discovery: A2aDiscovery
  try {
    discovery = await discover(invocation.signal)
  } catch (error: unknown) {
    return { kind: 'error', text: `A2A discovery failed: ${messageOf(error)}` }
  }
  const resolved = resolveA2aAgents(parsed.agents, discovery)
  if ('error' in resolved) return { kind: 'error', text: resolved.error }
  const agents = resolved.agents
  if (invocation.signal.aborted) return { kind: 'error', text: 'Supervisor cancelled before dispatching.' }

  const startedAt = Date.now()
  const settled = await Promise.allSettled(agents.map(agent => send(agent, parsed.task, invocation.signal)))
  const outcomes: WorkerOutcome[] = agents.map((agent, index) => {
    const result = settled[index]
    const worker: SupervisorWorker = {
      name: agent.key,
      title: agent.card.description === undefined ? 'A2A agent' : firstLine(agent.card.description),
      instructions: parsed.task,
    }
    const elapsedMs = Date.now() - startedAt
    if (result === undefined) return { worker, status: 'failed', elapsedMs, diagnostic: 'no result' }
    if (result.status === 'rejected') {
      return {
        worker,
        status: invocation.signal.aborted ? 'cancelled' : 'failed',
        elapsedMs,
        diagnostic: messageOf(result.reason),
      }
    }
    const value = result.value
    if (value.state === 'completed') return { worker, status: 'ok', elapsedMs, text: value.text }
    if (BLOCKED_TASK_STATES.has(value.state)) {
      return {
        worker,
        status: 'failed',
        elapsedMs,
        diagnostic: `${value.state}: the agent needs input or authorization this command cannot supply`,
      }
    }
    return {
      worker,
      status: invocation.signal.aborted ? 'cancelled' : 'failed',
      elapsedMs,
      diagnostic: value.text === '' ? `ended with ${value.state}` : `${value.state}: ${value.text}`,
    }
  })
  const text = formatSupervisorReport({
    task: parsed.task,
    route: { provider: 'a2a', model: 'agents' },
    target: `A2A · ${agents.length === 1 ? agents[0]?.key ?? 'agent' : `${String(agents.length)} agents`}`,
    outcomes,
    planned: agents.length,
  })
  const completed = outcomes.filter(outcome => outcome.status === 'ok').length
  if (invocation.signal.aborted) return { kind: 'error', text }
  return completed > 0 ? { kind: 'success', text } : { kind: 'error', text }
}

/**
 * Build the `/supervisor` definition without registering it.
 * @param options - seams the handler reads.
 * @returns a canonical command definition.
 */
export function createSupervisorCommand(options: SupervisorCommandOptions): CommandDefinitionLike {
  return {
    name: SUPERVISOR_COMMAND_NAME,
    description: 'Fan a task out to several subagents running concurrently, then report each worker.',
    input: { hint: '[--workers N] [--plan] <task>' },
    recordInput: true,
    handler: invocation => runSupervisorCommand(invocation, options),
  }
}

/**
 * Register `/supervisor` with the host command registry.
 * @param ctx - the plugin activation context.
 * @param options - seams the handler reads.
 * @returns the registration disposer, or undefined when no command service exists.
 */
export function registerSupervisorCommand(ctx: Context, options: SupervisorCommandOptions): (() => void) | undefined {
  const commands = getService<CommandsLike>(ctx, 'commands')
  if (commands === undefined) return undefined
  try {
    return commands.register(createSupervisorCommand(options))
  } catch (error: unknown) {
    options.logger.warn?.(`dsh-pi: /supervisor could not be registered: ${messageOf(error)}`)
    return undefined
  }
}

/**
 * Execute one `/supervisor` invocation.
 * @param invocation - command invocation from DSH.
 * @param options - seams the handler reads.
 * @returns the report as a success, or an error when nothing ran.
 */
export async function runSupervisorCommand(
  invocation: CommandInvocationLike,
  options: SupervisorCommandOptions,
): Promise<CommandResultLike> {
  const parsed = parseSupervisorArgs(invocation.rawInput)
  if (typeof parsed === 'string') return { kind: 'error', text: parsed }
  if (parsed.list) {
    const discover = options.discoverA2a ?? defaultDiscoverA2a
    try {
      return { kind: 'success', text: formatA2aAgents(await discover(invocation.signal)) }
    } catch (error: unknown) {
      return { kind: 'error', text: `A2A discovery failed: ${messageOf(error)}` }
    }
  }
  if (parsed.agents.length > 0) return runA2aDispatch(invocation, options, parsed)
  const { task, workers, planOnly } = parsed
  const parent = invocation.agent as Agent | undefined
  const route: SupervisorRoute | undefined = parent?.model?.current()
  if (route === undefined) {
    return {
      kind: 'error',
      text: 'This session has no model route yet; select one with /model before /supervisor can plan the split.',
    }
  }
  const streamer = options.probeLlm?.()
  if (streamer === undefined) {
    return { kind: 'error', text: 'This profile does not provide the llm service, so /supervisor cannot plan the split.' }
  }
  if (invocation.signal.aborted) return { kind: 'error', text: 'Supervisor cancelled before planning.' }

  const planned = await planWorkers(streamer, route, task, workers, invocation.signal)
  if (planOnly) {
    const body = planned.workers.map((worker, index) =>
      `${String(index + 1)}. ${worker.name} — ${worker.title}\n   ${clip(worker.instructions, 400)}`).join('\n')
    return {
      kind: 'success',
      text: [
        `Supervisor plan · ${String(planned.workers.length)} worker${planned.workers.length === 1 ? '' : 's'} · ${route.provider}/${route.model}`,
        ...(planned.note === undefined ? [] : [`Note: ${planned.note}`]),
        '',
        body,
        '',
        'Run the same task without --plan to start these workers concurrently.',
      ].join('\n'),
    }
  }

  const subagents = options.probeSubagents?.()
  if (subagents === undefined) {
    return {
      kind: 'error',
      text: 'This profile does not mount the subagent service; /supervisor needs the `spawn` provider (dsh-subagent-spawn-in-process).',
    }
  }
  if (invocation.signal.aborted) return { kind: 'error', text: 'Supervisor cancelled before starting workers.' }

  const started: { worker: SupervisorWorker; activation?: SubagentActivation; startedAt: number; failure?: string }[] =
    planned.workers.map(worker => ({ worker, startedAt: Date.now() }))
  // Every start is issued before any result is awaited: that is what makes the
  // fan-out concurrent rather than a loop that runs one worker at a time.
  await Promise.all(started.map(async (entry) => {
    try {
      entry.activation = await subagents.startActivation({
        provider: 'spawn',
        label: entry.worker.name,
        name: entry.worker.name,
        prompt: [{ type: 'text', text: workerBrief(task, entry.worker) }],
        parent: parent as Agent,
        // The live route is a selection on this session, not part of the
        // parent's creation options, so the child has to be told explicitly —
        // a spawn child created from options alone runs with no provider/model.
        agentOptions: {
          provider: route.provider,
          model: route.model,
          ...route.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: route.reasoningEffort as GenerateOptions['reasoningEffort'] },
        },
        signal: invocation.signal,
        delivery: 'caller',
      })
    } catch (error: unknown) {
      entry.failure = messageOf(error)
    }
  }))

  const activations = started.flatMap(entry => (entry.activation === undefined ? [] : [entry.activation]))
  const disposeAll = (): void => {
    for (const activation of activations) {
      void activation.dispose().catch((error: unknown) => {
        options.logger.warn?.(`dsh-pi: /supervisor worker ${String(activation.childId)} disposal failed: ${messageOf(error)}`)
      })
    }
  }
  const onAbort = (): void => { disposeAll() }
  invocation.signal.addEventListener('abort', onAbort, { once: true })
  let results: PromiseSettledResult<SubagentResult>[] = []
  try {
    results = await Promise.allSettled(activations.map(activation => activation.result))
  } finally {
    invocation.signal.removeEventListener('abort', onAbort)
    disposeAll()
  }

  let next = 0
  const outcomes: WorkerOutcome[] = started.map((entry) => {
    if (entry.activation === undefined) {
      return {
        worker: entry.worker,
        status: 'failed',
        elapsedMs: Date.now() - entry.startedAt,
        diagnostic: entry.failure ?? 'the worker could not be started',
      }
    }
    const settled = results[next]
    next += 1
    const elapsedMs = Date.now() - entry.startedAt
    if (settled === undefined) {
      return { worker: entry.worker, status: 'failed', elapsedMs, diagnostic: 'the worker returned no result' }
    }
    if (settled.status === 'rejected') {
      return { worker: entry.worker, status: 'failed', elapsedMs, diagnostic: messageOf(settled.reason) }
    }
    const result = settled.value
    if (invocation.signal.aborted) {
      return { worker: entry.worker, status: 'cancelled', elapsedMs, diagnostic: 'cancelled before completion' }
    }
    if (result.stopReason !== 'completed') {
      return {
        worker: entry.worker,
        status: 'failed',
        elapsedMs,
        diagnostic: result.diagnostic === undefined || result.diagnostic === ''
          ? `stopped with ${result.stopReason}`
          : `${result.stopReason}: ${result.diagnostic}`,
      }
    }
    return { worker: entry.worker, status: 'ok', elapsedMs, text: resultText(result.output) }
  })

  const text = formatSupervisorReport({
    task,
    route,
    outcomes,
    planned: planned.workers.length,
    ...planned.note === undefined ? {} : { note: planned.note },
  })
  const completed = outcomes.filter(outcome => outcome.status === 'ok').length
  if (invocation.signal.aborted) return { kind: 'error', text }
  return completed > 0 ? { kind: 'success', text } : { kind: 'error', text }
}
