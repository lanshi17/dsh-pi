import { isDeepStrictEqual } from 'node:util'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { TOOL_OUTCOME_UNKNOWN, type SessionEvent, type SessionId } from '@deepseek-ai/dsh-session'
import type { SessionLogSnapshot } from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-subagent'
import { renderPrompt } from '../prompts.js'
import { recordedCall } from './recorded-call.js'
import { timeline as activeTimeline } from './timeline.js'

type Child = { status: 'running' | 'completed' | 'interrupted' | 'failed' | 'unknown', result?: string }
export interface Recovery {
  notice: string
  children: Map<string, Child>
  deny: (tool: string, args: unknown) => string | undefined
}

type Call = SessionEvent<'tool/call'>['data']
type Result = SessionEvent<'tool/result'>['data']
type Fields = Record<string, unknown>
function fields(value: unknown): Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
}
function decode(raw: string): unknown {
  try { return JSON.parse(raw) } catch { return undefined }
}
function text(message: Result['message'] | SessionEvent<'assistant/message'>['data']['message']) {
  return message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

// Only a persisted tool/call denotes dispatch. DSH closes undispatched requests
// separately with TOOL_NOT_STARTED; they are safe to reconsider.
function calls(events: readonly SessionEvent[], start: number, unknown: Call[], success?: (call: Call, result: Result) => void) {
  const pending = new Map<string, Call>()
  for (let i = start; i < events.length; i++) {
    const event = events[i]
    if (!event) continue
    if (event.type === 'tool/call') pending.set(event.data.callId, recordedCall(event.data))
    if (event.type !== 'tool/result') continue
    const { message, error } = event.data
    const call = pending.get(message.toolCallId)
    if (!call) continue
    pending.delete(message.toolCallId)
    if (error?.code === TOOL_OUTCOME_UNKNOWN) unknown.push(call)
    else if (!message.isError) success?.(call, event.data)
  }
  for (const call of pending.values()) unknown.push(call)
}

function childOutcome(log: SessionLogSnapshot, running: boolean): Child {
  const { events, inheritedEventCount } = log
  for (let i = events.length - 1; i >= inheritedEventCount; i--) {
    const end = events[i]
    if (!end) continue
    if (end.type === 'turn/start') return { status: running ? 'running' : 'interrupted' }
    if (end.type !== 'turn/end') continue
    const reason = end.data.reason.kind
    if (reason === 'forked') break
    if (reason === 'aborted' || reason === 'interrupted') return { status: 'interrupted' }
    if (reason !== 'completed') return { status: 'failed' }
    for (let j = i - 1; j >= inheritedEventCount; j--) {
      const event = events[j]
      if (!event || event.type === 'turn/start' || event.type === 'turn/end') break
      if (event.type !== 'assistant/message') continue
      if (event.data.turn !== end.data.turn || event.data.interrupted) break
      const result = text(event.data.message)
      if (result.trim()) return { status: 'completed', result }
      break
    }
    return { status: 'completed' }
  }
  return { status: running ? 'running' : 'unknown' }
}

// timeline_tasks acknowledges the tree and aggregate progress, not individual
// updates. timeline_read returns a full tree, a filtered list or one task.
function observeTimeline(timeline: Map<string, Fields>, call: Call, result: Result) {
  const response = fields(decode(text(result.message)))
  const tree = fields(response.tree)
  const id = tree.id ?? response.tree ?? response.activeTree
  const tasks = call.name === 'timeline_tasks' ? fields(decode(call.arguments)).tasks
    : response.tasks ?? tree.tasks ?? (response.task ? [response.task] : [])
  if (!Array.isArray(tasks)) return
  for (const item of tasks) {
    const { id: task, status, done } = fields(item)
    if (typeof task !== 'string') continue
    const key = JSON.stringify([id, task])
    if (status !== undefined || done !== undefined || !timeline.has(key)) timeline.set(key, { tree: id, task, status, done })
  }
}

const readOnly: Record<string, true> = {
  read: true, read_image: true, grep: true, glob: true, web_search: true, web_fetch: true, skill: true,
  timeline_read: true, list_agents: true, dsh_decide: true, dsh_assess: true,
}

/** One read-only snapshot. Neither resumes children nor republishes their messages. */
export async function inspectRecovery(agent: Agent, signal?: AbortSignal): Promise<Recovery> {
  signal?.throwIfAborted()
  const { session, ctx } = agent
  const events = await session.readEvents(session.inheritedEventCount)
  signal?.throwIfAborted()
  const unknown: Call[] = []
  const tasks = new Map<string, Fields>()
  const assessments = new Map<string, Fields>()
  const timeline = new Map<string, Fields>()
  calls(events, 0, unknown, (call, result) => {
    if (call.name === 'dsh_decide') {
      const decision = fields(fields(decode(call.arguments)).decision)
      const plan = fields(decision.plan)
      if (decision.kind !== 'delegate' || !Array.isArray(plan.tasks)) return
      for (const item of plan.tasks) {
        const { id, objective, dependencies, replaces } = fields(item)
        if (typeof id === 'string') tasks.set(id, { objective, dependencies, replaces })
      }
    } else if (call.name === 'dsh_assess') {
      const { id, status, conclusion } = fields(decode(call.arguments))
      if (typeof id === 'string') assessments.set(id, { status, conclusion })
    } else if (call.name === 'timeline_read' || call.name === 'timeline_tasks') observeTimeline(timeline, call, result)
  })

  // Native nested Timeline writes are durable plugin records, not additional model calls.
  if (ctx.get('tools')?.get('timeline_tasks', agent)) {
    try {
      const tree = activeTimeline(agent)
      if (tree) for (const task of tree.tasks) {
        timeline.set(JSON.stringify([tree.id, task.id]), { tree: tree.id, task: task.id, status: task.status, priority: task.priority, note: task.note })
      }
    } catch (error) {
      timeline.set('unavailable', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  const catalog = new Map<SessionId, string>()
  const delivered = new Map<SessionId, number>()
  const queued = new Set<SessionId>()
  let main: string | undefined
  for (const event of events) {
    if (event.type === 'turn/start') main = 'interrupted'
    if (event.type === 'turn/end') main = event.data.reason.kind
    if (event.type === 'subagent/catalog' && event.data.version === 3) catalog.set(event.data.childId, event.data.name)
    if (event.type === 'user/message' && event.data.source.kind === 'subagent-settled') {
      delivered.set(event.data.source.senderSessionId, event.time)
    }
  }
  for (const messages of [agent.inbox.nextStep, agent.inbox.nextTurn]) {
    for (const { source } of messages) if (source.kind === 'subagent-settled') queued.add(source.senderSessionId)
  }

  const children = new Map<string, Child>()
  const running = new Set<SessionId>()
  const query = ctx.get('sessionQuery')
  const runtime = ctx.get('subagents')
  if (runtime && catalog.size) {
    try {
      for (const row of await runtime.listDescendants(session.id, signal)) {
        if (row.parentId === session.id && row.kind === 'child' && row.activity === 'running') running.add(row.id)
      }
    } catch { signal?.throwIfAborted() } // A damaged descendant must not hide readable siblings.
  }
  signal?.throwIfAborted()
  for (const [id, name] of catalog) {
    let child: Child = { status: running.has(id) ? 'running' : 'unknown' }
    let endTime = 0
    if (query) {
      let log: SessionLogSnapshot | undefined
      try { log = await query.readSession(id) } catch { signal?.throwIfAborted() }
      signal?.throwIfAborted()
      if (log) {
        calls(log.events, log.inheritedEventCount, unknown)
        child = running.has(id) ? { status: 'running' } : childOutcome(log, false)
        endTime = log.events.findLast(event => event.type === 'turn/end')?.time ?? 0
      }
    }
    children.set(id, child)
    const assessment = assessments.get(name)
    const delivery = queued.has(id) ? 'queued' : (delivered.get(id) ?? -1) >= endTime ? 'delivered' : 'undelivered'
    tasks.set(name, { ...tasks.get(name), child: id, execution: child.status, delivery,
      output: delivery === 'undelivered' && !assessment ? child.result : undefined })
  }
  const plan = Array.from(tasks, ([id, task]) => ({ id, ...task, assessment: assessments.get(id),
    execution: task.execution ?? 'not started' }))
  const unresolved = unknown.map(call => ({ tool: call.name, callId: call.callId }))
  const snapshot = { main, plan, timeline: Array.from(timeline.values()), unresolved }
  const notice = plan.length || unresolved.length || timeline.size || (main && main !== 'completed' && main !== 'forked')
    ? renderPrompt('recovery', { snapshot: JSON.stringify(snapshot).replaceAll('$', '$$$$') }) : ''
  const uncertain = unknown.filter(call => !Object.hasOwn(readOnly, call.name)).map(call => ({ tool: call.name, args: decode(call.arguments) }))
  return { notice, children, deny(tool, args) {
    for (const call of uncertain) {
      if (call.tool !== tool) continue
      const key = fields(call.args).idempotencyKey ?? fields(call.args).idempotency_key
      if (call.args === undefined || isDeepStrictEqual(call.args, args) ||
          (typeof key === 'string' && key === (fields(args).idempotencyKey ?? fields(args).idempotency_key))) {
        return `Unknown prior outcome for ${tool}; inspect artifacts and external state before attempting another operation.`
      }
    }
  } }
}
