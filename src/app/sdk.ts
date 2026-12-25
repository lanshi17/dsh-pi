/**
 * In-process client for a `dsh-pi sdk` runtime over newline-delimited JSON-RPC.
 *
 * The client owns the subprocess, spawns the dsh-pi launcher in its SDK
 * stdio mode, drives sessions through the same wire protocol as DSH SDK
 * clients, and reaps the child on close. `DshPiHarness` is the high-level
 * run API; `DshPiClient` exposes the protocol directly.
 *
 * @module dsh-pi/sdk
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, extname, isAbsolute, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'

/** Retained stderr lines used to diagnose an unexpected runtime death. */
const STDERR_TAIL_LIMIT = 400
/** Grace for the runtime's stdio streams to settle after its exit edge. */
const STREAM_SETTLE_MS = 100
/** Default launcher-reported provider when no saved route exists. */
const DEFAULT_PROVIDER = 'deepseek-official'
/** Default launcher-reported model when no saved route exists. */
const DEFAULT_MODEL = 'deepseek-flash'

/** A JSON-RPC error response, preserving the wire `code` and optional `data`. */
export class JsonRpcResponseError extends Error {
  /**
   * @param code - the wire error code, or `undefined` when the peer sent none.
   * @param message - the wire error message.
   * @param data - the optional structured error payload, verbatim.
   */
  constructor(readonly code: number | undefined, message: string, readonly data?: unknown) {
    super(message)
    this.name = 'JsonRpcResponseError'
  }
}

/** The runtime subprocess is gone or unusable. */
export class TransportClosedError extends Error {
  /** @param message - the failure description, including any stderr tail. */
  constructor(message: string) {
    super(message)
    this.name = 'TransportClosedError'
  }
}

/** A request exceeded its configured timeout. */
export class RequestTimeoutError extends Error {
  /** @param message - which method timed out. */
  constructor(message: string) {
    super(message)
    this.name = 'RequestTimeoutError'
  }
}

/** The runtime answered outside its documented JSON-RPC protocol. */
export class SdkProtocolError extends Error {
  /** @param message - the protocol violation description. */
  constructor(message: string) {
    super(message)
    this.name = 'SdkProtocolError'
  }
}

/** Inline raster input admitted into the runtime's durable attachment store. */
export interface SdkEncodedImageBlock {
  type: 'image'
  /** Canonical base64-encoded raster bytes. */
  data: string
  /** Declared raster MIME type, verified during admission. */
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  /** Optional display name; never interpreted as a filesystem path. */
  name?: string
}

/** One durable text block accepted by `session/query` and `session/prompt`. */
export interface SdkTextBlock {
  type: 'text'
  text: string
}

/** One durable content block accepted by the SDK wire protocol. */
export interface SdkDurableContentBlock {
  type: string
  [key: string]: unknown
}

/** Input accepted by the high-level run API and the runtime's native input router. */
export type SdkPromptContentBlock = SdkTextBlock | SdkEncodedImageBlock | SdkDurableContentBlock

/** One server-to-client notification as received off the wire. */
export interface HarnessNotification {
  /** The JSON-RPC notification method name. */
  method: string
  /** The raw params object. */
  params: Record<string, unknown>
}

/** Predicate deciding whether a subscription receives a notification. */
export type NotificationFilter = (notification: HarnessNotification) => boolean

/** One session-log event delivered through `session.event`. */
export interface SdkSessionEvent {
  type: string
  data?: unknown
  [key: string]: unknown
}

/** One question in a runtime `user-question/ask` request. */
export interface SdkUserQuestion {
  id: string
  question: string
  detail?: string
  header?: string
  options?: { label: string; description?: string }[]
  multiSelect?: boolean
  [key: string]: unknown
}

/** Runtime-to-host request for one SDK-owned Session's structured user input. */
export interface SdkUserQuestionRequest {
  requestId: string
  sessionId: string
  questions: SdkUserQuestion[]
}

/** Answer to one question. */
export interface SdkUserQuestionAnswer {
  id: string
  selected: string[]
  custom?: string
}

/** Host answers or an explicit user dismissal; dismissal never means approval. */
export type SdkUserQuestionResult = { answers: SdkUserQuestionAnswer[] } | { cancelled: true }

/** Launch and timeout options for {@link DshPiClient}. */
export interface DshPiClientOptions {
  /** dsh-pi executable or launcher path; omitted resolves this package's `bin/dsh-pi`. */
  dshPiBin?: string
  /** Ordered per-launch DSH patch overlays, relative to the caller's working directory. */
  patches?: string[]
  /** Working directory for the dsh-pi process itself. */
  processCwd?: string
  /**
   * Complete child environment, read when {@link DshPiClient.start} spawns.
   * `undefined` inherits the parent environment; an object replaces it
   * entirely, so callers own credential and `PATH` policy.
   */
  env?: NodeJS.ProcessEnv
  /** Answer or dismiss runtime questions; observe the signal to release host work on cancellation. */
  onUserQuestion?: (request: SdkUserQuestionRequest, context: { signal: AbortSignal }) => Promise<SdkUserQuestionResult>
  /** Bound (ms) on the initial profile handshake (default 10000). */
  initializeTimeoutMs?: number
  /** Per-request timeout (ms); `undefined` waits indefinitely. */
  requestTimeoutMs?: number
  /** Bound (ms) on the protocol `shutdown` exchange inside `close()` (default 1000). */
  shutdownTimeoutMs?: number
  /** Grace (ms) for stdin-EOF quiesce during `close()` (default 6000). */
  disposeEofGraceMs?: number
  /** Termination confirmation window (ms) after SIGTERM/SIGKILL (default 3000). */
  disposeGraceMs?: number
}

