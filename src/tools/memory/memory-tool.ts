/**
 * Model-callable `dsh_memory`: the agent can persist durable facts and lessons
 * across sessions and recall them without waiting for a human command.
 *
 * The definition is a plain DSH tool object, like `dsh_rule`; it does not
 * import the host's tool runtime. Secrets are redacted before a write.
 *
 * @module dsh-pi/memory-tool
 */

import type { ResolvedConfig } from '../../shared/config/config.js'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from '../../shared/contracts/contracts.js'
import {
  addMemory,
  clearMemory,
  editMemory,
  formatMemoryList,
  loadMemory,
  MAX_MEMORY_LENGTH,
  removeMemory,
  searchMemory,
} from './memory.js'
import type { MemoryVectorRuntime } from './memory-vectors.js'
import { createScopedCrudTool, registerOptionalTool } from '../tool-helpers.js'

/** Tool name shown to the model. */
export const MEMORY_TOOL_NAME = 'dsh_memory'

/**
 * Build the `dsh_memory` definition.
 * @param config - resolved plugin config.
 * @param cwd - session directory provider; defaults to the process directory.
 * @param runtime - optional credential resolver and fetch transport for memory vectors.
 * @returns a registry-ready tool definition.
 */
export function createMemoryTool(
  config: ResolvedConfig,
  cwd: () => string = () => process.cwd(),
  runtime: MemoryVectorRuntime = {},
): ToolDefinitionLike {
  return createScopedCrudTool({
    name: MEMORY_TOOL_NAME,
    singular: 'memory',
    plural: 'memories',
    supportsSearch: true,
    description:
      'Manage dsh-pi durable memory: facts and lessons that persist across sessions. '
      + 'Use it when the user asks you to remember something, or when a verified, reusable fact will save '
      + 'future work. Do not store transient state, guesses, or secrets (common secrets are redacted before '
      + 'the write). action=add appends an entry; action=list returns stored entries newest first; '
      + 'action=search filters by text; action=remove deletes one entry by index; action=edit replaces one '
      + 'entry by index; action=clear removes every entry from one scope or all scopes.',
    textDescription: `Entry text for action=add or action=edit. One line; max ${String(MAX_MEMORY_LENGTH)} characters.`,
    queryDescription: 'Case-insensitive text filter for action=search; every whitespace-separated term must match.',
    scopeDescription: 'add/remove/edit: project (default) or user. list/search: optional scope filter. clear: project (default), user, or all.',
    indexDescription: '1-based newest-first index for action=remove or action=edit, as listed by action=list.',
    add(target, text, directory) {
      const result = addMemory(target, text, config, directory)
      return { added: result.added, index: result.index, text: result.entry.text }
    },
    list(scope, directory) {
      return formatMemoryList(loadMemory(config, directory), scope === 'all' ? {} : { scope })
    },
    search(query, scope, directory) {
      return searchMemory(loadMemory(config, directory), query, config, {
        ...(scope === 'all' ? {} : { scope }),
        runtime,
      })
    },
    remove(target, index, directory) {
      const result = removeMemory(target, index, config, directory)
      return { removed: result.removed, index: result.index, text: result.entry?.text }
    },
    edit(target, index, text, directory) {
      const result = editMemory(target, index, text, config, directory)
      return { updated: result.updated, index: result.index, previous: result.previous?.text, text: result.entry?.text }
    },
    clear(target, directory) {
      return clearMemory(target, config, directory)
    },
  }, cwd)
}

/**
 * Register `dsh_memory` with the host tool registry.
 * @param tools - `ctx.tools` surface.
 * @param config - resolved plugin config.
 * @param logger - host logger.
 * @param cwd - session directory provider; defaults to the process directory.
 * @param runtime - optional credential resolver and fetch transport for memory vectors.
 * @returns the registration disposer, or undefined when the registry refuses it.
 */
export function registerMemoryTool(
  tools: ToolsLike,
  config: ResolvedConfig,
  logger: LoggerLike,
  cwd: () => string = () => process.cwd(),
  runtime: MemoryVectorRuntime = {},
): (() => void) | undefined {
  return registerOptionalTool(tools, createMemoryTool(config, cwd, runtime), logger)
}
