/**
 * `/stats view`: token gating, the page, the JSON snapshot and shutdown.
 * @module dsh-pi/test/stats-server
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startStatsDashboard } from '../src/terminal/chat/stats-server.ts'

const stats = {
  turns: 2, steps: 3, userMessages: 1, assistantMessages: 3, toolCalls: 4,
  durationMs: 62_000, input: 1200, output: 400, cacheRead: 300, cacheWrite: 100,
  reasoning: 80, webSearch: 4, webFetch: 1, imageSearch: 2, cacheHitRate: 19,
}

test('the dashboard requires the token and serves the snapshot', async () => {
  const dashboard = await startStatsDashboard(0, 'test-token')
  try {
    const page = await fetch(dashboard.url)
    assert.equal(page.status, 200)
    assert.match(await page.text(), /session stats/u)
    assert.equal((await fetch(dashboard.url.replace('?t=test-token', ''))).status, 401)
    const jsonUrl = dashboard.url.replace('/?t=', '/stats.json?t=')
    const empty = await fetch(jsonUrl)
    assert.equal(await empty.text(), 'null')
    dashboard.publish(stats)
    const published = await fetch(jsonUrl)
    assert.deepEqual(await published.json(), stats)
  } finally {
    await dashboard.stop()
  }
})

test('stop closes the server', async () => {
  const dashboard = await startStatsDashboard()
  const url = dashboard.url
  await dashboard.stop()
  await assert.rejects(fetch(url), /fetch failed|ECONNREFUSED/u)
})