/** Options for the high-level {@link DshPiHarness} wrapper. */
export interface DshPiHarnessOptions extends DshPiClientOptions {
  /** Workspace cwd recorded on every SDK-created session (default: process cwd). */
  cwd?: string
  /** Provider route for SDK-created agents; omitted uses the saved dsh-pi default. */
  provider?: string
  /** Model for SDK-created agents; omitted uses the saved dsh-pi default. */
  model?: string
  /** Adapter-owned reasoning effort for the selected provider/model route. */
  reasoningEffort?: string
  /** Maximum output tokens for each conversation-model request. */
  maxTokens?: number
  /** Enable server approval requests; install `client.onRequest()` after `start()` and before `harness.start()`. */
  approvalRequests?: boolean
}

/** Result of one SDK input, including the model activity or native operation it owns. */
export interface RunResult {
  /** The session the activity ran on. */
  sessionId: string
  /** Final assistant text, native state-only result text, or a failure diagnostic. */
  finalResponse: string
  /** Model turn ending or native operation outcome; null when no terminal reason was recorded. */
  finishReason: string | null
  /** Every `session.event` payload for the root session, in wire order. */
  events: SdkSessionEvent[]
  /** Every notification for the root session and discovered descendants, in wire order. */
  notifications: HarnessNotification[]
}

/** Per-run Session identity, prompt time zone, and notification observer. */
export interface RunOptions {
  /** Session id to run on; omitted mints a fresh session per call. */
  sessionId?: string
  /** User time zone for a prompt: UTC or IANA Area/Location. Omitted: the runtime samples its process zone. */
  timeZone?: string
  /** Observe the input's Session-tree activity in wire order until completion. */
  onNotification?: (notification: HarnessNotification) => void
}

/** One subscription handle returned by {@link DshPiClient.subscribe}. */
export interface NotificationSubscription extends AsyncIterable<HarnessNotification> {
  /** Await the next matching notification. */
  next(): Promise<HarnessNotification>
  /** Drain one already-delivered notification without waiting. */
  tryNext(): HarnessNotification | undefined
  /** Detach from the client; queued items drop and pending waiters reject. */
  close(): void
}

interface SubscriptionState {
  readonly queue: HarnessNotification[]
  readonly waiters: { resolve: (item: HarnessNotification) => void; reject: (error: Error) => void }[]
  readonly filter: NotificationFilter | undefined
  failure: Error | undefined
}

class NotificationSubscriptionImpl implements NotificationSubscription {
  constructor(
    private readonly state: SubscriptionState,
    private readonly unsubscribe: () => void,
  ) {}

  next(): Promise<HarnessNotification> {
    const queued = this.state.queue.shift()
    if (queued !== undefined) return Promise.resolve(queued)
    if (this.state.failure !== undefined) return Promise.reject(this.state.failure)
    return new Promise((resolvePromise, reject) => {
      this.state.waiters.push({ resolve: resolvePromise, reject })
    })
  }

  tryNext(): HarnessNotification | undefined {
    return this.state.queue.shift()
  }

  close(): void {
    this.unsubscribe()
    this.state.queue.length = 0
    this.fail(new TransportClosedError('notification subscription closed'))
  }

  fail(error: Error): void {
    this.state.failure ??= error
    for (const waiter of this.state.waiters.splice(0)) waiter.reject(this.state.failure)
  }

  push(notification: HarnessNotification): void {
    let matches: boolean
    try {
      matches = this.state.filter === undefined || this.state.filter(notification)
    } catch (error) {
      this.unsubscribe()
      this.fail(error instanceof Error ? error : new Error(String(error)))
      return
    }
    if (!matches) return
    const waiter = this.state.waiters.shift()
    if (waiter !== undefined) waiter.resolve(notification)
    else this.state.queue.push(notification)
  }

  async * [Symbol.asyncIterator](): AsyncIterator<HarnessNotification> {
    for (;;) yield await this.next()
  }
}

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

type RequestHandler = (method: string, params: Record<string, unknown>) => Promise<unknown>
type NotificationHandler = (method: string, params: Record<string, unknown>) => void

class LineTransport {
  private buffer = ''
  private readonly decoder = new StringDecoder('utf8')
  private readonly pending = new Map<string, PendingRequest>()
  private requestHandler: RequestHandler | undefined
  private notificationHandler: NotificationHandler | undefined
  private failure: Error | undefined

  constructor(private readonly child: ChildProcess) {}

  start(): void {
    const stdout = this.child.stdout
    if (stdout === null) throw new TransportClosedError('dsh-pi SDK runtime has no stdout')
    stdout.on('data', this.onData)
    stdout.on('end', this.onEnd)
  }

  onRequest(handler: RequestHandler): void {
    this.requestHandler = handler
  }

  onNotification(handler: NotificationHandler): void {
    this.notificationHandler = handler
  }

