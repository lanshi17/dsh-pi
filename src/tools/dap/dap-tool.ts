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
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from '../../shared/contracts/contracts.js'
import { cwdFromExec } from '../../shared/config/data-paths.js'
import {
  type DapClient,
  DapError,
  DapTimeoutError,
  formatBreakpoints,
  formatEvaluate,
  formatStack,
  formatStop,
  formatThreads,
  formatVariables,
  type DapManager,
} from './dap.js'
import { registerOptionalTool } from '../tool-helpers.js'

/** Tool name shown to the model. */
export const DAP_TOOL_NAME = 'dap'

/** Supported operations. */
export const DAP_ACTIONS = [
  'launch', 'breakpoints', 'continue', 'next', 'stepIn', 'stepOut', 'pause',
  'threads', 'stack', 'variables', 'evaluate', 'disconnect',
] as const

/** One supported action. */
export type DapAction = (typeof DAP_ACTIONS)[number]

/** How long a resume waits for a stop before reporting the target is running. */
const STOP_WAIT_MS = 30_000

/** How long launch waits for an entry stop before reporting "running". */
const LAUNCH_STOP_WAIT_MS = 2_000

/** Arm the stop listener before sending the request that may emit it immediately. */
async function stopAfter(client: DapClient, timeoutMs: number, action: () => Promise<void>): Promise<unknown> {
  const stopped = client.waitForEvent('stopped', timeoutMs)
  try {
    await action()
  } catch (error: unknown) {
    void stopped.catch(() => {})
    throw error
  }
  return stopped
}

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

interface DapContext {
  readonly manager: DapManager
  readonly workspace: string
  readonly adapter: string | undefined
  readonly threadId: number
  readonly record: Record<string, unknown>
}

function optionalPath(value: unknown, workspace: string): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  return isAbsolute(value) ? value : resolve(workspace, value)
}

async function handleLaunch(ctx: DapContext): Promise<string> {
  const session = await ctx.manager.start(ctx.workspace, ctx.adapter)
  const type = session.adapter.type ?? session.adapterName
  const program = optionalPath(ctx.record['program'], ctx.workspace)
  const launchCwd = optionalPath(ctx.record['cwd'], ctx.workspace) ?? ctx.workspace
  const launchArgs = Array.isArray(ctx.record['args'])
    ? ctx.record['args'].filter((arg): arg is string => typeof arg === 'string')
    : undefined
  try {
    const stopped = await stopAfter(session.client, LAUNCH_STOP_WAIT_MS, async () => {
      await session.client.launch(session.adapter.request ?? 'launch', type, {
        ...program === undefined ? {} : { program },
        ...launchArgs === undefined ? {} : { args: launchArgs },
        cwd: launchCwd,
      })
      await session.client.configurationDone()
    })
    return await stopWithFrame(ctx.manager, ctx.workspace, ctx.adapter, stopped)
  } catch (error: unknown) {
    if (error instanceof DapTimeoutError) {
      return `Launched ${session.adapterName}${program === undefined ? '' : ` (${program})`}; the target is running.`
    }
    throw error
  }
}

async function handleBreakpoints(ctx: DapContext): Promise<string> {
  const file = typeof ctx.record['file'] === 'string' ? ctx.record['file'].trim() : ''
  if (file === '') throw new TypeError('dap: action=breakpoints needs "file".')
  const lines = Array.isArray(ctx.record['lines'])
    ? ctx.record['lines'].filter((line): line is number => typeof line === 'number' && Number.isSafeInteger(line) && line > 0)
    : []
  if (lines.length === 0) throw new TypeError('dap: action=breakpoints needs a non-empty "lines" array of 1-based integers.')
  const path = isAbsolute(file) ? file : resolve(ctx.workspace, file)
  const body = await ctx.manager.session(ctx.workspace, ctx.adapter).client.request('setBreakpoints', {
    source: { path },
    breakpoints: lines.map(line => ({ line })),
    sourceModified: false,
  })
  return `${path}\n${formatBreakpoints(body)}`
}

