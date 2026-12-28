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

import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, extname, isAbsolute, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'
import { isRecord } from '../shared/contracts/guards.js'

/** Retained stderr lines used to diagnose an unexpected runtime death. */
const STDERR_TAIL_LIMIT = 400
/** Largest retained stderr line; long diagnostics are truncated rather than buffered whole. */
const STDERR_LINE_LIMIT_CHARS = 8_192
/** Bound on stderr data buffered while waiting for a newline. */
const STDERR_BUFFER_LIMIT_CHARS = 64 * 1024
/** Largest single newline-delimited JSON-RPC frame accepted from the runtime (32 MiB). */
const TRANSPORT_FRAME_LIMIT_CHARS = 32 * 1024 * 1024
/** Grace for the runtime's stdio streams to settle after its exit edge. */
const STREAM_SETTLE_MS = 100
/** Bound on reading the saved route before falling back to built-in defaults. */
const SAVED_ROUTE_TIMEOUT_MS = 30_000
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

/** Handler for server-to-client requests other than native user questions. */
export type RequestHandler = (method: string, params: Record<string, unknown>) => Promise<unknown>

/** Handler for server notifications. */
export type NotificationHandler = (method: string, params: Record<string, unknown>) => void

/** Parameters for the process-wide SDK handshake. */
export interface SdkInitializeParams {
  /** Workspace cwd recorded on every SDK-created session. */
  cwd: string
  /** Provider route every SDK-created agent runs on. */
  provider: string
  /** Model every SDK-created agent runs on. */
  model: string
  /** Optional adapter-owned reasoning effort for the selected route. */
  reasoningEffort?: string
  /** Optional positive output-token cap for each conversation-model request. */
  maxTokens?: number
  /** Enable server approval requests. */
  approvalRequests?: boolean
  /** Host-provided capabilities; `userQuestions` is enabled automatically when `onUserQuestion` is set. */
  capabilities?: { userQuestions?: boolean }
}

/** Wire identity returned by the process-wide SDK handshake. */
export interface SdkInitializeResult {
  serverInfo: { name: string; version: string }
}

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
  /** Handler for other server-to-client requests, such as `approval/request`; installed before the first spawn. */
  onRequest?: RequestHandler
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

class LineTransport {
  private buffer = ''
  private readonly decoder = new StringDecoder('utf8')
  private readonly pending = new Map<string, PendingRequest>()
  private requestHandler: RequestHandler | undefined
  private notificationHandler: NotificationHandler | undefined
  private failureHandler: ((error: Error) => void) | undefined
  private failure: Error | undefined
  private started = false

  constructor(private readonly child: ChildProcess) {}

  start(): void {
    if (this.started) return
    const stdout = this.child.stdout
    if (stdout === null) throw new TransportClosedError('dsh-pi SDK runtime has no stdout')
    this.started = true
    stdout.on('data', this.onData)
    stdout.on('error', this.onInputError)
    stdout.on('end', this.onEnd)
  }

  onRequest(handler: RequestHandler): void {
    this.requestHandler = handler
  }

  onNotification(handler: NotificationHandler): void {
    this.notificationHandler = handler
  }

  onFailure(handler: (error: Error) => void): void {
    this.failureHandler = handler
    if (this.failure !== undefined) handler(this.failure)
  }

