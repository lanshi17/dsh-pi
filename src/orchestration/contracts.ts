import { isPlainJsonRecord, ToolArgsError, validateJsonSchemaValue, valueSchemaSpecToJsonSchema, type InferValue, type ParameterSchemaSpec, type ValueSchemaSpec } from '@deepseek-ai/dsh-tools'

const text = { type: 'string', required: true } as const
const strings = { type: 'array', items: { type: 'string' }, required: true } as const
const flag = { type: 'boolean', required: true } as const
const object = <const T extends ParameterSchemaSpec>(properties: T) => ({ type: 'object', properties, additionalProperties: false } as const)
const kind = <const K extends string>(value: K) => ({ ...text, const: value })

const intent = object({
  category: { ...text, enum: ['question', 'coding', 'debugging', 'research', 'file_operation', 'planning', 'workflow', 'unknown'] },
  goal: text, entities: strings, constraints: strings, requiredCapabilities: strings,
  confidence: { type: 'number', required: true }, toolsNeeded: flag, delegationUseful: flag,
})
const task = object({
  id: text, objective: text, agent: { ...text, description: 'Visible native delegation tool name' },
  preset: { type: 'string' }, provider: { type: 'string' }, model: { type: 'string' },
  alternatives: { type: 'array', items: object({ provider: text, model: text }), description: 'Equally suitable discovered routes in quality order; requires an explicit primary route' },
  requiredCapabilities: { ...strings, description: 'Subset of allowedTools. No bash or shell commands.' },
  context: strings, artifacts: strings, scope: text, deliverables: strings, acceptance: strings,
  dependencies: { ...strings, description: 'Prerequisite task ids, [] for independent work' },
  allowedTools: { ...strings, description: 'Available worker tools only. No bash. edit/write require exact files.' },
  restrictions: { required: true, oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
  files: { ...strings, description: 'Exclusive write ownership, exact relative paths. Empty means read only.' },
  priority: { ...text, enum: ['P0', 'P1', 'P2', 'P3'] },
  replaces: { type: 'string', description: 'Failed task id for one justified retry' },
  retryReason: { type: 'string' },
})
const plan = object({ tasks: { type: 'array', items: task, required: true } })
const decision = { oneOf: [
  object({ kind: kind('respond') }),
  object({ kind: kind('tool'), tool: text, arguments: { type: 'json', required: true } }),
  object({ kind: kind('delegate'), plan: { ...plan, required: true } }),
  object({ kind: kind('clarify'), question: text }),
  object({ kind: kind('approval'), reason: text }),
] } as const
export const proposal = object({ intent: { ...intent, required: true }, decision: { ...decision, required: true } })
export const assessment = object({
  id: text, complete: flag, correct: flag, evidenceQuality: { ...text, enum: ['missing', 'weak', 'strong'] },
  acceptance: strings, conflicts: strings, missing: strings, blockers: strings,
  evidence: { ...strings, description: 'Successful Main Agent tool call IDs after settlement' },
  diffEvidence: { type: 'string', description: 'For edits: successful Main Agent diff inspection call ID' },
  testEvidence: { type: 'string', description: 'For edits: distinct successful Main Agent test call ID' },
  conclusion: text, status: { ...text, enum: ['verified', 'blocked', 'failed'] },
})
export type Intent = InferValue<typeof intent>
export type Decision = InferValue<typeof decision>
export type DelegationPlan = InferValue<typeof plan>
export type Assignment = InferValue<typeof task>
export type ResultAssessment = InferValue<typeof assessment>
export type Proposal = InferValue<typeof proposal>

function parser<S extends ValueSchemaSpec>(spec: S) {
  const schema = valueSchemaSpecToJsonSchema(spec)
  return (value: unknown): InferValue<S> => {
    const errors = validateJsonSchemaValue(schema, value)
    if (errors.length) throw new TypeError(errors.slice(0, 3).join('; '))
    return value as InferValue<S>
  }
}
export const parseAssessment = parser(assessment)
export const parseDecision: (value: unknown) => Decision = parser(decision)
const parseIntent = parser(intent)
export const proposalSchema = valueSchemaSpecToJsonSchema(proposal)
export function parseProposal(value: unknown): Proposal {
  const errors = validateJsonSchemaValue(proposalSchema, value, '')
  if (errors.length) {
    // DSH reports only the number of matching oneOf branches. Diagnose the chosen branch on failure.
    const choice = isPlainJsonRecord(value) ? value.decision : undefined
    if (isPlainJsonRecord(choice)) {
      const branch = proposalSchema.properties?.decision?.oneOf?.find(item => item.properties?.kind?.const === choice.kind)
      if (branch) {
        const details = validateJsonSchemaValue(branch, choice, 'decision')
        if (details.length) throw new ToolArgsError(details.slice(0, 12))
      }
    }
    throw new ToolArgsError(errors)
  }
  const result = value as Proposal
  const { intent, decision } = result
  if (!intent.goal.trim() || intent.confidence < 0 || intent.confidence > 1) throw new Error('Invalid goal or confidence')
  if (decision.kind === 'clarify' && !decision.question.trim() || decision.kind === 'approval' && !decision.reason.trim()) throw new Error('Explain the request')
  if (decision.kind === 'tool' || decision.kind === 'delegate') {
    if (intent.category === 'unknown' || intent.confidence < 0.7 || !intent.toolsNeeded) throw new Error('Clarify the objective before acting')
    if (decision.kind === 'delegate' && !intent.delegationUseful) throw new Error('Prefer direct execution')
  }
  return result
}

/** Provisional classification for the first step. The Main Agent refines it via the same DSH schema. */
export function recognize(input: string): Intent {
  const goal = input.trim()
  const command = /^\/[\w-]+(?=\s|$)/u.exec(goal)?.[0]
  const entities = goal.match(/(?:#[0-9]+|`[^`]+`|https?:\/\/\S+|[\w/-]+\.[a-zA-Z0-9]+)/gu) ?? []
  const constraints = goal.match(/(?:\b(?:without|must|only|never|do not|avoid)\b|不要|必须|仅限)[^.;\n。]*/giu) ?? []
  const categories: Intent['category'][] = []
  if (/\b(?:debug|fix|error|failing|diagnose)\b|修复|报错/iu.test(goal)) categories.push('debugging')
  if (/\b(?:implement|code|refactor|build|tests?|function)\b|实现|开发|重构/iu.test(goal)) categories.push('coding')
  if (/\b(?:research|investigate|compare|sources|search)\b|研究|搜索|比较/iu.test(goal)) categories.push('research')
  if (/\b(?:rename|copy|delete|move|read|write)\b|删除|移动|读取/iu.test(goal)) categories.push('file_operation')
  if (/\b(?:plan|design|roadmap)\b|规划|设计/iu.test(goal)) categories.push('planning')
  const category = command || categories.length > 1 || /\b(?:workflow|parallel|delegate)\b|并行/iu.test(goal) ? 'workflow'
    : categories[0] ?? (/[?？]$/u.test(goal) || /^(?:hello|hi|explain|what|why|how|你好)\b/iu.test(goal) ? 'question' : 'unknown')
  return parseIntent({ category, goal, entities, constraints, requiredCapabilities: command ? [command] : categories,
    confidence: command ? 1 : category === 'unknown' ? 0 : 0.8, toolsNeeded: !['question', 'unknown', 'planning'].includes(category),
    delegationUseful: command ? command === '/supervisor' : category === 'workflow' })
}
