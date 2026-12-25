import { isAbsolute, relative, resolve } from 'node:path'
import { checkedDataPath } from '../shared/config/data-paths.js'
import { type PriceEntry } from '../shared/runtime/cost.js'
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
/** Read-only inspection tools permitted for workers and post-settlement verification. */
export const INSPECTION_TOOLS: readonly string[] = ['read', 'read_image', 'glob', 'grep', 'web_search', 'web_fetch', 'skill']
/** Workspace file mutation tools subject to per-task file ownership checks. */
export const MUTATION_TOOLS: readonly string[] = ['write', 'edit']

export function workerTools(available: ReadonlySet<string>) {
  return {
    inspection: INSPECTION_TOOLS.filter(name => available.has(name)).join(', ') || 'none',
    mutations: MUTATION_TOOLS.filter(name => available.has(name)).join(', ') || 'none',
  }
}
export function ownedPath(cwd: string, path: string): string {
  const key = relative(cwd, resolve(cwd, path))
  if (!key || key === '..' || key.startsWith('../') || key.startsWith('..\\') || isAbsolute(key)) throw new Error(`Outside workspace: ${path}`)
  checkedDataPath(cwd, key, cwd)
  return key
}
export function workerDenial(task: Assignment, cwd: string, tool: string, args: unknown): string | undefined {
  if (tool === 'send_message' && isPlainJsonRecord(args) && args.agent === 'lead') return
  if (!task.allowedTools.includes(tool)) {
    return `Tool ${tool} is outside ${task.id} tool scope (allowed tools: ${task.allowedTools.join(', ') || 'none'}); keep shell and integration with the Main Agent`
  }
  if (INSPECTION_TOOLS.includes(tool)) return
  if (MUTATION_TOOLS.includes(tool) && isPlainJsonRecord(args) && typeof args.file_path === 'string') {
    const key = ownedPath(cwd, args.file_path)
    if (task.files.some(file => ownedPath(cwd, file) === key)) return
  }
  return `File access is outside ${task.id} file scope (assigned files: ${task.files.join(', ') || 'none'})`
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
    for (const tool of allowedTools) {
      if (!limits.tools.has(tool) || !(INSPECTION_TOOLS.includes(tool) || MUTATION_TOOLS.includes(tool) && files.length)) {
        const supported = workerTools(limits.tools)
        throw new Error(`Unavailable or unbounded delegated tool: ${tool} in ${id}. Use only ${supported.inspection} in requiredCapabilities and allowedTools. With exact files also available: ${supported.mutations}. Keep shell commands with the Main Agent.`)
      }
    }
    const missing = task.requiredCapabilities.find(name => !allowedTools.includes(name))
    if (missing !== undefined) throw new Error(`${id}: required capability ${missing} must be in allowedTools. Keep shell commands with the Main Agent.`)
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

function availableEvidence(evidence: ReadonlyMap<string, Evidence>, settled: number): string {
  const candidates: string[] = []
  for (const [id, proof] of evidence) {
    if (!proof.success || proof.seq <= settled || !(INSPECTION_TOOLS.includes(proof.tool) || proof.tool === 'bash')) continue
    const detail = proof.tool === 'read' && isPlainJsonRecord(proof.args) && typeof proof.args.file_path === 'string'
      ? `read ${proof.args.file_path}` : proof.tool
    candidates.push(`${id} (${detail})`)
  }
  return candidates.length ? candidates.slice(-8).join(', ') : 'none yet; run a successful read, grep, glob or bash check after settlement'
}

export function verify(work: Work | undefined, report: ResultAssessment, evidence: ReadonlyMap<string, Evidence>, cwd: string): void {
  if (!work?.outcome || work.settled === undefined) throw new Error('Await native settlement before assessing')
  const settled = work.settled
  if (!report.conclusion.trim()) throw new Error('Explain the assessment')
  if (report.status !== 'verified') return
  const unresolved: string[] = []
  if (work.outcome !== 'completed') unresolved.push(`worker outcome is ${work.outcome}`)
  if (!report.complete) unresolved.push('complete must be true')
  if (!report.correct) unresolved.push('correct must be true')
  if (report.evidenceQuality !== 'strong') unresolved.push(`evidenceQuality is ${report.evidenceQuality}, expected strong`)
  if (report.conflicts.length) unresolved.push(`conflicts: ${report.conflicts.join('; ')}`)
  if (report.blockers.length) unresolved.push(`blockers: ${report.blockers.join('; ')}`)
  if (report.missing.length) unresolved.push(`missing: ${report.missing.join('; ')}`)
  for (const item of work.task.acceptance) {
    if (!report.acceptance.includes(item)) unresolved.push(`missing acceptance criterion ${JSON.stringify(item)}`)
  }
  if (!report.evidence.length) unresolved.push('evidence must list successful Main Agent call IDs or background bash job IDs from after settlement')
  if (unresolved.length) {
    throw new Error(`Unresolved criteria, evidence or blockers: ${unresolved.join('; ')}. Copy every acceptance criterion verbatim; use status "blocked" or "failed" if work remains unresolved.`)
  }
  const allowed = [...INSPECTION_TOOLS, 'bash']
  const checks = report.evidence.map(id => {
    const proof = evidence.get(id)
    if (!proof) {
      throw new Error(`Missing independent evidence: ${id} is not a recorded successful Main Agent inspection or bash call. Cite one of: ${availableEvidence(evidence, settled)}`)
    }
    if (!proof.success) throw new Error(`Missing independent evidence: ${id} (${proof.tool} did not succeed). Cite one of: ${availableEvidence(evidence, settled)}`)
    if (proof.seq <= settled) throw new Error(`Missing independent evidence: ${id} ran before or at settlement; run a fresh check after settlement. Cite one of: ${availableEvidence(evidence, settled)}`)
    if (!allowed.includes(proof.tool)) throw new Error(`Missing independent evidence: ${id} (${proof.tool} is not an inspection or bash check). Cite one of: ${availableEvidence(evidence, settled)}`)
    return proof
  })
  if (work.task.files.length) {
    for (const file of work.task.files) {
      if (!checks.some(({ tool, args }) => tool === 'read' && isPlainJsonRecord(args) && typeof args.file_path === 'string' && ownedPath(cwd, args.file_path) === ownedPath(cwd, file))) throw new Error(`Inspect ${file} first with a successful read after settlement`)
    }
    const { diffEvidence, testEvidence } = report
    const separate = diffEvidence && testEvidence && diffEvidence !== testEvidence
      && [diffEvidence, testEvidence].every(id => {
        const entry = evidence.get(id)
        return report.evidence.includes(id) && entry?.tool === 'bash' && entry.success && entry.seq > settled
      })
    if (!separate) {
      throw new Error(`Cite separate successful diff and test calls for edited work: diffEvidence and testEvidence must be distinct successful bash IDs inside evidence (diff=${diffEvidence ?? 'missing'}, test=${testEvidence ?? 'missing'})`)
    }
  }
}
