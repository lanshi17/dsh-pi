/**
 * Browser relay over the Chrome DevTools Protocol.
 *
 * A small CDP client: discover the browser's WebSocket endpoint, create one
 * target, attach with flattened sessions, and drive Page/Runtime for the
 * actions the `browser` tool exposes (navigate, snapshot, click, type,
 * evaluate, screenshot, close). The transport is injected so tests exercise
 * the protocol logic without a browser; the production transport uses Node's
 * global WebSocket and `fetch`.
 *
 * The endpoint comes from the user's `~/.dsh-pi/browser.json` (or
 * `DSH_BROWSER_ENDPOINT`), never from the repository, and the tool is gated by
 * the `browser` config flag.
 *
 * @module dsh-pi/browser
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LoggerLike } from '../../shared/contracts/contracts.js'
import { workspaceDataPath, writeAtomic } from '../../shared/config/data-paths.js'
import { homeDirectory, messageOf } from '../../shared/text/utils.js'

/** Bound on one CDP request. */
export const CDP_REQUEST_TIMEOUT_MS = 15_000

/** Bound on a navigation's load event. */
export const CDP_LOAD_TIMEOUT_MS = 15_000

/** Longest snapshot text returned. */
export const MAX_SNAPSHOT_CHARS = 20_000

/** Default DevTools endpoint. */
export const DEFAULT_BROWSER_ENDPOINT = 'http://127.0.0.1:9222'

/** A browser problem with a user-facing message. */
export class BrowserError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BrowserError'
  }
}

/** Validated browser configuration. */
export interface BrowserConfig {
  readonly endpoint: string
}

/** User configuration path. */
export function browserConfigPath(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'browser.json')
}

/**
 * Parse one browser configuration file.
 * @param text - JSON text.
 * @returns the endpoint plus problems.
 */
export function parseBrowserConfig(text: string): { readonly config: BrowserConfig; readonly errors: readonly string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    return { config: { endpoint: DEFAULT_BROWSER_ENDPOINT }, errors: [`browser.json is not valid JSON: ${messageOf(error)}`] }
  }
  const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {}
  const endpoint = record['endpoint']
  if (endpoint !== undefined && (typeof endpoint !== 'string' || !/^https?:\/\//u.test(endpoint))) {
    return { config: { endpoint: DEFAULT_BROWSER_ENDPOINT }, errors: ['"endpoint" must be an http(s) URL'] }
  }
  return { config: { endpoint: typeof endpoint === 'string' ? endpoint : DEFAULT_BROWSER_ENDPOINT }, errors: [] }
}

/** Read the effective endpoint: env override, user file, then the default. */
export function readBrowserConfig(home: string = homeDirectory(), env: NodeJS.ProcessEnv = process.env): BrowserConfig {
  const fromEnv = env['DSH_BROWSER_ENDPOINT']
  if (fromEnv !== undefined && /^https?:\/\//u.test(fromEnv)) return { endpoint: fromEnv }
  const path = browserConfigPath(home)
  if (!existsSync(path)) return { endpoint: DEFAULT_BROWSER_ENDPOINT }
  try {
    return parseBrowserConfig(readFileSync(path, 'utf8')).config
  } catch {
    return { endpoint: DEFAULT_BROWSER_ENDPOINT }
  }
}

/** Minimal socket the connection needs. */
export interface CdpSocket {
  send(data: string): void
  close(): void
  onMessage(handler: (data: string) => void): () => void
  onClose(handler: () => void): () => void
}

/** Opens one CDP WebSocket. */
export interface CdpTransport {
  connect(url: string): Promise<CdpSocket>
}

/** The production transport: Node's global WebSocket. */
export function createWebSocketTransport(connectTimeoutMs = CDP_REQUEST_TIMEOUT_MS): CdpTransport {
  return {
    connect(url) {
      return new Promise<CdpSocket>((resolve, reject) => {
        let settled = false
        const socket = new WebSocket(url)
        const messageHandlers = new Set<(data: string) => void>()
        const closeHandlers = new Set<() => void>()
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          try { socket.close() } catch {}
          reject(new BrowserError(`Timed out connecting to ${url} after ${String(connectTimeoutMs)} ms.`))
        }, connectTimeoutMs)
        timer.unref()
        socket.addEventListener('message', event => {
          const data = typeof event.data === 'string' ? event.data : ''
          for (const handler of messageHandlers) handler(data)
        })
        socket.addEventListener('close', () => {
          for (const handler of closeHandlers) handler()
        })
        socket.addEventListener('open', () => {
          if (settled) {
            try { socket.close() } catch {}
            return
          }
          settled = true
          clearTimeout(timer)
          resolve({
            send: data => { socket.send(data) },
            close: () => { socket.close() },
            onMessage: handler => {
              messageHandlers.add(handler)
              return () => { messageHandlers.delete(handler) }
            },
            onClose: handler => {
              closeHandlers.add(handler)
              return () => { closeHandlers.delete(handler) }
            },
          })
        })
        socket.addEventListener('error', () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          reject(new BrowserError(`Could not connect to ${url}. Start Chrome with --remote-debugging-port and check the endpoint.`))
        })
      })
    },
  }
}

