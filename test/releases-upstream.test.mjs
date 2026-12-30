import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { pinned, plan } from '../scripts/upstream/releases.mjs'
import { apiChanges } from '../scripts/upstream/diff.mjs'
import { sync, updateFiles } from '../scripts/upstream/sync.mjs'
import { budgets, completeSmoke } from '../scripts/upstream/verify.mjs'

const agent = '@deepseek-ai/dsh-agent'
const loop = '@deepseek-ai/dsh-agent-loop'
const tui = '@oh-my-pi/pi-tui'
const bindings = '@oh-my-pi/pi-natives'
const codingAgent = '@oh-my-pi/pi-coding-agent'
const range = '>=0.4.0-0 <0.5.0-0'
const pkg = {
  version: '0.20.0',
  devDependencies: { [agent]: '0.4.0-rc.2', [loop]: '0.4.0-rc.2' },
  engines: { dsh: range }, peerDependencies: { [agent]: range }, dependencies: { yaml: '^2', [tui]: '17.4.2', [bindings]: '17.4.2' },
  upstreamLimits: { ompRange: '^17.4.2', bundleBytes: 200, dependencies: 3 },
}

function registry(latest, versions = [latest], tags = { latest }) {
  return async (name, version) => version ? { name, version } : {
    'dist-tags': tags, versions: Object.fromEntries(versions.map(v => [v, {
      name, version: v, dependencies: name === tui ? { [bindings]: v } : { [agent]: v },
    }])),
  }
}

test('OMP selects the highest compatible stable version even when latest is a breaking release', async () => {
  const lookup = registry('19.1.0', ['17.4.3', '17.4.10', '17.4.11-beta.1', '17.5.0', '19.1.0'])
  assert.equal((await plan(pkg, 'omp', undefined, lookup)).target, '17.5.0')
  assert.equal((await plan(pkg, 'omp', '17.5.0', lookup)).issues.length, 0)
  assert.match((await plan(pkg, 'omp', 'latest', lookup)).issues.join(), /outside/)
})

test('DSH follows the preview line, rejects incomplete releases and keeps the launcher floor', async () => {
  const lookup = registry('0.4.1-alpha.1', ['0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0-rc.3', '0.4.0', '0.4.1-alpha.1'])
  const result = await plan(pkg, 'dsh', undefined, lookup)
  assert.equal(result.target, '0.4.1-alpha.1')
  assert.equal(result.metadata.get(loop).version, result.target)
  await assert.rejects(plan(pkg, 'dsh', undefined, (name, version) => name === loop ? { version: '0.1.0' } : lookup(name, version)), /Unavailable/)
  for (const target of ['0.3.0-rc.4', '0.5.0', '0.5.0-alpha.1']) {
    const rejected = await plan(pkg, 'dsh', target, registry(target))
    await assert.rejects(sync('/unused', rejected, false), /outside/)
  }
  const drift = structuredClone(pkg)
  drift.devDependencies[loop] = '0.4.0-rc.3'
  assert.throws(() => pinned(drift, 'dsh'), /exact version/)
  drift.devDependencies[loop] = pkg.devDependencies[loop]
  drift.peerDependencies[agent] = '*'
  assert.throws(() => pinned(drift, 'dsh'), /peer mismatch/)
})

