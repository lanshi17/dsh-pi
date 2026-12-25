import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RemoteClipboard } from '../src/terminal/core/remote-clipboard.ts'
import type { PastePayload } from '../src/terminal/chat/composer/paste-attachments.ts'

const ST = '\x1b\\'
const OSC = '\x1b]5522;'
const b64 = (value: string | Uint8Array): string => Buffer.from(value).toString('base64')
const packet = (body: string): string => `${OSC}${body}${ST}`

function createClient(timeout = 500): { client: RemoteClipboard; writes: string[]; received: PastePayload[]; failures: number[] } {
  const writes: string[] = []
  const received: PastePayload[] = []
  const failures: number[] = []
  const client = new RemoteClipboard(
    data => writes.push(data),
    () => {},
    payload => received.push(payload),
    () => failures.push(1),
    timeout,
    null,
  )
  return { client, writes, received, failures }
}

test('multiplexers never receive the clipboard query probe', () => {
  const writes: string[] = []
  const events: string[] = []
  const client = new RemoteClipboard(data => writes.push(data), data => events.push(data), () => {}, () => events.push('hint'), 500, 'tmux')
  client.start()
  client.readClipboard()
  client.handleInput('typing')
  assert.deepEqual(events, ['hint', 'typing'])
  assert.deepEqual(writes, [])
  client.stop()
})

test('remote clipboard requests a complete image and reassembles chunks', () => {
  const { client, writes, received, failures } = createClient()
  client.start()
  client.handleInput('\x1b[?5522;2$y')
  client.readClipboard()
  const listing = /id=([^:;]+)/u.exec(writes.at(-1) ?? '')?.[1]
  assert.ok(listing)
  client.handleInput(packet(`type=read:status=OK:id=${listing}`))
  client.handleInput(packet(`type=read:status=DATA:id=${listing}:mime=Lg==;${b64('text/plain image/png')}`))
  client.handleInput(packet(`type=read:status=DONE:id=${listing}`))
  const request = writes.at(-1) ?? ''
  const id = /id=([^:;]+)/u.exec(request)?.[1]
  assert.ok(id)
  assert.ok(request.endsWith(`;${b64('image/png')}${ST}`))
  const bytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001049444154789c63f8cfc000470cc47100ae930ff1d05f239e0000000049454e44ae426082', 'hex')
  client.handleInput(packet(`type=read:status=OK:id=${id}`))
  client.handleInput(packet(`type=read:status=DATA:id=${id}:mime=${b64('image/png')};${b64(bytes.subarray(0, 4))}`))
  client.handleInput(packet(`type=read:status=DATA:id=${id}:mime=${b64('image/png')};${b64(bytes.subarray(4))}`))
  client.handleInput(packet(`type=read:status=DONE:id=${id}`))
  assert.equal(failures.length, 0)
  assert.equal(received.length, 1)
  assert.equal(received[0]?.kind, 'image')
  assert.equal(received[0]?.kind === 'image' ? received[0].data : '', bytes.toString('base64'))
})

test('unsupported SSH terminals keep typing live and advise native paste immediately', () => {
  const events: string[] = []
  const client = new RemoteClipboard(() => {}, key => events.push(key), () => {}, () => events.push('hint'), 500, null)
  client.start()
  client.readClipboard()
  client.handleInput('x')
  client.handleInput('\x1b[200~剪贴板\x1b[201~')
  assert.deepEqual(events, ['hint', 'x', '\x1b[200~剪贴板\x1b[201~'])
  client.stop()
})

test('a per-MIME paste notification works without a query response or echoed id', () => {
  const { client, writes, received, failures } = createClient()
  client.start()
  assert.ok(writes.includes('\x1b[?5522h'))
  const mime = b64('text/plain')
  client.handleInput(packet('type=read:status=OK:loc=primary'))
  client.handleInput(packet(`type=read:status=DATA:mime=${b64('text/html')}`))
  client.handleInput(packet(`type=read:status=DATA:mime=${mime}`))
  client.handleInput(packet('type=read:status=DONE'))
  assert.equal(writes.at(-1), `${OSC}type=read:loc=primary:mime=${mime}\x07`)
  const reply = packet(`type=read:status=DATA:mime=${mime};${b64('跨设备')}`)
  client.handleInput(reply.slice(0, 15))
  client.handleInput(reply.slice(15))
  client.handleInput(packet('type=read:status=DONE'))
  assert.deepEqual(received, [{ kind: 'text', text: '跨设备' }])
  assert.deepEqual(failures, [])
  client.stop()
})