  request(method: string, params: object, signal?: AbortSignal): Promise<unknown> {
    if (this.failure !== undefined) return Promise.reject(this.failure)
    const id = `req_${randomUUID().replaceAll('-', '')}`
    const message = { jsonrpc: '2.0', id, method, params }
    return new Promise((resolvePromise, reject) => {
      let detach = (): void => {}
      if (signal !== undefined) {
        if (signal.aborted) {
          reject(abortError(signal.reason))
          return
        }
        const onAbort = (): void => {
          this.pending.delete(id)
          reject(abortError(signal.reason))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        detach = () => signal.removeEventListener('abort', onAbort)
      }
      this.pending.set(id, {
        resolve: (value) => {
          detach()
          resolvePromise(value)
        },
        reject: (error) => {
          detach()
          reject(error)
        },
      })
      try {
        const stdin = this.child.stdin
        if (stdin === null) throw new TransportClosedError('dsh-pi SDK runtime has no stdin')
        stdin.write(`${JSON.stringify(message)}\n`)
      } catch (error) {
        this.pending.delete(id)
        detach()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  close(): void {
    const error = new TransportClosedError('JSON-RPC transport closed')
    this.failure ??= error
    const pending = [...this.pending.values()]
    this.pending.clear()
    for (const waiter of pending) waiter.reject(error)
  }

  private readonly onData = (chunk: Buffer | string): void => {
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.write(chunk)
    this.drainLines()
  }

  private readonly onEnd = (): void => {
    this.buffer += this.decoder.end()
    this.drainLines()
    this.close()
  }

  private drainLines(): void {
    for (;;) {
      const newline = this.buffer.indexOf('\n')
      if (newline < 0) break
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line === '') continue
      void this.handleLine(line)
    }
  }

  private async handleLine(line: string): Promise<void> {
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      return
    }
    if (!isRecord(value)) return
    const id = value.id
    const method = value.method
    if ((typeof id === 'string' || typeof id === 'number') && typeof method === 'string') {
      await this.handleIncomingRequest(id, method, objectParams(value.params))
      return
    }
    if (typeof id === 'string' || typeof id === 'number') {
      this.handleIncomingResponse(id, value)
      return
    }
    if (typeof method === 'string') {
      this.notificationHandler?.(method, objectParams(value.params))
    }
  }

  private async handleIncomingRequest(id: string | number, method: string, params: Record<string, unknown>): Promise<void> {
    try {
      if (this.requestHandler === undefined) throw new SdkProtocolError(`method not found: ${method}`)
      const result = await this.requestHandler(method, params)
      this.write({ jsonrpc: '2.0', id, result })
    } catch (error) {
      this.write({
        jsonrpc: '2.0',
        id,
        error: { code: error instanceof SdkProtocolError ? -32601 : -32603, message: errorMessage(error) },
      })
    }
  }

  private handleIncomingResponse(id: string | number, frame: Record<string, unknown>): void {
    const pending = this.pending.get(String(id))
    if (pending === undefined) return
    this.pending.delete(String(id))
    if (isRecord(frame.error)) {
      const error = frame.error
      pending.reject(new JsonRpcResponseError(
        typeof error.code === 'number' ? error.code : undefined,
        typeof error.message === 'string' ? error.message : 'JSON-RPC error',
        error.data,
      ))
      return
    }
    pending.resolve(frame.result)
  }

  private write(message: Record<string, unknown>): void {
    const stdin = this.child.stdin
    if (stdin === null || stdin.destroyed) return
    try {
      stdin.write(`${JSON.stringify(message)}\n`)
    } catch {
      // The child's exit edge fails pending requests and subscriptions.
    }
  }
}

interface ResolvedLaunch {
  readonly command: string
  readonly args: string[]
  readonly cwd: string | undefined
  readonly environment: NodeJS.ProcessEnv
  readonly description: string
  readonly initializeTimeoutMs: number
  readonly requestTimeoutMs: number | undefined
  readonly shutdownTimeoutMs: number
  readonly disposeEofGraceMs: number
  readonly disposeGraceMs: number
}

interface LauncherBase {
  readonly command: string
  readonly prefix: string[]
  readonly cwd: string | undefined
  readonly environment: NodeJS.ProcessEnv
}

function defaultLauncherPath(): string {
  let current = dirname(fileURLToPath(import.meta.url))
  for (;;) {
    const candidate = resolve(current, 'bin', 'dsh-pi')
    if (existsSync(candidate)) return candidate
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  throw new Error('Could not locate the dsh-pi launcher; pass `dshPiBin` explicitly')
}

function resolveLauncherBase(options: DshPiClientOptions, callerCwd: string): LauncherBase {
  const environment = options.env ?? process.env
  const cwd = options.processCwd === undefined ? undefined : resolve(callerCwd, options.processCwd)
  if (options.dshPiBin === undefined) {
    return { command: process.execPath, prefix: [defaultLauncherPath()], cwd, environment }
  }
  const requested = options.dshPiBin
  const explicit = resolve(callerCwd, requested)
  const extension = extname(explicit).toLowerCase()
  const pathLike = requested.includes('/') || requested.includes('\\') || isAbsolute(requested)
  if (pathLike || existsSync(explicit)) {
    if (extension === '.exe' || extension === '.cmd' || extension === '.bat') {
      return { command: explicit, prefix: [], cwd, environment }
    }
    return { command: process.execPath, prefix: [explicit], cwd, environment }
  }
  return { command: requested, prefix: [], cwd, environment }
}

function resolveLaunch(options: DshPiClientOptions, callerCwd: string): ResolvedLaunch {
  const base = resolveLauncherBase(options, callerCwd)
  const patches = (options.patches ?? []).flatMap(path => ['--patch', resolve(callerCwd, path)])
  return {
    command: base.command,
    args: [...base.prefix, 'sdk', ...patches],
    cwd: base.cwd,
    environment: base.environment,
    description: 'dsh-pi sdk runtime',
    initializeTimeoutMs: options.initializeTimeoutMs ?? 10_000,
    requestTimeoutMs: options.requestTimeoutMs,
    shutdownTimeoutMs: options.shutdownTimeoutMs ?? 1_000,
    disposeEofGraceMs: options.disposeEofGraceMs ?? 6_000,
    disposeGraceMs: options.disposeGraceMs ?? 3_000,
  }
}

function savedRoute(options: DshPiClientOptions, callerCwd: string): { provider: string; model: string } | undefined {
  const base = resolveLauncherBase(options, callerCwd)
  const result = spawnSync(base.command, [...base.prefix, 'data', 'models'], {
    cwd: base.cwd,
    env: base.environment,
    encoding: 'utf8',
    timeout: 15_000,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  if (result.status !== 0 || typeof result.stdout !== 'string') return undefined
  try {
    const rows: unknown = JSON.parse(result.stdout)
    if (!Array.isArray(rows)) return undefined
    for (const row of rows) {
      if (isRecord(row) && row.default === true && typeof row.provider === 'string'
        && typeof row.id === 'string' && row.provider.trim() !== '' && row.id.trim() !== '') {
        return { provider: row.provider, model: row.id }
      }
    }
  } catch {
    // A missing profile or invalid data command falls back to DSH defaults.
  }
  return undefined
}

function resolveRoute(options: DshPiHarnessOptions, callerCwd: string): { provider: string; model: string } {
  if (options.provider !== undefined && options.model !== undefined) {
    return { provider: options.provider, model: options.model }
  }
  const saved = savedRoute(options, callerCwd)
  const provider = options.provider ?? saved?.provider ?? DEFAULT_PROVIDER
  const model = options.model ?? (provider === saved?.provider ? saved?.model : undefined) ?? DEFAULT_MODEL
  return { provider, model }
}

/**
 * Low-level JSON-RPC client for a `dsh-pi sdk` subprocess.
 *
 * The child starts lazily on {@link start} and stays owned by this instance
 * until {@link close}. A close is terminal: the instance cannot be reused.
 */
export class DshPiClient {
  private readonly launch: ResolvedLaunch
  private child: ChildProcess | undefined
  private transport: LineTransport | undefined
  private readonly stderrTail: string[] = []
  private readonly subscriptions = new Map<string, NotificationSubscriptionImpl>()
  private readonly sessionParents = new Map<string, string>()
  private readonly userQuestions = new Map<string, AbortController>()
  private subscriptionSerial = 0
  private exitCode: number | null | undefined
  private spawnError: Error | undefined
  private streamsSettled: Promise<void> = Promise.resolve()
  private closeTask: Promise<void> | undefined
  private requestHandler: RequestHandler | undefined
  private readonly userQuestionHandler: DshPiClientOptions['onUserQuestion']

  /** @param options - launcher, patch, environment and timeout options. */
  constructor(options: DshPiClientOptions = {}) {
    this.launch = resolveLaunch(options, process.cwd())
    this.userQuestionHandler = options.onUserQuestion
  }

  /** Spawn the runtime subprocess and start reading frames. Idempotent until {@link close}. */
  start(): void {
    if (this.closeTask !== undefined) throw new TransportClosedError('dsh-pi SDK runtime client is closed')
    if (this.child !== undefined) return
    const child = spawn(this.launch.command, this.launch.args, {
      cwd: this.launch.cwd,
      env: this.launch.environment,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child = child
    child.once('error', (error) => {
      this.spawnError = error
      this.transport?.close()
      this.failSubscriptions(this.closedError('dsh-pi SDK runtime failed to start'))
    })
    child.stdin?.on('error', () => {})
    let stderrBuffer = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderrBuffer += chunk
      const newline = stderrBuffer.lastIndexOf('\n')
      if (newline >= 0) {
        this.appendStderr(stderrBuffer.slice(0, newline).split('\n'))
        stderrBuffer = stderrBuffer.slice(newline + 1)
      }
    })
    let signalStreamsSettled!: () => void
    this.streamsSettled = new Promise((resolveSettled) => { signalStreamsSettled = resolveSettled })
    const settled = { stderr: false, exited: false }
    const maybeSettle = (): void => {
      if (settled.stderr && settled.exited) signalStreamsSettled()
    }
    child.stderr?.once('close', () => {
      if (stderrBuffer.length > 0) this.appendStderr([stderrBuffer])
      settled.stderr = true
      maybeSettle()
    })
    child.once('exit', (code) => {
      this.exitCode = code
      settled.exited = true
      maybeSettle()
      this.failSubscriptions(this.closedError('dsh-pi SDK runtime exited'))
    })
    child.once('close', () => { this.transport?.close() })
    const transport = new LineTransport(child)
    transport.onRequest(async (method, params) => {
      if (method !== 'user-question/ask') {
        if (this.requestHandler !== undefined) return this.requestHandler(method, params)
        throw new SdkProtocolError(`unknown runtime request: ${method}`)
      }
      const handler = this.userQuestionHandler
      if (handler === undefined) throw new SdkProtocolError('user-question/ask requires an onUserQuestion callback')
      if (!isUserQuestionRequest(params)) {
        throw new SdkProtocolError('user-question/ask requires requestId, sessionId, and questions')
      }
      const requestId = params.requestId
      if (this.userQuestions.has(requestId)) throw new SdkProtocolError('duplicate user-question requestId')
      const controller = new AbortController()
      this.userQuestions.set(requestId, controller)
      const cancelled = Promise.withResolvers<never>()
      const onAbort = (): void => { cancelled.reject(controller.signal.reason) }
      controller.signal.addEventListener('abort', onAbort, { once: true })
      try {
        return await Promise.race([
          Promise.resolve().then(() => {
            controller.signal.throwIfAborted()
            return handler(params, { signal: controller.signal })
          }),
          cancelled.promise,
        ])
      } finally {
        controller.signal.removeEventListener('abort', onAbort)
        this.userQuestions.delete(requestId)
      }
    })
    transport.onNotification((method, params) => {
      if (method === 'user-question.cancelled' && typeof params.requestId === 'string') {
        this.userQuestions.get(params.requestId)?.abort(new Error('dsh-pi runtime cancelled the user question'))
      }
      this.dispatchNotification({ method, params })
    })
    transport.start()
    this.transport = transport
  }

  /**
   * Install the additional server-request handler; native questions retain
   * `onUserQuestion`.
   * @param handler - receives wire parameters and returns the JSON-RPC result.
   */
  onRequest(handler: RequestHandler): void {
    if (this.closeTask !== undefined) {
      throw new TransportClosedError('dsh-pi SDK runtime client is closed; create a new client to install a request handler')
    }
    if (this.transport === undefined) {
      throw new TransportClosedError('start the SDK client before installing a request handler')
    }
    this.requestHandler = handler
  }

  /**
   * Start the runtime if needed, then perform the process-wide handshake.
   * @param params - workspace cwd plus provider/model route and optional limits.
   * @returns the runtime's wire identity.
   */
  async initialize(params: {
    cwd: string
    provider: string
    model: string
    reasoningEffort?: string
    maxTokens?: number
    approvalRequests?: boolean
  }): Promise<{ serverInfo: { name: string; version: string } }> {
    this.start()
    const result = await this.request('initialize', {
      ...params,
      ...this.userQuestionHandler === undefined ? {} : { capabilities: { userQuestions: true } },
    }, this.launch.initializeTimeoutMs)
    if (!isRecord(result) || !isRecord(result.serverInfo)
      || typeof result.serverInfo.name !== 'string' || typeof result.serverInfo.version !== 'string') {
      throw new SdkProtocolError(`initialize returned no server identity: ${JSON.stringify(result)}`)
    }
    return { serverInfo: { name: result.serverInfo.name, version: result.serverInfo.version } }
  }

  /**
   * Queue one prompt without native slash-command routing.
   * @param sessionId - target session; an unknown id creates it.
   * @param contentBlocks - the user message, sent verbatim.
   * @param options - optional user time zone.
   * @returns the queued message id.
   */
  async prompt(sessionId: string, contentBlocks: SdkPromptContentBlock[], options?: { timeZone?: string }): Promise<string> {
    const result = await this.request('session/prompt', {
      sessionId,
      contentBlocks,
      ...options?.timeZone === undefined ? {} : { timeZone: options.timeZone },
    })
    if (!isRecord(result) || typeof result.messageId !== 'string') {
      throw new SdkProtocolError(`session/prompt returned no message id: ${JSON.stringify(result)}`)
    }
    return result.messageId
  }

  /**
   * Restore persisted history without sending a prompt.
   * @param sessionId - persisted identity in the runtime's persistence store.
   * @param options - optional configured permission preset to persist before execution.
   */
  async resumeSession(sessionId: string, options: { permissionMode?: string } = {}): Promise<void> {
    await this.request('session/resume', { ...options, sessionId })
  }

  /**
   * Read a Session's effective working directory, recovering it if missing.
   * @param sessionId - target Session; an unknown id creates it.
   * @returns the absolute effective directory.
   */
  getWorkingDirectory(sessionId: string): Promise<string> {
    return this.workingDirectoryRequest('session/working-directory/get', { sessionId })
  }

  /**
   * Change a Session's effective directory without changing its origin.
   * @param sessionId - target Session; an unknown id creates it.
   * @param path - absolute or Session-current-directory-relative path.
   * @returns the validated absolute directory.
   */
  setWorkingDirectory(sessionId: string, path: string): Promise<string> {
    return this.workingDirectoryRequest('session/working-directory/set', { sessionId, path })
  }

  private async workingDirectoryRequest(method: string, params: object): Promise<string> {
    const result = await this.request(method, params)
    if (!isRecord(result) || typeof result.cwd !== 'string') {
      throw new SdkProtocolError(`${method} returned no working directory: ${JSON.stringify(result)}`)
    }
    return result.cwd
  }

  /**
   * Send one JSON-RPC request and await its result.
   * @param method - the wire method name.
   * @param params - the params object; omitted params send `{}`.
   * @param timeoutMs - per-call override of `requestTimeoutMs`.
   * @returns the raw result.
   */
  async request(method: string, params?: object, timeoutMs?: number): Promise<unknown> {
    this.start()
    if (this.exitCode !== undefined || this.spawnError !== undefined) {
      await this.settleStreams()
      throw this.closedError('dsh-pi SDK runtime is not running')
    }
    const transport = this.transport
    if (transport === undefined) throw new TransportClosedError('dsh-pi SDK runtime is not running')
    const timeout = timeoutMs ?? this.launch.requestTimeoutMs
    try {
      if (timeout === undefined) return await transport.request(method, params ?? {})
      const abandon = new AbortController()
      const timer = setTimeout(() => {
        const stderr = this.stderrTail.length === 0 ? '' : `; stderr tail:\n${this.stderrTail.join('\n')}`
        abandon.abort(new RequestTimeoutError(`${method} timed out after ${timeout}ms waiting for ${this.launch.description}${stderr}`))
      }, timeout)
      timer.unref()
      try {
        return await transport.request(method, params ?? {}, abandon.signal)
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      if (error instanceof JsonRpcResponseError || error instanceof RequestTimeoutError) throw error
      await this.settleStreams()
      throw this.closedError(errorMessage(error))
    }
  }

  /**
   * Subscribe to server notifications.
   * @param filter - optional predicate; omitted means every notification.
   * @returns the subscription handle.
   */
  subscribe(filter?: NotificationFilter): NotificationSubscription {
    const id = String(this.subscriptionSerial++)
    const state: SubscriptionState = { queue: [], waiters: [], filter, failure: undefined }
    const subscription = new NotificationSubscriptionImpl(state, () => { this.subscriptions.delete(id) })
    if (this.closeTask !== undefined || this.exitCode !== undefined || this.spawnError !== undefined) {
      subscription.fail(this.closedError('dsh-pi SDK runtime closed'))
      return subscription
    }
    this.subscriptions.set(id, subscription)
    return subscription
  }

  /**
   * Subscribe to one session and descendants discovered from `subagent.started`.
   * @param sessionId - the root session id.
   * @returns the filtered subscription handle.
   */
  subscribeSessionTree(sessionId: string): NotificationSubscription {
    return this.subscribe((notification) => {
      const params = notification.params
      if (notification.method === 'subagent.started' || notification.method === 'subagent.finished') {
        const parentId = params.parentSessionId
        if (typeof parentId === 'string' && this.isDescendantOf(parentId, sessionId)) return true
        return params.childSessionId === sessionId
      }
      const relatedId = params.sessionId
      return typeof relatedId === 'string' && this.isDescendantOf(relatedId, sessionId)
    })
  }

  /** Shut down and reap the runtime subprocess. Idempotent and terminal. */
  close(): Promise<void> {
    this.closeTask ??= this.performClose()
    return this.closeTask
  }

  private async performClose(): Promise<void> {
    this.abortUserQuestions(new TransportClosedError('dsh-pi SDK client is closing'))
    const child = this.child
    if (child === undefined) {
      this.failSubscriptions(this.closedError('dsh-pi SDK runtime closed'))
      return
    }
    try {
      await this.requestDuringClose('shutdown', this.launch.shutdownTimeoutMs)
    } catch (error) {
      this.appendStderr([`shutdown request failed: ${errorMessage(error)}`])
    }
    await disposeRuntimeProcess(child, {
      disposeEofGraceMs: this.launch.disposeEofGraceMs,
      disposeGraceMs: this.launch.disposeGraceMs,
    })
    this.transport?.close()
    this.failSubscriptions(this.closedError('dsh-pi SDK runtime closed'))
  }

  private async requestDuringClose(method: string, timeoutMs: number): Promise<unknown> {
    const transport = this.transport
    if (transport === undefined) throw new TransportClosedError('dsh-pi SDK runtime is not running')
    const abandon = new AbortController()
    const timer = setTimeout(() => {
      abandon.abort(new RequestTimeoutError(`${method} timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    timer.unref()
    try {
      return await transport.request(method, {}, abandon.signal)
    } finally {
      clearTimeout(timer)
    }
  }

  private dispatchNotification(notification: HarnessNotification): void {
    this.recordSessionRelationship(notification)
    for (const subscription of this.subscriptions.values()) subscription.push(notification)
  }

  private recordSessionRelationship(notification: HarnessNotification): void {
    if (notification.method !== 'subagent.started') return
    const parentId = notification.params.parentSessionId
    const childId = notification.params.childSessionId
    if (typeof parentId === 'string' && parentId !== '' && typeof childId === 'string' && childId !== '' && parentId !== childId) {
      this.sessionParents.set(childId, parentId)
    }
  }

  private isDescendantOf(sessionId: string, rootSessionId: string): boolean {
    const visited = new Set<string>()
    let current = sessionId
    while (!visited.has(current)) {
      if (current === rootSessionId) return true
      visited.add(current)
      const parent = this.sessionParents.get(current)
      if (parent === undefined) return false
      current = parent
    }
    return false
  }

  private failSubscriptions(error: Error): void {
    this.abortUserQuestions(error)
    for (const subscription of this.subscriptions.values()) subscription.fail(error)
  }

  private abortUserQuestions(error: Error): void {
    for (const controller of this.userQuestions.values()) controller.abort(error)
  }

  private appendStderr(lines: string[]): void {
    const kept = lines.filter(line => line.length > 0)
    this.stderrTail.push(...kept)
    if (this.stderrTail.length > STDERR_TAIL_LIMIT) {
      this.stderrTail.splice(0, this.stderrTail.length - STDERR_TAIL_LIMIT)
    }
  }

  private settleStreams(): Promise<void> {
    return Promise.race([
      this.streamsSettled,
      new Promise<void>((resolveSettled) => {
        setTimeout(resolveSettled, STREAM_SETTLE_MS).unref()
      }),
    ])
  }

  private closedError(reason: string): TransportClosedError {
    const parts = [`${this.launch.description}: ${reason}`]
    if (this.spawnError !== undefined) parts.push(`spawn error: ${this.spawnError.message}`)
    if (this.exitCode !== undefined) parts.push(`exit code: ${String(this.exitCode)}`)
    if (this.stderrTail.length > 0) parts.push(`stderr tail:\n${this.stderrTail.join('\n')}`)
    return new TransportClosedError(parts.join('\n'))
  }
}

/**
 * Reusable high-level SDK for running dsh-pi agent turns in a runtime
 * subprocess. The subprocess starts lazily on first use and stays owned by
 * this instance until {@link close}; always close (or `await using`) so the
 * child is reaped.
 */
export class DshPiHarness implements AsyncDisposable {
  private clientInstance: DshPiClient
  private readonly createClient: () => DshPiClient
  private readonly options: DshPiHarnessOptions
  private readonly cwd: string
  private initialized: Promise<void> | undefined
  private closed = false

  /** @param options - dsh-pi launch configuration plus the session route and limits. */
  constructor(options: DshPiHarnessOptions = {}, clientFactory?: () => DshPiClient) {
    this.options = options
    this.createClient = clientFactory ?? (() => new DshPiClient(options))
    this.clientInstance = this.createClient()
    this.cwd = resolve(options.cwd ?? options.processCwd ?? process.cwd())
  }

  /** The underlying JSON-RPC client; do not cache it across a failed {@link start}. */
  get client(): DshPiClient {
    return this.clientInstance
  }

  /**
   * Start the subprocess and perform the `initialize` handshake once. A
   * failed handshake reaps the runtime and prepares a fresh client for retry.
   * @returns settlement of the memoized handshake.
   */
  start(): Promise<void> {
    this.initialized ??= (async () => {
      try {
        const route = resolveRoute(this.options, process.cwd())
        this.clientInstance.start()
        await this.clientInstance.initialize({
          cwd: this.cwd,
          provider: route.provider,
          model: route.model,
          ...this.options.reasoningEffort === undefined ? {} : { reasoningEffort: this.options.reasoningEffort },
          ...this.options.maxTokens === undefined ? {} : { maxTokens: this.options.maxTokens },
          ...this.options.approvalRequests === undefined ? {} : { approvalRequests: this.options.approvalRequests },
        })
      } catch (error) {
        this.initialized = undefined
        try {
          await this.clientInstance.close()
        } catch (cleanupError: unknown) {
          throw new AggregateError(
            [error, cleanupError],
            'dsh-pi SDK initialization and cleanup failed',
          )
        }
        if (!this.closed) this.clientInstance = this.createClient()
        throw error
      }
    })()
    return this.initialized
  }

  /**
   * Open a session handle without wire traffic.
   * @param sessionId - explicit id to reuse; omitted mints a fresh one.
   * @returns the session handle.
   */
  session(sessionId?: string): DshPiSession {
    return new DshPiSession(this, sessionId ?? `session-${randomUUID().replaceAll('-', '')}`)
  }

  /**
   * Start the runtime and restore a persisted session without sending input.
   * @param sessionId - exact persisted identity to continue.
   * @param options - optional permission preset to persist before execution.
   * @returns a handle ready to run new prompts on the restored history.
   */
  async resumeSession(sessionId: string, options: { permissionMode?: string } = {}): Promise<DshPiSession> {
    await this.start()
    await this.client.resumeSession(sessionId, options)
    return new DshPiSession(this, sessionId)
  }

  /**
   * Run text or content blocks on a fresh or named Session.
   * @param input - prompt or command text, optionally accompanied by images.
   * @param options - optional Session identity, time zone, and notification observer.
   * @returns the completed input's RunResult, including its Session id.
   */
  run(input: string | SdkPromptContentBlock[], options?: RunOptions): Promise<RunResult> {
    return this.session(options?.sessionId).run(input, options)
  }

  /** Shut down and reap the runtime subprocess. Idempotent and terminal. */
  close(): Promise<void> {
    this.closed = true
    return this.clientInstance.close()
  }

  /** `await using` support: {@link close}. */
  [Symbol.asyncDispose](): Promise<void> {
    return this.close()
  }
}

/** One SDK session: a stable id plus owned activity intervals. */
export class DshPiSession {
  /**
   * @param harness - the owning harness.
   * @param id - the wire session id this handle runs on.
   */
  constructor(readonly harness: DshPiHarness, readonly id: string) {}

  /** Read the effective directory and recover a missing directory to the Session origin. */
  async getWorkingDirectory(): Promise<string> {
    await this.harness.start()
    return this.harness.client.getWorkingDirectory(this.id)
  }

  /** Change the effective directory without moving existing processes. */
  async setWorkingDirectory(path: string): Promise<string> {
    await this.harness.start()
    return this.harness.client.setWorkingDirectory(this.id, path)
  }

  /**
   * Run text or content blocks through native prompt-or-command routing.
   * @param input - prompt or command text, optionally accompanied by images.
   * @param options - optional prompt time zone and per-notification observer.
   * @returns RunResult after prompt activity, a state-only command, or command-started model work ends.
   */
  async run(input: string | SdkPromptContentBlock[], options?: Pick<RunOptions, 'onNotification' | 'timeZone'>): Promise<RunResult> {
    await this.harness.start()
    const client = this.harness.client
    const subscription = client.subscribeSessionTree(this.id)
    try {
      const response = await queryInput(client, this.id, input, options?.timeZone)
      if (response.kind === 'command') {
        const activity = new RunActivity(this.id, { commandId: response.commandId })
        for (;;) {
          const notification = await subscription.next()
          const params = notification.params
          if (notification.method === 'session.query.completed' && params.sessionId === this.id) {
            if (typeof params.commandId !== 'string' || params.commandId.length === 0) {
              throw new SdkProtocolError('Invalid session.query.completed command identity')
            }
            if (params.commandId !== response.commandId) continue
            if (typeof params.finalResponse !== 'string' || typeof params.finishReason !== 'string'
              || params.finishReason.length === 0) throw new SdkProtocolError('Invalid session.query.completed result')
            while (!activity.commandDone) {
              const queued = subscription.tryNext()
              if (queued === undefined) break
              activity.record(queued, options?.onNotification)
            }
            return activity.result({ finalResponse: params.finalResponse, finishReason: params.finishReason })
          }
          activity.record(notification, options?.onNotification)
        }
      }
      const activity = new RunActivity(this.id, { messageId: response.messageId })
      for (;;) {
        const notification = await subscription.next()
        if (!activity.record(notification, options?.onNotification)) continue
        if (notification.method === 'session.status'
          && notification.params.sessionId === this.id
          && notification.params.status === 'idle') break
      }
      return activity.result()
    } finally {
      subscription.close()
    }
  }
}

class RunActivity {
  commandDone = false
  private received = false
  private readonly events: SdkSessionEvent[] = []
  private readonly notifications: HarnessNotification[] = []

  constructor(private readonly sessionId: string, private readonly receipt: { messageId: string } | { commandId: string }) {}

  record(notification: HarnessNotification, onNotification?: RunOptions['onNotification']): boolean {
    if (notification.method === 'session.query.completed') return false
    if (!this.received) {
      if (notification.method !== 'session.event' || notification.params.sessionId !== this.sessionId
        || !this.matchesReceipt(notification.params.event)) return false
      this.received = true
    }
    const event = notification.method === 'session.event' && notification.params.sessionId === this.sessionId
      ? validatedSessionEvent(notification.params.event) : undefined
    if (event?.type === 'command/done' && 'commandId' in this.receipt
      && isRecord(event.data) && event.data.commandId === this.receipt.commandId) this.commandDone = true
    this.notifications.push(notification)
    onNotification?.(notification)
    if (event !== undefined) this.events.push(event)
    return true
  }

  private matchesReceipt(event: unknown): boolean {
    return 'messageId' in this.receipt ? isInboxReceipt(event, this.receipt.messageId)
      : isRecord(event) && event.type === 'command/run' && isRecord(event.data)
        && event.data.commandId === this.receipt.commandId
  }

  result(completed?: { finalResponse: string; finishReason: string }): RunResult {
    if (completed !== undefined && !this.commandDone) {
      throw new SdkProtocolError('Command completion is missing matching lifecycle events')
    }
    const terminal = this.events.findLast(event => event.type === 'turn/end')
    return {
      sessionId: this.sessionId,
      finalResponse: completed?.finalResponse ?? finalResponse(this.events),
      finishReason: completed?.finishReason ?? terminalFinishReason(terminal),
      events: this.events,
      notifications: this.notifications,
    }
  }
}

type QueryResponse =
  | { kind: 'prompt'; messageId: string }
  | { kind: 'command'; commandId: string }

async function queryInput(
  client: DshPiClient,
  sessionId: string,
  input: string | SdkPromptContentBlock[],
  timeZone?: string,
): Promise<QueryResponse> {
  const contentBlocks: SdkPromptContentBlock[] = typeof input === 'string' ? [{ type: 'text', text: input }] : input
  const value = await client.request('session/query', {
    sessionId,
    contentBlocks,
    ...timeZone === undefined ? {} : { timeZone },
  })
  if (isRecord(value)) {
    if (value.kind === 'prompt' && typeof value.messageId === 'string' && value.messageId.length > 0) {
      return { kind: 'prompt', messageId: value.messageId }
    }
    if (value.kind === 'command' && isRecord(value.execution)
      && typeof value.execution.commandId === 'string' && value.execution.commandId.length > 0) {
      return { kind: 'command', commandId: value.execution.commandId }
    }
  }
  throw new SdkProtocolError(`session/query returned an invalid routing result: ${JSON.stringify(value)}`)
}

function validatedSessionEvent(value: unknown): SdkSessionEvent {
  if (!isRecord(value) || typeof value.type !== 'string') {
    throw new SdkProtocolError(`session.event carried no event envelope: ${JSON.stringify(value)}`)
  }
  if (value.type === 'assistant/message') {
    const message = isRecord(value.data) ? value.data.message : undefined
    const content = isRecord(message) ? message.content : undefined
    if (!Array.isArray(content) || !content.every(block => isRecord(block) && typeof block.type === 'string')) {
      throw new SdkProtocolError(`assistant/message event carried malformed content: ${JSON.stringify(value)}`)
    }
  }
  if (value.type === 'turn/end') {
    const data = isRecord(value.data) ? value.data : undefined
    if (data === undefined || !isRecord(data.reason) || typeof data.reason.kind !== 'string') {
      throw new SdkProtocolError(`turn/end event carried malformed data: ${JSON.stringify(value)}`)
    }
  }
  return value as SdkSessionEvent
}

function isInboxReceipt(value: unknown, messageId: string): boolean {
  if (!isRecord(value) || value.type !== 'agent/inbox/spliced' || !isRecord(value.data)) return false
  const inserted = value.data.inserted
  return Array.isArray(inserted) && inserted.some(message => isRecord(message) && message.id === messageId)
}

function finalResponse(events: readonly SdkSessionEvent[]): string {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event?.type !== 'assistant/message' || !isRecord(event.data) || !isRecord(event.data.message)
      || !Array.isArray(event.data.message.content)) continue
    return event.data.message.content
      .flatMap(block => isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])
      .join('')
  }
  return ''
}

function terminalFinishReason(event: SdkSessionEvent | undefined): string | null {
  if (event === undefined || !isRecord(event.data) || !isRecord(event.data.reason)) return null
  return typeof event.data.reason.kind === 'string' ? event.data.reason.kind : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function objectParams(params: unknown): Record<string, unknown> {
  return isRecord(params) ? params : {}
}

function isUserQuestionRequest(value: Record<string, unknown>): value is Record<string, unknown> & SdkUserQuestionRequest {
  return typeof value.requestId === 'string' && value.requestId.length > 0
    && typeof value.sessionId === 'string'
    && Array.isArray(value.questions) && value.questions.length > 0
    && value.questions.every((question: unknown) => isRecord(question)
      && typeof question.id === 'string' && typeof question.question === 'string')
}

function abortError(reason: unknown): Error {
  if (reason instanceof Error) return reason
  return new Error(reason === undefined ? 'request aborted' : String(reason))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function exitsWithin(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true)
  return new Promise<boolean>((resolveExit) => {
    const onExit = (): void => {
      clearTimeout(timer)
      resolveExit(true)
    }
    const timer = setTimeout(() => {
      child.removeListener('exit', onExit)
      resolveExit(false)
    }, ms)
    timer.unref()
    child.once('exit', onExit)
  })
}

function forceTerminateWithin(child: ChildProcess, ms: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise<void>((resolveExit, reject) => {
    let accepted = false
    let settled = false
    const cleanup = (): void => {
      clearTimeout(timer)
      child.off('exit', onExit)
      child.off('error', onError)
    }
    const settle = (complete: () => void): void => {
      if (settled) return
      settled = true
      cleanup()
      complete()
    }
    const onExit = (): void => { settle(resolveExit) }
    const onError = (error: Error): void => { settle(() => { reject(error) }) }
    child.once('exit', onExit)
    child.once('error', onError)
    const timer = setTimeout(() => {
      const disposition = accepted ? 'accepted' : 'refused'
      settle(() => {
        reject(new Error(`runtime process did not exit within ${ms}ms after SIGKILL was ${disposition}`))
      })
    }, ms)
    timer.unref()
    try {
      accepted = child.kill('SIGKILL')
      if (child.exitCode !== null || child.signalCode !== null) settle(resolveExit)
    } catch (error: unknown) {
      settle(() => { reject(new Error('SIGKILL failed', { cause: error })) })
    }
  })
}

async function disposeRuntimeProcess(
  child: ChildProcess,
  graces: { disposeEofGraceMs: number; disposeGraceMs: number },
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  child.stdin?.end()
  if (await exitsWithin(child, graces.disposeEofGraceMs)) return
  if (platform !== 'win32') {
    child.kill('SIGTERM')
    if (await exitsWithin(child, graces.disposeGraceMs)) return
  }
  await forceTerminateWithin(child, graces.disposeGraceMs)
}
