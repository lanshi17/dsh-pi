/**
 * Shared registration and scoped-CRUD helpers for model-callable tools.
 * @module dsh-pi/tool-helpers
 */

import type { LoggerLike, ToolDefinitionLike, ToolsLike } from '../shared/contracts/contracts.js'
import { cwdFromExec } from '../shared/config/data-paths.js'
import { isRecord } from '../shared/contracts/guards.js'

const SCOPES = ['project', 'user', 'all'] as const
export type ToolScope = (typeof SCOPES)[number]
export type WritableToolScope = 'project' | 'user'

export interface ScopedCrudAdapter {
  readonly name: string
  readonly singular: string
  readonly plural: string
  readonly description: string
  readonly supportsSearch: boolean
  readonly textDescription: string
  readonly scopeDescription: string
  readonly indexDescription: string
  readonly queryDescription?: string
  readonly add: (target: WritableToolScope, text: string, directory: string) => { readonly added: boolean, readonly index: number, readonly text: string }
  readonly list: (scope: ToolScope, directory: string) => string
  readonly search?: (query: string, scope: ToolScope, directory: string) => string | Promise<string>
  readonly remove: (target: WritableToolScope, index: number, directory: string) => { readonly removed: boolean, readonly index: number, readonly text?: string }
  readonly edit: (target: WritableToolScope, index: number, text: string, directory: string) => { readonly updated: boolean, readonly index: number, readonly previous?: string, readonly text?: string }
  readonly clear: (target: WritableToolScope, directory: string) => number
}

function parseScope(toolName: string, value: unknown): ToolScope {
  if (value === undefined) return 'project'
  if (typeof value === 'string' && (SCOPES as readonly string[]).includes(value)) return value as ToolScope
  throw new TypeError(`${toolName}: scope must be project, user, or all`)
}

function parseText(toolName: string, value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new TypeError(`${toolName}: text must be a string`)
  return value
}

function parseIndex(toolName: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new TypeError(`${toolName}: remove and edit require a positive integer index`)
  }
  return value
}

function writableTarget(toolName: string, scope: ToolScope): WritableToolScope {
  if (scope === 'all') throw new TypeError(`${toolName}: scope=all is only valid for clear`)
  return scope === 'user' ? 'user' : 'project'
}

/** Build a scoped CRUD tool (`dsh_rule`, `dsh_memory`) from one shared contract. */
export function createScopedCrudTool(
  adapter: ScopedCrudAdapter,
  cwd: () => string = () => process.cwd(),
): ToolDefinitionLike {
  const actions = adapter.supportsSearch
    ? ['add', 'list', 'search', 'remove', 'edit', 'clear'] as const
    : ['add', 'list', 'remove', 'edit', 'clear'] as const
  const actionList = adapter.supportsSearch
    ? 'add, list, search, remove, edit, or clear'
    : 'add, list, remove, edit, or clear'

  return {
    name: adapter.name,
    description: adapter.description,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...actions], description: actionList },
        text: { type: 'string', description: adapter.textDescription },
        ...adapter.supportsSearch ? { query: { type: 'string', description: adapter.queryDescription ?? '' } } : {},
        scope: { type: 'string', enum: [...SCOPES], description: adapter.scopeDescription },
        index: { type: 'integer', minimum: 1, description: adapter.indexDescription },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : String(value) }],
    },
    async execute(args, exec) {
      if (!isRecord(args)) throw new TypeError(`${adapter.name}: arguments must be an object`)
      const rawAction = args.action
      if (typeof rawAction !== 'string' || !(actions as readonly string[]).includes(rawAction)) {
        throw new TypeError(`${adapter.name}: action must be ${actionList}`)
      }
      const scope = parseScope(adapter.name, args.scope)
      const directory = cwdFromExec(exec) ?? cwd()

      switch (rawAction) {
        case 'add': {
          const target = writableTarget(adapter.name, scope)
          const text = parseText(adapter.name, args.text)
          if (text === undefined) throw new TypeError(`${adapter.name}: action=add requires text`)
          const result = adapter.add(target, text, directory)
          return result.added
            ? `Added ${target} ${adapter.singular} #${String(result.index)}: ${result.text}`
            : `Already present as ${target} ${adapter.singular} #${String(result.index)}: ${result.text}`
        }
        case 'list':
          return adapter.list(scope, directory)
        case 'search': {
          const query = parseText(adapter.name, args.query)
          if (query === undefined || query.trim() === '') throw new TypeError(`${adapter.name}: action=search requires query`)
          return await adapter.search!(query, scope, directory)
        }
        case 'remove': {
          const target = writableTarget(adapter.name, scope)
          const index = parseIndex(adapter.name, args.index)
          const result = adapter.remove(target, index, directory)
          if (!result.removed) throw new Error(`No ${target} ${adapter.singular} #${String(index)}.`)
          return `Removed ${target} ${adapter.singular} #${String(result.index)}: ${result.text ?? ''}`
        }
        case 'edit': {
          const target = writableTarget(adapter.name, scope)
          const index = parseIndex(adapter.name, args.index)
          const text = parseText(adapter.name, args.text)
          if (text === undefined || text.trim() === '') throw new TypeError(`${adapter.name}: action=edit requires text`)
          const result = adapter.edit(target, index, text, directory)
          if (!result.updated) {
            if (result.previous === undefined) throw new Error(`No ${target} ${adapter.singular} #${String(index)}.`)
            return `${target} ${adapter.singular} #${String(result.index)} already says: ${result.previous}`
          }
          return `Updated ${target} ${adapter.singular} #${String(result.index)}: ${result.previous ?? ''} → ${result.text ?? ''}`
        }
        case 'clear': {
          const targets: WritableToolScope[] = scope === 'all' ? ['project', 'user'] : [scope === 'user' ? 'user' : 'project']
          const removed = targets.reduce((total, target) => total + adapter.clear(target, directory), 0)
          return `Cleared ${String(removed)} ${removed === 1 ? adapter.singular : adapter.plural} (${targets.join(', ')}).`
        }
        default:
          throw new TypeError(`${adapter.name}: action must be ${actionList}`)
      }
    },
  }
}

/**
 * Register a bundled tool, optionally deferring when the host already provides
 * a tool with the same name.
 */
export function registerOptionalTool(
  tools: ToolsLike,
  definition: ToolDefinitionLike,
  logger: LoggerLike,
  options: { readonly deferIfPresent?: boolean, readonly article?: 'a' | 'an' } = {},
): (() => void) | undefined {
  try {
    if (options.deferIfPresent && tools.getAll?.().some(schema => schema.name === definition.name) === true) {
      const article = options.article ?? 'a'
      logger.info?.(`dsh-pi: the host already provides ${article} "${definition.name}" tool; not registering a duplicate`)
      return undefined
    }
    return tools.register(definition)
  } catch (error: unknown) {
    logger.warn?.(`dsh-pi: ${definition.name} tool could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}
