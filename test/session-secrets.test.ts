import assert from 'node:assert/strict'
import { test } from 'node:test'
import { maskSecretDraft } from '../src/shared/runtime/secrets.js'
import {
  addSessionSecret, clearSessionSecrets, isSessionSecretName, listSessionSecrets, protectChatText,
  formatSessionSecretVariables, removeSessionSecret, resolveSessionSecret, sessionSecretEnvironment,
  sessionSecretVariableNames,
} from '../src/shared/runtime/session-secrets.js'
import { runSessionSecretsCommand } from '../src/terminal/chat/session/session-secrets.ts'
import type { PiPanelDeps } from '../src/terminal/components/panels.ts'

test('recognized pasted private keys and passwords stay in the current session only', t => {
  clearSessionSecrets('s1')
  clearSessionSecrets('s2')
  t.after(() => {
    clearSessionSecrets('s1')
    clearSessionSecrets('s2')
  })
  const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----'
  const pgp = '-----BEGIN PGP PRIVATE KEY BLOCK-----\nxyz\n-----END PGP PRIVATE KEY BLOCK-----'
  const password = 'correct horse battery staple'
  const input = `${pem}\n${pgp}\n密码："${password}"\nAuthorization: Bearer ${'b'.repeat(24)}`
  assert.doesNotMatch(maskSecretDraft(input), /abc|xyz|correct horse|bbbbbbbb/u)
  const safe = protectChatText(input, 's1')
  assert.doesNotMatch(safe, /abc|xyz|correct horse|bbbbbbbb/u)
  const entries = listSessionSecrets('s1')
  assert.equal(entries.length, 4)
  assert.deepEqual(entries.map(entry => entry.kind).sort(), ['credential', 'credential', 'private key', 'private key'])
  for (const entry of entries) assert.equal(JSON.stringify(entry).includes('correct horse'), false)
  const refs = [...safe.matchAll(/\[secret (DSH_CHAT_[A-F0-9]{16})\]/gu)].map(match => match[1]!)
  assert.equal(resolveSessionSecret(refs[0]!, 's1'), pem)
  assert.equal(resolveSessionSecret(refs[1]!, 's1'), pgp)
  assert.equal(resolveSessionSecret(refs[2]!, 's1'), password)
  assert.equal(resolveSessionSecret(refs[0]!, 's2'), undefined)
  assert.deepEqual(listSessionSecrets('s2'), [])
})

test('manual session secrets dedupe within a session, reject invalid input and clear on removal', t => {
  clearSessionSecrets('manual')
  t.after(() => clearSessionSecrets('manual'))
  const secret = 'temporary-password'
  const first = addSessionSecret(secret, 'manual')
  assert.equal(addSessionSecret(secret, 'manual').ref, first.ref)
  assert.equal(listSessionSecrets('manual').length, 1)
  assert.equal(resolveSessionSecret(first.ref, 'manual'), secret)
  const wrong = 'sensitive-value-not-echoed'
  for (const bad of ['', '   ', `line\n${wrong}`, `control\x03${wrong}`]) {
    assert.throws(
      () => addSessionSecret(bad, 'manual'),
      error => error instanceof TypeError && !String(error).includes(wrong),
    )
  }
  assert.equal(removeSessionSecret(first.ref, 'manual'), true)
  assert.equal(removeSessionSecret(first.ref, 'manual'), false)
  assert.deepEqual(listSessionSecrets('manual'), [])
})

test('optional temporary variable names identify one session secret and can rotate it', t => {
  clearSessionSecrets('named')
  t.after(() => clearSessionSecrets('named'))
  const first = addSessionSecret('first-secret', 'named', '  MY_KEY  ')
  assert.equal(first.name, 'MY_KEY')
  assert.deepEqual(listSessionSecrets('named'), [{
    ref: first.ref, kind: 'credential', createdAt: first.createdAt, name: 'MY_KEY',
  }])
  const rotated = addSessionSecret('second-secret', 'named', 'MY_KEY')
  assert.notEqual(rotated.ref, first.ref)
  assert.equal(rotated.name, 'MY_KEY')
  assert.equal(listSessionSecrets('named').length, 1)
  assert.equal(resolveSessionSecret(first.ref, 'named'), undefined)
  assert.equal(resolveSessionSecret(rotated.ref, 'named'), 'second-secret')
  assert.equal(removeSessionSecret('MY_KEY', 'named'), true)
  assert.equal(removeSessionSecret('MY_KEY', 'named'), false)
  for (const bad of ['bad name', '123KEY', 'key-name', 'KE Y']) {
    assert.equal(isSessionSecretName(bad), false)
    assert.throws(() => addSessionSecret('value', 'named', bad), /Invalid temporary variable name/u)
  }
})

