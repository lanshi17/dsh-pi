import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { homeDirectory } from '../shared/text/utils.js'
import { readPricing } from '../shared/runtime/cost.js'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-loop'
import { MessageId, ToolCallId, type ToolCallBlock, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { delegationDepthOf } from '@deepseek-ai/dsh-subagent'
import { defineTool, isPlainJsonRecord, type ToolRunContext, type ToolsService } from '@deepseek-ai/dsh-tools'
import type { ResolvedConfig } from '../shared/config/config.js'
import { renderPrompt } from '../shared/text/prompts.js'
import { getService, whenService } from '../shared/contracts/services.js'
import { assessment, parseAssessment, parseProposal, proposalSchema, type Assignment } from './contracts.js'
import { capability, economicalRoute, ownedPath, prerequisite, ready, validatePlan, verify, workerDenial, workerTools } from './policy.js'
import { inspectRecovery } from './recovery.js'
import { SwarmRuntime } from './swarm/runtime.js'
import { completionDenial, nativeBatch, patchTimeline, timeline } from './timeline.js'
import { DecisionView } from './view.js'

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    'dsh-pi-orchestration': { kind: 'dsh-pi-orchestration', form: 'notice', summary: string }
  }
}
function notice(text: string): UserMessage {
  return { id: MessageId(randomUUID()), role: 'user', content: [{ type: 'text', text }],
    source: { kind: 'dsh-pi-orchestration', form: 'notice', summary: 'Delegation and verification' } }
}
function workspace(agent: Agent): string {
  const directory = getService<{ get(session: Session): string }>(agent.ctx, 'workingDirectory')
  return directory?.get(agent.session) ?? agent.session.header.cwd ?? process.cwd()
}
function main(exec: ToolRunContext): Agent {
  if (!exec.agent || exec.agent.session.header.origin === 'subagent') throw new Error('Main Agent only')
  return exec.agent
}
const output = {
  schema: { type: 'string' as const },
  render: (_: unknown, text: unknown) => [{ type: 'text' as const, text: String(text) }],
}
function brief(task: Assignment, state: DecisionView, tree?: string) {
  const upstream = task.dependencies.map(id => ({ id, conclusion: prerequisite(state.work, id)?.assessment?.conclusion }))
  return {
    name: task.id, description: task.objective.slice(0, 120),
    prompt: renderPrompt('assignment', { assignment: JSON.stringify({ ...task, tree }).replaceAll('$', '$$$$'), upstream: JSON.stringify(upstream).replaceAll('$', '$$$$') }),
    ...task.preset ? { agent_preset: task.preset } : {},
    ...task.provider ? { provider: task.provider, model: task.model } : {},
  }
}
async function checkSelection(agent: Agent, task: Assignment) {
  if (task.preset) {
    const presets = getService<{ resolve(id: string): Promise<{ broken?: unknown }> }>(agent.ctx, 'agentPresets')
    if (!presets || (await presets.resolve(task.preset)).broken) throw new Error(`Unavailable preset ${task.preset}`)
  }
  if (task.provider && task.model) {
    const selection = getService<{ allowedRoutes(): { provider: string, model: string }[] | undefined }>(agent.ctx, 'subagentModelSelection')
    const routes = selection?.allowedRoutes()
    for (const route of [{ provider: task.provider, model: task.model }, ...task.alternatives ?? []]) {
      if (routes && !routes.some(item => item.provider === route.provider && item.model === route.model)) throw new Error('Route not allowed')
      if (!await agent.ctx.get('llm')?.isModelInCatalog(route.provider, route.model)) throw new Error('Unknown model route')
    }
  }
}