function isLoopbackName(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '[::1]'
}

/** Discover the browser WebSocket URL from an HTTP DevTools endpoint. */
export async function discoverWebSocketUrl(endpoint: string): Promise<string> {
  const base = endpoint.replace(/\/+$/u, '')
  const endpointUrl = URL.parse(base)
  let response: Response
  try {
    response = await fetch(`${base}/json/version`, {
      redirect: 'error',
      signal: AbortSignal.timeout(CDP_REQUEST_TIMEOUT_MS),
    })
  } catch (error: unknown) {
    throw new BrowserError(`No DevTools endpoint at ${base}: ${messageOf(error)}`)
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new BrowserError(`DevTools endpoint ${base} answered HTTP ${String(response.status)}.`)
  }
  const body = await response.json() as { webSocketDebuggerUrl?: unknown }
  if (typeof body.webSocketDebuggerUrl !== 'string' || body.webSocketDebuggerUrl === '') {
    throw new BrowserError(`DevTools endpoint ${base} did not report a webSocketDebuggerUrl.`)
  }
  const wsUrl = URL.parse(body.webSocketDebuggerUrl)
  if (wsUrl === null || (wsUrl.protocol !== 'ws:' && wsUrl.protocol !== 'wss:')) {
    throw new BrowserError(`DevTools endpoint ${base} returned an invalid WebSocket URL.`)
  }
  if (endpointUrl !== null) {
    const sameHost = wsUrl.hostname.toLowerCase() === endpointUrl.hostname.toLowerCase()
    const bothLoopback = isLoopbackName(wsUrl.hostname) && isLoopbackName(endpointUrl.hostname)
    if (!sameHost && !bothLoopback) {
      throw new BrowserError(`DevTools endpoint ${base} redirected WebSocket to unexpected host "${wsUrl.hostname}".`)
    }
  }
  return body.webSocketDebuggerUrl
}

/** One JSON-RPC-style CDP connection. */
export class CdpConnection {
  private id = 0
  private readonly pending = new Map<number, {
    readonly resolve: (value: unknown) => void
    readonly reject: (error: Error) => void
    readonly timer: NodeJS.Timeout
  }>()
  private readonly eventHandlers = new Set<(method: string, params: unknown, sessionId: string | undefined) => void>()
  private readonly closeListeners = new Set<() => void>()
  private closed = false

  private constructor(private readonly socket: CdpSocket, private readonly logger?: LoggerLike) {
    socket.onMessage(data => { this.dispatch(data) })
    socket.onClose(() => {
      this.closed = true
      this.failAll(new BrowserError('the browser connection closed'))
      for (const listener of [...this.closeListeners]) listener()
      this.closeListeners.clear()
    })
  }

  /** Subscribe to socket closure so owners can reset cached sessions. */
  onClose(listener: () => void): () => void {
    if (this.closed) {
      listener()
      return () => {}
    }
    this.closeListeners.add(listener)
    return () => { this.closeListeners.delete(listener) }
  }

  /** Connect one transport and wrap it. */
  static connect(transport: CdpTransport, url: string, logger?: LoggerLike): Promise<CdpConnection> {
    return transport.connect(url).then(socket => new CdpConnection(socket, logger))
  }

