/**
 * DevLex MCP client for the `devlex` tool.
 *
 * Connects to the DevLex terminology service over MCP stdio: a
 * newline-delimited JSON-RPC 2.0 handshake (`initialize` +
 * `notifications/initialized`), `tools/list` discovery and `tools/call` for
 * `resolve_term`. Server configuration comes from `~/.dsh-pi/devlex.json`
 * (flat or `mcpServers.devlex`) or a `DEVLEX_ROOT` checkout, never from the
 * repository. The client is started lazily on the first tool call and reused
 * until the plugin unloads.
 *
 * @module dsh-pi/devlex
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import type { LoggerLike } from '../../shared/contracts/contracts.js'
import { isRecord } from '../../shared/contracts/guards.js'
import { homeDirectory, messageOf } from '../../shared/text/utils.js'
import { pluginVersion } from '../../shared/config/version.js'

/** MCP protocol revision sent during initialize. */
export const DEVLEX_PROTOCOL_VERSION = '2024-11-05'

/** Default timeout for one MCP request. */
export const DEVLEX_REQUEST_TIMEOUT_MS = 60_000

/** DevLex MCP tool name. */
export const DEVLEX_MCP_TOOL = 'resolve_term'

/** Model-facing tool name. */
export const DEVLEX_TOOL_NAME = 'devlex'

/** DevLex catalog domains accepted by `resolve_term`. */
export const DEVLEX_DOMAINS = [
  'ai_agent',
  'community_slang',
  'frontend_architecture',
  'software_engineering',
  'ui_ux',
  'visual_design',
] as const

/** One DevLex catalog domain. */
export type DevlexDomain = (typeof DEVLEX_DOMAINS)[number]

/** DevLex retrieval modes accepted by `resolve_term`. */
export const DEVLEX_MODES = ['resolve', 'reverse'] as const

/** One DevLex retrieval mode. */
export type DevlexMode = (typeof DEVLEX_MODES)[number]

/** Validated DevLex MCP server configuration. */
export interface DevlexServerConfig {
  /** Executable that launches the DevLex MCP server. */
  readonly command: string
  /** Arguments passed directly, without shell interpolation. */
  readonly args?: readonly string[]
  /** Extra environment variables merged over the scrubbed ambient environment. */
  readonly env?: Readonly<Record<string, string>>
  /** Working directory for the server process. */
  readonly cwd?: string
  /** Per-request timeout in milliseconds. */
  readonly timeoutMs?: number
}

/** Parsed DevLex configuration. */
export interface DevlexConfig {
  readonly server?: DevlexServerConfig
  /** Problems found while reading `~/.dsh-pi/devlex.json`; surfaced on first use. */
  readonly errors?: readonly string[]
}

/** A DevLex MCP problem with a user-facing message. */
export class DevlexError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DevlexError'
  }
}

/** User configuration path. */
export function devlexConfigPath(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'devlex.json')
}

function parseServerEntry(value: unknown, label: string): {
  readonly server?: DevlexServerConfig
  readonly errors: readonly string[]
} {
  if (!isRecord(value)) return { errors: [`${label} must be an object`] }
  const errors: string[] = []
  const command = value['command']
  if (typeof command !== 'string' || command.trim() === '') {
    errors.push(`${label} needs a non-empty "command"`)
  }
  const args = value['args']
  if (args !== undefined && (!Array.isArray(args) || args.some(arg => typeof arg !== 'string'))) {
    errors.push(`${label} "args" must be an array of strings`)
  }
  const env = value['env']
  if (env !== undefined) {
    if (!isRecord(env) || Object.values(env).some(entry => typeof entry !== 'string')) {
      errors.push(`${label} "env" must be an object of string values`)
    }
  }
  const cwd = value['cwd']
  if (cwd !== undefined && (typeof cwd !== 'string' || cwd.trim() === '')) {
    errors.push(`${label} "cwd" must be a non-empty string`)
  }
  const timeoutMs = value['timeoutMs']
  if (timeoutMs !== undefined && (
    typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || !Number.isInteger(timeoutMs)
    || timeoutMs < 100 || timeoutMs > 600_000
  )) {
    errors.push(`${label} "timeoutMs" must be an integer between 100 and 600000`)
  }
  if (errors.length > 0 || typeof command !== 'string') return { errors }
  return {
    server: {
      command: command.trim(),
      ...args === undefined ? {} : { args: args as string[] },
      ...env === undefined ? {} : { env: env as Record<string, string> },
      ...cwd === undefined ? {} : { cwd: cwd as string },
      ...timeoutMs === undefined ? {} : { timeoutMs: timeoutMs as number },
    },
    errors,
  }
}

