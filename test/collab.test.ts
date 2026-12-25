/**
 * Collaboration server: token gating, the viewer page, SSE snapshots and
 * shutdown.
 * @module dsh-pi/test/collab
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CollabServer, isCollabEnabled, setCollabEnabled, stripTerminalControls } from '../src/shared/runtime/collab.ts'

function readerOf(response: Response): { read: () => Promise<string>, cancel: () => Promise<void> } {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  return {
    async read() {
      const { value, done } = await reader.read()
      return done ? '' : decoder.decode(value, { stream: true })
    },
    cancel: () => reader.cancel(),
  }
}

async function readUntil(read: () => Promise<string>, predicate: (text: string) => boolean, timeoutMs = 4_000): Promise<string> {
  let text = ''
  const deadline = Date.now() + timeoutMs
  while (!predicate(text)) {
    if (Date.now() > deadline) throw new Error(`timed out; received: ${text}`)
    const chunk = await read()
    if (chunk === '') break
    text += chunk
  }
  return text
}

test('stripTerminalControls removes SGR, OSC and controls', () => {
  assert.equal(stripTerminalControls('\x1b[31mred\x1b[39m'), 'red')
  assert.equal(stripTerminalControls('\x1b]0;title\x07text'), 'text')
  assert.equal(stripTerminalControls('a\x00b\tc'), 'abc')
  assert.equal(stripTerminalControls('plain'), 'plain')
})

test('the viewer page and events require the token', async () => {
  const server = await CollabServer.start({ token: 'test-token', port: 0 })
  try {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/\?t=test-token$/u)
    const page = await fetch(server.url)
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /EventSource/u)
    assert.match(html, /dsh-pi/u)
    assert.equal((await fetch(server.url.replace('?t=test-token', ''))).status, 401)
    assert.equal((await fetch(server.url.replace('?t=test-token', '?t=wrong'))).status, 401)
    assert.equal((await fetch(`${server.url.replace('/?t=', '/nope?t=')}`)).status, 404)
    assert.equal((await fetch(server.url, { method: 'POST' })).status, 405)
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
    assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/u)
    assert.equal(server.status().clients, 0)
  } finally {
    await server.stop()
  }
})

test('snapshots stream to viewers, including the latest before connecting', async () => {
  const server = await CollabServer.start({ token: 'tok', port: 0 })
  try {
    server.publish({ title: 'S', status: 'idle', lines: ['\x1b[32mhello\x1b[39m'] })
    const controller = new AbortController()
    const response = await fetch(`${server.url.replace('/?t=tok', '/events?t=tok')}`, { signal: controller.signal })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/u)
    const stream = readerOf(response)
    const first = await readUntil(stream.read, text => text.includes('event: snapshot'))
    assert.match(first, /retry: 2000/u)
    const payload = first.slice(first.indexOf('data: ') + 'data: '.length)
    const snapshot = JSON.parse(payload.split('\n')[0]!) as { title: string, status: string, lines: string[] }
    assert.equal(snapshot.title, 'S')
    assert.deepEqual(snapshot.lines, ['hello'])

    assert.equal(server.status().clients, 1)
    server.publish({ title: 'S2', status: 'working', lines: ['next'] })
    const second = await readUntil(stream.read, text => text.includes('"S2"'))
    assert.match(second, /"status":"working"/u)
    await stream.cancel()
    controller.abort()
    const deadline = Date.now() + 2_000
    while (server.status().clients !== 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.equal(server.status().clients, 0)
  } finally {
    await server.stop()
  }
})

test('stop closes a live viewer stream instead of waiting for it', async () => {
  const server = await CollabServer.start({ token: 'tok', port: 0 })
  const controller = new AbortController()
  const response = await fetch(`${server.url.replace('/?t=tok', '/events?t=tok')}`, { signal: controller.signal })
  assert.equal(response.status, 200)
  const stream = readerOf(response)
  await readUntil(stream.read, text => text.includes('retry: 2000'))
  assert.equal(server.status().clients, 1)
  const started = Date.now()
  await server.stop()
  assert.ok(Date.now() - started < 1_000, 'stop did not wait for the open stream')
  assert.deepEqual(server.status(), { running: false, clients: 0 })
  assert.equal(await stream.read(), '', 'the viewer stream ends with the server')
  controller.abort()
})

test('stop is idempotent and reports not running', async () => {
  const server = await CollabServer.start({ token: 't', port: 0 })
  const url = server.url
  await server.stop()
  assert.deepEqual(server.status(), { running: false, clients: 0 })
  await server.stop()
  await assert.rejects(fetch(url), /fetch failed|ECONNREFUSED/u)
})

test('the module flag mirrors the bundle gate', () => {
  setCollabEnabled(true)
  assert.equal(isCollabEnabled(), true)
  setCollabEnabled(false)
  assert.equal(isCollabEnabled(), false)
})
