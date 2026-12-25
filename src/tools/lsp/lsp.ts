/**
 * Language-server client for the `lsp` tool.
 *
 * A small, self-contained LSP client: JSON-RPC framing over the server's
 * stdio, the initialize handshake, `textDocument/didOpen`, and the four
 * operations the tool exposes (hover, definition, references, diagnostics).
 * Servers are started lazily per workspace and language and reused until the
 * plugin unloads; a server command comes from the user's `~/.dsh-pi/lsp.json`
 * merged over built-in defaults, never from the repository, so a cloned repo
 * cannot pick which binary runs.
 *
 * @module dsh-pi/lsp
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import type { LoggerLike } from '../../shared/contracts/contracts.js'
import { createJsonRpcFrameReader, encodeJsonRpcFrame } from '../../app/jsonrpc.js'
import { homeDirectory, messageOf } from '../../shared/text/utils.js'

/** Default bound on one LSP request. */
export const LSP_REQUEST_TIMEOUT_MS = 15_000

/** Bound on waiting for publishDiagnostics after a document opens. */
export const LSP_DIAGNOSTICS_TIMEOUT_MS = 8_000

/** Bound on the initialize handshake. */
export const LSP_INITIALIZE_TIMEOUT_MS = 20_000

/** One language server command. */
export interface LspServerConfig {
  readonly command: string
  readonly args?: readonly string[]
  /** File extensions this server owns, each starting with a dot. */
  readonly extensions?: readonly string[]
  /** LSP languageId override; otherwise inferred from the extension. */
  readonly languageId?: string
  readonly initializationOptions?: unknown
}

/** Validated LSP configuration. */
export interface LspConfig {
  readonly servers: Readonly<Record<string, LspServerConfig>>
}

/** A language-server problem with a user-facing message. */
export class LspError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LspError'
  }
}

/** Servers tried when the user has no override for a language. */
export const DEFAULT_LSP_SERVERS: Readonly<Record<string, LspServerConfig>> = Object.freeze({
  typescript: {
    command: 'typescript-language-server',
    args: ['--stdio'],
    extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx'],
  },
  python: { command: 'pyright-langserver', args: ['--stdio'], extensions: ['.py', '.pyi'] },
  rust: { command: 'rust-analyzer', args: [], extensions: ['.rs'] },
  go: { command: 'gopls', args: [], extensions: ['.go'] },
})

/** User configuration path. */
export function lspConfigPath(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'lsp.json')
}

/**
 * Parse one LSP configuration file.
 * @param text - JSON text.
 * @returns validated servers plus per-entry problems.
 */
export function parseLspConfig(text: string): { readonly config: LspConfig; readonly errors: readonly string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    return { config: { servers: {} }, errors: [`lsp.json is not valid JSON: ${messageOf(error)}`] }
  }
  const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
  const raw = record?.['servers']
  if (typeof raw !== 'object' || raw === null) {
    return { config: { servers: {} }, errors: ['lsp.json needs a "servers" object'] }
  }
  const servers: Record<string, LspServerConfig> = {}
  const errors: string[] = []
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) {
      errors.push(`servers.${name} must be an object`)
      continue
    }
    const entry = value as Record<string, unknown>
    const command = entry['command']
    if (typeof command !== 'string' || command.trim() === '') {
      errors.push(`servers.${name} needs a non-empty "command"`)
      continue
    }
    const args = entry['args']
    if (args !== undefined && (!Array.isArray(args) || args.some(arg => typeof arg !== 'string'))) {
      errors.push(`servers.${name} "args" must be an array of strings`)
      continue
    }
    const extensions = entry['extensions']
    if (extensions !== undefined && (!Array.isArray(extensions) || extensions.some(ext => typeof ext !== 'string' || !ext.startsWith('.')))) {
      errors.push(`servers.${name} "extensions" must be an array of extensions starting with "."`)
      continue
    }
    const languageId = entry['languageId']
    if (languageId !== undefined && typeof languageId !== 'string') {
      errors.push(`servers.${name} "languageId" must be a string`)
      continue
    }
    servers[name] = {
      command: command.trim(),
      ...args === undefined ? {} : { args: args as string[] },
      ...extensions === undefined ? {} : { extensions: extensions as string[] },
      ...languageId === undefined ? {} : { languageId },
      ...entry['initializationOptions'] === undefined ? {} : { initializationOptions: entry['initializationOptions'] },
    }
  }
  return { config: { servers }, errors }
}

