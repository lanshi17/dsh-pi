/**
 * `/stats view`: the session summary as a local dashboard page.
 *
 * oh-my-pi's `/stats` launches a web dashboard. dsh-pi serves the same numbers
 * from a loopback HTTP server: a token-gated page polls `/stats.json` and
 * renders the panel's facts, refreshed by the terminal while it is open.
 *
 * @module dsh-pi/terminal/chat/stats-server
 */

import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { SessionStats } from './stats.ts'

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
      document.getElementById('stats').innerHTML = rows
        .map(([label, value]) => '<tr><td>' + label + '</td><td>' + value(stats) + '</td></tr>')
        .join('');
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
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (url.searchParams.get('t') !== token) {
      response.writeHead(401, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      response.end('dsh-pi: missing or invalid token\n')
      return
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      response.end(PAGE)
      return
    }
    if (url.pathname === '/stats.json') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      response.end(JSON.stringify(current ?? null))
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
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
