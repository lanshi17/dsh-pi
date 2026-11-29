/**
 * Model-callable `pi_memory`: the agent can persist durable facts and lessons
 * across sessions and recall them without waiting for a human command.
 *
 * The definition is a plain DSH tool object, like `pi_rule`; it does not
 * import the host's tool runtime. Secrets are redacted before a write.
 *
 * @module dsh-pi/memory-tool
 */

import type { ResolvedConfig } from './config.js'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from './contracts.js'
import {
  addMemory,
  clearMemory,
  editMemory,
  formatMemoryList,
  loadMemory,
  MAX_MEMORY_LENGTH,
  removeMemory,
  type MemoryScope,
} from './memory.js'

/** Tool name shown to the model. */
export const MEMORY_TOOL_NAME = 'pi_memory'

const ACTIONS = ['add', 'list', 'search', 'remove', 'edit', 'clear'] as const
const SCOPES = ['project', 'user', 'all'] as const

type MemoryToolAction = (typeof ACTIONS)[number]
type MemoryToolScope = (typeof SCOPES)[number]

/**
 * Build the `pi_memory` definition.
 * @param config - resolved plugin config.
 * @param cwd - session directory provider; defaults to the process directory.
 * @returns a registry-ready tool definition.
 */
export function createMemoryTool(config: ResolvedConfig, cwd: () => string = () => process.cwd()): ToolDefinitionLike {
  return {
    name: MEMORY_TOOL_NAME,
    description:
      'Manage dsh-pi durable memory: facts and lessons that persist across sessions. '
      + 'Use it when the user asks you to remember something, or when a verified, reusable fact will save '
      + 'future work. Do not store transient state, guesses, or secrets (common secrets are redacted before '
      + 'the write). action=add appends an entry; action=list returns stored entries newest first; '
      + 'action=search filters by text; action=remove deletes one entry by index; action=edit replaces one '
      + 'entry by index; action=clear removes every entry from one scope or all scopes.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [...ACTIONS],
          description: 'add, list, search, remove, edit, or clear',
        },
        text: {
          type: 'string',
          description: `Entry text for action=add or action=edit. One line; max ${String(MAX_MEMORY_LENGTH)} characters.`,
        },
        query: {
          type: 'string',
          description: 'Case-insensitive text filter for action=search; every whitespace-separated term must match.',
        },
        scope: {
          type: 'string',
          enum: [...SCOPES],
          description: 'add/remove/edit: project (default) or user. list/search: optional scope filter. clear: project (default), user, or all.',
        },
        index: {
          type: 'integer',
          minimum: 1,
          description: '1-based newest-first index for action=remove or action=edit, as listed by action=list.',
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
      if (input === undefined) throw new TypeError('pi_memory: arguments must be an object')
      const action = actionOf(input.action)
      const scope = scopeOf(input.scope)
      const directory = cwdFromExec(exec) ?? cwd()
      switch (action) {
        case 'add': {
          if (scope === 'all') throw new TypeError('pi_memory: scope=all is only valid for clear')
          const text = textOf(input.text)
          if (text === undefined) throw new TypeError('pi_memory: action=add requires text')
          const target: MemoryScope = scope === 'user' ? 'user' : 'project'
          const result = addMemory(target, text, config, directory)
          return result.added
            ? `Added ${target} memory #${String(result.index)}: ${result.entry.text}`
            : `Already present as ${target} memory #${String(result.index)}: ${result.entry.text}`
        }
        case 'list': {
          const filter = scope === 'all' ? {} : { scope }
          return formatMemoryList(loadMemory(config, directory), filter)
        }
        case 'search': {
          const query = textOf(input.query)
          if (query === undefined || query.trim() === '') throw new TypeError('pi_memory: action=search requires query')
          const filter = { query, ...(scope === 'all' ? {} : { scope }) }
          return formatMemoryList(loadMemory(config, directory), filter)
        }
        case 'remove': {
          if (scope === 'all') throw new TypeError('pi_memory: scope=all is only valid for clear')
          const index = indexOf(input.index)
          const target: MemoryScope = scope === 'user' ? 'user' : 'project'
          const result = removeMemory(target, index, config, directory)
          return result.removed
            ? `Removed ${target} memory #${String(result.index)}: ${result.entry?.text ?? ''}`
            : `No ${target} memory #${String(index)}.`
        }
        case 'edit': {
          if (scope === 'all') throw new TypeError('pi_memory: scope=all is only valid for clear')
          const index = indexOf(input.index)
          const text = textOf(input.text)
          if (text === undefined || text.trim() === '') throw new TypeError('pi_memory: action=edit requires text')
          const target: MemoryScope = scope === 'user' ? 'user' : 'project'
          const result = editMemory(target, index, text, config, directory)
          if (!result.updated) {
            return result.previous === undefined
              ? `No ${target} memory #${String(index)}.`
              : `${target} memory #${String(result.index)} already says: ${result.previous.text}`
          }
          return `Updated ${target} memory #${String(result.index)}: ${result.previous?.text ?? ''} → ${result.entry?.text ?? ''}`
        }
        case 'clear': {
          const targets: MemoryScope[] = scope === 'all' ? ['project', 'user'] : [scope === 'user' ? 'user' : 'project']
          const removed = targets.reduce((total, target) => total + clearMemory(target, config, directory), 0)
          return `Cleared ${String(removed)} ${removed === 1 ? 'memory' : 'memories'} (${targets.join(', ')}).`
        }
      }
    },
  }
}

/**
 * Register `pi_memory` with the host tool registry.
 * @param tools - `ctx.tools` surface.
 * @param config - resolved plugin config.
 * @param logger - host logger.
 * @param cwd - session directory provider; defaults to the process directory.
 * @returns the registration disposer, or undefined when the registry refuses it.
 */
export function registerMemoryTool(
  tools: ToolsLike,
  config: ResolvedConfig,
  logger: LoggerLike,
  cwd: () => string = () => process.cwd(),
): (() => void) | undefined {
  try {
    return tools.register(createMemoryTool(config, cwd))
  } catch (error) {
    logger.warn?.(`dsh-pi: pi_memory tool could not be registered: ${error instanceof Error ? error.message : String(error)}`)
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

function actionOf(value: unknown): MemoryToolAction {
  if (typeof value === 'string' && (ACTIONS as readonly string[]).includes(value)) return value as MemoryToolAction
  throw new TypeError('pi_memory: action must be add, list, search, remove, edit, or clear')
}

function scopeOf(value: unknown): MemoryToolScope {
  if (value === undefined) return 'project'
  if (typeof value === 'string' && (SCOPES as readonly string[]).includes(value)) return value as MemoryToolScope
  throw new TypeError('pi_memory: scope must be project, user, or all')
}

function textOf(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new TypeError('pi_memory: text must be a string')
  return value
}

function indexOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new TypeError('pi_memory: remove and edit require a positive integer index')
  }
  return value
}
