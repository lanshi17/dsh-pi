import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { openDatabase } from '../src/shared/runtime/database.ts'
import { WorkspaceFileSearch } from '../src/terminal/chat/composer/file-autocomplete.ts'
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
  return { pkg, data, outside, run, invoke }
}

test('packaged installs keep data under ~/.dsh-pi/data across package replacement and ignore package-local data', t => {
  const { pkg, data, run, invoke } = packageFixture(t)
  const seed = (args: string[], input = '') => {
    const result = invoke(pkg, ['data', ...args], input)
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  assert.equal(existsSync(data), false)
  seed(['provider', 'set', 'edge', '--base-url', 'https://example.org/v1', '--api-key-env', 'EDGE_API_KEY', '--model', 'old', '--default'])
  seed(['key', 'set', 'EDGE_API_KEY', '--stdin'], 'fixture-key\n')
  const snapshot = seed(['backup'])
  const files = ['.dsh-pi/settings.json', 'dsh/attachments/asset', 'dsh/workspaces/example/notes.md']
  for (const file of files) {
    mkdirSync(join(data, dirname(file)), { recursive: true })
    writeFileSync(join(data, file), 'original')
  }
  rmSync(pkg, { recursive: true })
  assert.equal(run('data').stdout.trim(), data)
  assert.equal(existsSync(join(pkg, 'data')), false)
  for (const file of files) assert.equal(readFileSync(join(data, file), 'utf8'), 'original')
  assert.deepEqual(seed(['keys']), [{ kind: 'ref', name: 'EDGE_API_KEY' }])
  assert.equal(seed(['verify', snapshot.id]).id, snapshot.id)
  assert.equal(run('data', 'model', 'set', 'edge', 'new').status, 0)
  assert.deepEqual(seed(['models']).map((row: { id: string }) => row.id).sort(), ['new', 'old'])
})

test('setup repairs a missing profile without indexing the empty DSH template over saved routes', { skip: process.platform === 'win32' }, t => {
  const { pkg, data, run } = packageFixture(t)
  const seed = run('data', 'provider', 'set', 'original', '--base-url', 'https://example.org/v1', '--model', 'saved', '--default')
  assert.equal(seed.status, 0, seed.stderr)
  const profile = join(data, 'dsh', 'profiles', 'dsh-pi')
  rmSync(profile, { recursive: true })
  const dsh = join(pkg, 'dsh')
  writeFileSync(dsh, `#!/bin/sh
if [ "$1" = '--version' ]; then echo 0.4.0-alpha.2; exit 0; fi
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

test('file mentions do not index installation data or hide project folders also named data', async t => {
  const { install, home, run } = fixture(t)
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
