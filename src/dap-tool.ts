/**
 * The model-callable `dap` tool: launch a debug adapter, set breakpoints, step,
 * inspect stack/scopes/variables and evaluate expressions.
 *
 * Failures (no adapter configured, no active session, an adapter that rejects
 * a request) throw so the agent marks the tool result `isError: true`; the
 * process itself is owned here, and the manager disposes every session when
 * the plugin unloads.
 *
 * @module dsh-pi/dap-tool
 */

import { isAbsolute, resolve } from 'node:path'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from './contracts.js'
import {
  DapError,
  formatBreakpoints,
  formatEvaluate,
  formatStack,
  formatStop,
  formatThreads,
  formatVariables,
  type DapManager,
} from './dap.js'

/** Tool name shown to the model. */
export const DAP_TOOL_NAME = 'dap'

/** Supported operations. */
export const DAP_ACTIONS = [
  'launch', 'breakpoints', 'continue', 'next', 'stepIn', 'stepOut', 'pause',
  'threads', 'stack', 'variables', 'evaluate', 'disconnect',
] as const

/** One supported action. */
export type DapAction = (typeof DAP_ACTIONS)[number]

/** Actions that resume execution and wait for the next stop. */
const RESUME_ACTIONS = new Set<DapAction>(['continue', 'next', 'stepIn', 'stepOut'])

/** How long a resume waits for a stop before reporting the target is running. */
const STOP_WAIT_MS = 30_000

/** How long launch waits for an entry stop before reporting "running". */
const LAUNCH_STOP_WAIT_MS = 2_000

/** Top-frame summary after a stop. */
async function stopWithFrame(manager: DapManager, cwd: string, adapter: string | undefined, body: unknown): Promise<string> {
  const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {}
  const threadId = typeof record['threadId'] === 'number' ? record['threadId'] : 1
  try {
    const stack = await manager.session(cwd, adapter).client.request('stackTrace', { threadId }, 5_000)
    const first = formatStack(stack).split('\n')[0]
    return `${formatStop(body)}${first === undefined ? '' : `\n${first}`}`
  } catch {
    return formatStop(body)
  }
}

/**
 * Build the `dap` definition.
 * @param manager - lazily started debug adapters.
 * @param cwd - session workspace provider.
 * @returns a registry-ready tool definition.
 */
