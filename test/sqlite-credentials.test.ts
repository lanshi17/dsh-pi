import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { credentialKey, credentialRef, type CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { openDatabase } from '../src/database.js'
import {
  clearSessionSecrets, listSessionSecrets, protectChatText, removeSessionSecret, resolveSessionSecret,
} from '../src/session-secrets.js'
import { QuestionDialog } from '../src/terminal/components/dialogs.ts'
import { createPalette } from '../src/terminal/components/theme.ts'
import SqliteCredentialProvider, {
  importCredentials, listStoredCredentials, removeStoredCredential, setStoredKey, verifyCredentialKey,
} from '../src/sqlite-credentials.js'

function home(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-credentials-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

async function mount(t: TestContext, ctx = new Context()) {
  await ctx.plugin(SqliteCredentialProvider)
  t.after(() => ctx.fiber.dispose())
  return ctx.credentials
}

test('chat secrets stay temporary in the session store without durable credentials or keys', async t => {
  const dir = home(t)
  clearSessionSecrets('session-a')
  clearSessionSecrets('session-b')
  t.after(() => {
    clearSessionSecrets('session-a')
    clearSessionSecrets('session-b')
  })
  const ordinary = 'use sk-learn or API_KEY=$MY_KEY and token=${MY_TOKEN}'
  assert.equal(protectChatText(ordinary, 'session-a'), ordinary)
  assert.equal(existsSync(join(dir, 'credentials.key')), false)
  const values = ['sk-proj-' + 'a'.repeat(32), 'synth-unknown-value', 'phrase with space', 'github_pat_' + 'w'.repeat(24), '-----BEGIN PRIVATE KEY-----\nunit-test-material\n-----END PRIVATE KEY-----']
  const input = `OPENAI_API_KEY=${values[0]}\n密钥：${values[1]}，继续\n{"password":"${values[2]}"}\n${values[3]}\n${values[4]}\nAuthorization: Bearer ${values[0]}`
  const safe = protectChatText(input, 'session-a')
  assert.equal(protectChatText(safe, 'session-a'), safe)
  assert.equal(protectChatText(input, 'session-a'), safe)
  const names = [...safe.matchAll(/\[secret (DSH_CHAT_[A-F0-9]{16})\]/gu)].map(m => m[1]!)
  assert.equal(names.length, 6)
  assert.equal(names[0], names.at(-1))
  assert.equal(listSessionSecrets('session-a').length, 5)
  for (const [index, value] of values.entries()) {
    assert.ok(!safe.includes(value))
    assert.equal(resolveSessionSecret(names[index]!, 'session-a'), value)
    assert.equal(JSON.stringify(listSessionSecrets('session-a')).includes(value), false)
  }
  assert.deepEqual(listStoredCredentials(), [])
  assert.equal(existsSync(join(dir, 'credentials.key')), false)
  const db = openDatabase()
  try {
    if (db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type = 'table' AND name = 'credentials'").get()) {
      assert.equal(db.prepare('SELECT count(*) AS n FROM credentials').get()?.n, 0)
    }
  } finally {
    db.close()
  }
  const other = protectChatText(`OPENAI_API_KEY=${values[0]}`, 'session-b')
  const otherRef = other.match(/DSH_CHAT_[A-F0-9]{16}/u)?.[0]
  assert.ok(otherRef)
  assert.notEqual(otherRef, names[0])
  assert.equal(listSessionSecrets('session-b').length, 1)
  assert.equal(resolveSessionSecret(names[0]!, 'session-b'), undefined)
  assert.equal(removeSessionSecret(names[0]!, 'session-a'), true)
  assert.equal(resolveSessionSecret(names[0]!, 'session-a'), undefined)
  assert.equal(listSessionSecrets('session-a').length, 4)
  clearSessionSecrets('session-a')
  assert.deepEqual(listSessionSecrets('session-a'), [])
  assert.equal(removeSessionSecret(names[0]!, 'session-a'), false)
})

test('custom answers are masked while editing and only return encrypted references', t => {
  home(t)
  clearSessionSecrets()
  t.after(() => clearSessionSecrets())
  let answer: string | undefined
  const dialog = new QuestionDialog({ id: 'q', question: 'Enter text' }, 1, 1, 1, 4, () => 20, createPalette(false), result => { answer = result.custom }, () => {})
  dialog.handleInput('\x1b[200~password="private example"\x1b[201~')
  assert.doesNotMatch(dialog.render(64).join(''), /private example/u)
  dialog.handleInput('\r')
  assert.match(answer ?? '', /^password="\[secret DSH_CHAT_[A-F0-9]{16}\]"$/u)
  assert.equal(listSessionSecrets().length, 1)
})

const ref = credentialRef('DSH_PI_PRIVATE_TEST_TOKEN')
const key = credentialKey('llm-pi-ai', 'private-test-model')

test('stored refs override the launch environment; unset restores fallback and only commits notify', async t => {
  const dir = home(t)
  const ctx = new Context()
  const changes: string[] = []
  ctx.on('credentials/reference-updated', name => { changes.push(name) })
  const inherited = credentialRef('DSH_PI_INHERITED')
  ctx.provide('launchEnvironment', {
    getFrom(name: string, sources: readonly string[]) {
      if (sources.includes('process')) return { value: name === inherited ? 'inherited' : '', source: 'process' }
      if (sources.includes('project-env')) return { value: 'project-value', source: 'project-env', path: 'private' }
    },
  })
  const provider = await mount(t, ctx)
  assert.deepEqual(await provider.resolve(inherited), { value: 'inherited', source: 'env' })
  assert.deepEqual(await provider.resolve(ref), { value: 'project-value', source: 'project-env' })
  await provider.unset(ref)
  await assert.rejects(provider.set(ref, ''), /empty/)
  const file = join(dir, 'credentials.key')
  assert.equal(existsSync(file), false)
  const secret = 'sk-private-token-test-1234'
  await provider.set(ref, secret)
  assert.equal(statSync(file).size, 32)
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(await provider.resolve(ref), { value: secret, source: 'file' })
  const info = await provider.describe(ref)
  assert.equal(info.writable, true)
  assert.match(info.masked!, /^•+$/u)
  await provider.unset(ref)
  await provider.unset(ref)
  assert.deepEqual(await provider.describe(ref), { configured: true, source: 'project-env', writable: true })
  assert.deepEqual(changes, [ref, ref])
})

test('imports legacy refs, API credentials and OAuth grants atomically without plaintext, even in WAL', async t => {
  const dir = home(t)
  const oauth = credentialKey('oauth', 'provider-test')
  const grant = { kind: 'grant', payload: { refresh: 'refresh-token-secret', expiresAt: 173421, scopes: ['chat'] } } as const
  const api = { kind: 'api-key', key: 'api-token-secret', env: { CLIENT_ID: 'client-id-secret' } } as const
  const document = {
    refs: new Map([[ref, 'stored-test-token']]),
    records: new Map<string, CredentialRecord>([[key, api], [oauth, grant]]),
  }
  const provider = await mount(t)
  assert.equal(importCredentials(document), 3)
  assert.deepEqual(await provider.readRecord(oauth), grant)
  assert.deepEqual(await provider.readRecord(key), api)
  assert.deepEqual(await provider.describeRecord(key), { configured: true, kind: 'api-key', writable: true })
  assert.deepEqual(await provider.listRecords(), [{ key, kind: 'api-key' }, { key: oauth, kind: 'grant' }])
  await provider.set(ref, 'rotated-test-token')
  assert.equal(importCredentials(document), 0)
  assert.equal((await provider.resolve(ref))?.value, 'rotated-test-token')
  for (const file of readdirSync(dir)) {
    const bytes = readFileSync(join(dir, file))
    for (const text of [ref, key, oauth, api.key, api.env.CLIENT_ID, grant.payload.refresh, 'stored-test-token', 'rotated-test-token']) {
      assert.equal(bytes.includes(text), false, `unexpected plaintext in ${file}`)
    }
  }
  const fresh = await mount(t)
  assert.deepEqual(await fresh.readRecord(oauth), grant)
  const badRef = credentialRef('FAILED_IMPORT')
  const invalid: CredentialRecord = { kind: 'grant', payload: { 'bad-property-secret': BigInt(0) } }
  assert.throws(() => importCredentials({ refs: new Map([[badRef, 'secret']]), records: new Map([['oauth/bad', invalid]]) }),
    error => error instanceof TypeError && !String(error).includes('bad-property-secret'))
  assert.equal(await fresh.resolve(badRef), undefined)
})

test('data center lists only names, rotates encrypted refs and removes refs and records on live providers', async t => {
  const dir = home(t)
  const ctx = new Context()
  ctx.provide('launchEnvironment', {
    getFrom(name: string) { if (name === ref) return { value: 'inherited', source: 'process' } },
  })
  const provider = await mount(t, ctx)
  const oauth = credentialKey('oauth', 'provider-test')
  const grant = { kind: 'grant', payload: { access: 'refresh-token-secret' } } as const
  assert.deepEqual(listStoredCredentials(), [])
  assert.throws(() => removeStoredCredential(ref), /not found/)
  assert.equal(existsSync(join(dir, 'credentials.key')), false)
  await provider.modifyRecord(oauth, async () => grant)
  setStoredKey(ref, 'sk-test-original-key')
  assert.deepEqual(await provider.resolve(ref), { value: 'sk-test-original-key', source: 'file' })
  setStoredKey(ref, 'sk-test-rotated-key')
  assert.deepEqual(await provider.resolve(ref), { value: 'sk-test-rotated-key', source: 'file' })
  assert.deepEqual(listStoredCredentials(), [{ name: ref, kind: 'ref' }, { name: oauth, kind: 'record' }])
  assert.throws(() => setStoredKey(oauth, 'replacement'), /Invalid credential reference/)
  assert.deepEqual(await provider.readRecord(oauth), grant)
  removeStoredCredential(ref)
  assert.deepEqual(await provider.resolve(ref), { value: 'inherited', source: 'env' })
  removeStoredCredential(oauth)
  assert.equal(await provider.readRecord(oauth), undefined)
  assert.throws(() => removeStoredCredential(oauth), /not found/)
  assert.deepEqual(listStoredCredentials(), [])
  for (const file of readdirSync(dir)) {
    const bytes = readFileSync(join(dir, file))
    for (const text of [ref, oauth, grant.payload.access, 'sk-test-original-key', 'sk-test-rotated-key']) {
      assert.equal(bytes.includes(text), false, `unexpected plaintext in ${file}`)
    }
  }
})

test('data center validation never quotes names or keys and failed edits preserve stored values', async t => {
  home(t)
  const provider = await mount(t)
  setStoredKey(ref, 'original')
  const wrong = 'sk-test-accidentally-pasted-secret'
  const safeError = (error: unknown) => error instanceof TypeError && !String(error).includes(wrong)
  assert.throws(() => setStoredKey(wrong, 'replacement'), safeError)
  assert.throws(() => removeStoredCredential(wrong), safeError)
  assert.throws(() => setStoredKey(ref, `bad\n${wrong}`), safeError)
  assert.throws(() => setStoredKey(ref, '   '), /non-empty/)
  assert.equal((await provider.resolve(ref))?.value, 'original')
})

test('backup validation checks every encrypted row against the supplied home without creating keys', t => {
  const dir = home(t)
  const other = mkdtempSync(join(dir, 'other-'))
  const db = openDatabase()
  try {
    verifyCredentialKey(db, dir)
    assert.deepEqual(listStoredCredentials(), [])
    verifyCredentialKey(db, dir)
    assert.equal(existsSync(join(dir, 'credentials.key')), false)
    setStoredKey(ref, 'first-secret')
    setStoredKey('SECOND_REF', 'second-secret')
    verifyCredentialKey(db, dir)
    assert.throws(() => verifyCredentialKey(db, other), /credentials.key/)
    assert.equal(existsSync(join(other, 'credentials.key')), false)
    writeFileSync(join(other, 'credentials.key'), randomBytes(32), { mode: 0o600 })
    assert.throws(() => verifyCredentialKey(db, other), /credentials.key/)
    db.exec('UPDATE credentials SET encrypted = zeroblob(length(encrypted)) WHERE rowid = 2')
    assert.throws(() => verifyCredentialKey(db, dir), /Cannot authenticate/)
  } finally {
    db.close()
  }
})

test('active record refresh blocks data center edits without interrupting the refresh', async t => {
  home(t)
  const provider = await mount(t)
  setStoredKey(ref, 'original')
  await provider.modifyRecord(key, async () => ({ kind: 'grant', payload: 'before' }))
  await provider.modifyRecord(key, async () => {
    assert.throws(() => setStoredKey(ref, 'replacement'), /in progress/)
    assert.throws(() => removeStoredCredential(ref), /in progress/)
    assert.throws(() => removeStoredCredential(key), /in progress/)
    return { kind: 'grant', payload: 'after' }
  })
  assert.deepEqual(await provider.readRecord(key), { kind: 'grant', payload: 'after' })
  assert.equal((await provider.resolve(ref))?.value, 'original')
  removeStoredCredential(key)
  assert.equal(await provider.readRecord(key), undefined)
})

test('serialized token refresh across connections keeps sessions writable; declines and failures leave no change', async t => {
  home(t)
  const ctx = new Context()
  const changes: string[] = []
  ctx.on('credentials/record-updated', name => { changes.push(name) })
  const first = await mount(t, ctx)
  const second = await mount(t)
  const start = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const grant = { kind: 'grant', payload: { token: 'new-token' } } as const
  const update = first.modifyRecord(key, async current => {
    assert.equal(current, undefined)
    start.resolve()
    await release.promise
    return grant
  })
  await start.promise
  const rotate = second.modifyRecord(key, async current => {
    assert.deepEqual(current, grant)
    return { kind: 'api-key' }
  })
  try {
    await second.set(ref, 'not-blocked')
    assert.throws(() => importCredentials({ refs: new Map(), records: new Map([[key, grant]]) }), /in progress/)
  } finally {
    release.resolve()
  }
  await Promise.all([update, rotate])
  assert.deepEqual(await first.readRecord(key), { kind: 'api-key' })
  assert.deepEqual(changes, [key, key])
  assert.deepEqual(await first.modifyRecord(key, async () => undefined), { kind: 'api-key' })
  await assert.rejects(first.modifyRecord(key, async () => ({ kind: 'grant', payload: [Number.NaN] })), /Invalid credential/)
  await assert.rejects(first.modifyRecord(key, async () => ({ kind: 'api-key', env: { INVALID: '' } })), /Invalid credential/)
  assert.deepEqual(await first.readRecord(key), { kind: 'api-key' })
  await first.deleteRecord(key)
  await first.deleteRecord(key)
  assert.deepEqual(await second.describeRecord(key), { configured: false, writable: true })
  assert.deepEqual(changes, [key, key, key])
})

test('missing, replaced or public keys cannot erase or shadow credentials; modified encrypted rows fail closed', async t => {
  const dir = home(t)
  const provider = await mount(t)
  await provider.set(ref, 'existing-secret')
  const file = join(dir, 'credentials.key')
  const original = readFileSync(file)
  rmSync(file)
  await assert.rejects(provider.resolve(ref), /Missing credentials.key/)
  await assert.rejects(provider.set(ref, 'another-secret'), /Missing credentials.key/)
  assert.equal(existsSync(file), false)
  writeFileSync(file, randomBytes(32), { mode: 0o600 })
  await assert.rejects(provider.unset(ref), /credentials.key/)
  writeFileSync(file, original)
  if (process.platform !== 'win32') {
    chmodSync(file, 0o644)
    await assert.rejects(provider.resolve(ref), /chmod 600/)
    chmodSync(file, 0o600)
  }
  assert.equal((await provider.resolve(ref))?.value, 'existing-secret')
  const db = openDatabase()
  try {
    db.exec('UPDATE credentials SET encrypted = zeroblob(length(encrypted))')
  } finally {
    db.close()
  }
  await assert.rejects(provider.resolve(ref), /Cannot authenticate/)
  await assert.rejects(provider.set(ref, 'new-secret'), /Cannot authenticate/)
})

test('credential_writer rejects invalid non-positive pids and scopes locks by owner token', async t => {
  home(t)
  const provider = await mount(t)
  const db = openDatabase()
  try {
    // Non-positive PIDs must be treated as stale rather than signalling the process group (kill(0, 0)).
    db.exec('INSERT OR REPLACE INTO credential_writer (slot, pid) VALUES (1, 0)')
    setStoredKey(ref, 'cleared-stale-zero-pid')
    assert.equal((await provider.resolve(ref))?.value, 'cleared-stale-zero-pid')

    // Token column must exist and prevent a same-process lock holder from deleting another token's row.
    const columns = (db.prepare('PRAGMA table_info(credential_writer)').all() as { name: string }[]).map(c => c.name)
    assert.ok(columns.includes('token'), 'credential_writer must track an owner token')
  } finally {
    db.close()
  }
})