/**
 * Read the user configuration and merge it over the built-in defaults.
 * @param home - home directory (tests override it).
 * @returns the effective servers.
 */
export function readLspConfig(home: string = homeDirectory()): LspConfig {
  const path = lspConfigPath(home)
  const servers: Record<string, LspServerConfig> = { ...DEFAULT_LSP_SERVERS }
  if (!existsSync(path)) return { servers }
  try {
    const parsed = parseLspConfig(readFileSync(path, 'utf8'))
    return { servers: { ...servers, ...parsed.config.servers } }
  } catch {
    return { servers }
  }
}

/** The server that owns one file, if any. */
export function serverForFile(
  config: LspConfig,
  file: string,
): { readonly name: string; readonly server: LspServerConfig; readonly languageId: string } | undefined {
  const extension = extname(file).toLowerCase()
  for (const [name, server] of Object.entries(config.servers)) {
    if (server.extensions === undefined) continue
    if (!server.extensions.some(candidate => candidate.toLowerCase() === extension)) continue
    return { name, server, languageId: server.languageId ?? languageIdFor(extension) }
  }
  return undefined
}

/** LSP languageId for one extension. */
export function languageIdFor(extension: string): string {
  switch (extension.toLowerCase()) {
    case '.ts': return 'typescript'
    case '.tsx': return 'typescriptreact'
    case '.mts':
    case '.cts': return 'typescript'
    case '.js': return 'javascript'
    case '.jsx': return 'javascriptreact'
    case '.py':
    case '.pyi': return 'python'
    case '.rs': return 'rust'
    case '.go': return 'go'
    case '.c': return 'c'
    case '.h': return 'c'
    case '.cc':
    case '.cpp':
    case '.hpp': return 'cpp'
    case '.java': return 'java'
    case '.json': return 'json'
    case '.md': return 'markdown'
    default: return extension.replace(/^\./u, '') || 'plaintext'
  }
}

/** One language-server process. */
export class LspClient {
  private nextRequestId = 1
  private readonly pending = new Map<number, {
    readonly resolve: (value: unknown) => void
    readonly reject: (error: Error) => void
    readonly timer: NodeJS.Timeout
  }>()
  private readonly documentVersions = new Map<string, number>()
  private readonly notificationHandlers = new Set<(method: string, params: unknown) => void>()
  private closed = false

  /** Whether the underlying language server process has closed or exited. */
  get isClosed(): boolean {
    return this.closed
  }

