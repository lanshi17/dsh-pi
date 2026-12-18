import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { openDatabase } from '../src/database.ts'
import { prepareCatalog } from '../src/sqlite-catalog.ts'
import { WorkspaceFileSearch } from '../src/terminal/chat/file-autocomplete.ts'
import { installedHome, installedLauncher } from './installed-launcher.ts'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-install-'))
  const install = join(dir, 'app')
  const outside = join(dir, 'outside')
  const home = installedHome(install)
  const launcher = installedLauncher(install)
  const original = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    if (original === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = original
    rmSync(dir, { recursive: true, force: true })
  })
  mkdirSync(outside)
  const run = (...args: string[]) => spawnSync(process.execPath, [launcher, ...args], {
    cwd: outside, encoding: 'utf8', env: { ...process.env, DSH_HOME: outside, HOME: outside, TMPDIR: outside, XDG_CACHE_HOME: outside, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' },
  })
  return { dir, outside, home, install, run }
}

test('launcher ignores inherited data paths and refuses a linked installation directory', { skip: process.platform === 'win32' }, t => {
  const { outside, install, run } = fixture(t)
  const data = join(install, 'data')
  symlinkSync(outside, data, 'dir')
  assert.equal(run('data').status, 1)
  rmSync(data)
  assert.equal(run('data').stdout.trim(), data)
  assert.deepEqual(readdirSync(outside), [])
  symlinkSync(join(outside, 'escaped.db'), join(data, 'dsh', 'dsh-pi.sqlite'))
  assert.throws(() => openDatabase(), /redirected database/)
  assert.deepEqual(readdirSync(outside), [])
})

function packageFixture(t: TestContext) {
  const { dir, install, outside, home } = fixture(t)
  const pkg = join(dir, '.bun', 'lib', 'node_modules', '@deepseek-harness-pi', 'dsh-pi')
  const data = join(outside, '.dsh-pi', 'data')
  const invoke = (root: string, args: string[], input = '') => spawnSync(process.execPath, [installedLauncher(root), ...args], {
    encoding: 'utf8', input, cwd: outside, env: { ...process.env, HOME: outside, USERPROFILE: outside, DSH_HOME: home, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' },
  })
  const run = (...args: string[]) => invoke(pkg, args)
  return { pkg, data, install, home, run, invoke }
}

test('an offline data tree retains encrypted keys, routes, preferences, attachments, workspaces and backups across package replacement', t => {
  const { pkg, data, install, home, run, invoke } = packageFixture(t)
  const source = join(install, 'data')
  const seed = (args: string[], input = '') => {
    const result = invoke(install, ['data', ...args], input)
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  seed(['provider', 'set', 'edge', '--base-url', 'https://example.org/v1', '--api-key-env', 'EDGE_API_KEY', '--model', 'old', '--default'])
  seed(['key', 'set', 'EDGE_API_KEY', '--stdin'], 'fixture-key\n')
  const snapshot = seed(['backup'])
  const files = ['.dsh-pi/settings.json', 'dsh/attachments/asset', 'dsh/workspaces/example/notes.md']
  mkdirSync(join(home, 'workspaces', 'example'))
  for (const file of files) writeFileSync(join(source, file), 'original')
  assert.match(run('import-data', home).stderr, /migrate-data/u)
  assert.equal(existsSync(data), false)
  const migrated = run('migrate-data', source)
  assert.equal(migrated.status, 0, migrated.stderr)
  assert.equal(migrated.stdout.trim(), data)
  rmSync(pkg, { recursive: true })
  assert.equal(run('data').stdout.trim(), data)
  assert.equal(existsSync(join(pkg, 'data')), false)
  for (const file of files) assert.equal(readFileSync(join(data, file), 'utf8'), 'original')
  assert.deepEqual(JSON.parse(run('data', 'keys').stdout), [{ kind: 'ref', name: 'EDGE_API_KEY' }])
  assert.equal(JSON.parse(run('data', 'verify', snapshot.id).stdout).id, snapshot.id)
  assert.equal(run('data', 'model', 'set', 'edge', 'new').status, 0)
  assert.match(run('migrate-data', source).stderr, /Refusing to overwrite/u)
  assert.deepEqual(JSON.parse(run('data', 'models').stdout).map((row: { id: string }) => row.id).sort(), ['new', 'old'])
  assert.equal(seed(['models']).length, 1)
})

test('package migration refuses a busy or redirected source and recovers committed WAL pages on retry', { skip: process.platform === 'win32' }, t => {
  const { pkg, data, run } = packageFixture(t)
  const legacy = installedHome(pkg)
  mkdirSync(join(legacy, 'state'), { recursive: true })
  const lock = new DatabaseSync(join(legacy, 'state', 'instance.sqlite'))
  try {
    lock.exec('BEGIN; SELECT * FROM sqlite_schema')
    assert.match(run('data').stderr, /Installation in use/u)
    assert.equal(existsSync(data), false)
  } finally { lock.close() }
  const key = join(legacy, 'credentials.key')
  symlinkSync(join(legacy, 'missing'), key)
  assert.match(run('data').stderr, /Refusing linked/u)
  assert.equal(existsSync(data), false)
  rmSync(key)
  const db = openDatabase(legacy)
  try {
    db.exec("CREATE TABLE marker(value); INSERT INTO marker VALUES('committed')")
    assert.ok(existsSync(join(legacy, 'dsh-pi.sqlite-wal')))
    const result = run('data')
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), data)
    const copy = new DatabaseSync(join(data, 'dsh', 'dsh-pi.sqlite'), { readOnly: true })
    try { assert.equal(copy.prepare('SELECT value FROM marker').get()?.value, 'committed') } finally { copy.close() }
  } finally { db.close() }
})

