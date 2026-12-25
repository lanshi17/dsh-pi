import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId, type ToolCallBlock } from '@deepseek-ai/dsh-llm'
import { isPlainJsonRecord, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Session } from '@deepseek-ai/dsh-session'
import { getService } from '../shared/contracts/services.js'
import type { Work } from './policy.js'

interface TimelineProjection {
  getProjections(session: Session, keys: string[]): { values: { timeline?: { activeTreeId: string | null, trees: Tree[] } }, error?: unknown }
}
interface Tree {
  id: string
  tasks: { id: string, status: string, priority: string | null, parent: string | null, note: string }[]
}

/** Timeline is optional. Read the registered wire view, including user-edited priorities. */
export function timeline(agent: Agent): Tree | undefined {
  if (!agent.ctx.get('tools')?.get('timeline_tasks', agent)) return
  const snapshot = getService<TimelineProjection>(agent.ctx, 'sessionProjections')?.getProjections(agent.session, ['timeline'])
  const view = snapshot?.values.timeline
  if (!view || snapshot?.error) throw new Error('Timeline projection unavailable')
  const tree = view.trees.find(entry => entry.id === view.activeTreeId)
  if (!tree) throw new Error('Start or select the Timeline tree before delegating')
  return tree
}

export function completionDenial(work: ReadonlyMap<string, Work>, args: unknown): string | undefined {
  if (!isPlainJsonRecord(args) || !Array.isArray(args.tasks)) return
  for (const patch of args.tasks) {
    if (!isPlainJsonRecord(patch) || typeof patch.id !== 'string') continue
    const assigned = work.get(patch.id)
    if (!assigned || assigned.assessment?.status === 'verified') continue
    if (patch.status === 'done' || Array.isArray(patch.done) && patch.done[0] === patch.done[1]) return `Verify ${patch.id} with dsh_assess before completing it`
  }
}

/** Preserve DSH's selected registry, exact step, policy waterfall, contexts and cancellation. */
export async function nativeBatch(agent: Agent, exec: ToolRunContext, calls: ToolCallBlock[]) {
  const tools = agent.ctx.get('tools')
  if (!tools) throw new Error('Native tool registry unavailable')
  const batch = await tools.execute({ calls, agent, signal: exec.signal, toolStep: exec.toolStep,
    maxParallelToolCalls: agent.ctx.get('agentLoop')?.config.maxParallelToolCalls.get() })
  for (const message of batch.additionalContexts) exec.deferContext(message)
  if (batch.concluded) exec.concludeTurn()
  return batch.results
}

export async function patchTimeline(agent: Agent, exec: ToolRunContext, tree: string, tasks: object[]): Promise<void> {
  const [entry] = await nativeBatch(agent, exec, [{ type: 'tool-call', name: 'timeline_tasks', id: ToolCallId(`${exec.callId}-${crypto.randomUUID()}`), arguments: JSON.stringify({ tree, tasks }) }])
  if (!entry || entry.result.isError) throw new Error(entry?.result.error?.message ?? 'Timeline update failed')
}
