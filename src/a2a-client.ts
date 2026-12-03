/**
 * Minimal Agent2Agent (A2A) client: discover agents by their card, then run one
 * task against a chosen agent.
 *
 * A2A has no built-in local discovery, so {@link discoverA2aAgents} probes the
 * configured endpoints for the standard Agent Card (`/.well-known/agent-card.json`,
 * falling back to the pre-0.2 `/.well-known/agent.json`). Only endpoints that
 * answer with a usable card become selectable — an endpoint that is down, not an
 * agent, or serves something else is counted as skipped and never listed.
 *
 * Dispatch is one JSON-RPC 2.0 call (`message/send`, falling back to the 0.1
 * `tasks/send`): a `Message` result finishes immediately, a `Task` result is
 * polled with `tasks/get` until it reaches a terminal state. Streaming and push
 * notifications are deliberately not used — a command wants one bounded answer.
 *
 * @module dsh-pi/a2a-client
 */

import { randomUUID } from 'node:crypto'
import type { A2aEndpoint } from './a2a-config.js'
import { isHttpUrl } from './a2a-config.js'

/** Card paths, newest first. */
export const AGENT_CARD_PATHS = ['/.well-known/agent-card.json', '/.well-known/agent.json'] as const
/** Per-request budget while discovering cards. */
export const CARD_TIMEOUT_MS = 2_000
/** Default one-task budget, polling included. */
export const TASK_TIMEOUT_MS = 120_000
/** Delay between task polls. */
export const TASK_POLL_MS = 400

/** One text part of a message. */
export interface A2aTextPart {
  readonly kind: 'text'
  readonly text: string
}

/** A message as A2A shapes it. */
export interface A2aMessage {
  readonly kind: 'message'
  readonly role: 'user' | 'agent'
  readonly messageId: string
  readonly parts: readonly A2aTextPart[]
  readonly taskId?: string
  readonly contextId?: string
}

/** Task states A2A defines. */
export const TERMINAL_TASK_STATES = new Set(['completed', 'failed', 'canceled', 'rejected'])
/** States that need a human or a credential this command cannot supply. */
export const BLOCKED_TASK_STATES = new Set(['input-required', 'auth-required'])

/** One skill advertised by a card, reduced to what a list shows. */
export interface A2aSkill {
  readonly id: string
  readonly name?: string
  readonly description?: string
}

/** The subset of an Agent Card this client reads. */
export interface A2aAgentCard {
  readonly name: string
  readonly description?: string
  /** JSON-RPC endpoint the card names (falling back to the card's own origin). */
  readonly url: string
  readonly version?: string
  readonly protocolVersion?: string
  readonly capabilities?: {
    readonly streaming?: boolean
    readonly pushNotifications?: boolean
    readonly stateTransitionHistory?: boolean
  }
  readonly skills?: readonly A2aSkill[]
}

/** One discovered, usable agent. */
export interface A2aAgent {
  /** Stable key for listings and `--agent` lookups. */
  readonly key: string
  /** Display name: the configured label when present, else the card's name. */
  readonly name: string
  readonly card: A2aAgentCard
  readonly endpoint: A2aEndpoint
}

/** Outcome of one discovery pass. */
export interface A2aDiscovery {
  readonly agents: readonly A2aAgent[]
  /** Configured endpoints that answered no usable card. */
  readonly skipped: number
}

/** The fetch seam; the global `fetch` satisfies it. */
export type A2aFetch = (input: string, init?: RequestInit) => Promise<Response>

/** Result of one dispatched task. */
export interface A2aTaskResult {
  /** Visible answer text; empty when the agent sent none. */
  readonly text: string
  /** Final A2A state. */
  readonly state: string
  readonly taskId?: string
}

function textOfParts(parts: unknown): string {
  if (!Array.isArray(parts)) return ''
  const texts: string[] = []
  for (const part of parts) {
    if (typeof part !== 'object' || part === null) continue
    const record = part as { kind?: unknown; type?: unknown; text?: unknown }
    if ((record.kind !== 'text' && record.type !== 'text') || typeof record.text !== 'string') continue
    if (record.text.trim() !== '') texts.push(record.text)
  }
  return texts.join('\n\n').trim()
}

/**
 * Read a card body into the fields this client needs.
 * @param value - parsed JSON from a card path.
 * @param fallbackUrl - endpoint to use when the card omits `url`.
 * @returns the card, or undefined when the body is not an A2A card.
 */