test('setup repairs a missing profile without indexing the empty DSH template over saved routes', { skip: process.platform === 'win32' }, t => {
  const { pkg, data, run } = packageFixture(t)
  const seed = run('data', 'provider', 'set', 'original', '--base-url', 'https://example.org/v1', '--model', 'saved', '--default')
  assert.equal(seed.status, 0, seed.stderr)
  const profile = join(data, 'dsh', 'profiles', 'dsh-pi')
  rmSync(profile, { recursive: true })
  const dsh = join(pkg, 'dsh')
  writeFileSync(dsh, `#!/bin/sh
if [ "$1" = '--version' ]; then echo 0.3.0-rc.3; exit 0; fi
profile="$DSH_HOME/profiles/dsh-pi"
mkdir -p "$profile"
[ -f "$profile/cordis.patch.yml" ] || echo '[]' > "$profile/cordis.patch.yml"
`, { mode: 0o755 })
  const result = spawnSync(process.execPath, [installedLauncher(pkg), 'setup'], {
    encoding: 'utf8', env: { ...process.env, HOME: join(data, '..', '..'), DSH_PI_DSH: dsh },
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8'), /original/u)
  assert.equal(JSON.parse(run('data', 'models').stdout)[0].id, 'saved')
})

test('migration never publishes an encrypted database with the wrong key', t => {
  const { home, install, data, run, invoke } = packageFixture(t)
  const seed = invoke(install, ['data', 'key', 'set', 'EDGE_API_KEY', '--stdin'], 'fixture-key\n')
  assert.equal(seed.status, 0, seed.stderr)
  writeFileSync(join(home, 'credentials.key'), Buffer.alloc(32))
  assert.match(run('migrate-data', join(install, 'data')).stderr, /Cannot authenticate stored credentials/u)
  assert.equal(existsSync(data), false)
})

test('file mentions do not index installation data or hide project folders also named data', async t => {
  const { install, dir, home, run } = fixture(t)
  const root = run('data').stdout.trim()
  const previous = process.env.DSH_PI_DATA
  process.env.DSH_PI_DATA = root
  const search = new WorkspaceFileSearch(install, { maxEntries: 500, maxResults: 100, excludedDirectories: [] })
  t.after(() => {
    search.dispose()
    if (previous === undefined) delete process.env.DSH_PI_DATA
    else process.env.DSH_PI_DATA = previous
  })
  writeFileSync(join(home, 'credentials.key'), 'fixture')
  mkdirSync(join(install, 'example', 'data'), { recursive: true })
  writeFileSync(join(install, 'example', 'data', 'example.txt'), 'example')
  const signal = new AbortController().signal
  assert.deepEqual(await search.list('data/dsh/', signal), [])
  assert.deepEqual(await search.list('credentials.key', signal), [])
  assert.deepEqual(await search.list('example/data/', signal), [{ path: 'example/data/example.txt', kind: 'file' }])
})

test('migration preserves existing settings and restores the model projection from SQLite', t => {
  const { outside, home, run } = fixture(t)
  const patch = join(home, 'profiles', 'dsh-pi', 'cordis.patch.yml')
  const legacy = join(outside, 'cordis.patch.yml')
  const content = `- id: llm-pi-ai
  config:
    providers:
      local:
        apiKeyEnv: EXAMPLE_KEY
        api: openai-completions
        baseURL: https://example.org/v1
        models: [{ id: example, contextWindow: 65536 }]
- id: agent-default-model
  config: { provider: local, model: example }
`
  writeFileSync(legacy, content)
  writeFileSync(join(outside, 'model-presets.json'), JSON.stringify({ quiet: { provider: 'local', model: 'example', sampling: { temperature: 0.2 } } }))
  for (const count of [1, 0]) {
    const result = run('import-data', outside, outside)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).presets, count)
  }
  assert.equal(readFileSync(legacy, 'utf8'), content)
  const db = openDatabase()
  assert.equal(db.prepare('SELECT provider FROM models WHERE id=?').get('example')?.provider, 'local')
  assert.equal(db.prepare('SELECT count(*) n FROM model_presets').get()?.n, 1)
  db.close()
  rmSync(patch)
  prepareCatalog()
  assert.match(readFileSync(patch, 'utf8'), /EXAMPLE_KEY/u)
  writeFileSync(patch, '[]\n')
  assert.deepEqual(prepareCatalog(), [])
  assert.equal(existsSync(join(outside, 'dsh-pi.sqlite')), false)
  writeFileSync(legacy, content.replace('apiKeyEnv: EXAMPLE_KEY', 'apiKey: private-value'))
  const rejected = run('import-data', outside)
  assert.equal(rejected.status, 1)
  assert.doesNotMatch(rejected.stderr + readFileSync(patch, 'utf8'), /private-value/u)
})