  request(method: string, params: object, signal?: AbortSignal): Promise<unknown> {
    if (this.failure !== undefined) return Promise.reject(this.failure)
    const id = `req_${randomUUID().replaceAll('-', '')}`
    const message = { jsonrpc: '2.0', id, method, params }
    let payload: string
    try {
      payload = `${JSON.stringify(message)}\n`
    } catch (error) {
      return Promise.reject(toError(error))
    }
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
      this.writePayload(payload)
    })
  }

  close(error = new TransportClosedError('JSON-RPC transport closed')): void {
    this.detach()
    this.fail(error, false)
  }

  private readonly onData = (chunk: Buffer | string): void => {
    if (this.failure !== undefined) return
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.write(chunk)
    this.drainLines()
  }

  private readonly onInputError = (error: Error): void => {
    this.fail(toError(error), true)
  }

  private readonly onEnd = (): void => {
    if (this.failure !== undefined) return
    this.buffer += this.decoder.end()
    this.drainLines()
    const running = this.child.exitCode === null && this.child.signalCode === null
    this.fail(new TransportClosedError('JSON-RPC input closed'), running)
  }

  private drainLines(): void {
    for (;;) {
      if (this.buffer.length > TRANSPORT_FRAME_LIMIT_CHARS) {
        this.fail(new SdkProtocolError(`JSON-RPC frame exceeded ${TRANSPORT_FRAME_LIMIT_CHARS} characters`), true)
        return
      }
      const newline = this.buffer.indexOf('\n')
      if (newline < 0) break
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line === '') continue
      void this.handleLine(line).catch(error => { this.fail(toError(error), true) })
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
    const handler = this.requestHandler
    if (handler === undefined) {
      this.write({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } })
      return
    }
    try {
      const result = await handler(method, params)
      this.write({ jsonrpc: '2.0', id, result })
    } catch (error) {
      const code = error instanceof JsonRpcResponseError && error.code !== undefined ? error.code : -32603
      const data = error instanceof JsonRpcResponseError ? error.data : undefined
      this.write({
        jsonrpc: '2.0',
        id,
        error: {
          code,
          message: errorMessage(error),
          ...data === undefined ? {} : { data },
        },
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
    let payload: string
    try {
      payload = `${JSON.stringify(message)}\n`
    } catch (error) {
      this.fail(toError(error), true)
      return
    }
    this.writePayload(payload)
  }

  private writePayload(payload: string): void {
    const stdin = this.child.stdin
    if (stdin === null || stdin.destroyed || !stdin.writable) {
      this.fail(new TransportClosedError('dsh-pi SDK runtime stdin is closed'), true)
      return
    }
    try {
      stdin.write(payload, error => {
        if (error !== null && error !== undefined) this.fail(toError(error), true)
      })
    } catch (error) {
      this.fail(toError(error), true)
    }
  }

  private fail(error: Error, notify: boolean): void {
    this.detach()
    if (this.failure !== undefined) return
    this.failure = error
    const pending = [...this.pending.values()]
    this.pending.clear()
    for (const waiter of pending) waiter.reject(error)
    if (notify) this.failureHandler?.(error)
  }

  private detach(): void {
    if (!this.started) return
    this.started = false
    const stdout = this.child.stdout
    if (stdout === null) return
    stdout.off('data', this.onData)
    stdout.off('error', this.onInputError)
    stdout.off('end', this.onEnd)
  }
}

interface ResolvedLaunch {
  readonly command: string
  readonly args: string[]
  readonly cwd: string | undefined
  readonly environment: () => NodeJS.ProcessEnv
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
  readonly environment: () => NodeJS.ProcessEnv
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
  const environment = (): NodeJS.ProcessEnv => options.env ?? process.env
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

function parseSavedRoute(stdout: string): { provider: string; model: string } | undefined {
  try {
    const rows: unknown = JSON.parse(stdout)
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

function savedRoute(options: DshPiClientOptions, callerCwd: string): Promise<{ provider: string; model: string } | undefined> {
  const base = resolveLauncherBase(options, callerCwd)
  return new Promise(resolveRouteValue => {
    let settled = false
    let stdout = ''
    let timer: NodeJS.Timeout | undefined
    const child = spawn(base.command, [...base.prefix, 'data', 'models'], {
      cwd: base.cwd,
      env: base.environment(),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const finish = (route: { provider: string; model: string } | undefined): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      if (route === undefined) {
        try {
          child.kill('SIGKILL')
        } catch {
          // The route probe may already have exited.
        }
      }
      resolveRouteValue(route)
    }
    timer = setTimeout(() => { finish(undefined) }, SAVED_ROUTE_TIMEOUT_MS)
    timer.unref()
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      if (stdout.length < 1024 * 1024) stdout += chunk
    })
    child.stdout?.on('error', () => { finish(undefined) })
    child.once('error', () => { finish(undefined) })
    child.once('close', (code) => {
      finish(code === 0 ? parseSavedRoute(stdout) : undefined)
    })
  })
}

async function resolveRoute(options: DshPiHarnessOptions, callerCwd: string): Promise<{ provider: string; model: string }> {
  if (options.provider !== undefined && options.model !== undefined) {
    return validatedRoute(options.provider, options.model)
  }
  const saved = await savedRoute(options, callerCwd)
  const provider = options.provider ?? saved?.provider ?? DEFAULT_PROVIDER
  const model = options.model ?? (provider === saved?.provider ? saved?.model : undefined) ?? DEFAULT_MODEL
  return validatedRoute(provider, model)
}

function validatedRoute(provider: string, model: string): { provider: string; model: string } {
  if (provider.trim() === '') throw new RangeError('SDK provider must be a non-empty string')
  if (model.trim() === '') throw new RangeError('SDK model must be a non-empty string')
  return { provider, model }
}

/**
 * Low-level JSON-RPC client for a `dsh-pi sdk` subprocess.
 *
 * The child starts lazily on {@link start} and stays owned by this instance
 * until {@link close}. A close is terminal: the instance cannot be reused.
 */
export class DshPiClient {
  /** Original public launch and timeout options for this client. */
  readonly options: DshPiClientOptions
  private readonly launch: ResolvedLaunch
  private child: ChildProcess | undefined
  private transport: LineTransport | undefined
  private readonly stderrTail: string[] = []
  private readonly subscriptions = new Map<string, NotificationSubscriptionImpl>()
  private readonly sessionParents = new Map<string, string>()
  private readonly userQuestions = new Map<string, AbortController>()
  private subscriptionSerial = 0
  private exitCode: number | null | undefined
  private exitSignal: NodeJS.Signals | null | undefined
  private spawnError: Error | undefined
  private transportFailure: Error | undefined
  private streamsSettled: Promise<void> = Promise.resolve()
  private closeTask: Promise<void> | undefined
  private requestHandler: RequestHandler | undefined
  private readonly userQuestionHandler: DshPiClientOptions['onUserQuestion']

  /** @param options - launcher, patch, environment and timeout options. */
  constructor(options: DshPiClientOptions = {}) {
    validateClientOptions(options)
    this.options = options
    this.launch = resolveLaunch(options, process.cwd())
    this.userQuestionHandler = options.onUserQuestion
    this.requestHandler = options.onRequest
  }

  /** Spawn the runtime subprocess and start reading frames. Idempotent until {@link close}. */
  start(): void {
    if (this.closeTask !== undefined) throw new TransportClosedError('dsh-pi SDK runtime client is closed')
    if (this.child !== undefined) return
    const child = spawn(this.launch.command, this.launch.args, {
      cwd: this.launch.cwd,
      env: this.launch.environment(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child = child
    child.once('error', (error) => {
      this.spawnError = error
      this.transport?.close()
      this.failSubscriptions(this.closedError('dsh-pi SDK runtime failed to start'))
    })
    child.stdin?.on('error', () => {})
    child.stderr?.on('error', () => {})
    let stderrBuffer = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderrBuffer += chunk
      for (;;) {
        const newline = stderrBuffer.indexOf('\n')
        if (newline < 0) break
        this.appendStderr([stderrBuffer.slice(0, newline)])
        stderrBuffer = stderrBuffer.slice(newline + 1)
      }
      if (stderrBuffer.length > STDERR_BUFFER_LIMIT_CHARS) {
        stderrBuffer = stderrBuffer.slice(-STDERR_BUFFER_LIMIT_CHARS)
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
    child.once('exit', (code, signal) => {
      this.exitCode = code
      this.exitSignal = signal
      settled.exited = true
      maybeSettle()
      this.failSubscriptions(this.closedError('dsh-pi SDK runtime exited'))
    })
    child.once('close', () => { this.transport?.close() })
    const transport = new LineTransport(child)
    transport.onFailure((error) => {
      this.transportFailure ??= error
      this.failSubscriptions(this.closedError(`dsh-pi SDK runtime transport failed: ${errorMessage(error)}`))
    })
    transport.onRequest(async (method, params) => {
      if (method !== 'user-question/ask') {
        if (this.requestHandler !== undefined) return this.requestHandler(method, params)
        throw new JsonRpcResponseError(-32601, `unknown runtime request: ${method}`)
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
    this.transport = transport
    try {
      transport.start()
    } catch (error) {
      const failure = toError(error)
      this.transportFailure ??= failure
      transport.close(failure)
      this.transport = undefined
      this.failSubscriptions(this.closedError(`dsh-pi SDK runtime failed to start: ${failure.message}`))
      throw failure
    }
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
  async initialize(params: SdkInitializeParams): Promise<SdkInitializeResult> {
    validateInitializeParams(params)
    this.start()
    const capabilities = { ...params.capabilities }
    if (this.userQuestionHandler !== undefined) capabilities.userQuestions = true
    const result = await this.request('initialize', {
      cwd: params.cwd,
      provider: params.provider,
      model: params.model,
      ...params.reasoningEffort === undefined ? {} : { reasoningEffort: params.reasoningEffort },
      ...params.maxTokens === undefined ? {} : { maxTokens: params.maxTokens },
      ...params.approvalRequests === undefined ? {} : { approvalRequests: params.approvalRequests },
      ...Object.keys(capabilities).length === 0 ? {} : { capabilities },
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
    assertNonEmptyString(sessionId, 'sessionId')
    if (!Array.isArray(contentBlocks)) throw new TypeError('session/prompt contentBlocks must be an array')
    if (options?.timeZone !== undefined && typeof options.timeZone !== 'string') {
      throw new TypeError('session/prompt timeZone must be a string')
    }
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
    assertNonEmptyString(sessionId, 'sessionId')
    if (!isRecord(options)) throw new TypeError('session/resume options must be an object')
    if (options.permissionMode !== undefined) assertNonEmptyString(options.permissionMode, 'permissionMode')
    await this.request('session/resume', { ...options, sessionId })
  }

  /**
   * Wait for an existing owned session and its managed descendants to finish.
   * @param sessionId - an SDK-owned session id; waiting never creates a session.
   */
  async waitForSession(sessionId: string): Promise<void> {
    assertNonEmptyString(sessionId, 'sessionId')
    const result = await this.request('session/wait', { sessionId })
    if (!isRecord(result)) throw new SdkProtocolError(`session/wait returned an invalid result: ${JSON.stringify(result)}`)
  }

  /**
   * Read a Session's effective working directory, recovering it if missing.
   * @param sessionId - target Session; an unknown id creates it.
   * @returns the absolute effective directory.
   */
  getWorkingDirectory(sessionId: string): Promise<string> {
    assertNonEmptyString(sessionId, 'sessionId')
    return this.workingDirectoryRequest('session/working-directory/get', { sessionId })
  }

  /**
   * Change a Session's effective directory without changing its origin.
   * @param sessionId - target Session; an unknown id creates it.
   * @param path - absolute or Session-current-directory-relative path.
   * @returns the validated absolute directory.
   */
  setWorkingDirectory(sessionId: string, path: string): Promise<string> {
    assertNonEmptyString(sessionId, 'sessionId')
    if (typeof path !== 'string') throw new TypeError('session/working-directory/set path must be a string')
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
    assertNonEmptyString(method, 'method')
    if (params !== undefined && !isRecord(params)) throw new TypeError('request params must be a plain object')
    if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 0)) {
      throw new RangeError('request timeout must be a non-negative finite number')
    }
    this.start()
    if (this.exitCode !== undefined || this.spawnError !== undefined || this.transportFailure !== undefined) {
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
    if (this.closeTask !== undefined || this.exitCode !== undefined || this.spawnError !== undefined
      || this.transportFailure !== undefined) {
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
      this.transport?.close()
      this.failSubscriptions(this.closedError('dsh-pi SDK runtime closed'))
      return
    }
    if (this.exitCode === undefined && this.spawnError === undefined && this.transportFailure === undefined) {
      try {
        await this.requestDuringClose('shutdown', this.launch.shutdownTimeoutMs)
      } catch (error) {
        this.appendStderr([`shutdown request failed: ${errorMessage(error)}`])
      }
    }
    this.transport?.close()
    let disposeFailure: unknown
    try {
      await disposeRuntimeProcess(child, {
        disposeEofGraceMs: this.launch.disposeEofGraceMs,
        disposeGraceMs: this.launch.disposeGraceMs,
      })
    } catch (error) {
      disposeFailure = error
    }
    this.failSubscriptions(this.closedError('dsh-pi SDK runtime closed'))
    if (disposeFailure !== undefined) throw disposeFailure
  }

  private async requestDuringClose(method: string, timeoutMs: number): Promise<unknown> {
    const transport = this.transport
    if (transport === undefined) throw new TransportClosedError('dsh-pi SDK runtime is not running')
    if (this.exitCode !== undefined || this.spawnError !== undefined || this.transportFailure !== undefined) {
      throw this.closedError('dsh-pi SDK runtime is not running')
    }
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
    const kept = lines
      .filter(line => line.length > 0)
      .map(line => line.length > STDERR_LINE_LIMIT_CHARS
        ? `${line.slice(0, STDERR_LINE_LIMIT_CHARS)}…`
        : line)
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
    if (this.transportFailure !== undefined) parts.push(`transport error: ${this.transportFailure.message}`)
    if (this.exitCode !== undefined && this.exitCode !== null) parts.push(`exit code: ${String(this.exitCode)}`)
    if (this.exitSignal !== undefined && this.exitSignal !== null) parts.push(`signal: ${this.exitSignal}`)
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
  private readonly callerCwd: string
  private initialized: Promise<void> | undefined
  private closed = false

  /** @param options - dsh-pi launch configuration plus the session route and limits. */
  constructor(options: DshPiHarnessOptions = {}, clientFactory?: () => DshPiClient) {
    validateHarnessOptions(options)
    this.options = options
    this.createClient = clientFactory ?? (() => new DshPiClient(options))
    this.clientInstance = this.createClient()
    this.callerCwd = process.cwd()
    this.cwd = resolve(options.cwd ?? options.processCwd ?? this.callerCwd)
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
    if (this.closed) return Promise.reject(new TransportClosedError('dsh-pi SDK harness is closed'))
    this.initialized ??= (async () => {
      try {
        const route = await resolveRoute(this.options, this.callerCwd)
        if (this.closed) throw new TransportClosedError('dsh-pi SDK harness is closed')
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

  /** Wait for this session and its managed descendants to finish without sending input. */
  async wait(): Promise<void> {
    await this.harness.start()
    return this.harness.client.waitForSession(this.id)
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
    if (value.kind === 'command' && isRecord(value.execution)) {
      const execution = value.execution
      if (typeof execution.commandId === 'string' && execution.commandId.length > 0 && isRecord(execution.result)) {
        const { kind, text, sourceEventSeq } = execution.result
        if ((kind === 'success'
            && (text === undefined || typeof text === 'string')
            && (sourceEventSeq === undefined || (typeof sourceEventSeq === 'number'
              && Number.isSafeInteger(sourceEventSeq) && sourceEventSeq >= 0)))
          || (kind === 'error' && typeof text === 'string' && text.trim().length > 0)) {
          return { kind: 'command', commandId: execution.commandId }
        }
      }
    }
  }
  throw new SdkProtocolError(`session/query returned an invalid routing result: ${JSON.stringify(value)}`)
}

function validatedTurnEndReason(value: unknown): void {
  if (!isRecord(value) || typeof value.kind !== 'string') {
    throw new SdkProtocolError(`turn/end carried no reason envelope: ${JSON.stringify(value)}`)
  }
  if (value.kind !== 'aborted') return
  if (!isRecord(value.reason) || typeof value.reason.kind !== 'string') {
    throw new SdkProtocolError(`turn/end carried a malformed aborted reason: ${JSON.stringify(value)}`)
  }
  switch (value.reason.kind) {
    case 'user':
    case 'parent':
    case 'disposed':
    case 'legacy':
      return
    case 'hook':
      if (typeof value.reason.reason !== 'string') {
        throw new SdkProtocolError(`turn/end carried a malformed hook abort reason: ${JSON.stringify(value)}`)
      }
      return
    default:
      throw new SdkProtocolError(`turn/end carried an unknown abort reason: ${JSON.stringify(value)}`)
  }
}

/**
 * Validate the event envelope and the fields consumed by SDK readers.
 * @param value - the raw `session.event` event payload.
 * @returns the event, or throws a protocol error for malformed consumed fields.
 */
export function validatedSessionEvent(value: unknown): SdkSessionEvent {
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
    if (data === undefined) throw new SdkProtocolError(`turn/end event carried malformed data: ${JSON.stringify(value)}`)
    validatedTurnEndReason(data.reason)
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

function toError(error: unknown): Error {
  if (error instanceof Error) return error
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return new Error(error.message, { cause: error })
  }
  return new Error(String(error))
}

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`)
  }
}

function validateDuration(value: unknown, label: string): void {
  if (value === undefined) return
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative finite number`)
  }
}

function validateClientOptions(options: DshPiClientOptions): void {
  if (!isRecord(options)) throw new TypeError('SDK client options must be an object')
  if (options.dshPiBin !== undefined) assertNonEmptyString(options.dshPiBin, 'dshPiBin')
  if (options.processCwd !== undefined) assertNonEmptyString(options.processCwd, 'processCwd')
  if (options.patches !== undefined
    && (!Array.isArray(options.patches) || options.patches.some(path => typeof path !== 'string' || path.length === 0))) {
    throw new TypeError('patches must be an array of non-empty paths')
  }
  if (options.onUserQuestion !== undefined && typeof options.onUserQuestion !== 'function') {
    throw new TypeError('onUserQuestion must be a function')
  }
  if (options.onRequest !== undefined && typeof options.onRequest !== 'function') {
    throw new TypeError('onRequest must be a function')
  }
  validateDuration(options.initializeTimeoutMs, 'initializeTimeoutMs')
  validateDuration(options.requestTimeoutMs, 'requestTimeoutMs')
  validateDuration(options.shutdownTimeoutMs, 'shutdownTimeoutMs')
  validateDuration(options.disposeEofGraceMs, 'disposeEofGraceMs')
  validateDuration(options.disposeGraceMs, 'disposeGraceMs')
}

function validateHarnessOptions(options: DshPiHarnessOptions): void {
  if (!isRecord(options)) throw new TypeError('SDK harness options must be an object')
  if (options.cwd !== undefined) assertNonEmptyString(options.cwd, 'cwd')
  for (const [label, value] of [['provider', options.provider], ['model', options.model]] as const) {
    if (value !== undefined && (typeof value !== 'string' || value.trim() === '')) {
      throw new RangeError(`SDK ${label} must be a non-empty string`)
    }
  }
  if (options.reasoningEffort !== undefined) assertNonEmptyString(options.reasoningEffort, 'reasoningEffort')
  if (options.maxTokens !== undefined
    && (typeof options.maxTokens !== 'number' || !Number.isSafeInteger(options.maxTokens) || options.maxTokens <= 0)) {
    throw new RangeError('maxTokens must be a positive safe integer')
  }
  if (options.approvalRequests !== undefined && typeof options.approvalRequests !== 'boolean') {
    throw new TypeError('approvalRequests must be a boolean')
  }
}

function validateInitializeParams(params: SdkInitializeParams): void {
  if (!isRecord(params)) throw new TypeError('initialize params must be an object')
  assertNonEmptyString(params.cwd, 'initialize cwd')
  if (typeof params.provider !== 'string' || params.provider.trim() === '') {
    throw new TypeError('initialize provider must be a non-empty string')
  }
  if (typeof params.model !== 'string' || params.model.trim() === '') {
    throw new TypeError('initialize model must be a non-empty string')
  }
  if (params.reasoningEffort !== undefined) assertNonEmptyString(params.reasoningEffort, 'initialize reasoningEffort')
  if (params.maxTokens !== undefined
    && (typeof params.maxTokens !== 'number' || !Number.isSafeInteger(params.maxTokens) || params.maxTokens <= 0)) {
    throw new TypeError('initialize maxTokens must be a positive safe integer')
  }
  if (params.approvalRequests !== undefined && typeof params.approvalRequests !== 'boolean') {
    throw new TypeError('initialize approvalRequests must be a boolean')
  }
  if (params.capabilities !== undefined) {
    if (!isRecord(params.capabilities)) throw new TypeError('initialize capabilities must be an object')
    if (params.capabilities.userQuestions !== undefined && typeof params.capabilities.userQuestions !== 'boolean') {
      throw new TypeError('initialize capabilities.userQuestions must be a boolean')
    }
  }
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
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return
  child.stdin?.end()
  if (await exitsWithin(child, graces.disposeEofGraceMs)) return
  if (platform !== 'win32') {
    child.kill('SIGTERM')
    if (await exitsWithin(child, graces.disposeGraceMs)) return
  }
  await forceTerminateWithin(child, graces.disposeGraceMs)
}
