/**
 * Model-callable `dsh_evolve`: inspect targets/signals/candidates, propose
 * pending candidates and run configured evaluations. Approval, rejection,
 * apply and rollback stay operator-only.
 *
 * @module dsh-pi/evolution/tool
 */

import { cwdFromExec } from '../shared/config/data-paths.js'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from '../shared/contracts/contracts.js'
import { registerOptionalTool } from '../tools/tool-helpers.js'
import { messageOf } from '../shared/text/utils.js'
import {
  formatCandidateDetails,
  formatCandidateList,
  formatSignals,
  formatTargets,
} from './command.js'
import type { EvolutionService } from './service.js'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { EvolutionRoute, EvolutionScope } from './types.js'

/** Tool name shown to the model. */
export const EVOLUTION_TOOL_NAME = 'dsh_evolve'

const ACTIONS = ['status', 'targets', 'signals', 'list', 'show', 'propose', 'evaluate'] as const
type EvolutionAction = typeof ACTIONS[number]

/** Read the active route from a command invocation or tool execution context. */
export function routeFromAgent(agent: unknown): EvolutionRoute | undefined {
  if (typeof agent !== 'object' || agent === null) return undefined
  const model = (agent as { readonly model?: unknown }).model
  if (typeof model !== 'object' || model === null) return undefined
  const current = (model as { readonly current?: unknown }).current
  if (typeof current !== 'function') return undefined
  let route: unknown
  try {
    route = (current as () => unknown).call(model)
  } catch {
    return undefined
  }
  if (typeof route !== 'object' || route === null) return undefined
  const record = route as Record<string, unknown>
  if (typeof record.provider !== 'string' || typeof record.model !== 'string') return undefined
  const reasoningEffort = typeof record.reasoningEffort === 'string' ? record.reasoningEffort as ReasoningEffortId : undefined
  return {
    provider: record.provider,
    model: record.model,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
  }
}

/** Context of one tool invocation. */
export interface EvolutionToolContext {
  readonly serviceFor: (cwd: string) => EvolutionService
  /** Record the invocation route for later background cycles. */
  readonly recordRoute?: (route: EvolutionRoute | undefined) => void
  readonly logger: LoggerLike
}

function parseAction(toolName: string, value: unknown): EvolutionAction {
  if (typeof value !== 'string' || !(ACTIONS as readonly string[]).includes(value)) {
    throw new TypeError(`${toolName}: action must be ${ACTIONS.join(', ')}`)
  }
  return value as EvolutionAction
}

/**
 * Build the `dsh_evolve` tool definition.
 * @param context - service factory and route recorder.
 * @returns a registry-ready tool definition.
 */