  private constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly timeoutMs: number,
    private readonly logger?: LoggerLike,
  ) {
    const read = createJsonRpcFrameReader(message => { this.dispatch(message) })
    child.stdin.on('error', (error: Error) => {
      this.closed = true
      this.failAll(new LspError(`language server stdin failed: ${error.message}`))
    })
    child.stdout.on('data', (chunk: Buffer) => { read(chunk) })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => { this.logger?.debug?.(`dsh-pi lsp stderr: ${chunk.trim()}`) })
    child.on('exit', (code, signal) => {
      this.closed = true
      this.failAll(new LspError(`language server exited (${String(code ?? signal)})`))
    })
    child.on('error', (error: Error) => {
      this.closed = true
      this.failAll(error)
    })
  }

  /**
   * Spawn one server and complete the initialize handshake.
   * @param options - command, workspace root and timeout.
   * @returns a ready client.
   */
  static async start(options: {
    readonly command: string
    readonly args?: readonly string[]
    readonly cwd: string
    readonly rootUri: string
    readonly timeoutMs?: number
    readonly initializationOptions?: unknown
    readonly logger?: LoggerLike
  }): Promise<LspClient> {
    const child = spawn(options.command, [...options.args ?? []], {
      cwd: options.cwd,
      env: scrubbedParentEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    }) as ChildProcessWithoutNullStreams
    const client = new LspClient(child, options.timeoutMs ?? LSP_REQUEST_TIMEOUT_MS, options.logger)
    try {
      await client.request('initialize', {
        processId: process.pid,
        rootUri: options.rootUri,
        workspaceFolders: [{ uri: options.rootUri, name: basename(options.cwd) }],
        capabilities: {
          textDocument: {
            hover: { contentFormat: ['markdown', 'plaintext'] },
            definition: {},
            references: {},
            publishDiagnostics: {},
          },
        },
        ...options.initializationOptions === undefined ? {} : { initializationOptions: options.initializationOptions },
      }, LSP_INITIALIZE_TIMEOUT_MS)
      client.notify('initialized', {})
      return client
    } catch (error: unknown) {
      await client.stop()
      throw error
    }
  }

  /** Send one request and await its response. */
  request(method: string, params: unknown, timeoutMs = this.timeoutMs): Promise<unknown> {
    if (this.closed) return Promise.reject(new LspError('language server is not running'))
    const id = this.nextRequestId++
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new LspError(`language server did not answer ${method} within ${String(timeoutMs)} ms`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }

  /** Send one notification. */
  notify(method: string, params: unknown): void {
    if (this.closed) return
    this.send({ jsonrpc: '2.0', method, params })
  }

  /** Subscribe to server notifications. */
  onNotification(handler: (method: string, params: unknown) => void): () => void {
    this.notificationHandlers.add(handler)
    return () => { this.notificationHandlers.delete(handler) }
  }

  /** Track one opened document in LRU order and close the oldest past 128 open files. */
  private rememberDocument(uri: string, version: number): void {
    this.documentVersions.delete(uri)
    this.documentVersions.set(uri, version)
    while (this.documentVersions.size > 128) {
      const oldest = this.documentVersions.keys().next().value
      if (oldest === undefined) break
      this.documentVersions.delete(oldest)
      this.notify('textDocument/didClose', { textDocument: { uri: oldest } })
    }
  }

  /** Open one document once; later calls refresh its LRU position. */
  async openDocument(path: string, languageId: string): Promise<string> {
    const absolute = resolve(path)
    const uri = pathToFileURL(absolute).href
    const existing = this.documentVersions.get(uri)
    if (existing !== undefined) {
      this.rememberDocument(uri, existing)
      return uri
    }
    const text = readFileSync(absolute, 'utf8')
    this.notify('textDocument/didOpen', {
      textDocument: { uri, languageId, version: 1, text },
    })
    this.rememberDocument(uri, 1)
    return uri
  }

  /** Hover text at a 1-based position. */
  async hover(path: string, line: number, column: number, languageId: string): Promise<string> {
    const uri = await this.openDocument(path, languageId)
    const result = await this.request('textDocument/hover', {
      textDocument: { uri },
      position: { line: line - 1, character: column - 1 },
    })
    return formatHover(result)
  }

  /** Definitions at a 1-based position. */
  async definition(path: string, line: number, column: number, languageId: string): Promise<string> {
    const uri = await this.openDocument(path, languageId)
    const result = await this.request('textDocument/definition', {
      textDocument: { uri },
      position: { line: line - 1, character: column - 1 },
    })
    return formatLocations(result)
  }

  /** References at a 1-based position. */
  async references(path: string, line: number, column: number, languageId: string): Promise<string> {
    const uri = await this.openDocument(path, languageId)
    const result = await this.request('textDocument/references', {
      textDocument: { uri },
      position: { line: line - 1, character: column - 1 },
      context: { includeDeclaration: true },
    })
    return formatLocations(result)
  }

  /** Diagnostics published for one document after opening it. */
  async diagnostics(path: string, languageId: string, timeoutMs = LSP_DIAGNOSTICS_TIMEOUT_MS): Promise<string> {
    const absolute = resolve(path)
    const uri = pathToFileURL(absolute).href
    const text = readFileSync(absolute, 'utf8')
    return new Promise<string>((resolvePromise) => {
      const finish = (value: string): void => {
        clearTimeout(timer)
        unsubscribe()
        resolvePromise(value)
      }
      // Subscribe before opening so the first publish is not missed.
      const unsubscribe = this.onNotification((method, params) => {
        if (method !== 'textDocument/publishDiagnostics') return
        const record = typeof params === 'object' && params !== null ? params as Record<string, unknown> : {}
        if (record['uri'] !== uri) return
        finish(formatDiagnostics(params))
      })
      const timer = setTimeout(() => finish('No diagnostics published within the timeout.'), timeoutMs)
      const currentVersion = this.documentVersions.get(uri)
      if (currentVersion !== undefined) {
        const nextVersion = currentVersion + 1
        this.documentVersions.set(uri, nextVersion)
        this.notify('textDocument/didChange', {
          textDocument: { uri, version: nextVersion },
          contentChanges: [{ text }],
        })
        return
      }
      this.notify('textDocument/didOpen', { textDocument: { uri, languageId, version: 1, text } })
      this.rememberDocument(uri, 1)
    })
  }

  /** Shut the server down and release the process. */
  async stop(): Promise<void> {
    if (this.closed) return
    try {
      await this.request('shutdown', null, 2_000)
    } catch {
      // A server that cannot answer shutdown is killed below.
    }
    this.closed = true
    this.send({ jsonrpc: '2.0', method: 'exit', params: null })
    const child = this.child
    if (child.exitCode === null && child.signalCode === null) {
      const timer = setTimeout(() => { child.kill('SIGKILL') }, 1_000)
      timer.unref()
      child.once('exit', () => { clearTimeout(timer) })
    }
    this.failAll(new LspError('language server stopped'))
  }

  /** Write one JSON-RPC frame. */
  private send(message: unknown): void {
    if (this.child.stdin.destroyed || !this.child.stdin.writable) return
    this.child.stdin.write(encodeJsonRpcFrame(message))
  }

  /** Route one parsed message. */
  private dispatch(message: unknown): void {
    const record = typeof message === 'object' && message !== null ? message as Record<string, unknown> : undefined
    if (record === undefined) return
    const id = record['id']
    if (typeof id === 'number') {
      const pending = this.pending.get(id)
      if (pending === undefined) return
      this.pending.delete(id)
      clearTimeout(pending.timer)
      const error = record['error']
      if (typeof error === 'object' && error !== null) {
        const detail = (error as Record<string, unknown>)['message']
        pending.reject(new LspError(typeof detail === 'string' ? detail : 'language server error'))
        return
      }
      pending.resolve(record['result'])
      return
    }
    const method = record['method']
    if (typeof method !== 'string') return
    for (const handler of this.notificationHandlers) {
      try {
        handler(method, record['params'])
      } catch (error: unknown) {
        this.logger?.warn?.(`dsh-pi: lsp notification handler failed: ${messageOf(error)}`)
      }
    }
  }

  /** Reject every pending request. */
  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id)
      clearTimeout(pending.timer)
      pending.reject(error)
    }
  }
}