export function createDapTool(manager: DapManager, cwd: () => string = () => process.cwd()): ToolDefinitionLike {
  return {
    name: DAP_TOOL_NAME,
    description:
      'Drive a debug adapter. action=launch starts the configured adapter and waits briefly for an entry stop; '
      + 'action=breakpoints sets breakpoints for a file; continue/next/stepIn/stepOut resume and wait for the next stop; '
      + 'threads, stack, variables and evaluate inspect the stopped target; disconnect ends the session. '
      + 'Adapters are configured in ~/.dsh-pi/dap.json.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [...DAP_ACTIONS],
          description: 'launch, breakpoints, continue, next, stepIn, stepOut, pause, threads, stack, variables, evaluate, disconnect',
        },
        adapter: { type: 'string', description: 'Adapter name from ~/.dsh-pi/dap.json; defaults to its "default".' },
        program: { type: 'string', description: 'launch: program to debug, relative to the workspace or absolute.' },
        args: { type: 'array', items: { type: 'string' }, description: 'launch: program arguments.' },
        cwd: { type: 'string', description: 'launch: working directory (defaults to the workspace).' },
        file: { type: 'string', description: 'breakpoints: file to set breakpoints in.' },
        lines: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'breakpoints: 1-based lines.' },
        threadId: { type: 'integer', minimum: 1, description: 'Execution/inspection thread (default 1).' },
        frameId: { type: 'integer', minimum: 1, description: 'variables/evaluate: stack frame id from action=stack.' },
        expression: { type: 'string', description: 'evaluate: expression to evaluate.' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args) {
      const record = typeof args === 'object' && args !== null ? args as Record<string, unknown> : {}
      const action = typeof record['action'] === 'string' ? record['action'] : ''
      if (!(DAP_ACTIONS as readonly string[]).includes(action)) {
        throw new TypeError(`dap: unknown action "${action}". Use one of: ${DAP_ACTIONS.join(', ')}.`)
      }
      const workspace = cwd()
      const adapter = typeof record['adapter'] === 'string' && record['adapter'].trim() !== '' ? record['adapter'].trim() : undefined
      const threadId = typeof record['threadId'] === 'number' && record['threadId'] > 0 ? record['threadId'] : 1
      try {
        switch (action as DapAction) {
          case 'launch': {
            const session = await manager.start(workspace, adapter)
            const type = session.adapter.type ?? session.adapterName
            const program = typeof record['program'] === 'string' && record['program'].trim() !== ''
              ? (isAbsolute(record['program']) ? record['program'] : resolve(workspace, record['program']))
              : undefined
            const launchCwd = typeof record['cwd'] === 'string' && record['cwd'].trim() !== ''
              ? (isAbsolute(record['cwd']) ? record['cwd'] : resolve(workspace, record['cwd']))
              : workspace
            const launchArgs = Array.isArray(record['args']) ? record['args'].filter((arg): arg is string => typeof arg === 'string') : undefined
            await session.client.launch(session.adapter.request ?? 'launch', type, {
              ...program === undefined ? {} : { program },
              ...launchArgs === undefined ? {} : { args: launchArgs },
              cwd: launchCwd,
            })
            await session.client.configurationDone()
            try {
              const stopped = await session.client.waitForEvent('stopped', LAUNCH_STOP_WAIT_MS)
              return `${formatStop(stopped)}\n${await stopWithFrame(manager, workspace, adapter, stopped)}`
            } catch {
              return `Launched ${session.adapterName}${program === undefined ? '' : ` (${program})`}; the target is running.`
            }
          }
          case 'breakpoints': {
            const file = typeof record['file'] === 'string' ? record['file'].trim() : ''
            if (file === '') throw new TypeError('dap: action=breakpoints needs "file".')
            const lines = Array.isArray(record['lines'])
              ? record['lines'].filter((line): line is number => typeof line === 'number' && Number.isSafeInteger(line) && line > 0)
              : []
            if (lines.length === 0) throw new TypeError('dap: action=breakpoints needs a non-empty "lines" array of 1-based integers.')
            const path = isAbsolute(file) ? file : resolve(workspace, file)
            const body = await manager.session(workspace, adapter).client.request('setBreakpoints', {
              source: { path },
              breakpoints: lines.map(line => ({ line })),
              sourceModified: false,
            })
            return `${path}\n${formatBreakpoints(body)}`
          }
          case 'continue':
          case 'next':
          case 'stepIn':
          case 'stepOut': {
            const session = manager.session(workspace, adapter)
            await session.client.request(action, { threadId })
            try {
              const stopped = await session.client.waitForEvent('stopped', STOP_WAIT_MS)
              return await stopWithFrame(manager, workspace, adapter, stopped)
            } catch {
              return `${action}: the target is running (no stop within ${String(STOP_WAIT_MS / 1000)} s).`
            }
          }
          case 'pause': {
            await manager.session(workspace, adapter).client.request('pause', { threadId })
            const stopped = await manager.session(workspace, adapter).client.waitForEvent('stopped', 10_000).catch(() => undefined)
            return stopped === undefined ? 'pause: no stop event.' : await stopWithFrame(manager, workspace, adapter, stopped)
          }
          case 'threads':
            return formatThreads(await manager.session(workspace, adapter).client.request('threads', {}))
          case 'stack':
            return formatStack(await manager.session(workspace, adapter).client.request('stackTrace', { threadId }))
          case 'variables': {
            const frameId = record['frameId']
            if (typeof frameId !== 'number' || !Number.isSafeInteger(frameId) || frameId < 1) {
              throw new TypeError('dap: action=variables needs a positive integer "frameId" from action=stack.')
            }
            const client = manager.session(workspace, adapter).client
            const scopes = await client.request('scopes', { frameId })
            const entries = Array.isArray(scopes['scopes']) ? scopes['scopes'] : []
            if (entries.length === 0) return 'No scopes.'
            const blocks: string[] = []
            for (const entry of entries) {
              const scope = typeof entry === 'object' && entry !== null ? entry as Record<string, unknown> : {}
              const reference = scope['variablesReference']
              if (typeof reference !== 'number') continue
              const body = await client.request('variables', { variablesReference: reference })
              blocks.push(formatVariables(String(scope['name'] ?? 'scope'), body))
            }
            return blocks.length === 0 ? 'No variables.' : blocks.join('\n\n')
          }
          case 'evaluate': {
            const expression = typeof record['expression'] === 'string' ? record['expression'].trim() : ''
            if (expression === '') throw new TypeError('dap: action=evaluate needs "expression".')
            const frameId = record['frameId']
            const body = await manager.session(workspace, adapter).client.request('evaluate', {
              expression,
              context: 'repl',
              ...typeof frameId === 'number' && frameId > 0 ? { frameId } : {},
            })
            return formatEvaluate(body)
          }
          case 'disconnect': {
            await manager.stop(workspace, adapter)
            return 'Debug session ended.'
          }
        }
      } catch (error: unknown) {
        const message = error instanceof DapError ? error.message : error instanceof Error ? error.message : String(error)
        throw new DapError(`dap ${action} failed: ${message}`)
      }
    },
  }
}

/**
 * Register the tool when the tools service is mounted.
 * @param tools - host tools service.
 * @param manager - debug-adapter manager.
 * @param logger - host logger for registration failures.
 * @param cwd - session workspace provider.
 * @returns the registration disposer, or undefined when refused.
 */
export function registerDapTool(
  tools: ToolsLike,
  manager: DapManager,
  logger: LoggerLike,
  cwd: () => string = () => process.cwd(),
): (() => void) | undefined {
  const catalog = tools as unknown as { getAll?: (scope?: unknown) => readonly { name?: string }[] }
  try {
    if (catalog.getAll?.().some(schema => schema.name === DAP_TOOL_NAME) === true) {
      logger.info?.('dsh-pi: the host already provides a "dap" tool; not registering a duplicate')
      return undefined
    }
    return tools.register(createDapTool(manager, cwd))
  } catch (error: unknown) {
    logger.warn?.(`dsh-pi: dap tool could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}