export function createEvolutionTool(context: EvolutionToolContext): ToolDefinitionLike {
  return {
    name: EVOLUTION_TOOL_NAME,
    description:
      'Inspect and drive the dsh-pi self-evolution service: status, targets (system prompts, prompt commands, skill library skills), '
      + 'signals from SkillRegistry, list/show candidates, propose a pending candidate from the current target (optionally with feedback and scope), '
      + 'and evaluate a candidate with the configured evaluator. Approval, rejection, apply and rollback are operator-only via /dsh evolve; '
      + 'the model cannot approve or publish its own candidates.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...ACTIONS], description: 'status, targets, signals, list, show, propose, or evaluate' },
        id: { type: 'string', description: 'Candidate id for show/evaluate.' },
        target: { type: 'string', description: 'Target id for propose, e.g. prompt:persona, command:project:review, or skill:my-skill.' },
        feedback: { type: 'string', description: 'Optional feedback passed to the optimizer for propose.' },
        scope: { type: 'string', enum: ['project', 'user'], description: 'Override write scope for prompt candidates.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : String(value) }],
    },
    async execute(args, exec) {
      if (typeof args !== 'object' || args === null || Array.isArray(args)) {
        throw new TypeError(`${EVOLUTION_TOOL_NAME}: arguments must be an object`)
      }
      const record = args as Record<string, unknown>
      const action = parseAction(EVOLUTION_TOOL_NAME, record.action)
      const cwd = cwdFromExec(exec) ?? process.cwd()
      const route = routeFromAgent((exec as { readonly agent?: unknown } | undefined)?.agent)
      if (route !== undefined) context.recordRoute?.(route)
      const service = context.serviceFor(cwd)
      const parseOptionalString = (name: string): string | undefined => {
        const value = record[name]
        if (value === undefined) return undefined
        if (typeof value !== 'string') throw new TypeError(`${EVOLUTION_TOOL_NAME}: ${name} must be a string`)
        return value
      }
      const parseScope = (): EvolutionScope | undefined => {
        const value = record.scope
        if (value === undefined) return undefined
        if (value !== 'project' && value !== 'user') throw new TypeError(`${EVOLUTION_TOOL_NAME}: scope must be project or user`)
        return value
      }
      try {
        switch (action) {
          case 'status': {
            const probeStatus = service.client().probe()
            const ledger = service.ledger()
            const probe = await probeStatus
            return [
              'dsh-pi self-evolution',
              `  workspace: ${service.workspacePath()}`,
              `  SkillRegistry: ${probe.ok ? 'available' : 'unavailable'} — ${probe.detail}`,
              `  service path: ${service.client().path === '' ? '(unset)' : service.client().path}`,
              `  command: ${service.client().commandLabel}`,
              `  candidates: ${ledger.candidates.length}`,
              `  auto: ${service.config.evolutionAuto ? `configured every ${String(service.config.evolutionIntervalMs)} ms` : 'off'}`,
            ].join('\n')
          }
          case 'targets':
            return formatTargets(service.targets())
          case 'signals': {
            const targetId = parseOptionalString('target')
            const target = targetId === undefined ? undefined : service.targets().find(item => item.id === targetId)
            if (targetId !== undefined && target === undefined) throw new Error(`unknown evolution target ${JSON.stringify(targetId)}`)
            return formatSignals(await service.collectSignals(target))
          }
          case 'list':
            return formatCandidateList(service.ledger().candidates)
          case 'show': {
            const id = parseOptionalString('id')
            if (id === undefined || id.trim() === '') throw new Error('action=show requires id')
            const candidate = service.ledger().candidates.find(item => item.id === id)
            if (candidate === undefined) throw new Error(`unknown evolution candidate ${JSON.stringify(id)}`)
            return formatCandidateDetails(candidate)
          }
          case 'propose': {
            const targetId = parseOptionalString('target')
            if (targetId === undefined || targetId.trim() === '') throw new Error('action=propose requires target')
            const feedback = parseOptionalString('feedback')
            const scope = parseScope()
            const candidate = await service.propose({
              targetId: targetId.trim(),
              ...(scope === undefined ? {} : { scope }),
              ...(feedback === undefined || feedback.trim() === '' ? {} : { feedback: feedback.trim() }),
              ...(route === undefined ? {} : { route }),
            })
            return `Staged ${candidate.id} [pending] for ${candidate.targetId}.\n\n${formatCandidateDetails(candidate)}`
          }
          case 'evaluate': {
            const id = parseOptionalString('id')
            if (id === undefined || id.trim() === '') throw new Error('action=evaluate requires id')
            const candidate = await service.evaluate(id.trim())
            return `Evaluated ${candidate.id}: ${candidate.evaluation?.approved === true ? 'approved' : 'not approved'}${candidate.evaluation?.reason === undefined ? '' : ` — ${candidate.evaluation.reason}`}`
          }
        }
      } catch (error) {
        context.logger.warn?.(`dsh-pi: dsh_evolve failed: ${messageOf(error)}`)
        throw error
      }
    },
  }
}

/**
 * Register `dsh_evolve` with the host tool registry.
 * @param tools - `ctx.tools` surface.
 * @param context - service factory and route recorder.
 * @returns the registration disposer, or undefined when refused.
 */
export function registerEvolutionTool(
  tools: ToolsLike,
  context: EvolutionToolContext,
): (() => void) | undefined {
  return registerOptionalTool(tools, createEvolutionTool(context), context.logger)
}