test('/secrets list and rm work by reference or temporary name without exposing values', t => {
  clearSessionSecrets('command')
  t.after(() => clearSessionSecrets('command'))
  const named = addSessionSecret('named-value', 'command', 'MY_KEY')
  const unnamed = addSessionSecret('unnamed-value', 'command')
  const deps = { agent: { session: { id: 'command' } } } as unknown as PiPanelDeps
  const actions = { notice: () => {}, confirm: () => {} }
  const list = runSessionSecretsCommand(deps, actions, 'list')
  assert.equal(list.kind, 'success')
  const listed = list.text ?? ''
  assert.match(listed, new RegExp(named.ref, 'u'))
  assert.match(listed, new RegExp(unnamed.ref, 'u'))
  assert.match(listed, /MY_KEY/u)
  assert.doesNotMatch(listed, /named-value|unnamed-value/u)
  const removedByName = runSessionSecretsCommand(deps, actions, 'rm MY_KEY')
  assert.equal(removedByName.kind, 'success')
  assert.match(removedByName.text ?? '', /MY_KEY/u)
  assert.equal(resolveSessionSecret(named.ref, 'command'), undefined)
  const removedByRef = runSessionSecretsCommand(deps, actions, `rm ${unnamed.ref}`)
  assert.equal(removedByRef.kind, 'success')
  assert.equal(listSessionSecrets('command').length, 0)
  const missing = runSessionSecretsCommand(deps, actions, 'rm MISSING')
  assert.equal(missing.kind, 'error')
  assert.doesNotMatch(missing.text, /MISSING/u)
  const badAdd = runSessionSecretsCommand(deps, actions, 'add BAD-NAME')
  assert.equal(badAdd.kind, 'error')
  const extra = runSessionSecretsCommand(deps, actions, 'add MY_KEY secret-value')
  assert.equal(extra.kind, 'error')
  assert.doesNotMatch(extra.text, /secret-value/u)
  assert.equal(runSessionSecretsCommand(deps, actions, 'unknown').kind, 'error')
  assert.equal(runSessionSecretsCommand(deps, actions, 'list extra').kind, 'error')
})

test('named session secrets become child environment variables only', t => {
  clearSessionSecrets('env')
  t.after(() => clearSessionSecrets('env'))
  addSessionSecret('unnamed-value', 'env')
  addSessionSecret('first-value', 'env', 'MY_EXPORT')
  addSessionSecret('rotated-value', 'env', 'MY_EXPORT')
  assert.deepEqual(sessionSecretEnvironment('env'), { MY_EXPORT: 'rotated-value' })
  assert.deepEqual(sessionSecretEnvironment('other'), {})
  removeSessionSecret('MY_EXPORT', 'env')
  assert.deepEqual(sessionSecretEnvironment('env'), {})
})

test('named session secret discovery exposes variable names without values', t => {
  clearSessionSecrets('prompt')
  t.after(() => clearSessionSecrets('prompt'))
  addSessionSecret('unnamed-value', 'prompt')
  addSessionSecret('named-value', 'prompt', 'PYPI_TOKEN')
  assert.deepEqual(sessionSecretVariableNames('prompt'), ['PYPI_TOKEN'])
  assert.deepEqual(sessionSecretVariableNames('other'), [])
  const prompt = formatSessionSecretVariables('prompt')
  assert.match(prompt, /\$PYPI_TOKEN/u)
  assert.doesNotMatch(prompt, /named-value|unnamed-value/u)
  assert.equal(formatSessionSecretVariables('other'), '')
  assert.equal(formatSessionSecretVariables(undefined), '')
})
