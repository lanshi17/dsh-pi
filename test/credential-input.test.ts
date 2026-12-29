import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspect } from 'node:util'
import { visibleWidth } from '#omp-tui'
import { CredentialInput } from '../src/terminal/components/dialogs/credential-input.js'
import { BRACKETED_PASTE_END, BRACKETED_PASTE_START } from '../src/terminal/core/text.js'
import { setKittyProtocolActive } from '../src/terminal/omp/primitives.ts'

test('typed keys stay masked even in narrow dialogs and submit only after editing', () => {
  const saved: string[] = []
  const input = new CredentialInput('MY_API_KEY', value => saved.push(value), assert.fail, false)
  input.handleInput('sk-private')
  input.handleInput('\x1b[65u')
  input.handleInput('错')
  input.handleInput('\x7f')
  input.handleInput('\x1b[D')
  const frame = input.render(50).join('\n')
  assert.match(frame, /Reference\s+MY_API_KEY/u)
  assert.match(frame, /MY_API_KEY/)
  assert.match(frame, /•+/u)
  assert.doesNotMatch(frame + inspect(input) + JSON.stringify(input), /sk-|private|错/)
  for (const width of [3, 8, 22]) {
    const lines = input.render(width)
    assert.ok(lines.every(line => visibleWidth(line) <= width))
    assert.doesNotMatch(lines.join('\n'), /sk-/)
  }
  assert.deepEqual(saved, [])
  input.handleInput('\r')
  assert.deepEqual(saved, ['sk-privateA'])
  assert.doesNotMatch(input.render(50).join('\n'), /•/u)
})

test('bracketed paste buffers chunks privately and trims clipboard line endings without auto-submit', () => {
  const saved: string[] = []
  const input = new CredentialInput('TEST', value => saved.push(value), assert.fail, true)
  input.handleInput(`${BRACKETED_PASTE_START}pasted-private`)
  assert.doesNotMatch(input.render(45).join('\n') + inspect(input), /pasted-private/)
  input.handleInput('-key')
  input.handleInput('\r')
  input.handleInput(`\n${BRACKETED_PASTE_END}`)
  assert.deepEqual(saved, [])
  const frame = input.render(45).join('\n')
  assert.match(frame, /保存/u)
  assert.match(frame, /•+/u)
  assert.doesNotMatch(frame, /pasted|-key/)
  input.handleInput('\r')
  assert.deepEqual(saved, ['pasted-private-key'])
})

test('empty keys and multiline or control-bearing clipboard data cannot trigger a save or cancel', () => {
  const saved: string[] = []
  const input = new CredentialInput('TEST', value => saved.push(value), assert.fail, false)
  input.handleInput('   ')
  input.handleInput('\r')
  for (const bad of ['first-secret\nsecond-secret', 'bad\x03secret']) {
    input.handleInput(`${BRACKETED_PASTE_START}${bad}${BRACKETED_PASTE_END}`)
    assert.doesNotMatch(input.render(50).join('\n'), /secret/)
    input.handleInput('\r')
  }
  assert.deepEqual(saved, [])
  input.handleInput(`${BRACKETED_PASTE_START}valid-key${BRACKETED_PASTE_END}\r`)
  assert.deepEqual(saved, ['valid-key'])
})

test('Esc and Ctrl+C cancel and discard pending key text', () => {
  for (const key of ['\x1b', '\x03']) {
    let cancelled = false
    const input = new CredentialInput('TEST', assert.fail, () => { cancelled = true }, false)
    input.handleInput('never-submit')
    input.handleInput(key)
    assert.equal(cancelled, true)
    assert.doesNotMatch(input.render(50).join('\n'), /never-submit|•/u)
    input.handleInput('\r')
  }
})

test('Kitty key releases do not duplicate typed credentials', () => {
  const saved: string[] = []
  setKittyProtocolActive(true)
  try {
    const input = new CredentialInput('TEST', value => saved.push(value), assert.fail, false)
    input.handleInput('\x1b[97u')
    input.handleInput('\x1b[97;1:3u')
    input.handleInput('\x1b[98u')
    input.handleInput('\x1b[98;1:3u')
    input.handleInput('\r')
    assert.deepEqual(saved, ['ab'])
  } finally {
    setKittyProtocolActive(false)
  }
})