test('Ctrl+V on a capable client gets text before replaying Enter', () => {
  const writes: string[] = []
  const events: string[] = []
  const client = new RemoteClipboard(data => writes.push(data), data => events.push(data),
    payload => { if (payload.kind === 'text') events.push(payload.text) }, () => assert.fail('transfer failed'), 500, null)
  client.start()
  client.handleInput('\x1b[?5522;1$y')
  client.readClipboard()
  client.handleInput('\r')
  for (const [mime, text] of [['.', 'text/plain'], ['text/plain', 'hello\n世界']] as const) {
    const request = writes.at(-1)!
    assert.ok(request.endsWith(`;${b64(mime)}${ST}`))
    const id = /id=([^:;]+)/u.exec(request)?.[1]
    client.handleInput(packet(`type=read:status=OK:id=${id}`))
    client.handleInput(packet(`type=read:status=DATA:id=${id}:mime=${b64(mime)};${b64(text)}`))
    assert.deepEqual(events, [])
    client.handleInput(packet(`type=read:status=DONE:id=${id}`))
  }
  assert.deepEqual(events, ['hello\n世界', '\r'])
  client.stop()
})

test('paste-event MIME listing authorizes a text or image read', () => {
  const { client, writes, received, failures } = createClient()
  client.start()
  client.handleInput('\x1b[?5522;2$y')
  const password = b64('one-time')
  client.handleInput(packet(`type=read:status=OK:pw=${password}`))
  client.handleInput(packet(`type=read:status=DATA:mime=${b64('.')}:pw=${password};${b64('text/plain')}`))
  client.handleInput(packet(`type=read:status=DONE:pw=${password}`))
  const request = writes.at(-1) ?? ''
  assert.match(request, new RegExp(`pw=${password}:name=${b64('Paste event')}`, 'u'))
  const id = /id=([^:;]+)/u.exec(request)?.[1]
  assert.ok(id)
  client.handleInput(packet(`type=read:status=OK:id=${id}`))
  client.handleInput(packet(`type=read:status=DATA:id=${id}:mime=${b64('text/plain')};${b64('remote text')}`))
  client.handleInput(packet(`type=read:status=DONE:id=${id}`))
  assert.deepEqual(received, [{ kind: 'text', text: 'remote text' }])
  assert.deepEqual(failures, [])
})

test('expired and mismatched reads cannot attach a late response', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { client, writes, received, failures } = createClient()
  client.start()
  client.handleInput('\x1b[?5522;2$y')
  client.readClipboard()
  const id = /id=([^:;]+)/u.exec(writes.at(-1) ?? '')?.[1]
  client.handleInput(packet('type=read:status=EPERM:id=unrelated'))
  assert.deepEqual(failures, [])
  t.mock.timers.tick(501)
  client.handleInput(packet(`type=read:status=OK:id=${id}`))
  assert.deepEqual(failures, [1])
  assert.deepEqual(received, [])
  client.stop()
})

test('matching remote errors fail the active read immediately', () => {
  const { client, writes, failures, received } = createClient()
  client.start()
  client.handleInput('\x1b[?5522;2$y')
  client.readClipboard()
  const id = /id=([^:;]+)/u.exec(writes.at(-1) ?? '')?.[1]
  assert.ok(id)
  client.handleInput(packet(`type=read:status=EPERM:id=${id}`))
  assert.deepEqual(failures, [1])
  assert.deepEqual(received, [])
})

test('remote clipboard errors do not leak queued input', () => {
  const writes: string[] = []
  const forwarded: string[] = []
  const received: PastePayload[] = []
  let failures = 0
  const client = new RemoteClipboard(data => writes.push(data), data => forwarded.push(data), payload => received.push(payload), () => { failures += 1 }, 500, null)
  client.start()
  client.handleInput('\x1b[?5522;2$y')
  client.readClipboard()
  const request = /id=([^:;]+)/u.exec(writes.at(-1) ?? '')?.[1] ?? ''
  client.handleInput('enter')
  assert.deepEqual(forwarded, [])
  client.handleInput(packet(`type=read:status=ENOSYS:id=${request}`))
  assert.equal(failures, 1)
  assert.deepEqual(forwarded, ['enter'])
  assert.deepEqual(received, [])
})