export function registerOrchestration(ctx: Context, config: ResolvedConfig): void {
  whenService<ToolsService>(ctx, 'tools', tools => {
    if (typeof tools.guard !== 'function' || typeof tools.execute !== 'function') return
    const views = new WeakMap<Session, DecisionView>()
    const swarms = new WeakMap<Session, SwarmRuntime>()
    function view(session: Session) {
      let state = views.get(session)
      if (!state) views.set(session, state = new DecisionView())
      return state
    }
    function swarmFor(session: Session): SwarmRuntime | undefined {
      if (!config.swarm.enabled) return undefined
      let runtime = swarms.get(session)
      if (!runtime) {
        runtime = new SwarmRuntime(config.swarm)
        swarms.set(session, runtime)
      }
      return runtime
    }
    whenService<Context['systemPrompt']>(ctx, 'systemPrompt', prompt => {
      prompt.section({ name: 'dsh-pi:orchestration', order: 63, interpolate: false,
        text: ({ session, scope, toolStep }) => {
          if (session?.header.origin === 'subagent') return ''
          const definitions = toolStep && toolStep.agent === scope ? toolStep.declarations : tools.getAll(scope)
          const names = new Set(definitions.map(tool => tool.name))
          if (!names.has('dsh_decide')) return ''
          const agents = names.has('dsh_dispatch') && names.has('dsh_assess')
            ? definitions.filter(tool => capability(tool)).map(tool => tool.name).join(', ') : ''
          return renderPrompt('orchestration', { agents: agents || 'none', ...workerTools(names) })
        } })
      // Keep native definitions in the captured step for dsh_dispatch, but withdraw conflicting direct-call instructions.
      ctx.on('system-prompt/assemble', async (_, _context, next) => {
        const assembly = await next()
        if (assembly.sections.some(section => section.name === 'dsh-pi:orchestration' && section.text)) {
          const native = assembly.sections.find(section => section.name === 'tool:subagent')
          if (native && !native.retire) native.text = ''
        }
        return assembly
      })
    })
    ctx.on('agent/created', async ({ agent, source, signal }) => {
      if (source !== 'resume' || agent.session.header.origin === 'subagent') return
      const { session } = agent
      const state = view(session)
      for (const event of await session.readEvents(session.inheritedEventCount)) state.apply(event)
      state.recover(await inspectRecovery(agent, signal), session.seq - 1)
    })
    ctx.on('session/event', (session, event) => {
      if (session.header.origin === 'subagent') return
      const state = view(session)
      state.apply(event)
      if (event.type === 'user/message' && event.data.source.kind === 'subagent-settled') {
        const work = state.children.get(event.data.source.senderSessionId)
        if (work) swarms.get(session)?.releaseTask(work.task.id)
      }
    })
    ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
      const decision = await next()
      if (decision.kind === 'reject' || agent.session.header.origin === 'subagent') return decision
      const state = view(agent.session)
      const notes: string[] = []
      if (state.notice) notes.push(state.notice)
      state.notice = undefined
      for (const { source } of messages) {
        if (source.kind !== 'subagent-settled' && source.kind !== 'agent-message') continue
        const entry = state.children.get(source.senderSessionId)
        if (entry) notes.push(renderPrompt('progress', { id: entry.task.id, status: source.kind === 'agent-message' ? 'progress' : source.stopReason ?? 'unknown' }))
      }
      return notes.length ? { ...decision, messages: [...decision.messages, notice(notes.join('\n'))] } : decision
    })
    ctx.on('agent/turn-stopping', ({ agent, turn }) => {
      const state = views.get(agent.session)
      if (!state || state.lastReminder === turn) return
      const outstanding = [...state.work.values()].filter(w => w.outcome === 'completed' && !w.assessment && w.request === state.request)
      if (outstanding.length) {
        state.lastReminder = turn
        agent.steer(notice(renderPrompt('progress', { id: outstanding.map(w => w.task.id).join(', '), status: 'unassessed' })))
      }
    })
    // Native shell success is an execution-local value. A background receipt or nonzero exit cannot prove a check.
    ctx.on('tools/result', (exec, result) => {
      if (exec.name === 'ask_user_question' && exec.agent && !result.isError) {
        const state = views.get(exec.agent.session)
        if (state?.decision?.kind === 'clarify') state.decision = undefined
      }
      if (exec.name === 'bash' && exec.agent && !result.isError && isPlainJsonRecord(result.value) && result.value.exitCode === 0) {
        const state = views.get(exec.agent.session)
        if (state?.work.size && state.pending.has(exec.callId)) state.shellSuccess.add(exec.callId)
      }
      return undefined
    })
    const dispatches = new Map<string, Agent>()
    tools.guard(exec => {
      const { agent, name, arguments: args } = exec
      if (!agent) return
      const { session } = agent
      const parent = session.header.parentSession
      if (session.header.origin === 'subagent' && (name === 'dsh_decide' || name === 'dsh_dispatch' || name === 'dsh_assess')) return 'Main Agent only'
      if (session.header.origin === 'subagent' && parent) {
        const owner = ctx.get('agents')?.get(parent)
        const work = owner && views.get(owner.session)?.children.get(agent.id)
        if (work && owner) {
          if (exec.host) return 'Delegated workspace access must stay local'
          if (work.task.requiredCapabilities.some(tool => !tools.get(tool, agent))) return 'Required worker capability unavailable'
          return workerDenial(work.task, workspace(agent), name, args) ?? views.get(owner.session)?.recovery?.deny(name, args)
        }
        return
      }
      const state = views.get(session)
      const denied = state?.recovery?.deny(name, args)
      if (denied) return denied
      if ((state?.decision?.kind === 'clarify' || state?.decision?.kind === 'approval') && name !== 'ask_user_question') return 'Await a new user instruction before proceeding'
      if (exec.definition && capability(exec.definition) && dispatches.get(exec.callId) !== agent) return `Use dsh_decide then dsh_dispatch for bounded delegation. Set decision.kind="delegate" and decision.plan.tasks[].agent="${name}". Do not retry ${name} directly.`
      if (!state?.work.size) return
      if (name === 'timeline_tasks') return completionDenial(state.work, args)
      if (name === 'send_message' && isPlainJsonRecord(args) && typeof args.agent === 'string' && state.work.get(args.agent)?.outcome) return `Cannot message settled ${args.agent}; replan it with dsh_decide as a fresh task id and dispatch it`
      for (const { task, child, outcome } of state.work.values()) {
        if (!child || outcome || !task.files.length) continue
        if (name === 'apply_patch' || name === 'bash') return `Wait for ${task.id} before unscoped workspace changes`
        if (['edit', 'write'].includes(name) && isPlainJsonRecord(args) && typeof args.file_path === 'string') {
          const key = ownedPath(workspace(agent), args.file_path)
          if (task.files.some(file => ownedPath(workspace(agent), file) === key)) return `${task.id} owns ${key}`
        }
      }
    })
    tools.register({
      name: 'dsh_decide', host: 'independent', description: 'Classify a request and validate a strategy. For delegation submit decision.kind="delegate" and decision.plan.tasks, then call dsh_dispatch. Never invoke delegation backends directly. Never grants permission.',
      parameters: { ...proposalSchema },
      output: { ...output, presentationMeta: (_, text) => JSON.parse(String(text)) },
      async execute(args, exec) {
        const agent = main(exec)
        const state = view(agent.session)
        const { decision } = parseProposal(args)
        if (decision.kind === 'tool') {
          const tool = tools.get(decision.tool, agent)
          if (!tool || capability(tool)) throw new Error('Unknown tool or delegation requires a plan')
        }
        if (decision.kind !== 'delegate') return JSON.stringify({ kind: decision.kind })
        const runtime = agent.ctx.get('subagents')
        if (!runtime) throw new Error('Subagents unavailable')
        const definitions = tools.getAll(agent)
        const agents = definitions.flatMap(tool => capability(tool) ?? [])
        validatePlan(decision.plan, state.work, { cwd: workspace(agent), agents, tools: new Set(definitions.map(tool => tool.name)),
          depth: delegationDepthOf(agent), maxDepth: runtime.resolveMaxDepth(), budget: config.delegationBudget - state.spent })
        for (const task of decision.plan.tasks) await checkSelection(agent, task)
        const tree = timeline(agent)
        if (tree) {
          const patches = decision.plan.tasks.map(task => {
            const leaf = tree.tasks.find(item => item.id === task.id)
            if (leaf && (['done', 'retired', 'paused'].includes(leaf.status) || tree.tasks.some(item => item.parent === leaf.id))) throw new Error(`Not an available Timeline leaf: ${task.id}`)
            return { id: task.id, ...leaf ? {} : { title: task.objective.slice(0, 120) },
              note: `${task.priority} · ${task.agent}/${task.id} · depends on ${task.dependencies.join(', ') || 'nothing'}`.slice(0, 400),
              details: `${task.scope}\n${task.acceptance.join('\n')}`.slice(0, 4000) }
          })
          await patchTimeline(agent, exec, tree.id, patches)
        }
        return JSON.stringify({ tree: tree?.id, accepted: decision.plan.tasks.map(task => task.id), next: 'dsh_dispatch' })
      },
    })
    tools.register(defineTool({
      name: 'dsh_dispatch', host: 'independent', description: 'Start a ready wave from a validated plan. Returns activation receipts only. Wait for native notices before assessment.',
      parameters: {
        yield: { type: 'boolean', description: 'End this turn after launch when no other useful work remains. DSH wakes you on delivery.' },
        ids: { type: 'array', items: { type: 'string' }, description: 'Optional ready task subset. Required to continue assignments from a previous user request.' },
      },
      output: { ...output, presentationMeta: (_, text) => JSON.parse(text) },
      async execute(args, exec) {
        const agent = main(exec)
        const state = view(agent.session)
        const runtime = agent.ctx.get('subagents')
        if (!runtime) throw new Error('Subagents unavailable')
        const { running, limit } = runtime.capacityOf(agent)
        const tree = timeline(agent)
        const candidates = ready(state.work, state.work.size).filter(task => {
          const work = state.work.get(task.id)!
          if (args.ids ? !args.ids.includes(task.id) : work.request !== state.request) return false
          if (!tree) return true
          const leaf = tree.tasks.find(item => item.id === task.id)
          return work.tree === tree.id && leaf && ['pending', 'active'].includes(leaf.status)
        })
        const priority = (task: Assignment) => tree?.tasks.find(item => item.id === task.id)?.priority ?? task.priority
        const ordered = candidates.sort((a, b) => priority(a).localeCompare(priority(b)))
        if (!ordered.length) throw new Error('No ready tasks or free capacity. Await notices or reconcile dependencies and blockers.')
        const swarm = swarmFor(agent.session)
        let wave: Assignment[]
        let waiting: string | undefined
        if (swarm) {
          swarm.sampleProcessMemory()
          const activeWork = [...state.work.values()].filter(work => work.child !== undefined && work.outcome === undefined).length
          const active = Math.max(activeWork, swarm.gate.snapshot().activeLeases)
          const admission = swarm.admitWave(ordered, {
            activeCount: active,
            nativeRemaining: Math.max(0, limit - running),
            backlog: ordered.length > 0,
          })
          wave = admission.admitted
          waiting = admission.waitingReason
          if (!wave.length) {
            return JSON.stringify({
              receipts: [],
              failed: [],
              waiting: waiting ?? 'No free capacity',
              next: 'Wait for native settlement or resource pressure to clear before dispatching again.',
            })
          }
        } else {
          wave = ordered.slice(0, Math.max(0, limit - running))
          if (!wave.length) throw new Error('No ready tasks or free capacity. Await notices or reconcile dependencies and blockers.')
        }
        const prices = wave.some(task => task.alternatives?.length) ? readPricing(join(homeDirectory(), '.dsh-pi', 'pricing.json')) : {}
        let calls: ToolCallBlock[]
        try {
          calls = wave.map(task => {
            const target = tools.get(task.agent, agent)
            if (!target || !capability(target)) throw new Error(`Unavailable agent: ${task.agent}`)
            return { type: 'tool-call' as const, name: task.agent, id: ToolCallId(randomUUID()), arguments: JSON.stringify(brief({ ...task, ...economicalRoute(task, prices) }, state, tree?.id)) }
          })
          if (tree) await patchTimeline(agent, exec, tree.id, wave.map(task => ({ id: task.id, status: 'active', note: `Dispatching ${task.agent}/${task.id}` })))
        } catch (error) {
          if (swarm) for (const task of wave) swarm.releaseTask(task.id)
          throw error
        }
        for (const call of calls) dispatches.set(call.id, agent)
        const activated = new Set<string>()
        try {
          const results = await nativeBatch(agent, exec, calls)
          const failed: string[] = []
          const receipts = results.map(({ result }, i) => {
            const id = wave[i]!.id
            if (!result.isError) {
              if (swarm) {
                swarm.markActivated(id)
                activated.add(id)
              }
              return result.value
            }
            failed.push(id)
            if (swarm) swarm.releaseTask(id)
            return { id, error: result.error.message }
          })
          // Any task without a native result keeps its reservation only after
          // the host reconciles it; release the unaccounted slots here.
          if (swarm && results.length < wave.length) {
            for (const task of wave.slice(results.length)) swarm.releaseTask(task.id)
          }
          if (failed.length && tree) await patchTimeline(agent, exec, tree.id, failed.map(id => ({ id, status: 'blocked', note: 'Activation failed; inspect the dispatch receipt before replanning.' })))
          if (!failed.length && args.yield) exec.concludeTurn()
          if (failed.length === wave.length) throw new Error(JSON.stringify(receipts))
          return JSON.stringify({ receipts, failed, ...(waiting !== undefined ? { waiting } : {}) })
        } catch (error) {
          if (swarm) {
            for (const task of wave) {
              if (!activated.has(task.id)) swarm.releaseTask(task.id)
            }
          }
          throw error
        } finally {
          for (const call of calls) dispatches.delete(call.id)
        }
      },
    }))
    tools.register(defineTool({
      name: 'dsh_assess', host: 'independent', description: 'Assess settled work. Cite successful Main Agent call IDs or background bash job IDs from after settlement; copy every acceptance criterion verbatim. Verified needs complete/correct/strong with clear conflicts, blockers and missing; edited work also needs a read per file plus distinct successful bash diff and test IDs. Then update Timeline.',
      parameters: assessment.properties, output,
      async execute(args, exec) {
        const agent = main(exec)
        const state = view(agent.session)
        const report = parseAssessment(args)
        const work = state.work.get(report.id)
        verify(work, report, state.evidence, workspace(agent))
        if (work?.tree && tools.get('timeline_tasks', agent)) {
          const blocked = report.status !== 'verified'
          await patchTimeline(agent, exec, work.tree, [{ id: report.id, ...blocked ? { status: 'blocked' } : {},
            note: `${report.status}: ${report.conclusion}`.slice(0, 400),
            details: [...report.blockers, ...report.conflicts, ...report.missing, ...report.evidence].join('\n').slice(0, 4000) }])
        }
        return JSON.stringify({ id: report.id, status: report.status, conclusion: report.conclusion })
      },
    }))
  })
}