  /** Send one CDP command and await its result. */
  send(method: string, params: unknown = {}, sessionId?: string, timeoutMs = CDP_REQUEST_TIMEOUT_MS): Promise<unknown> {
    if (this.closed) return Promise.reject(new BrowserError('the browser connection is closed'))
    const id = ++this.id
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new BrowserError(`the browser did not answer ${method} within ${String(timeoutMs)} ms`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.socket.send(JSON.stringify({ id, method, params, ...sessionId === undefined ? {} : { sessionId } }))
      } catch (error: unknown) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error instanceof Error ? error : new BrowserError(String(error)))
      }
    })
  }

  /** Subscribe to CDP events. */
  onEvent(handler: (method: string, params: unknown, sessionId: string | undefined) => void): () => void {
    this.eventHandlers.add(handler)
    return () => { this.eventHandlers.delete(handler) }
  }

  /** Arm one CDP event waiter with an explicit cancel handle. */
  armEvent(method: string, sessionId: string | undefined, timeoutMs = CDP_REQUEST_TIMEOUT_MS): {
    readonly promise: Promise<unknown>
    readonly cancel: () => void
  } {
    let timer: NodeJS.Timeout | undefined
    let unsubscribe = (): void => {}
    const promise = new Promise<unknown>((resolve, reject) => {
      timer = setTimeout(() => {
        unsubscribe()
        reject(new BrowserError(`the browser did not emit ${method} within ${String(timeoutMs)} ms`))
      }, timeoutMs)
      unsubscribe = this.onEvent((eventMethod, params, eventSession) => {
        if (eventMethod !== method) return
        if (sessionId !== undefined && eventSession !== sessionId) return
        clearTimeout(timer)
        unsubscribe()
        resolve(params)
      })
    })
    const cancel = (): void => {
      clearTimeout(timer)
      unsubscribe()
    }
    return { promise, cancel }
  }

  /** Wait for one CDP event. */
  waitForEvent(method: string, sessionId: string | undefined, timeoutMs = CDP_REQUEST_TIMEOUT_MS): Promise<unknown> {
    return this.armEvent(method, sessionId, timeoutMs).promise
  }

  /** Close the socket. */
  close(): void {
    if (this.closed) return
    this.closed = true
    this.socket.close()
    this.failAll(new BrowserError('the browser connection was closed'))
  }

  /** Route one message. */
  private dispatch(data: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      return
    }
    const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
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
        pending.reject(new BrowserError(typeof detail === 'string' ? detail : 'CDP error'))
        return
      }
      pending.resolve(record['result'])
      return
    }
    const method = record['method']
    if (typeof method !== 'string') return
    const sessionId = typeof record['sessionId'] === 'string' ? record['sessionId'] : undefined
    for (const handler of this.eventHandlers) {
      try {
        handler(method, record['params'], sessionId)
      } catch (error: unknown) {
        this.logger?.warn?.(`dsh-pi: browser event handler failed: ${messageOf(error)}`)
      }
    }
  }

  /** Reject every pending command. */
  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id)
      clearTimeout(pending.timer)
      pending.reject(error)
    }
  }
}

/** One attached page target. */
export class BrowserSession {
  private constructor(
    private readonly connection: CdpConnection,
    private readonly sessionId: string,
    private readonly targetId: string,
  ) {}

  /** Create a blank target and attach to it. */
  static async open(connection: CdpConnection): Promise<BrowserSession> {
    const created = await connection.send('Target.createTarget', { url: 'about:blank' }) as { targetId?: unknown }
    if (typeof created?.targetId !== 'string') throw new BrowserError('the browser did not create a target')
    const attached = await connection.send('Target.attachToTarget', { targetId: created.targetId, flatten: true }) as { sessionId?: unknown }
    if (typeof attached?.sessionId !== 'string') throw new BrowserError('the browser did not attach to the target')
    const session = new BrowserSession(connection, attached.sessionId, created.targetId)
    await connection.send('Page.enable', {}, session.sessionId)
    await connection.send('Runtime.enable', {}, session.sessionId)
    return session
  }