/**
 * Parse one DevLex configuration file.
 * Accepts either a flat server entry or `{ "mcpServers": { "devlex": {...} } }`.
 * @param text - JSON text.
 * @returns the parsed configuration plus problems.
 */
export function parseDevlexConfig(text: string): { readonly config: DevlexConfig; readonly errors: readonly string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    return { config: {}, errors: [`devlex.json is not valid JSON: ${messageOf(error)}`] }
  }
  if (!isRecord(parsed)) return { config: {}, errors: ['devlex.json must be a JSON object'] }
  if (parsed['mcpServers'] !== undefined) {
    const servers = parsed['mcpServers']
    if (!isRecord(servers)) return { config: {}, errors: ['devlex.json "mcpServers" must be an object'] }
    const entry = servers['devlex']
    if (entry === undefined) return { config: {}, errors: ['devlex.json needs "mcpServers.devlex"'] }
    const result = parseServerEntry(entry, 'mcpServers.devlex')
    return { config: result.server === undefined ? {} : { server: result.server }, errors: result.errors }
  }
  const result = parseServerEntry(parsed, 'devlex.json')
  return { config: result.server === undefined ? {} : { server: result.server }, errors: result.errors }
}

/** Derive the documented DevLex checkout server configuration. */
function configFromRoot(root: string): DevlexConfig {
  const python = process.platform === 'win32'
    ? join(root, '.venv', 'Scripts', 'python.exe')
    : join(root, '.venv', 'bin', 'python')
  return {
    server: {
      command: python,
      args: ['-m', 'devlex_ml.mcp_server', '--db', join(root, 'artifacts', 'devlex.sqlite')],
      env: { PYTHONPATH: join(root, 'python') },
      cwd: root,
    },
  }
}

/**
 * Read the user DevLex configuration.
 * The user file wins over a `DEVLEX_ROOT` checkout fallback.
 * @param home - home directory (tests override it).
 * @param env - environment to read (defaults to `process.env`).
 * @returns the effective configuration; empty when neither source is available.
 */
export function readDevlexConfig(
  home: string = homeDirectory(),
  env: NodeJS.ProcessEnv = process.env,
): DevlexConfig {
  const path = devlexConfigPath(home)
  if (existsSync(path)) {
    try {
      const parsed = parseDevlexConfig(readFileSync(path, 'utf8'))
      return parsed.errors.length === 0 ? parsed.config : { ...parsed.config, errors: parsed.errors }
    } catch (error: unknown) {
      return { errors: [`could not read ${path}: ${messageOf(error)}`] }
    }
  }
  const root = env['DEVLEX_ROOT']?.trim()
  return root !== undefined && root !== '' ? configFromRoot(root) : {}
}

interface PendingRequest {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: NodeJS.Timeout
  readonly cleanup: () => void
}

function textFromContent(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string') {
      parts.push(block['text'])
    }
  }
  return parts.join('\n')
}

/**
 * One connection to a DevLex MCP stdio server.
 */
export class DevlexMcpClient {
  private nextId = 1
  private readonly pending = new Map<number, PendingRequest>()
  private closed = false
  private stdoutBuffer = ''