test('OMP sync keeps the bundled coding-agent helper on the terminal release', async t => {
  const helperPkg = structuredClone(pkg)
  helperPkg.devDependencies[codingAgent] = '17.4.2'
  assert.equal(pinned(helperPkg, 'omp').current, '17.4.2')
  const drift = structuredClone(helperPkg)
  drift.devDependencies[codingAgent] = '17.4.3'
  assert.throws(() => pinned(drift, 'omp'), /must match/)
  const root = await mkdtemp(join(tmpdir(), 'upstream-helper-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const [file, text] of [['package.json', JSON.stringify(helperPkg)], ['bun.lock', 'old']]) {
    await writeFile(join(root, file), text)
  }
  const result = await plan(helperPkg, 'omp', undefined, registry('17.5.0', ['17.4.2', '17.5.0']))
  await sync(root, result, false, async (_, dir) => {
    await writeFile(join(dir, 'bun.lock'), 'new')
  })
  const next = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  assert.equal(next.dependencies[tui], '17.5.0')
  assert.equal(next.devDependencies[codingAgent], '17.5.0')
})

test('API comparison reports removed re-exports and changed function types', () => {
  const before = new Map([['index.d.ts', 'export * from "./old"; export declare function open(id: string): void;']])
  const after = new Map([['index.d.ts', 'export declare function open(id: number): void;']])
  const diff = apiChanges(before, after).join('\n')
  assert.match(diff, /- index.d.ts export \* from "\.\/old"/)
  assert.match(diff, /\+ index.d.ts .*id: number/)
})

test('DSH sync preserves peers and release policy, with no writes after resolver failure or a dry run', async t => {
  const root = await mkdtemp(join(tmpdir(), 'upstream-sync-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const original = JSON.stringify(pkg)
  for (const [file, text] of [['package.json', original], ['bun.lock', 'old']]) await writeFile(join(root, file), text)
  const result = await plan(pkg, 'dsh', undefined, registry('0.4.1'))
  const resolver = async (_, dir) => {
    assert.notEqual(dir, root)
    assert.equal(await readFile(join(dir, 'bun.lock'), 'utf8'), 'old')
    await writeFile(join(dir, 'bun.lock'), 'new')
  }
  await assert.rejects(sync(root, result, false, () => { throw new Error('policy denied') }), /policy denied/)
  await sync(root, result, true, resolver)
  assert.equal(await readFile(join(root, 'package.json'), 'utf8'), original)
  assert.equal(await readFile(join(root, 'bun.lock'), 'utf8'), 'old')
  await sync(root, result, false, resolver)
  const next = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  assert.deepEqual(next, { ...pkg, devDependencies: { ...pkg.devDependencies, [agent]: '0.4.1', [loop]: '0.4.1' } })
  assert.equal(await readFile(join(root, 'bun.lock'), 'utf8'), 'new')
})

test('a concurrent change rolls back the previous file while preserving the other edit', async t => {
  const root = await mkdtemp(join(tmpdir(), 'upstream-race-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'a'), 'old')
  await writeFile(join(root, 'b'), 'user')
  await assert.rejects(updateFiles(root, new Map([['a', 'old'], ['b', 'old']]), new Map([['a', 'new'], ['b', 'new']])), /Concurrent/)
  assert.equal(await readFile(join(root, 'a'), 'utf8'), 'old')
  assert.equal(await readFile(join(root, 'b'), 'utf8'), 'user')
})

test('budgets enforce bundle size and keep OMP agent packages out of the host', () => {
  assert.equal(budgets(pkg, 200).bundleBytes, 200)
  assert.throws(() => budgets(pkg, 201), /bundleBytes/)
  assert.throws(() => budgets({ ...pkg, dependencies: { ...pkg.dependencies, extra: '1' } }, 200), /dependencies/)
  const { yaml, ...omp } = pkg.dependencies
  assert.throws(() => budgets({ ...pkg, dependencies: { ...omp, '@oh-my-pi/pi-agent-core': '17.4.2' } }, 200), /terminal packages/)
})

test('joint sync resolves once and produces a single patch release only when pins change', async t => {
  const root = await mkdtemp(join(tmpdir(), 'joint-sync-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const plugin = { version: pkg.version, id: 'dsh-pi' }
  const read = async name => JSON.parse(await readFile(join(root, name), 'utf8'))
  await writeFile(join(root, 'package.json'), JSON.stringify(pkg))
  await writeFile(join(root, 'dsh-plugin.json'), JSON.stringify(plugin))
  await writeFile(join(root, 'bun.lock'), 'old')
  let resolutions = 0
  const resolver = async (_, dir) => {
    resolutions++
    await writeFile(join(dir, 'bun.lock'), 'new')
  }
  const updates = [await plan(pkg, 'omp', undefined, registry('17.5.0')),
    await plan(pkg, 'dsh', undefined, registry('0.4.1'))]
  const release = dry => sync(root, updates, dry, resolver, true)
  await release(true)
  assert.deepEqual(await read('package.json'), pkg)
  assert.deepEqual(await read('dsh-plugin.json'), plugin)
  await release(false)
  const next = await read('package.json')
  assert.equal(next.version, '0.20.1')
  assert.deepEqual(await read('dsh-plugin.json'), { ...plugin, version: next.version })
  assert.equal(pinned(next, 'omp').current, '17.5.0')
  assert.equal(pinned(next, 'dsh').current, '0.4.1')
  const unchanged = updates.map(result => ({ ...result, current: result.target }))
  await sync(root, unchanged, false, resolver, true)
  assert.equal(resolutions, 2)
  assert.deepEqual(await read('package.json'), next)
})

test('a newer breaking DSH major does not hide supported preview-line releases', async () => {
  const lookup = registry('0.5.0', ['0.3.0', '0.3.9', '0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0-rc.3', '0.4.0', '0.4.1-alpha.1', '0.5.0'], { latest: '0.5.0', alpha: '0.4.1-alpha.1' })
  assert.equal((await plan(pkg, 'dsh', undefined, lookup)).target, '0.4.1-alpha.1')
  assert.equal((await plan(pkg, 'dsh', 'latest', lookup)).target, '0.4.1-alpha.1')
})

test('preview auto releases advance the prerelease number instead of requiring a stable version', async t => {
  const root = await mkdtemp(join(tmpdir(), 'preview-sync-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const preview = { ...structuredClone(pkg), version: '0.18.0-rc.1' }
  const plugin = { version: preview.version, id: 'dsh-pi' }
  await writeFile(join(root, 'package.json'), JSON.stringify(preview))
  await writeFile(join(root, 'dsh-plugin.json'), JSON.stringify(plugin))
  await writeFile(join(root, 'bun.lock'), 'old')
  const result = await plan(preview, 'dsh', undefined, registry('0.4.1'))
  const resolver = async (_, dir) => { await writeFile(join(dir, 'bun.lock'), 'new') }
  await sync(root, result, false, resolver, true)
  const next = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  assert.equal(next.version, '0.18.0-rc.2')
  assert.equal(JSON.parse(await readFile(join(root, 'dsh-plugin.json'), 'utf8')).version, '0.18.0-rc.2')
  assert.equal(pinned(next, 'dsh').current, '0.4.1')
})

test('smoke coverage reads Bun summaries from stderr and rejects mismatched counts', () => {
  assert.equal(completeSmoke('bun test v1.4.5\n', ' 3 pass\n 0 fail\n', 3), true)
  assert.equal(completeSmoke(' 3 pass\n 0 fail\n', '', 3), true)
  assert.equal(completeSmoke('bun test v1.4.5\n', ' 2 pass\n 0 fail\n', 3), false)
  assert.equal(completeSmoke('bun test v1.4.5\n', ' 3 pass\n 1 fail\n', 3), false)
})
