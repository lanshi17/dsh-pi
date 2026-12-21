import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { installedHome, installedLauncher } from './installed-launcher.ts'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-management-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const launcher = installedLauncher(dir)
  const home = installedHome(dir)
  function run(args: string[], input = '', success = true) {
    const result = spawnSync(process.execPath, [launcher, 'data', ...args], { cwd: dir, encoding: 'utf8', input, timeout: 5000 })
    assert.equal(result.status, success ? 0 : 1, result.stderr || result.stdout)
    if (input.trim()) assert.equal(`${result.stdout}${result.stderr}`.includes(input.trim()), false)
    return success ? JSON.parse(result.stdout) : result.stderr
  }
  return { home, run }
}

const add = ['provider', 'set', 'edge', '--base-url', 'https://example.org/v1', '--api-key-env', 'EDGE_API_KEY', '--model', 'a', '--context', '8192', '--default']

test('offline management preserves other models and refuses orphaned defaults or unconfirmed deletion', t => {
  const { run } = fixture(t)
  assert.deepEqual(run(['sessions']), [])
  const initial = run(add)
  assert.equal(initial.default.model, 'a')
  assert.equal(initial.providers[0].key, 'EDGE_API_KEY')
  assert.equal(run(['model', 'set', 'edge', 'b', '65536']).providers[0].models.length, 2)
  run(['model', 'default', 'edge', 'b'])
  run(['model', 'remove', 'edge', 'a'], '', false)
  run(['model', 'remove', 'edge', 'b', '--yes'], '', false)
  run(['provider', 'remove', 'edge', '--yes'], '', false)
  run(['model', 'default', 'edge', 'missing'], '', false)
  assert.deepEqual(run(['models']), [
    { id: 'a', contextWindow: 8192, provider: 'edge', default: false },
    { id: 'b', contextWindow: 65536, provider: 'edge', default: true },
  ])
  run(['model', 'remove', 'edge', 'a', '--yes'])
  run(['provider', 'set', 'local', '--base-url', 'http://localhost:8080', '--model', 'example', '--default'])
  assert.equal(run(['provider', 'remove', 'edge', '--yes']).providers[0].name, 'local')
  assert.equal(run(['summary']).models, 1)
})

test('restoring swaps SQL and model projection, clears stale derived data and creates a usable rollback', t => {
  const { home, run } = fixture(t)
  const marker = 'test-only-private-key-20261215'
  run(add)
  run(['key', 'set', 'EDGE_API_KEY', '--stdin'], `${marker}\n`)
  const snapshot = run(['backup'])
  assert.equal(run(['verify', snapshot.id]).id, snapshot.id)
  const config = join(home, 'profiles', 'dsh-pi', 'cordis.patch.yml')
  const cache = join(home, 'storages', 'session_projcache', 'sessions')
  mkdirSync(cache, { recursive: true })
  writeFileSync(join(cache, 'derived.json'), 'newer')
  run(['model', 'set', 'edge', 'new-model'])
  run(['key', 'remove', 'EDGE_API_KEY', '--yes'])
  assert.deepEqual(run(['keys']), [])
  assert.match(readFileSync(config, 'utf8'), /new-model/u)
  run(['restore', snapshot.id], '', false)
  const lock = new DatabaseSync(join(home, 'state', 'instance.sqlite'))
  try {
    lock.exec('BEGIN; SELECT * FROM sqlite_schema')
    assert.match(run(['restore', snapshot.id, '--yes'], '', false), /in use/u)
    assert.match(run(['model', 'default', 'edge', 'a'], '', false), /in use/u)
    assert.equal(run(['backups']).length, 1)
  } finally { lock.close() }
  const result = run(['restore', snapshot.id, '--yes'])
  assert.equal(result.restored, snapshot.id)
  assert.equal(run(['backups']).length, 2)
  assert.equal(existsSync(cache), false)
  assert.deepEqual(run(['keys']), [{ name: 'EDGE_API_KEY', kind: 'ref' }])
  assert.doesNotMatch(readFileSync(config, 'utf8'), /new-model|test-only-private-key/u)
  assert.equal(run(['models']).length, 1)
  run(['restore', result.rollback, '--yes'])
  assert.equal(run(['models']).length, 2)
  assert.deepEqual(run(['keys']), [])
  run(['delete-backup', snapshot.id, '--yes'])
  assert.equal(existsSync(join(home, 'backups', snapshot.id)), false)
})

test('credential CLI rejects inline keys and malformed stdin without leaking input', t => {
  const { run } = fixture(t)
  const marker = 'bad-inline-secret-9823011'
  const args = ['key', 'set', 'TEST_API_KEY']
  assert.equal(run([...args, marker], '', false).includes(marker), false)
  run([...args, '--stdin'], `${marker}\nother`, false)
  run([...args, '--stdin'], '', false)
  assert.deepEqual(run(['keys']), [])
})

test('update-dsh, update, setup and import-data require an exclusive installation lock', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-exclusive-cli-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const launcher = installedLauncher(dir)
  const home = installedHome(dir)
  mkdirSync(join(home, 'state'), { recursive: true })
  const lock = new DatabaseSync(join(home, 'state', 'instance.sqlite'))
  try {
    lock.exec('BEGIN; SELECT * FROM sqlite_schema')
    for (const args of [['setup'], ['update-dsh'], ['update'], ['import-data', dir]]) {
      const result = spawnSync(process.execPath, [launcher, ...args], {
        cwd: dir,
        encoding: 'utf8',
        timeout: 5_000,
        env: { ...process.env, DSH_PI_AUTO_UPDATE: '0' },
      })
      assert.equal(result.status, 1, `${args.join(' ')} must fail while installation is in use`)
      assert.match(result.stderr, /Installation in use/u, `${args.join(' ')} stderr: ${result.stderr}`)
    }
  } finally {
    lock.close()
  }
})
