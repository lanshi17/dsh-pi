/**
 * Debug Adapter Protocol client for the `dap` tool.
 *
 * A compact DAP client over an adapter's stdio: framing (shared with LSP), the
 * initialize/initialized handshake, launch, breakpoints, execution control,
 * stack/scopes/variables/evaluate and disconnect. Adapters are configured in
 * the user's `~/.dsh-pi/dap.json` — never in the repository — and one session
 * is kept per workspace and adapter until it disconnects or the plugin
 * unloads.
 *
 * @module dsh-pi/dap
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import type { LoggerLike } from '../../shared/contracts/contracts.js'
import { createJsonRpcFrameReader, encodeJsonRpcFrame } from '../../app/jsonrpc.js'
import { homeDirectory, messageOf } from '../../shared/text/utils.js'

/** Bound on one DAP request. */
export const DAP_REQUEST_TIMEOUT_MS = 30_000

/** Bound on the initialize/initialized handshake. */
export const DAP_INITIALIZE_TIMEOUT_MS = 20_000

/** One debug adapter command. */
export interface DapAdapterConfig {
  readonly command: string
  readonly args?: readonly string[]
  /** DAP `type` sent in launch/attach (defaults to the adapter name). */
  readonly type?: string
  /** Whether `launch` should start or attach (defaults to launch). */
  readonly request?: 'launch' | 'attach'
}

/** Validated DAP configuration. */
export interface DapConfig {
  readonly adapters: Readonly<Record<string, DapAdapterConfig>>
  readonly default?: string
}

/** A DAP problem with a user-facing message. */
export class DapError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DapError'
  }
}

/** A DAP wait or request timed out (as distinct from an adapter crash or protocol failure). */
export class DapTimeoutError extends DapError {
  constructor(message: string) {
    super(message)
    this.name = 'DapTimeoutError'
  }
}

/** User configuration path. */
export function dapConfigPath(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'dap.json')
}

/** Parse one DAP configuration file; text is JSON text; returns validated adapters plus per-entry problems. */
export function parseDapConfig(text: string): { readonly config: DapConfig; readonly errors: readonly string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    return { config: { adapters: {} }, errors: [`dap.json is not valid JSON: ${messageOf(error)}`] }
  }
  const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
  const raw = record?.['adapters']
  if (typeof raw !== 'object' || raw === null) {
    return { config: { adapters: {} }, errors: ['dap.json needs an "adapters" object'] }
  }
  const adapters: Record<string, DapAdapterConfig> = {}
  const errors: string[] = []
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) {
      errors.push(`adapters.${name} must be an object`)
      continue
    }
    const entry = value as Record<string, unknown>
    const command = entry['command']
    if (typeof command !== 'string' || command.trim() === '') {
      errors.push(`adapters.${name} needs a non-empty "command"`)
      continue
    }
    const args = entry['args']
    if (args !== undefined && (!Array.isArray(args) || args.some(arg => typeof arg !== 'string'))) {
      errors.push(`adapters.${name} "args" must be an array of strings`)
      continue
    }
    const type = entry['type']
    if (type !== undefined && (typeof type !== 'string' || type.trim() === '')) {
      errors.push(`adapters.${name} "type" must be a non-empty string`)
      continue
    }
    const request = entry['request']
    if (request !== undefined && request !== 'launch' && request !== 'attach') {
      errors.push(`adapters.${name} "request" must be "launch" or "attach"`)
      continue
    }
    adapters[name] = {
      command: command.trim(),
      ...args === undefined ? {} : { args: args as string[] },
      ...type === undefined ? {} : { type: type as string },
      ...request === undefined ? {} : { request },
    }
  }
  const fallback = record?.['default']
  return {
    config: {
      adapters,
      ...typeof fallback === 'string' && fallback.trim() !== '' ? { default: fallback.trim() } : {},
    },
    errors,
  }
}

/** Read the user DAP configuration. */
export function readDapConfig(home: string = homeDirectory()): DapConfig {
  const path = dapConfigPath(home)
  if (!existsSync(path)) return { adapters: {} }
  try {
    return parseDapConfig(readFileSync(path, 'utf8')).config
  } catch {
    return { adapters: {} }
  }
}