async function handleResume(ctx: DapContext, action: 'continue' | 'next' | 'stepIn' | 'stepOut'): Promise<string> {
  const session = ctx.manager.session(ctx.workspace, ctx.adapter)
  try {
    const stopped = await stopAfter(session.client, STOP_WAIT_MS, async () => {
      await session.client.request(action, { threadId: ctx.threadId })
    })
    return await stopWithFrame(ctx.manager, ctx.workspace, ctx.adapter, stopped)
  } catch (error: unknown) {
    if (error instanceof DapTimeoutError) {
      return `${action}: the target is running (no stop within ${String(STOP_WAIT_MS / 1000)} s).`
    }
    throw error
  }
}

async function handlePause(ctx: DapContext): Promise<string> {
  const client = ctx.manager.session(ctx.workspace, ctx.adapter).client
  const stopped = await stopAfter(client, 10_000, async () => {
    await client.request('pause', { threadId: ctx.threadId })
  }).catch((error: unknown) => {
    if (error instanceof DapTimeoutError) return undefined
    throw error
  })
  return stopped === undefined ? 'pause: no stop event.' : await stopWithFrame(ctx.manager, ctx.workspace, ctx.adapter, stopped)
}

async function handleVariables(ctx: DapContext): Promise<string> {
  const frameId = ctx.record['frameId']
  if (typeof frameId !== 'number' || !Number.isSafeInteger(frameId) || frameId < 1) {
    throw new TypeError('dap: action=variables needs a positive integer "frameId" from action=stack.')
  }
  const client = ctx.manager.session(ctx.workspace, ctx.adapter).client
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

async function handleEvaluate(ctx: DapContext): Promise<string> {
  const expression = typeof ctx.record['expression'] === 'string' ? ctx.record['expression'].trim() : ''
  if (expression === '') throw new TypeError('dap: action=evaluate needs "expression".')
  const frameId = ctx.record['frameId']
  const body = await ctx.manager.session(ctx.workspace, ctx.adapter).client.request('evaluate', {
    expression,
    context: 'repl',
    ...typeof frameId === 'number' && frameId > 0 ? { frameId } : {},
  })
  return formatEvaluate(body)
}

async function dispatchDapAction(action: DapAction, ctx: DapContext): Promise<string> {
  switch (action) {
    case 'launch': return handleLaunch(ctx)
    case 'breakpoints': return handleBreakpoints(ctx)
    case 'continue':
    case 'next':
    case 'stepIn':
    case 'stepOut': return handleResume(ctx, action)
    case 'pause': return handlePause(ctx)
    case 'threads': return formatThreads(await ctx.manager.session(ctx.workspace, ctx.adapter).client.request('threads', {}))
    case 'stack': return formatStack(await ctx.manager.session(ctx.workspace, ctx.adapter).client.request('stackTrace', { threadId: ctx.threadId }))
    case 'variables': return handleVariables(ctx)
    case 'evaluate': return handleEvaluate(ctx)
    case 'disconnect':
      await ctx.manager.stop(ctx.workspace, ctx.adapter)
      return 'Debug session ended.'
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
    async execute(args, exec) {
      const record = typeof args === 'object' && args !== null ? args as Record<string, unknown> : {}
      const action = typeof record['action'] === 'string' ? record['action'] : ''
      if (!(DAP_ACTIONS as readonly string[]).includes(action)) {
        throw new TypeError(`dap: unknown action "${action}". Use one of: ${DAP_ACTIONS.join(', ')}.`)
      }
      const ctx: DapContext = {
        manager,
        workspace: cwdFromExec(exec) ?? cwd(),
        adapter: typeof record['adapter'] === 'string' && record['adapter'].trim() !== '' ? record['adapter'].trim() : undefined,
        threadId: typeof record['threadId'] === 'number' && record['threadId'] > 0 ? record['threadId'] : 1,
        record,
      }
      try {
        return await dispatchDapAction(action as DapAction, ctx)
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
  return registerOptionalTool(tools, createDapTool(manager, cwd), logger, { deferIfPresent: true, article: 'a' })
}