export function readAgentCard(value: unknown, fallbackUrl: string): A2aAgentCard | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.name !== 'string' || record.name.trim() === '') return undefined
  const url = typeof record.url === 'string' && isHttpUrl(record.url) ? record.url : fallbackUrl
  const skills: A2aSkill[] = []
  if (Array.isArray(record.skills)) {
    for (const entry of record.skills) {
      if (typeof entry !== 'object' || entry === null) continue
      const skill = entry as { id?: unknown; name?: unknown; description?: unknown }
      if (typeof skill.id !== 'string' || skill.id === '') continue
      skills.push({
        id: skill.id,
        ...typeof skill.name === 'string' && skill.name !== '' ? { name: skill.name } : {},
        ...typeof skill.description === 'string' && skill.description !== '' ? { description: skill.description } : {},
      })
    }
  }
  const capabilities = typeof record.capabilities === 'object' && record.capabilities !== null
    ? (() => {
      const source = record.capabilities as { streaming?: unknown; pushNotifications?: unknown; stateTransitionHistory?: unknown }
      return {
        ...typeof source.streaming === 'boolean' ? { streaming: source.streaming } : {},
        ...typeof source.pushNotifications === 'boolean' ? { pushNotifications: source.pushNotifications } : {},
        ...typeof source.stateTransitionHistory === 'boolean' ? { stateTransitionHistory: source.stateTransitionHistory } : {},
      }
    })()
    : undefined
  return {
    name: record.name.trim(),
    url,
    ...typeof record.description === 'string' && record.description !== '' ? { description: record.description } : {},
    ...typeof record.version === 'string' && record.version !== '' ? { version: record.version } : {},
    ...typeof record.protocolVersion === 'string' && record.protocolVersion !== '' ? { protocolVersion: record.protocolVersion } : {},
    ...capabilities === undefined || Object.keys(capabilities).length === 0 ? {} : { capabilities },
    ...skills.length === 0 ? {} : { skills },
  }
}

function authHeaders(endpoint: A2aEndpoint, env: NodeJS.ProcessEnv): Record<string, string> {
  if (endpoint.tokenEnv === undefined) return {}
  const token = env[endpoint.tokenEnv]
  return token === undefined || token === '' ? {} : { authorization: `Bearer ${token}` }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

/**
 * Probe every configured endpoint for its Agent Card.
 *
 * @param endpoints - configured candidates, in order.
 * @param options - fetch seam, cancellation, timeout and environment.
 * @returns the usable agents (configuration order) and how many were skipped.
 */
export async function discoverA2aAgents(
  endpoints: readonly A2aEndpoint[],
  options: {
    readonly fetchImpl?: A2aFetch
    readonly signal?: AbortSignal
    readonly timeoutMs?: number
    readonly env?: NodeJS.ProcessEnv
  } = {},
): Promise<A2aDiscovery> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const env = options.env ?? process.env
  const timeoutMs = options.timeoutMs ?? CARD_TIMEOUT_MS
  const found = await Promise.all(endpoints.map(async (endpoint): Promise<A2aAgent | undefined> => {
    if (options.signal?.aborted === true) return undefined
    for (const path of AGENT_CARD_PATHS) {
      const url = `${endpoint.url}${path}`
      try {
        const response = await fetchImpl(url, {
          headers: { accept: 'application/json', ...authHeaders(endpoint, env) },
          signal: options.signal === undefined
            ? AbortSignal.timeout(timeoutMs)
            : AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)]),
        })
        if (!response.ok) continue
        const card = readAgentCard(await readJson(response), endpoint.url)
        if (card === undefined) continue
        return { key: endpoint.name ?? card.name, name: endpoint.name ?? card.name, card, endpoint }
      } catch {
        // A refused connection, a timeout and a non-JSON body all mean the same
        // thing here: this path is not an A2A card.
      }
    }
    return undefined
  }))
  const agents: A2aAgent[] = []
  const used = new Set<string>()
  for (const agent of found) {
    if (agent === undefined) continue
    let key = agent.key
    for (let suffix = 2; used.has(key); suffix += 1) key = `${agent.key}-${String(suffix)}`
    used.add(key)
    agents.push({ ...agent, key })
  }
  return { agents, skipped: endpoints.length - agents.length }
}

/** One JSON-RPC call against an agent's endpoint. */
async function rpcCall(
  agent: A2aAgent,
  method: string,
  params: unknown,
  options: { readonly fetchImpl: A2aFetch; readonly env: NodeJS.ProcessEnv; readonly signal?: AbortSignal; readonly timeoutMs?: number },
): Promise<unknown> {
  const response = await options.fetchImpl(agent.card.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...authHeaders(agent.endpoint, options.env),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params }),
    signal: options.signal === undefined
      ? AbortSignal.timeout(options.timeoutMs ?? 30_000)
      : AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 30_000)]),
  })
  const body = await readJson(response)
  if (!response.ok) {
    throw new Error(`${method} failed: HTTP ${String(response.status)}`)
  }
  if (typeof body !== 'object' || body === null) throw new Error(`${method} returned no JSON`)
  const envelope = body as { error?: { message?: unknown; code?: unknown }; result?: unknown }
  if (envelope.error !== undefined) {
    const message = typeof envelope.error.message === 'string' ? envelope.error.message : 'unknown error'
    throw new Error(`${method} failed: ${message}`)
  }
  return envelope.result
}