/** Resolve the adapter a call should use. */
export function resolveAdapter(config: DapConfig, requested?: string, home: string = homeDirectory()): { readonly name: string; readonly adapter: DapAdapterConfig } {
  const name = requested?.trim() || config.default || Object.keys(config.adapters)[0]
  if (name === undefined || name === '') {
    throw new DapError(`No debug adapter is configured. Add one to ${dapConfigPath(home)}.`)
  }
  const adapter = config.adapters[name]
  if (adapter === undefined) {
    throw new DapError(`Unknown debug adapter "${name}". Configure it in ${dapConfigPath(home)}.`)
  }
  return { name, adapter }
}

/** One DAP response body. */
export type DapBody = Record<string, unknown>

/** A running debug adapter process. */
export class DapClient {
  private seq = 1
  private readonly pending = new Map<number, {
    readonly resolve: (body: DapBody) => void
    readonly reject: (error: Error) => void
    readonly timer: NodeJS.Timeout
  }>()
  private readonly eventHandlers = new Set<(event: string, body: unknown) => void>()
  private closed = false

  private constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly logger?: LoggerLike,
  ) {
    const read = createJsonRpcFrameReader(message => { this.dispatch(message) })
    child.stdin.on('error', (error: Error) => {
      this.closed = true
      this.failAll(new DapError(`debug adapter stdin failed: ${error.message}`))
    })
    child.stdout.on('data', (chunk: Buffer) => { read(chunk) })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => { this.logger?.debug?.(`dsh-pi dap stderr: ${chunk.trim()}`) })
    child.on('exit', (code, signal) => {
      this.closed = true
      this.failAll(new DapError(`debug adapter exited (${String(code ?? signal)})`))
    })
    child.on('error', (error: Error) => {
      this.closed = true
      this.failAll(error)
    })
  }

  /**
   * Spawn one adapter process (no handshake yet).
   * @param options - command, working directory and logger.
   * @returns the client.
   */
  static start(options: {
    readonly command: string
    readonly args?: readonly string[]
    readonly cwd: string
    readonly logger?: LoggerLike
  }): DapClient {
    const child = spawn(options.command, [...options.args ?? []], {
      cwd: options.cwd,
      env: scrubbedParentEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    }) as ChildProcessWithoutNullStreams
    return new DapClient(child, options.logger)
  }

  /** Send one request and await its response body. */
  request(command: string, args: unknown = {}, timeoutMs = DAP_REQUEST_TIMEOUT_MS): Promise<DapBody> {
    if (this.closed) return Promise.reject(new DapError('debug adapter is not running'))
    const seq = this.seq++
    return new Promise<DapBody>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq)
        reject(new DapError(`debug adapter did not answer ${command} within ${String(timeoutMs)} ms`))
      }, timeoutMs)
      this.pending.set(seq, { resolve, reject, timer })
      this.send({ seq, type: 'request', command, arguments: args })
    })
  }

  /** Subscribe to adapter events. */
  onEvent(handler: (event: string, body: unknown) => void): () => void {
    this.eventHandlers.add(handler)
    return () => { this.eventHandlers.delete(handler) }
  }

  /** Wait for one named event. */
  waitForEvent(name: string, timeoutMs = DAP_REQUEST_TIMEOUT_MS): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        unsubscribe()
        reject(new DapTimeoutError(`debug adapter did not send "${name}" within ${String(timeoutMs)} ms`))
      }, timeoutMs)
      const unsubscribe = this.onEvent((event, body) => {
        if (event !== name) return
        clearTimeout(timer)
        unsubscribe()
        resolve(body)
      })
    })
  }

  /**
   * Run the initialize/initialized handshake.
   *
   * The `initialized` waiter is cancelled when the request fails: a refused
   * handshake would otherwise leave an unobserved rejection armed for
   * `DAP_INITIALIZE_TIMEOUT_MS`, and Node turns that into a process exit long
   * after this call already reported the failure to the tool.
   * @param adapterType - adapter name sent as `adapterID`.
   */
  async initialize(adapterType: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    let unsubscribe = (): void => {}
    const initialized = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => {
        unsubscribe()
        reject(new DapError(`debug adapter did not send "initialized" within ${String(DAP_INITIALIZE_TIMEOUT_MS)} ms`))
      }, DAP_INITIALIZE_TIMEOUT_MS)
      unsubscribe = this.onEvent((event) => {
        if (event !== 'initialized') return
        clearTimeout(timer)
        unsubscribe()
        resolve()
      })
    })
    const cancel = (): void => {
      clearTimeout(timer)
      unsubscribe()
    }
    try {
      await this.request('initialize', {
        clientID: 'dsh-pi',
        clientName: 'dsh-pi',
        adapterID: adapterType,
        linesStartAt1: true,
        columnsStartAt1: true,
        pathFormat: 'path',
        supportsRunInTerminalRequest: false,
      }, DAP_INITIALIZE_TIMEOUT_MS)
      await initialized
    } catch (error: unknown) {
      cancel()
      throw error
    }
  }

  /** Send launch or attach and wait for the adapter's response. */
  async launch(request: 'launch' | 'attach', adapterType: string, args: Record<string, unknown>): Promise<void> {
    await this.request(request, { type: adapterType, ...args }, 60_000)
  }

  /** Tell the adapter configuration is complete. */
  async configurationDone(): Promise<void> {
    await this.request('configurationDone', {})
  }

  /** Disconnect and release the process. */
  async stop(): Promise<void> {
    if (this.closed) return
    try {
      await this.request('disconnect', { terminateDebuggee: true }, 5_000)
    } catch {
      // A dead adapter has nothing to disconnect.
    }
    this.closed = true
    const child = this.child
    if (child.exitCode === null && child.signalCode === null) {
      const timer = setTimeout(() => { child.kill('SIGKILL') }, 1_000)
      timer.unref()
      child.once('exit', () => { clearTimeout(timer) })
    }
    this.failAll(new DapError('debug adapter stopped'))
  }

  /** Write one frame. */
  private send(message: unknown): void {
    if (this.child.stdin.destroyed || !this.child.stdin.writable) return
    this.child.stdin.write(encodeJsonRpcFrame(message))
  }

  /** Route one message. */
  private dispatch(message: unknown): void {
    const record = typeof message === 'object' && message !== null ? message as Record<string, unknown> : undefined
    if (record === undefined) return
    if (record['type'] === 'response') {
      const requestSeq = record['request_seq']
      if (typeof requestSeq !== 'number') return
      const pending = this.pending.get(requestSeq)
      if (pending === undefined) return
      this.pending.delete(requestSeq)
      clearTimeout(pending.timer)
      if (record['success'] !== true) {
        const detail = typeof record['message'] === 'string' ? record['message'] : 'debug adapter request failed'
        pending.reject(new DapError(detail))
        return
      }
      const body = record['body']
      pending.resolve(typeof body === 'object' && body !== null ? body as DapBody : {})
      return
    }
    if (record['type'] !== 'event') return
    const event = record['event']
    if (typeof event !== 'string') return
    for (const handler of this.eventHandlers) {
      try {
        handler(event, record['body'])
      } catch (error: unknown) {
        this.logger?.warn?.(`dsh-pi: dap event handler failed: ${messageOf(error)}`)
      }
    }
  }

  /** Reject every pending request. */
  private failAll(error: Error): void {
    for (const [seq, pending] of this.pending) {
      this.pending.delete(seq)
      clearTimeout(pending.timer)
      pending.reject(error)
    }
  }
}

