import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    cwd: outside, encoding: 'utf8', env: { ...process.env, DSH_HOME: outside, HOME: outside, TMPDIR: outside, XDG_CACHE_HOME: outside },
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
