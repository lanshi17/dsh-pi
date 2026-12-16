import { isAbsolute, relative, resolve } from 'node:path'
import { checkedDataPath } from '../data-paths.js'
import { type PriceEntry } from '../cost.js'
import { isPlainJsonRecord, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { Assignment, DelegationPlan, ResultAssessment } from './contracts.js'

/** A delegation tool is registered only while its backend exists. Never infer a provider from a name. */
export interface AgentCapability {
  tool: string
  presets: string[]
  modelSelection: boolean
  description: string
}
export function capability(tool: ToolDefinition): AgentCapability | undefined {
  const source = tool.origin ?? tool
  if (source.guidance?.section !== 'tool:subagent') return
  const props = source.parameters.properties
  if (!isPlainJsonRecord(props) || !props.prompt || !props.description || !props.name) return
  const choices = isPlainJsonRecord(props.agent_preset) ? props.agent_preset.enum : undefined
  return { tool: tool.name, description: source.description, modelSelection: !!props.model && !!props.provider,
    presets: Array.isArray(choices) ? choices.filter((id): id is string => typeof id === 'string') : [] }
}

/** Only change a selected route when both token prices are known and no higher. */
export function economicalRoute(task: Assignment, prices: Record<string, PriceEntry>) {
  if (!task.provider || !task.model) return
  let selected = { provider: task.provider, model: task.model }
  for (const route of task.alternatives ?? []) {
    const current = prices[`${selected.provider}/${selected.model}`]
    const other = prices[`${route.provider}/${route.model}`]
    if (current && other && other.input >= 0 && other.output >= 0 && other.input <= current.input && other.output <= current.output
      && (other.input < current.input || other.output < current.output)) selected = route
  }
  return selected
}

export interface Evidence {
  tool: string
  args: unknown
  seq: number
  success: boolean
}
export interface Work {
  task: Assignment
  child?: string
  outcome?: string
  settled?: number
  assessment?: ResultAssessment
  tree?: string
  replacement?: string
  request?: string
}
export interface Limits {
  cwd: string
  depth: number
  maxDepth?: number
  budget: number
  agents: readonly AgentCapability[]
  tools: ReadonlySet<string>
}
const inspection = ['read', 'read_image', 'glob', 'grep', 'web_search', 'web_fetch']
const mutations = ['write', 'edit']
export function ownedPath(cwd: string, path: string): string {
  const key = relative(cwd, resolve(cwd, path))
  if (!key || key === '..' || key.startsWith('../') || key.startsWith('..\\') || isAbsolute(key)) throw new Error(`Outside workspace: ${path}`)
  checkedDataPath(cwd, key, cwd)
  return key
}
export function workerDenial(task: Assignment, cwd: string, tool: string, args: unknown): string | undefined {
  if (tool === 'send_message' && isPlainJsonRecord(args) && args.agent === 'lead') return
  if (!task.allowedTools.includes(tool)) return `Outside ${task.id} tool scope`
  if (inspection.includes(tool)) return
  if (mutations.includes(tool) && isPlainJsonRecord(args) && typeof args.file_path === 'string') {
    const key = ownedPath(cwd, args.file_path)
    if (task.files.some(file => ownedPath(cwd, file) === key)) return
  }
  return `Outside ${task.id} file scope`
}

export function validatePlan(plan: DelegationPlan, existing: ReadonlyMap<string, Work>, limits: Limits): void {
  const { tasks } = plan
  if (!tasks.length || tasks.length > limits.budget) throw new Error('Empty plan or delegation budget exceeded')
  if (limits.maxDepth !== undefined && limits.depth >= limits.maxDepth) throw new Error('Delegation depth exhausted')
  const graph = new Map<string, Assignment>()
  const owners = new Map<string, string[]>()
  for (const { task, outcome } of existing.values()) {
    if (!outcome) for (const path of task.files) owners.set(ownedPath(limits.cwd, path), [task.id])
  }
  for (const task of tasks) {
    const { id, agent, allowedTools, files, replaces } = task
    if (!/^[a-z][a-z0-9-]{0,31}$/u.test(id) || id === 'lead' || graph.has(id) || existing.has(id)) throw new Error(`Invalid or reused task id: ${id}`)
    const restrictions = typeof task.restrictions === 'string' ? [task.restrictions] : task.restrictions
    if (!restrictions.length || !task.acceptance.length || !task.deliverables.length
      || ![task.objective, task.scope, ...restrictions, ...task.acceptance, ...task.deliverables].every(s => s.trim())) throw new Error(`Incomplete assignment: ${id}`)
    const target = limits.agents.find(item => item.tool === agent)
    if (!target || task.preset !== undefined && !target.presets.includes(task.preset)) throw new Error(`Unavailable agent or preset: ${agent}`)
    if ((task.provider !== undefined || task.model !== undefined || task.alternatives?.length) && !(target.modelSelection && task.provider && task.model)) throw new Error('Unavailable model selection')
    if ((task.alternatives?.length ?? 0) > 3) throw new Error('Choose at most three alternative routes')
    if (task.requiredCapabilities.some(name => !allowedTools.includes(name))) throw new Error(`Missing required capability: ${id}`)
    for (const tool of allowedTools) {
      if (!limits.tools.has(tool) || !(inspection.includes(tool) || mutations.includes(tool) && files.length)) throw new Error(`Unavailable or unbounded delegated tool: ${tool}`)
    }
    if (replaces !== undefined) {
      const old = existing.get(replaces)
      if (!old?.outcome || old.outcome === 'unknown' || old.outcome === 'completed' && old.assessment?.status !== 'failed' || old.task.replaces || !task.retryReason?.trim()
        || [...existing.values()].some(w => w.task.replaces === replaces) || tasks.some(t => t !== task && t.replaces === replaces)) throw new Error('Retry needs one failed predecessor and a reason')
    }
    graph.set(id, task)
  }
  const visiting = new Set<string>()
  const ancestors = new Map<string, Set<string>>()
  function dependencies(id: string): Set<string> {
    if (visiting.has(id)) throw new Error('Cyclic dependency')
    const cached = ancestors.get(id)
    if (cached) return cached
    const current = graph.get(id)
    if (!current && !existing.has(id)) throw new Error(`Unknown dependency: ${id}`)
    visiting.add(id)
    const all = new Set(current?.dependencies)
    for (const dep of current?.dependencies ?? []) for (const prior of dependencies(dep)) all.add(prior)
    visiting.delete(id)
    ancestors.set(id, all)
    return all
  }
  for (const task of tasks) {
    const prior = dependencies(task.id)
    for (const file of task.files) {
      const key = ownedPath(limits.cwd, file)
      const others = owners.get(key) ?? []
      if (others.some(other => !prior.has(other) && !dependencies(other).has(task.id))) throw new Error(`Conflicting ownership: ${file}`)
      others.push(task.id)
      owners.set(key, others)
    }
  }
}

export function prerequisite(work: ReadonlyMap<string, Work>, id: string): Work | undefined {
  const entry = work.get(id)
  return entry?.replacement ? work.get(entry.replacement) : entry
}

export function ready(work: ReadonlyMap<string, Work>, available: number): Assignment[] {
  return [...work.values()].filter(w => !w.child && !w.outcome && w.task.dependencies.every(id => prerequisite(work, id)?.assessment?.status === 'verified'))
    .map(w => w.task).sort((a, b) => a.priority.localeCompare(b.priority)).slice(0, Math.max(0, available))
}

export function verify(work: Work | undefined, report: ResultAssessment, evidence: ReadonlyMap<string, Evidence>, cwd: string): void {
  if (!work?.outcome || work.settled === undefined) throw new Error('Await native settlement before assessing')
  if (!report.conclusion.trim()) throw new Error('Explain the assessment')
  if (report.status !== 'verified') return
  if (work.outcome !== 'completed' || !report.complete || !report.correct || report.evidenceQuality !== 'strong'
    || report.conflicts.length || report.blockers.length || report.missing.length || !report.evidence.length
    || work.task.acceptance.some(item => !report.acceptance.includes(item))) throw new Error('Unresolved criteria, evidence or blockers')
  const checks = report.evidence.map(id => {
    const proof = evidence.get(id)
    if (!proof?.success || proof.seq <= work.settled! || !(inspection.includes(proof.tool) || proof.tool === 'bash')) throw new Error(`Missing independent evidence: ${id}`)
    return proof
  })
  if (work.task.files.length) {
    for (const file of work.task.files) {
      if (!checks.some(({ tool, args }) => tool === 'read' && isPlainJsonRecord(args) && typeof args.file_path === 'string' && ownedPath(cwd, args.file_path) === ownedPath(cwd, file))) throw new Error(`Inspect ${file} first`)
    }
    const { diffEvidence, testEvidence } = report
    if (!diffEvidence || !testEvidence || diffEvidence === testEvidence || ![diffEvidence, testEvidence].every(id => report.evidence.includes(id) && evidence.get(id)?.tool === 'bash')) {
      throw new Error('Cite separate successful diff and test calls')
    }
  }
}