/** One debug session keyed by workspace and adapter. */
interface ManagedSession {
  readonly client: DapClient
  readonly adapter: DapAdapterConfig
  readonly adapterName: string
}

/** Lazily started debug adapters, one session per workspace and adapter. */
export class DapManager {
  private readonly sessions = new Map<string, ManagedSession>()

  constructor(
    private readonly config: DapConfig,
    private readonly logger?: LoggerLike,
  ) {}

  /**
   * Start (or replace) the session for one workspace and adapter.
   * @param cwd - workspace root.
   * @param requested - adapter name; defaults to the config default.
   * @returns the initialized session (not launched yet).
   */
  async start(cwd: string, requested?: string): Promise<ManagedSession> {
    const { name, adapter } = resolveAdapter(this.config, requested)
    const key = `${cwd}\u0000${name}`
    const existing = this.sessions.get(key)
    if (existing !== undefined) {
      this.sessions.delete(key)
      await existing.client.stop()
    }
    const client = DapClient.start({
      command: adapter.command,
      ...adapter.args === undefined ? {} : { args: adapter.args },
      cwd,
      ...this.logger === undefined ? {} : { logger: this.logger },
    })
    try {
      await client.initialize(adapter.type ?? name)
    } catch (error: unknown) {
      await client.stop()
      throw error instanceof DapError ? error : new DapError(`debug adapter could not initialize: ${messageOf(error)}`)
    }
    const session: ManagedSession = { client, adapter, adapterName: name }
    this.sessions.set(key, session)
    return session
  }

