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
const range = '>=0.3.0-rc.2 <0.4.0'
const pkg = {
  devDependencies: { [agent]: '0.3.0-rc.4', [loop]: '0.3.0-rc.4', [tui]: '17.4.2', [bindings]: '17.4.2' },
  engines: { dsh: range }, peerDependencies: { [agent]: range }, dependencies: { yaml: '^2' },
  upstreamLimits: { nativeBytes: 100, bundleBytes: 200, dependencies: 1 },
}

function registry(latest, versions = [latest]) {
  return async (name, version) => version ? { name, version } : {
    'dist-tags': { latest }, versions: Object.fromEntries(versions.map(v => [v, {
      name, version: v, dependencies: name === tui ? { [bindings]: v } : { [agent]: v },
    }])),
  }
}

test('OMP selects the highest stable patch even when latest is a breaking release', async () => {
  const lookup = registry('19.1.0', ['17.4.3', '17.4.10', '17.4.11-beta.1', '17.5.0', '19.1.0'])
  assert.equal((await plan(pkg, 'omp', undefined, lookup)).target, '17.4.10')
  assert.equal((await plan(pkg, 'omp', '17.5.0', lookup)).issues.length, 0)
  assert.match((await plan(pkg, 'omp', 'latest', lookup)).issues.join(), /major/)
})

test('DSH follows the CLI RC number, rejects incomplete releases and keeps the launcher floor', async () => {
  const lookup = registry('0.3.0-rc.10')
  const result = await plan(pkg, 'dsh', undefined, lookup)
  assert.equal(result.target, '0.3.0-rc.10')
  assert.equal(result.metadata.get(loop).version, result.target)
  await assert.rejects(plan(pkg, 'dsh', undefined, (name, version) => name === loop ? { version: '0.1.0' } : lookup(name, version)), /Unavailable/)
  for (const target of ['0.3.0-rc.1', '0.3.1-alpha.1', '0.4.0']) {
    const rejected = await plan(pkg, 'dsh', target, registry(target))
    await assert.rejects(sync('/unused', rejected, false), /outside/)
  }
  const drift = structuredClone(pkg)
  drift.devDependencies[loop] = '0.3.0-rc.3'
  assert.throws(() => pinned(drift, 'dsh'), /exact version/)
  drift.devDependencies[loop] = pkg.devDependencies[loop]
  drift.peerDependencies[agent] = '*'
  assert.throws(() => pinned(drift, 'dsh'), /peer mismatch/)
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
  const result = await plan(pkg, 'dsh', undefined, registry('0.3.1'))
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
  assert.deepEqual(next, { ...pkg, devDependencies: { ...pkg.devDependencies, [agent]: '0.3.1', [loop]: '0.3.1' } })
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

test('budgets allow exact limits and reject larger binaries, bundles and new production dependencies', () => {
  assert.equal(budgets(pkg, 100, 200).nativeBytes, 100)
  assert.throws(() => budgets(pkg, 101, 200), /nativeBytes/)
  assert.throws(() => budgets(pkg, 100, 201), /bundleBytes/)
  assert.throws(() => budgets({ ...pkg, dependencies: { ...pkg.dependencies, extra: '1' } }, 100, 200), /dependencies/)
  assert.throws(() => budgets({ ...pkg, dependencies: { [tui]: '17.4.2' } }, 100, 200), /devDependencies/)
})
test('smoke coverage reads Bun summaries from stderr and rejects mismatched counts', () => {
  assert.equal(completeSmoke('bun test v1.4.5\n', ' 3 pass\n 0 fail\n', 3), true)
  assert.equal(completeSmoke(' 3 pass\n 0 fail\n', '', 3), true)
  assert.equal(completeSmoke('bun test v1.4.5\n', ' 2 pass\n 0 fail\n', 3), false)
  assert.equal(completeSmoke('bun test v1.4.5\n', ' 3 pass\n 1 fail\n', 3), false)
})