  private constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly timeoutMs: number,
    private readonly logger?: LoggerLike,
  ) {
    this.child.stdin.on('error', (error: Error) => {
      this.failAll(new DevlexError(`DevLex MCP stdin failed: ${error.message}`))
    })
    this.child.stdout.setEncoding('utf8')
    this.child.stdout.on('data', (chunk: string) => {
      this.stdoutBuffer += chunk
      for (;;) {
        const newline = this.stdoutBuffer.indexOf('\n')
        if (newline === -1) break
        const line = this.stdoutBuffer.slice(0, newline).replace(/\r$/u, '')
        this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1)
        if (line.trim() === '') continue
        let message: unknown
        try {
          message = JSON.parse(line)
        } catch {
          this.logger?.debug?.(`dsh-pi devlex: ignored malformed MCP line: ${line.slice(0, 200)}`)
          continue
        }
        this.dispatch(message)
      }
    })
    this.child.stderr.setEncoding('utf8')
    this.child.stderr.on('data', (chunk: string) => {
      this.logger?.debug?.(`dsh-pi devlex stderr: ${chunk.trim()}`)
    })
    this.child.on('error', (error: Error) => {
      this.closed = true
      this.failAll(new DevlexError(`DevLex MCP server failed to start: ${error.message}`, { cause: error }))
    })
    this.child.on('exit', (code, signal) => {
      this.closed = true
      this.failAll(new DevlexError(`DevLex MCP server exited (${String(code ?? signal)})`))
    })
  }

  /** Whether the underlying server process has closed. */
  get isClosed(): boolean {
    return this.closed
  }

  /**
   * Start one server, complete the MCP handshake and verify `resolve_term`.
   * @param config - validated server configuration.
   * @param logger - host logger for stderr/debug output.
   * @returns the ready client.
   */
  static async start(config: DevlexServerConfig, logger?: LoggerLike): Promise<DevlexMcpClient> {
    const child = spawn(config.command, [...config.args ?? []], {
      cwd: config.cwd,
      env: { ...scrubbedParentEnv(), ...config.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    }) as ChildProcessWithoutNullStreams
    const client = new DevlexMcpClient(child, config.timeoutMs ?? DEVLEX_REQUEST_TIMEOUT_MS, logger)
    try {
      const initialized = await client.request('initialize', {
        protocolVersion: DEVLEX_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'dsh-pi', version: pluginVersion() },
      })
      if (!isRecord(initialized)) throw new DevlexError('DevLex MCP initialize returned a non-object result')
      client.notify('notifications/initialized', {})
      const listed = await client.request('tools/list', {})
      const tools = isRecord(listed) && Array.isArray(listed['tools']) ? listed['tools'] : []
      if (!tools.some(tool => isRecord(tool) && tool['name'] === DEVLEX_MCP_TOOL)) {
        throw new DevlexError(`DevLex MCP server does not expose the "${DEVLEX_MCP_TOOL}" tool`)
      }
      return client
    } catch (error: unknown) {
      await client.close()
      throw error instanceof DevlexError ? error : new DevlexError(messageOf(error), { cause: error })
    }
  }

  private dispatch(message: unknown): void {
    if (!isRecord(message)) return
    const id = message['id']
    if (typeof id === 'number') {
      const pending = this.pending.get(id)
      if (pending !== undefined) {
        this.pending.delete(id)
        pending.cleanup()
        const error = message['error']
        if (isRecord(error)) {
          const text = typeof error['message'] === 'string' ? error['message'] : JSON.stringify(error)
          const code = typeof error['code'] === 'number' ? ` (${String(error['code'])})` : ''
          pending.reject(new DevlexError(`DevLex MCP error${code}: ${text}`))
        } else {
          pending.resolve(message['result'])
        }
      }
      return
    }
    if (typeof message['method'] === 'string' && message['id'] !== undefined) {
      this.write({
        jsonrpc: '2.0',
        id: message['id'],
        error: { code: -32601, message: `Method not found: ${message['method']}` },
      })
    }
  }

  private write(message: Record<string, unknown>): void {
    if (this.closed) return
    try {
      this.child.stdin.write(JSON.stringify(message) + '\n')
    } catch {
      this.failAll(new DevlexError('DevLex MCP server stdin is closed'))
    }
  }

  private notify(method: string, params: Record<string, unknown>): void {
    this.write({ jsonrpc: '2.0', method, params })
  }

  private request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number = this.timeoutMs,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (this.closed) return Promise.reject(new DevlexError('DevLex MCP client is closed'))
    if (signal?.aborted) return Promise.reject(new DevlexError(`DevLex MCP request "${method}" was aborted`))
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      const removeAbort = (): void => {
        signal?.removeEventListener('abort', onAbort)
      }
      const timer = setTimeout(() => {
        const pending = this.pending.get(id)
        if (pending === undefined) return
        this.pending.delete(id)
        pending.cleanup()
        reject(new DevlexError(`DevLex MCP request "${method}" timed out after ${String(timeoutMs)} ms`))
      }, timeoutMs)
      timer.unref()
      const onAbort = (): void => {
        const pending = this.pending.get(id)
        if (pending === undefined) return
        this.pending.delete(id)
        pending.cleanup()
        reject(new DevlexError(`DevLex MCP request "${method}" was aborted`))
      }
      const cleanup = (): void => {
        clearTimeout(timer)
        removeAbort()
      }
      this.pending.set(id, { resolve, reject, timer, cleanup })
      signal?.addEventListener('abort', onAbort, { once: true })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  /**
   * Call one MCP tool and return its structured content.
   * @param name - raw MCP tool name.
   * @param args - tool arguments.
   * @param signal - optional cancellation.
   * @returns the tool's structured content, or parsed text content.
   */
  async callTool(
    name: string,
    args: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const result = await this.request('tools/call', { name, arguments: args }, this.timeoutMs, signal)
    if (!isRecord(result)) throw new DevlexError(`DevLex MCP tool "${name}" returned a non-object result`)
    if (result['isError'] === true) {
      const text = textFromContent(result['content'])
      throw new DevlexError(`DevLex MCP tool "${name}" failed: ${text === '' ? 'unknown error' : text}`)
    }
    if (isRecord(result['structuredContent'])) return result['structuredContent']
    const text = textFromContent(result['content'])
    if (text !== '') {
      try {
        const parsed: unknown = JSON.parse(text)
        if (isRecord(parsed)) return parsed
      } catch {
        // Fall back to raw text below.
      }
      return { text }
    }
    throw new DevlexError(`DevLex MCP tool "${name}" returned no content`)
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.cleanup()
      pending.reject(error)
    }
    this.pending.clear()
  }

  /** Close stdin, terminate the child and reject pending requests. */
  async close(): Promise<void> {
    const exited = (): boolean =>
      this.child.exitCode !== null || this.child.signalCode !== null || this.child.pid === undefined
    if (this.closed && exited()) return
    this.closed = true
    this.failAll(new DevlexError('DevLex MCP client is closed'))
    try {
      this.child.stdin.end()
    } catch {
      // The child may already have closed stdin.
    }
    if (!exited()) {
      try {
        this.child.kill()
      } catch {
        // Already gone.
      }
      await new Promise<void>(resolve => {
        if (exited()) {
          resolve()
          return
        }
        const timer = setTimeout(() => {
          if (!exited()) {
            try {
              this.child.kill('SIGKILL')
            } catch {
              // Already gone.
            }
          }
          resolve()
        }, 1_000)
        timer.unref()
        this.child.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
  }
}

/**
 * Lazy DevLex MCP connection manager.
 */
export class DevlexManager {
  private client: DevlexMcpClient | undefined
  private starting: Promise<DevlexMcpClient> | undefined
  private disposed = false

  constructor(
    private readonly config: DevlexConfig,
    private readonly logger?: LoggerLike,
  ) {}

  private async start(): Promise<DevlexMcpClient> {
    const server = this.config.server
    if (server === undefined) {
      const problems = this.config.errors ?? []
      if (problems.length > 0) {
        throw new DevlexError(`Invalid DevLex configuration in ${devlexConfigPath()}: ${problems.join('; ')}`)
      }
      throw new DevlexError(
        `No DevLex MCP server is configured. Create ${devlexConfigPath()} with a "command" `
        + '(and optional "args", "env", "cwd", "timeoutMs"), or set DEVLEX_ROOT to a DevLex checkout.',
      )
    }
    const client = await DevlexMcpClient.start(server, this.logger)
    if (this.disposed) {
      await client.close()
      throw new DevlexError('DevLex manager is disposed')
    }
    this.client = client
    return client
  }

  /** Return the shared client, starting it on first use. */
  async clientFor(): Promise<DevlexMcpClient> {
    if (this.disposed) throw new DevlexError('DevLex manager is disposed')
    if (this.client !== undefined && !this.client.isClosed) return this.client
    this.client = undefined
    if (this.starting === undefined) {
      this.starting = this.start().finally(() => {
        this.starting = undefined
      })
    }
    return await this.starting
  }

  /**
   * Resolve one query through DevLex's `resolve_term` MCP tool.
   * @param args - `resolve_term` arguments.
   * @param signal - optional cancellation.
   * @returns structured DevLex response.
   */
  async resolveTerm(
    args: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const client = await this.clientFor()
    try {
      return await client.callTool(DEVLEX_MCP_TOOL, args, signal)
    } catch (error: unknown) {
      if (client.isClosed) this.client = undefined
      throw error
    }
  }

  /** Tear down the server process and reject pending requests. */
  async dispose(): Promise<void> {
    this.disposed = true
    const client = this.client
    this.client = undefined
    if (client !== undefined) await client.close()
    const starting = this.starting
    if (starting !== undefined) {
      try {
        const pending = await starting
        await pending.close()
      } catch {
        // Startup failure is already reported to the caller.
      }
    }
  }
}