  /** The live session for one workspace and adapter. */
  session(cwd: string, requested?: string): ManagedSession {
    const { name } = resolveAdapter(this.config, requested)
    const session = this.sessions.get(`${cwd}\u0000${name}`)
    if (session === undefined) throw new DapError(`No active debug session for adapter "${name}". Run action=launch first.`)
    return session
  }

  /** Disconnect one session, if it exists. */
  async stop(cwd: string, requested?: string): Promise<void> {
    const { name } = resolveAdapter(this.config, requested)
    const key = `${cwd}\u0000${name}`
    const session = this.sessions.get(key)
    if (session === undefined) return
    this.sessions.delete(key)
    await session.client.stop()
  }

  /** Disconnect every session. */
  async dispose(): Promise<void> {
    const sessions = [...this.sessions.values()]
    this.sessions.clear()
    await Promise.all(sessions.map(async session => { await session.client.stop() }))
  }
}

/** Render DAP threads. */
export function formatThreads(body: DapBody): string {
  const threads = Array.isArray(body['threads']) ? body['threads'] : []
  if (threads.length === 0) return 'No threads.'
  return threads.map(thread => {
    const record = typeof thread === 'object' && thread !== null ? thread as Record<string, unknown> : {}
    return `#${String(record['id'] ?? '?')} ${String(record['name'] ?? 'thread')}`
  }).join('\n')
}

/** Render a DAP stack trace. */
export function formatStack(body: DapBody): string {
  const frames = Array.isArray(body['stackFrames']) ? body['stackFrames'] : []
  if (frames.length === 0) return 'No stack frames.'
  return frames.map(frame => {
    const record = typeof frame === 'object' && frame !== null ? frame as Record<string, unknown> : {}
    const source = typeof record['source'] === 'object' && record['source'] !== null
      ? record['source'] as Record<string, unknown>
      : {}
    const path = typeof source['path'] === 'string' ? source['path'] : String(record['name'] ?? '?')
    return `#${String(record['id'] ?? '?')} ${String(record['name'] ?? '?')} at ${path}:${String(record['line'] ?? '?')}:${String(record['column'] ?? '?')}`
  }).join('\n')
}

/** Render one scope's variables. */
export function formatVariables(scopeName: string, body: DapBody): string {
  const variables = Array.isArray(body['variables']) ? body['variables'] : []
  if (variables.length === 0) return `${scopeName}\n  (none)`
  const lines = variables.map(variable => {
    const record = typeof variable === 'object' && variable !== null ? variable as Record<string, unknown> : {}
    const type = typeof record['type'] === 'string' ? `: ${record['type']}` : ''
    return `  ${String(record['name'] ?? '?')} = ${String(record['value'] ?? '?')}${type}`
  })
  return `${scopeName}\n${lines.join('\n')}`
}

/** Render one evaluate result. */
export function formatEvaluate(body: DapBody): string {
  const result = body['result']
  if (result === undefined) return 'No result.'
  const type = typeof body['type'] === 'string' ? ` (${body['type']})` : ''
  return `${String(result)}${type}`
}

/** Render breakpoints from a setBreakpoints response. */
export function formatBreakpoints(body: DapBody): string {
  const breakpoints = Array.isArray(body['breakpoints']) ? body['breakpoints'] : []
  if (breakpoints.length === 0) return 'No breakpoints.'
  return breakpoints.map(breakpoint => {
    const record = typeof breakpoint === 'object' && breakpoint !== null ? breakpoint as Record<string, unknown> : {}
    const verified = record['verified'] === true ? 'verified' : 'unverified'
    const message = typeof record['message'] === 'string' ? ` · ${record['message']}` : ''
    return `line ${String(record['line'] ?? '?')} ${verified}${message}`
  }).join('\n')
}

/** Render one stopped event. */
export function formatStop(body: unknown): string {
  const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {}
  const reason = typeof record['reason'] === 'string' ? record['reason'] : 'stopped'
  const threadId = typeof record['threadId'] === 'number' ? record['threadId'] : undefined
  return `stopped (${reason})${threadId === undefined ? '' : ` · thread ${String(threadId)}`}`
}
