/**
 * `/join`: URL validation and the viewer probe.
 * @module dsh-pi/test/join
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { looksLikeCollabViewer, parseJoinUrl, probeViewer } from '../src/terminal/chat/host/join.ts'

test('parseJoinUrl accepts http(s) and rejects everything else', () => {
  assert.deepEqual(parseJoinUrl('http://127.0.0.1:9000/?t=abc'), { url: 'http://127.0.0.1:9000/?t=abc' })
  assert.deepEqual(parseJoinUrl(' https://example.com/viewer '), { url: 'https://example.com/viewer' })
  assert.match((parseJoinUrl('') as { error: string }).error, /Usage: \/join/u)
  assert.match((parseJoinUrl('example.com') as { error: string }).error, /Not a URL/u)
  assert.match((parseJoinUrl('file:///etc/passwd') as { error: string }).error, /http\(s\)/u)
  assert.match((parseJoinUrl('https://user:pass@example.com/') as { error: string }).error, /credentials/u)
})

test('looksLikeCollabViewer requires the viewer markup', () => {
  assert.equal(looksLikeCollabViewer('<script>new EventSource("/events?t=x")</script>'), true)
  assert.equal(looksLikeCollabViewer('<html>hello</html>'), false)
  assert.equal(looksLikeCollabViewer('EventSource only'), false)
})

test('probeViewer reports reachability and viewer shape', async () => {
  const ok = await probeViewer('http://x/', async () => new Response('<script>new EventSource("/events")</script>', { status: 200 }))
  assert.equal(ok, 'ok')
  const notViewer = await probeViewer('http://x/', async () => new Response('<html>nope</html>', { status: 200 }))
  assert.equal(notViewer, 'not-viewer')
  const error = await probeViewer('http://x/', async () => new Response('missing', { status: 404 }))
  assert.equal(error, 'unreachable')
  const thrown = await probeViewer('http://x/', async () => { throw new Error('down') })
  assert.equal(thrown, 'unreachable')
})
