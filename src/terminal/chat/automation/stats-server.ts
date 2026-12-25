/**
 * `/stats view`: the session summary as a local dashboard page.
 *
 * oh-my-pi's `/stats` launches a web dashboard. dsh-pi serves the same numbers
 * from a loopback HTTP server: a token-gated page polls `/stats.json` and
 * renders the panel's facts, refreshed by the terminal while it is open.
 *
 * @module dsh-pi/terminal/chat/stats-server
 */

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { SessionStats } from './stats.ts'

const STATS_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

function tokenEquals(provided: string | null, expected: string): boolean {
  if (provided === null) return false
  const a = createHash('sha256').update(provided).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (hostHeader === undefined || hostHeader === '') return true
  const parsed = URL.parse(`http://${hostHeader}`)
  if (parsed === null) return false
  const hostname = parsed.hostname.toLowerCase()
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
}

/** One running dashboard. */
export interface StatsDashboard {
  readonly url: string
  publish(stats: SessionStats): void
  stop(): Promise<void>
}

/** Viewer page: a small table refreshed from `/stats.json`. */
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>dsh-pi · session stats</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #101014; color: #d8d8e0; font: 13px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; }
  header { padding: 10px 14px; border-bottom: 1px solid #2a2a33; }
  header strong { color: #a798d7; }
  main { padding: 14px; }
  table { border-collapse: collapse; }
  td { padding: 3px 14px 3px 0; }
  td:first-child { color: #8a8a96; }
</style>
</head>
<body>
<header><strong>dsh-pi</strong> · session stats</header>
<main><table id="stats"></table></main>
<script>
  const token = new URLSearchParams(location.search).get('t') || '';
  const rows = [
    ['turns', s => s.turns],
    ['steps', s => s.steps],
    ['messages', s => s.userMessages + ' user · ' + s.assistantMessages + ' assistant'],
    ['tools', s => s.toolCalls + ' calls'],
    ['elapsed', s => s.durationMs + ' ms'],
    ['tokens', s => '↑' + s.input + ' ↓' + s.output + ' (reasoning ' + s.reasoning + ')'],
    ['cache', s => 'read ' + s.cacheRead + ' · write ' + s.cacheWrite + (s.cacheHitRate === undefined ? '' : ' · hit ' + s.cacheHitRate + '%')],
    ['server', s => 'web search ' + s.webSearch + ' · fetch ' + s.webFetch + ' · image search ' + s.imageSearch],
  ];
  async function refresh() {
    try {
      const response = await fetch('/stats.json?t=' + encodeURIComponent(token));
      if (!response.ok) return;
      const stats = await response.json();
      if (!stats) return;
      const table = document.getElementById('stats');
      table.replaceChildren(...rows.map(([label, value]) => {
        const tr = document.createElement('tr');
        const tdLabel = document.createElement('td');
        tdLabel.textContent = label;
        const tdValue = document.createElement('td');
        tdValue.textContent = String(value(stats));
        tr.append(tdLabel, tdValue);
        return tr;
      }));
    } catch {}
  }
  refresh();
  setInterval(refresh, 2000);
</script>
</body>
</html>
`

/**
 * Start the dashboard server.
 * @param port - port; 0 picks an ephemeral one.
 * @param token - share token; generated when omitted.
 * @returns the running dashboard.
 */
export async function startStatsDashboard(port = 0, token: string = randomUUID()): Promise<StatsDashboard> {
  let current: SessionStats | undefined
  const server: Server = createServer((request, response) => {
    const method = request.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', allow: 'GET, HEAD' })
      response.end('method not allowed\n')
      return
    }
    if (!isLoopbackHostHeader(request.headers.host)) {
      response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      response.end('forbidden host\n')
      return
    }
    const url = URL.parse(request.url ?? '/', 'http://127.0.0.1')
    if (url === null) {
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      response.end('bad request\n')
      return
    }
    if (!tokenEquals(url.searchParams.get('t'), token)) {
      response.writeHead(401, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
      response.end('dsh-pi: missing or invalid token\n')
      return
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'content-security-policy': STATS_CSP,
      })
      response.end(method === 'HEAD' ? undefined : PAGE)
      return
    }
    if (url.pathname === '/stats.json') {
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      })
      response.end(method === 'HEAD' ? undefined : JSON.stringify(current ?? null))
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
    response.end('not found\n')
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  const actual = typeof address === 'object' && address !== null ? address.port : port
  return {
    url: `http://127.0.0.1:${String(actual)}/?t=${token}`,
    publish(stats) { current = stats },
    async stop() {
      await new Promise<void>(resolve => {
        server.close(() => resolve())
        // An in-flight dashboard request must not keep `close()` pending.
        server.closeAllConnections()
      })
    },
  }
}
