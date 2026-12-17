/**
 * Read-only collaboration over a local HTTP/SSE server.
 *
 * oh-my-pi's collab uses WebSocket transports and guest prompts. dsh-pi ships
 * the safe half: a loopback-only HTTP server that streams the terminal's
 * rendered transcript to a browser through Server-Sent Events. The link carries
 * a random token, the server refuses every other request, and there is no
 * inbound path at all — a guest can watch, never prompt, steer or approve.
 *
 * SSE (not WebSocket) keeps this dependency-free and is enough for one-way
 * streaming; the difference from omp's transport is recorded in the ledger.
 *
 * @module dsh-pi/collab
 */

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

const MAX_COLLAB_CLIENTS = 32
const MAX_CLIENT_BUFFER_BYTES = 2 * 1024 * 1024
const COLLAB_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

function tokenEquals(provided: string | null, expected: string): boolean {
  if (provided === null) return false
  const a = createHash('sha256').update(provided).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

function isAllowedHostHeader(hostHeader: string | undefined, boundHost: string): boolean {
  if (hostHeader === undefined || hostHeader === '') return true
  const parsed = URL.parse(`http://${hostHeader}`)
  if (parsed === null) return false
  const hostname = parsed.hostname.toLowerCase()
  const expected = boundHost.toLowerCase()
  return hostname === expected || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

/** One rendered snapshot pushed to viewers. */
export interface CollabSnapshot {
  /** Session title or workspace label. */
  readonly title: string
  /** One-line agent status. */
  readonly status: string
  /** Plain-text transcript lines, oldest first. */
  readonly lines: readonly string[]
}

/** A running collaboration server. */
export interface CollabStatus {
  readonly running: boolean
  readonly url?: string
  readonly clients: number
}

/** Options for one server. */
export interface CollabOptions {
  /** Bind host; loopback by default. */
  readonly host?: string
  /** Port; 0 picks an ephemeral one. */
  readonly port?: number
  /** Share token; generated when omitted. */
  readonly token?: string
}

/** Strip SGR and other terminal controls so a browser shows plain text. */
export function stripTerminalControls(text: string): string {
  return text
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/gu, '')
    .replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/gu, '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/gu, '')
}

/** The viewer page: one dark column updated by EventSource. */
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>dsh-pi · live session</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #101014; color: #d8d8e0; font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
  header { position: sticky; top: 0; background: #16161c; padding: 8px 12px; border-bottom: 1px solid #2a2a33; }
  header strong { color: #a798d7; }
  header span { color: #8a8a96; margin-left: 8px; }
  main { padding: 12px; white-space: pre-wrap; word-break: break-word; }
  #status { color: #8a8a96; }
</style>
</head>
<body>
<header><strong id="title">dsh-pi</strong><span id="status">connecting…</span></header>
<main id="transcript"></main>
<script>
  const token = new URLSearchParams(location.search).get('t') || '';
  const source = new EventSource('/events?t=' + encodeURIComponent(token));
  source.addEventListener('snapshot', event => {
    const snapshot = JSON.parse(event.data);
    document.getElementById('title').textContent = snapshot.title;
    document.getElementById('status').textContent = snapshot.status;
    document.getElementById('transcript').textContent = snapshot.lines.join('\\n');
    document.title = snapshot.title + ' · dsh-pi';
    window.scrollTo(0, document.body.scrollHeight);
  });
  source.addEventListener('error', () => {
    document.getElementById('status').textContent = 'disconnected';
  });
</script>
</body>
</html>
`

/** One loopback collaboration server. */
export class CollabServer {
  private readonly clients = new Set<ServerResponse>()
  private keepAlive: NodeJS.Timeout | undefined
  private snapshot: CollabSnapshot | undefined
  private port = 0
  private stopped = false

  private constructor(
    private readonly server: Server,
    private readonly token: string,
    private readonly host: string,
  ) {}

  private startKeepAlive(): void {
    this.keepAlive = setInterval(() => {
      this.writeAll(': keep-alive\n\n')
    }, 15_000)
    this.keepAlive.unref()
  }

  private dropClient(client: ServerResponse): void {
    this.clients.delete(client)
  }

  private writeAll(payload: string): void {
    for (const client of [...this.clients]) {
      if (client.destroyed || client.writableEnded) {
        this.dropClient(client)
        continue
      }
      if (client.writableLength > MAX_CLIENT_BUFFER_BYTES) {
        this.dropClient(client)
        client.destroy()
        continue
      }
      try {
        client.write(payload)
      } catch {
        this.dropClient(client)
        client.destroy()
      }
    }
  }

  /**
   * Start the server.
   * @param options - host, port and token.
   * @returns the running server.
   */
  static async start(options: CollabOptions = {}): Promise<CollabServer> {
    const host = options.host ?? '127.0.0.1'
    const token = options.token ?? randomUUID()
    let instance: CollabServer | undefined
    const server = createServer((request, response) => {
      instance?.handle(request, response)
    })
    instance = new CollabServer(server, token, host)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(options.port ?? 0, host, () => {
        server.off('error', reject)
        resolve()
      })
    })
    const address = server.address()
    instance.port = typeof address === 'object' && address !== null ? address.port : 0
    instance.startKeepAlive()
    return instance
  }

  /** The shareable viewer URL. */
  get url(): string {
    return `http://${this.host}:${String(this.port)}/?t=${this.token}`
  }

  /** Current server facts. */
  status(): CollabStatus {
    return this.stopped ? { running: false, clients: 0 } : { running: true, url: this.url, clients: this.clients.size }
  }

  /**
   * Push one snapshot to every connected viewer.
   * @param snapshot - rendered transcript and status.
   */
  publish(snapshot: CollabSnapshot): void {
    this.snapshot = {
      title: snapshot.title,
      status: snapshot.status,
      lines: snapshot.lines.map(stripTerminalControls),
    }
    const payload = `event: snapshot\ndata: ${JSON.stringify(this.snapshot)}\n\n`
    this.writeAll(payload)
  }

  /** Stop the server and drop every viewer. */
  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    if (this.keepAlive !== undefined) {
      clearInterval(this.keepAlive)
      this.keepAlive = undefined
    }
    for (const client of this.clients) client.end()
    this.clients.clear()
    await new Promise<void>(resolve => {
      this.server.close(() => resolve())
      // A viewer whose socket was killed mid-stream would otherwise keep
      // `close()` pending and stall a session swap.
      this.server.closeAllConnections()
    })
  }

  /** Route one request; anything without the token is refused. */
  private handle(request: IncomingMessage, response: ServerResponse): void {
    const method = request.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', allow: 'GET, HEAD' })
      response.end('method not allowed\n')
      return
    }
    if (!isAllowedHostHeader(request.headers.host, this.host)) {
      response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      response.end('forbidden host\n')
      return
    }
    const url = URL.parse(request.url ?? '/', `http://${this.host}`)
    if (url === null) {
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      response.end('bad request\n')
      return
    }
    if (!tokenEquals(url.searchParams.get('t'), this.token)) {
      response.writeHead(401, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
      response.end('dsh-pi: missing or invalid share token\n')
      return
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'content-security-policy': COLLAB_CSP,
      })
      response.end(method === 'HEAD' ? undefined : PAGE)
      return
    }
    if (url.pathname === '/events') {
      if (this.clients.size >= MAX_COLLAB_CLIENTS) {
        response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        response.end('too many viewers\n')
        return
      }
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      })
      if (method === 'HEAD') {
        response.end()
        return
      }
      const drop = (): void => { this.dropClient(response) }
      request.on('close', drop)
      response.on('close', drop)
      response.on('error', drop)
      response.write('retry: 2000\n\n')
      if (this.snapshot !== undefined) {
        response.write(`event: snapshot\ndata: ${JSON.stringify(this.snapshot)}\n\n`)
      }
      this.clients.add(response)
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
    response.end('not found\n')
  }
}

/** Module-level flag the terminal reads for `/collab`. */
let collabEnabled = false

/** Record whether the bundle enabled collaboration. */
export function setCollabEnabled(enabled: boolean): void {
  collabEnabled = enabled
}

/** Whether collaboration is enabled in this process. */
export function isCollabEnabled(): boolean {
  return collabEnabled
}