  /** Navigate and wait for the load event. */
  async navigate(url: string): Promise<string> {
    if (!/^https?:\/\//u.test(url)) throw new BrowserError(`Refusing to open a non-http(s) URL: ${url}`)
    const loaded = this.connection.armEvent('Page.loadEventFired', this.sessionId, CDP_LOAD_TIMEOUT_MS)
    try {
      await this.connection.send('Page.navigate', { url }, this.sessionId)
      await loaded.promise
    } finally {
      loaded.cancel()
    }
    const state = await this.state()
    return `opened ${state.url}${state.title === '' ? '' : ` — ${state.title}`}`
  }

  /** Current page title, URL and visible text. */
  async snapshot(selector?: string): Promise<string> {
    const expression = `(() => {
      const el = ${selector === undefined ? 'document.body' : `document.querySelector(${JSON.stringify(selector)})`};
      if (el === null) return JSON.stringify({ error: 'selector not found' });
      return JSON.stringify({ title: document.title, url: location.href, text: (el.innerText || '').slice(0, ${String(MAX_SNAPSHOT_CHARS)}) });
    })()`
    const raw = await this.evaluateRaw(expression)
    let parsed: { title?: unknown, url?: unknown, text?: unknown, error?: unknown }
    try {
      parsed = JSON.parse(String(raw)) as typeof parsed
    } catch {
      throw new BrowserError('the page snapshot was not readable')
    }
    if (parsed.error !== undefined) throw new BrowserError(String(parsed.error))
    const title = typeof parsed.title === 'string' ? parsed.title : ''
    const url = typeof parsed.url === 'string' ? parsed.url : ''
    const text = typeof parsed.text === 'string' ? parsed.text : ''
    return `${title === '' ? url : `${title} — ${url}`}\n\n${text}`
  }

  /** Click the first element matching a selector. */
  async click(selector: string): Promise<string> {
    const result = await this.evaluateRaw(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (el === null) return 'not found';
      el.scrollIntoView({ block: 'center' });
      el.click();
      return 'clicked';
    })()`)
    if (result === 'not found') throw new BrowserError(`No element matches ${selector}.`)
    return `clicked ${selector}`
  }

  /** Focus one element and set its value with native events. */
  async type(selector: string, text: string): Promise<string> {
    const result = await this.evaluateRaw(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (el === null) return 'not found';
      el.focus();
      const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value')?.set;
      if (setter) setter.call(el, ${JSON.stringify(text)}); else el.value = ${JSON.stringify(text)};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return 'typed';
    })()`)
    if (result === 'not found') throw new BrowserError(`No element matches ${selector}.`)
    return `typed into ${selector}`
  }

  /** Evaluate one expression and return its value. */
  async evaluate(expression: string): Promise<string> {
    const value = await this.evaluateRaw(expression, true)
    if (typeof value === 'string') return value
    return JSON.stringify(value)
  }

  /** Capture a PNG screenshot and return its path. */
  async screenshot(name: string, cwd: string): Promise<string> {
    const result = await this.connection.send('Page.captureScreenshot', { format: 'png' }, this.sessionId) as { data?: unknown }
    if (typeof result?.data !== 'string') throw new BrowserError('the browser did not return a screenshot')
    const path = workspaceDataPath(cwd, name)
    writeAtomic(path, Buffer.from(result.data, 'base64'))
    return path
  }

  /** Close the page target and the connection. */
  async close(): Promise<void> {
    try {
      await this.connection.send('Target.closeTarget', { targetId: this.targetId })
    } catch {
      // The target may already be gone.
    }
    this.connection.close()
  }

  /** Evaluate and return the raw value. */
  private async evaluateRaw(expression: string, awaitPromise = false): Promise<unknown> {
    const response = await this.connection.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
    }, this.sessionId) as { result?: { value?: unknown, description?: string }, exceptionDetails?: { text?: string, exception?: { description?: string } } }
    const exception = response?.exceptionDetails
    if (exception !== undefined) {
      const detail = exception.exception?.description ?? exception.text ?? 'evaluation failed'
      throw new BrowserError(detail)
    }
    return response?.result?.value ?? response?.result?.description
  }

  /** Page state used by navigate's confirmation line. */
  private async state(): Promise<{ readonly url: string, readonly title: string }> {
    const raw = await this.evaluateRaw('JSON.stringify({ url: location.href, title: document.title })')
    try {
      const parsed = JSON.parse(String(raw)) as { url?: unknown, title?: unknown }
      return {
        url: typeof parsed.url === 'string' ? parsed.url : '',
        title: typeof parsed.title === 'string' ? parsed.title : '',
      }
    } catch {
      return { url: '', title: '' }
    }
  }
}

/** One lazily opened browser session. */
export class BrowserManager {
  private session: Promise<BrowserSession> | undefined

  constructor(
    private readonly config: BrowserConfig,
    private readonly transport: CdpTransport = createWebSocketTransport(),
    private readonly logger?: LoggerLike,
    private readonly options: { readonly webSocketUrl?: string } = {},
  ) {}

  /** The shared session, opening it on first use. */
  sessionFor(): Promise<BrowserSession> {
    if (this.session === undefined) {
      const opening = (async () => {
        const url = this.options.webSocketUrl ?? await discoverWebSocketUrl(this.config.endpoint)
        const connection = await CdpConnection.connect(this.transport, url, this.logger)
        connection.onClose(() => {
          if (this.session === opening) this.session = undefined
        })
        try {
          return await BrowserSession.open(connection)
        } catch (error: unknown) {
          connection.close()
          throw error
        }
      })()
      this.session = opening
      opening.catch(() => {
        if (this.session === opening) this.session = undefined
      })
    }
    return this.session
  }

  /** Close the session, if one was opened. */
  async close(): Promise<void> {
    const pending = this.session
    this.session = undefined
    if (pending === undefined) return
    try {
      await (await pending).close()
    } catch {
      // A session that never opened has nothing to close.
    }
  }
}

