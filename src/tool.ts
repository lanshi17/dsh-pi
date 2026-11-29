/**
 * Model-callable `pi_rule`: the agent can persist a durable preference or
 * inspect the current rule set without waiting for a human slash command.
 *
 * The definition is a plain DSH tool object (name/description/parameters/
 * output/execute). It deliberately does not import `@deepseek-ai/dsh-tools`:
 * the plugin ships one tool and should not pull a second copy of the host's
 * tool runtime into its own dependency graph.
 *
 * @module dsh-pi/tool
 */

import type { ResolvedConfig } from './config.js'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from './contracts.js'
import { addRule, clearRules, editRule, formatRuleList, loadRules, removeRule, type RuleScope } from './rules.js'

/** Tool name shown to the model. */
export const RULE_TOOL_NAME = 'pi_rule'

const ACTIONS = ['add', 'list', 'remove', 'edit', 'clear'] as const
const SCOPES = ['project', 'user', 'all'] as const

type RuleToolAction = (typeof ACTIONS)[number]
type RuleToolScope = (typeof SCOPES)[number]

/**
 * Build the `pi_rule` definition.
 * @param config - resolved plugin config.
 * @param cwd - session directory provider; defaults to the process directory.
 * @returns a registry-ready tool definition.
 */
export function createRuleTool(config: ResolvedConfig, cwd: () => string = () => process.cwd()): ToolDefinitionLike {
  return {
    name: RULE_TOOL_NAME,
    description:
      'Manage dsh-pi durable rules. action=add appends a rule to the project or user rule file; '
      + 'action=list returns the current rules; action=remove deletes one rule by index; '
      + 'action=edit replaces one rule by index; action=clear removes every rule from one scope or all scopes. '
      + 'A rule text starting with [when: term|term] is conditional: it is injected only when the user prompt contains one of the terms.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [...ACTIONS],
          description: 'add, list, remove, edit, or clear',
        },
        text: {
          type: 'string',
          description: 'Rule text for action=add or action=edit. One line; max 500 characters.',
        },
        scope: {
          type: 'string',
          enum: [...SCOPES],
          description: 'add/remove/edit: project (default) or user. clear: project (default), user, or all.',
        },
        index: {
          type: 'integer',
          minimum: 1,
          description: '1-based rule index for action=remove or action=edit, as listed by action=list.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : String(value) }],
    },
    async execute(args, exec) {
      const input = recordOf(args)
      if (input === undefined) throw new TypeError('pi_rule: arguments must be an object')
      const action = actionOf(input.action)
      const scope = scopeOf(input.scope)
      const directory = cwdFromExec(exec) ?? cwd()
      switch (action) {
        case 'add': {
          if (scope === 'all') throw new TypeError('pi_rule: scope=all is only valid for clear')
          const text = textOf(input.text)
          if (text === undefined) throw new TypeError('pi_rule: action=add requires text')
          const target: RuleScope = scope === 'user' ? 'user' : 'project'
          const result = addRule(target, text, config, directory)
          return result.added
            ? `Added ${target} rule #${String(result.index)}: ${result.rule.text}`
            : `Already present as ${target} rule #${String(result.index)}: ${result.rule.text}`
        }
        case 'list':
          return formatRuleList(loadRules(config, directory))
        case 'remove': {
          if (scope === 'all') throw new TypeError('pi_rule: scope=all is only valid for clear')
          const index = indexOf(input.index)
          const target: RuleScope = scope === 'user' ? 'user' : 'project'
          const result = removeRule(target, index, config, directory)
          return result.removed
            ? `Removed ${target} rule #${String(result.index)}: ${result.rule?.text ?? ''}`
            : `No ${target} rule #${String(index)}.`
        }
        case 'edit': {
          if (scope === 'all') throw new TypeError('pi_rule: scope=all is only valid for clear')
          const index = indexOf(input.index)
          const text = textOf(input.text)
          if (text === undefined || text.trim() === '') throw new TypeError('pi_rule: action=edit requires text')
          const target: RuleScope = scope === 'user' ? 'user' : 'project'
          const result = editRule(target, index, text, config, directory)
          if (!result.updated) {
            return result.previous === undefined
              ? `No ${target} rule #${String(index)}.`
              : `${target} rule #${String(result.index)} already says: ${result.previous.text}`
          }
          return `Updated ${target} rule #${String(result.index)}: ${result.previous?.text ?? ''} → ${result.rule?.text ?? ''}`
        }
        case 'clear': {
          const targets: RuleScope[] = scope === 'all' ? ['project', 'user'] : [scope === 'user' ? 'user' : 'project']
          const removed = targets.reduce((total, target) => total + clearRules(target, config, directory), 0)
          return `Cleared ${String(removed)} rule${removed === 1 ? '' : 's'} (${targets.join(', ')}).`
        }
      }
    },
  }
}

/**
 * Register `pi_rule` with the host tool registry.
 * @param tools - `ctx.tools` surface.
 * @param config - resolved plugin config.
 * @param logger - host logger.
 * @param cwd - session directory provider; defaults to the process directory.
 * @returns the registration disposer, or undefined when the registry refuses it.
 */
export function registerRuleTool(
  tools: ToolsLike,
  config: ResolvedConfig,
  logger: LoggerLike,
  cwd: () => string = () => process.cwd(),
): (() => void) | undefined {
  try {
    return tools.register(createRuleTool(config, cwd))
  } catch (error) {
    logger.warn?.(`dsh-pi: pi_rule tool could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

function cwdFromExec(exec: unknown): string | undefined {
  const execution = recordOf(exec)
  if (execution === undefined) return undefined
  const agent = recordOf(execution.agent)
  if (agent === undefined) return undefined
  const session = recordOf(agent.session)
  if (session === undefined) return undefined
  const header = recordOf(session.header)
  if (header === undefined) return undefined
  return typeof header.cwd === 'string' && header.cwd.trim() !== '' ? header.cwd : undefined
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function actionOf(value: unknown): RuleToolAction {
  if (typeof value === 'string' && (ACTIONS as readonly string[]).includes(value)) return value as RuleToolAction
  throw new TypeError('pi_rule: action must be add, list, remove, edit, or clear')
}

function scopeOf(value: unknown): RuleToolScope {
  if (value === undefined) return 'project'
  if (typeof value === 'string' && (SCOPES as readonly string[]).includes(value)) return value as RuleToolScope
  throw new TypeError('pi_rule: scope must be project, user, or all')
}

function textOf(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new TypeError('pi_rule: text must be a string')
  return value
}

function indexOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new TypeError('pi_rule: action=remove requires a positive integer index')
  }
  return value
}
