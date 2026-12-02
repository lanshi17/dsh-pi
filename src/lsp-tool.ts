/**
 * The model-callable `lsp` tool: hover, definition, references and
 * diagnostics over the language server that owns the file.
 *
 * Expected failures (no server for the extension, a server that will not
 * start, a timeout) come back as tool text, not thrown errors: a model can act
 * on "no LSP server is configured for .rb" by asking the user, while a thrown
 * tool error would just look like a crash.
 *
 * @module dsh-pi/lsp-tool
 */

import { isAbsolute, resolve } from 'node:path'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from './contracts.js'
import { LspError, type LspManager } from './lsp.js'

/** Tool name shown to the model. */
export const LSP_TOOL_NAME = 'lsp'

/** Supported operations. */
export const LSP_ACTIONS = ['hover', 'definition', 'references', 'diagnostics'] as const

/** One supported action. */
export type LspAction = (typeof LSP_ACTIONS)[number]

/**
 * Build the `lsp` definition.
 * @param manager - lazily started language servers.
 * @param cwd - session workspace provider.
 * @returns a registry-ready tool definition.
 */
export function createLspTool(manager: LspManager, cwd: () => string = () => process.cwd()): ToolDefinitionLike {
  return {
    name: LSP_TOOL_NAME,
    description:
      'Query the language server for one file. action=hover returns the type/doc text at line:column; '
      + 'action=definition returns definition locations; action=references returns reference locations; '
      + 'action=diagnostics returns the diagnostics the server publishes for the file. '
      + 'line and column are 1-based and required for hover/definition/references. '
      + 'Servers are configured in ~/.dsh-pi/lsp.json (built-in defaults for TypeScript, Python, Rust and Go).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [...LSP_ACTIONS],
          description: 'hover, definition, references, or diagnostics',
        },
        file: {
          type: 'string',
          description: 'File path, relative to the workspace or absolute.',
        },
        line: {
          type: 'integer',
          minimum: 1,
          description: '1-based line for hover, definition and references.',
        },
        column: {
          type: 'integer',
          minimum: 1,
          description: '1-based column for hover, definition and references.',
        },
      },
      required: ['action', 'file'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args) {
      const record = typeof args === 'object' && args !== null ? args as Record<string, unknown> : {}
      const action = typeof record['action'] === 'string' ? record['action'] : ''
      const file = typeof record['file'] === 'string' ? record['file'].trim() : ''
      if (!(LSP_ACTIONS as readonly string[]).includes(action)) {
        return `lsp: unknown action "${action}". Use one of: ${LSP_ACTIONS.join(', ')}.`
      }
      if (file === '') return 'lsp: "file" is required.'
      const line = record['line']
      const column = record['column']
      const positional = action !== 'diagnostics'
      if (positional && (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1
        || typeof column !== 'number' || !Number.isSafeInteger(column) || column < 1)) {
        return `lsp: action=${action} needs 1-based integer "line" and "column".`
      }
      try {
        const workspace = cwd()
        const absolute = isAbsolute(file) ? file : resolve(workspace, file)
        const managed = await manager.clientFor(workspace, file)
        switch (action as LspAction) {
          case 'hover':
            return await managed.client.hover(absolute, line as number, column as number, managed.languageId)
          case 'definition':
            return await managed.client.definition(absolute, line as number, column as number, managed.languageId)
          case 'references':
            return await managed.client.references(absolute, line as number, column as number, managed.languageId)
          case 'diagnostics':
            return await managed.client.diagnostics(absolute, managed.languageId)
        }
      } catch (error: unknown) {
        const message = error instanceof LspError ? error.message : error instanceof Error ? error.message : String(error)
        return `lsp ${action} failed: ${message}`
      }
    },
  }
}

/**
 * Register the tool when the tools service is mounted.
 * @param tools - host tools service.
 * @param manager - language-server manager.
 * @param logger - host logger for registration failures.
 * @param cwd - session workspace provider.
 * @returns the registration disposer, or undefined when refused.
 */
export function registerLspTool(
  tools: ToolsLike,
  manager: LspManager,
  logger: LoggerLike,
  cwd: () => string = () => process.cwd(),
): (() => void) | undefined {
  // A deployment that mounts the host's own `lsp` tool wins; a duplicate name
  // would throw and take the registration path down with it.
  const catalog = tools as unknown as { schemas?: (scope?: unknown) => readonly { name?: string }[] }
  try {
    if (catalog.schemas?.().some(schema => schema.name === LSP_TOOL_NAME) === true) {
      logger.info?.('dsh-pi: the host already provides an "lsp" tool; not registering a duplicate')
      return undefined
    }
    return tools.register(createLspTool(manager, cwd))
  } catch (error: unknown) {
    logger.warn?.(`dsh-pi: lsp tool could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}