function isTask(value: unknown): value is { id?: unknown; status?: { state?: unknown; message?: unknown }; artifacts?: unknown; history?: unknown } {
  if (typeof value !== 'object' || value === null) return false
  const record = value as { kind?: unknown; id?: unknown; status?: unknown }
  if (record.kind === 'task') return true
  if (record.kind === 'message') return false
  return typeof record.status === 'object' && record.status !== null
}

function taskState(value: { status?: { state?: unknown } }): string {
  const state = value.status?.state
  return typeof state === 'string' && state !== '' ? state : 'unknown'
}

/** Answer text of one task: artifacts first, then the status message, then history. */
export function taskText(value: {
  readonly status?: { readonly message?: unknown }
  readonly artifacts?: unknown
  readonly history?: unknown
}): string {
  const fromArtifacts: string[] = []
  if (Array.isArray(value.artifacts)) {
    for (const artifact of value.artifacts) {
      if (typeof artifact !== 'object' || artifact === null) continue
      const text = textOfParts((artifact as { parts?: unknown }).parts)
      if (text !== '') fromArtifacts.push(text)
    }
  }
  if (fromArtifacts.length > 0) return fromArtifacts.join('\n\n')
  const fromStatus = textOfParts((value.status?.message as { parts?: unknown } | undefined)?.parts)
  if (fromStatus !== '') return fromStatus
  if (Array.isArray(value.history)) {
    for (let index = value.history.length - 1; index >= 0; index -= 1) {
      const message = value.history[index]
      if (typeof message !== 'object' || message === null) continue
      if ((message as { role?: unknown }).role !== 'agent') continue
      const text = textOfParts((message as { parts?: unknown }).parts)
      if (text !== '') return text
    }
  }
  return ''
}

/**
 * Send one task to one agent and wait for its answer.
 *
 * @param agent - a discovery result.
 * @param text - the task text.
 * @param options - fetch seam, cancellation, timeouts and environment.
 * @returns the final state and visible text.
 * @throws on transport failures, JSON-RPC errors, and a task that never settles.
 */
export async function sendA2aTask(
  agent: A2aAgent,
  text: string,
  options: {
    readonly fetchImpl?: A2aFetch
    readonly signal?: AbortSignal
    readonly env?: NodeJS.ProcessEnv
    readonly timeoutMs?: number
    readonly pollMs?: number
    readonly onTaskId?: (taskId: string) => void
  } = {},
): Promise<A2aTaskResult> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const env = options.env ?? process.env
  const timeoutMs = options.timeoutMs ?? TASK_TIMEOUT_MS
  const pollMs = options.pollMs ?? TASK_POLL_MS
  const deadline = Date.now() + timeoutMs
  const call = { fetchImpl, env, signal: options.signal, timeoutMs }
  const message: A2aMessage = {
    kind: 'message',
    role: 'user',
    messageId: randomUUID(),
    parts: [{ kind: 'text', text }],
  }
  let first: unknown
  try {
    first = await rpcCall(agent, 'message/send', { message }, call)
  } catch (error: unknown) {
    // A 0.1-draft agent answers `message/send` with "method not found"; retry the
    // legacy name once instead of failing the whole dispatch.
    if (!/method not found|-32601/iu.test(error instanceof Error ? error.message : String(error))) throw error
    first = await rpcCall(agent, 'tasks/send', { id: randomUUID(), message }, call)
  }
  if (!isTask(first)) {
    const record = typeof first === 'object' && first !== null ? first as { parts?: unknown; kind?: unknown } : undefined
    if (record?.kind === 'message' || record?.parts !== undefined) {
      return { text: textOfParts(record.parts), state: 'completed' }
    }
    throw new Error('message/send returned neither a task nor a message')
  }
  let task = first as { id?: unknown; status?: { state?: unknown; message?: unknown }; artifacts?: unknown; history?: unknown }
  const taskId = typeof task.id === 'string' ? task.id : undefined
  if (taskId !== undefined) options.onTaskId?.(taskId)
  if (taskId !== undefined && !TERMINAL_TASK_STATES.has(taskState(task)) && !BLOCKED_TASK_STATES.has(taskState(task))) {
    for (;;) {
      if (options.signal?.aborted === true) throw new Error('task cancelled')
      if (Date.now() > deadline) throw new Error(`task ${taskId} did not settle within ${String(Math.round(timeoutMs / 1000))}s`)
      await new Promise(resolve => setTimeout(resolve, pollMs))
      const polled = await rpcCall(agent, 'tasks/get', { id: taskId }, call)
      if (!isTask(polled)) throw new Error('tasks/get returned no task')
      task = polled as typeof task
      if (TERMINAL_TASK_STATES.has(taskState(task)) || BLOCKED_TASK_STATES.has(taskState(task))) break
    }
  }
  const state = taskState(task)
  return {
    text: taskText(task),
    state,
    ...taskId === undefined ? {} : { taskId },
  }
}
