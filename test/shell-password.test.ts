import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspect } from 'node:util'
import { visibleWidth } from '#omp-tui'
import { PasswordPrompt } from '../src/terminal/components/dialogs/password-prompt.ts'
import { BRACKETED_PASTE_END, BRACKETED_PASTE_START } from '../src/terminal/core/text.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { detectShellPasswordPrompt, normalizeShellChunk } from '../src/terminal/chat/composer/shell-password.ts'

test('detects common sudo, passphrase and Chinese password prompts at the trailing line', () => {
  assert.equal(detectShellPasswordPrompt('[sudo] password for alice: '), '[sudo] password for alice:')
  assert.equal(detectShellPasswordPrompt('Password: '), 'Password:')
  assert.equal(detectShellPasswordPrompt("Enter passphrase for key '/home/u/.ssh/id_ed25519': "), "Enter passphrase for key '/home/u/.ssh/id_ed25519':")
  assert.equal(detectShellPasswordPrompt('请输入密码：'), '请输入密码：')
  assert.equal(detectShellPasswordPrompt('some log\n[sudo] password for bob:'), '[sudo] password for bob:')
  assert.equal(detectShellPasswordPrompt('Password'), undefined)
  assert.equal(detectShellPasswordPrompt('wrong password\n'), undefined)
  assert.equal(detectShellPasswordPrompt('Password: timeout in 5s'), undefined)
  assert.equal(detectShellPasswordPrompt('\u001b[1mPassword:\u001b[0m '), 'Password:')
  assert.equal(detectShellPasswordPrompt(`${'x'.repeat(220)}: password:`), undefined)
})

test('normalizes CRLF and CR from a shell PTY into line feeds', () => {
  assert.equal(normalizeShellChunk('a\r\nb\rc\n'), 'a\nb\nc\n')
})

test('PasswordPrompt masks input with asterisks and submits or cancels cleanly', () => {
  const saved: string[] = []
  const prompt = new PasswordPrompt('Password:', value => saved.push(value), assert.fail, false)
  prompt.handleInput('secret')
  const frame = prompt.render(60).join('\n')
  assert.match(frame, /Password required/u)
  assert.match(frame, /\*{6}/u)
  assert.doesNotMatch(frame + inspect(prompt) + JSON.stringify(prompt), /secret/u)
  for (const width of [4, 12, 30]) {
    assert.ok(prompt.render(width).every(line => visibleWidth(line) <= width))
  }
  assert.deepEqual(saved, [])
  prompt.handleInput('\r')
  assert.deepEqual(saved, ['secret'])
  assert.doesNotMatch(prompt.render(60).join('\n'), /\*/u)
})

test('PasswordPrompt handles bracketed paste and rejects multiline clipboard values', () => {
  const saved: string[] = []
  const prompt = new PasswordPrompt('Password:', value => saved.push(value), assert.fail, true)
  prompt.handleInput(`${BRACKETED_PASTE_START}pasted-pass${BRACKETED_PASTE_END}`)
  assert.doesNotMatch(prompt.render(50).join('\n') + inspect(prompt), /pasted-pass/u)
  prompt.handleInput('\r')
  assert.deepEqual(saved, ['pasted-pass'])
  prompt.handleInput(`${BRACKETED_PASTE_START}line1\nline2${BRACKETED_PASTE_END}`)
  prompt.handleInput('\r')
  assert.deepEqual(saved, ['pasted-pass'])
  prompt.handleInput(`${BRACKETED_PASTE_START}ok-value\r\n${BRACKETED_PASTE_END}`)
  prompt.handleInput('\r')
  assert.deepEqual(saved, ['pasted-pass', 'ok-value'])
})

test('PasswordPrompt Escape and Ctrl+C cancel without submitting', () => {
  for (const key of ['\x1b', '\x03']) {
    let cancelled = false
    const prompt = new PasswordPrompt('Password:', assert.fail, () => { cancelled = true }, false)
    prompt.handleInput('typed')
    prompt.handleInput(key)
    assert.equal(cancelled, true)
    prompt.handleInput('\r')
  }
})

test('PasswordPrompt selects saved session secrets with arrows without rendering their values', () => {
  const values = new Map([['DSH_CHAT_A', 'saved-secret-a'], ['DSH_CHAT_B', 'saved-secret-b']])
  const saved = [
    { ref: 'DSH_CHAT_A', label: 'SUDO_PASSWORD · [secret DSH_CHAT_A] · password / credential' },
    { ref: 'DSH_CHAT_B', label: '[secret DSH_CHAT_B] · token' },
  ]
  const submitted: string[] = []
  const prompt = new PasswordPrompt(
    '[sudo] password for alice:',
    value => submitted.push(value),
    assert.fail,
    false,
    createPalette(false),
    saved,
    ref => values.get(ref),
  )
  const initial = prompt.render(72).join('\n')
  assert.match(initial, /Saved secrets/u)
  assert.match(initial, /SUDO_PASSWORD/u)
  assert.doesNotMatch(initial + inspect(prompt) + JSON.stringify(prompt), /saved-secret/u)
  assert.match(initial, /↑\/↓ saved secret/u)
  prompt.handleInput('\x1b[B')
  assert.match(prompt.render(72).join('\n'), /❯\s+SUDO_PASSWORD/u)
  prompt.handleInput('\r')
  assert.deepEqual(submitted, ['saved-secret-a'])
  prompt.handleInput('\x1b[B')
  prompt.handleInput('\x1b[B')
  assert.match(prompt.render(72).join('\n'), /❯\s+\[secret DSH_CHAT_B\]/u)
  prompt.handleInput('typed')
  assert.match(prompt.render(72).join('\n'), /❯ \*{5}▏/u)
  prompt.handleInput('\r')
  assert.deepEqual(submitted, ['saved-secret-a', 'typed'])
  assert.ok(!prompt.render(72).join('\n').includes('saved-secret'))
})