/** Render an LSP hover result as text. */
export function formatHover(result: unknown): string {
  const record = typeof result === 'object' && result !== null ? result as Record<string, unknown> : undefined
  const contents = record?.['contents']
  if (contents === undefined || contents === null) return 'No hover information.'
  return renderMarkup(contents).trim() || 'No hover information.'
}

/** Render one hover contents value (string, MarkupContent, or array). */
function renderMarkup(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(renderMarkup).filter(text => text !== '').join('\n\n')
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    const text = record['value'] ?? record['text']
    if (typeof text === 'string') return text
  }
  return ''
}

/** Render locations from definition/references results. */
export function formatLocations(result: unknown): string {
  const items = Array.isArray(result) ? result : result === null || result === undefined ? [] : [result]
  const lines: string[] = []
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    const uri = typeof record['uri'] === 'string'
      ? record['uri']
      : typeof record['targetUri'] === 'string' ? record['targetUri'] : undefined
    if (uri === undefined) continue
    const range = (record['range'] ?? record['targetRange']) as Record<string, unknown> | undefined
    const start = typeof range === 'object' && range !== null ? range['start'] as Record<string, unknown> | undefined : undefined
    const line = typeof start?.['line'] === 'number' ? start['line'] + 1 : 1
    const character = typeof start?.['character'] === 'number' ? start['character'] + 1 : 1
    let path = uri
    try {
      path = fileURLToPath(uri)
    } catch {
      // Keep a non-file URI as-is.
    }
    lines.push(`${path}:${String(line)}:${String(character)}`)
  }
  return lines.length === 0 ? 'No locations.' : lines.join('\n')
}

/** Render diagnostics from one publishDiagnostics notification. */
export function formatDiagnostics(params: unknown): string {
  const record = typeof params === 'object' && params !== null ? params as Record<string, unknown> : {}
  const diagnostics = Array.isArray(record['diagnostics']) ? record['diagnostics'] : []
  if (diagnostics.length === 0) return 'No diagnostics.'
  const lines: string[] = []
  for (const item of diagnostics) {
    if (typeof item !== 'object' || item === null) continue
    const diagnostic = item as Record<string, unknown>
    const range = diagnostic['range'] as Record<string, unknown> | undefined
    const start = typeof range === 'object' && range !== null ? range['start'] as Record<string, unknown> | undefined : undefined
    const line = typeof start?.['line'] === 'number' ? start['line'] + 1 : 1
    const character = typeof start?.['character'] === 'number' ? start['character'] + 1 : 1
    const severity = typeof diagnostic['severity'] === 'number'
      ? (['error', 'warning', 'information', 'hint'][diagnostic['severity'] - 1] ?? 'info')
      : 'info'
    const source = typeof diagnostic['source'] === 'string' ? ` (${diagnostic['source']})` : ''
    lines.push(`${String(line)}:${String(character)} ${severity}${source}: ${String(diagnostic['message'] ?? '')}`)
  }
  return lines.join('\n')
}

/** One running server keyed by workspace and language. */
interface ManagedClient {
  readonly client: LspClient
  readonly languageId: string
  readonly serverName: string
}

/** Lazily started, reused language servers. */
export class LspManager {
  private readonly clients = new Map<string, Promise<ManagedClient>>()

  constructor(
    private readonly config: LspConfig,
    private readonly logger?: LoggerLike,
  ) {}

  /**
   * The client that owns one file, starting it on first use.
   * @param cwd - workspace root.
   * @param file - file path (absolute or relative to `cwd`).
   * @returns the client plus the languageId and server name.
   */
  async clientFor(cwd: string, file: string): Promise<ManagedClient> {
    const absolute = isAbsolute(file) ? file : resolve(cwd, file)
    const found = serverForFile(this.config, absolute)
    if (found === undefined) {
      throw new LspError(`No LSP server is configured for "${extname(absolute) || absolute}". Add one to ${lspConfigPath()}.`)
    }
    const key = `${cwd}\u0000${found.name}`
    for (;;) {
      const cached = this.clients.get(key)
      if (cached === undefined) {
        const started = LspClient.start({
          command: found.server.command,
          ...found.server.args === undefined ? {} : { args: found.server.args },
          cwd,
          rootUri: pathToFileURL(cwd).href,
          ...found.server.initializationOptions === undefined ? {} : { initializationOptions: found.server.initializationOptions },
          ...this.logger === undefined ? {} : { logger: this.logger },
        }).then(client => ({
          client,
          languageId: found.languageId,
          serverName: found.name,
        })).catch((error: unknown) => {
          if (this.clients.get(key) === started) this.clients.delete(key)
          throw error instanceof LspError ? error : new LspError(`${found.server.command} could not start: ${messageOf(error)}`)
        })
        this.clients.set(key, started)
        return started
      }
      const existing = await cached.catch(() => undefined)
      if (existing !== undefined && !existing.client.isClosed) return existing
      if (this.clients.get(key) === cached) this.clients.delete(key)
    }
  }

  /** Stop every running server. */
  async dispose(): Promise<void> {
    const running = [...this.clients.values()]
    this.clients.clear()
    await Promise.all(running.map(async pending => {
      try {
        const managed = await pending
        await managed.client.stop()
      } catch {
        // A server that never started has nothing to stop.
      }
    }))
  }
}
