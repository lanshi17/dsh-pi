import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadCapability, type Capability, type Provider } from '../src/capability/index.js'

interface Row {
  readonly name: string
  readonly path: string
}

function provider(id: string, level: 'project' | 'user' | 'bundled', priority: number, items: readonly Row[], warnings: readonly string[] = []): Provider<Row> {
  return {
    id,
    level,
    priority,
    load: () => ({ items, ...(warnings.length ? { warnings } : {}) }),
  }
}

const byName: Capability<Row> = { id: 'rows', key: row => row.name }

test('higher priority shadows the same key; survivors keep priority order', () => {
  const project = provider('project', 'project', 100, [{ name: 'a', path: '/p/a' }])
  const user = provider('user', 'user', 50, [
    { name: 'a', path: '/u/a' },
    { name: 'b', path: '/u/b' },
  ])
  const result = loadCapability(byName, [user, project], { cwd: '/x' })
  assert.deepEqual(result.items.map(row => row.name), ['a', 'b'])
  assert.equal(result.items[0]?.path, '/p/a', 'the project row wins the key')
  assert.equal(result.items[0]?._source.provider, 'project')
  assert.equal(result.items[0]?._source.level, 'project')
  assert.equal(result.items[0]?._source.path, '/p/a')
  assert.equal(result.items[1]?._source.provider, 'user')
  assert.deepEqual(result.providers, ['project', 'user'])
})

test('shadowed rows stay visible in all with the shadowed flag', () => {
  const project = provider('project', 'project', 100, [{ name: 'a', path: '/p/a' }])
  const user = provider('user', 'user', 50, [{ name: 'a', path: '/u/a' }])
  const result = loadCapability(byName, [project, user], { cwd: '/x' })
  assert.equal(result.all.length, 2)
  assert.equal(result.all[0]?.shadowed, false)
  assert.equal(result.all[1]?.shadowed, true)
  assert.equal(result.all[1]?.path, '/u/a', 'the loser is still inspectable')
  assert.equal(result.items.length, 1)
})

test('undefined keys never shadow: every item survives', () => {
  const capability: Capability<Row> = { id: 'rows', key: () => undefined }
  const project = provider('project', 'project', 100, [{ name: 'a', path: '/p/a' }])
  const user = provider('user', 'user', 50, [{ name: 'a', path: '/u/a' }])
  const result = loadCapability(capability, [project, user], { cwd: '/x' })
  assert.equal(result.items.length, 2, 'both same-named rows survive')
  assert.equal(result.all.every(row => !row.shadowed), true)
})

test('validation drops the item before it can claim a key, with a warning', () => {
  const capability: Capability<Row> = {
    id: 'rows',
    key: row => row.name,
    validate: row => (row.path.endsWith('bad') ? 'invalid row' : undefined),
  }
  const project = provider('project', 'project', 100, [{ name: 'a', path: '/p/bad' }])
  const user = provider('user', 'user', 50, [{ name: 'a', path: '/u/a' }])
  const result = loadCapability(capability, [project, user], { cwd: '/x' })
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0]?.path, '/u/a', 'the invalid project row cannot shadow the user row')
  assert.equal(result.all.length, 1, 'dropped rows are not listed at all')
  assert.deepEqual(result.warnings, ['project: invalid row'])
})

test('a throwing provider degrades to a warning and loses to nobody', () => {
  const broken: Provider<Row> = {
    id: 'broken',
    level: 'project',
    priority: 100,
    load: () => { throw new Error('disk exploded') },
  }
  const user = provider('user', 'user', 50, [{ name: 'a', path: '/u/a' }])
  const result = loadCapability(byName, [broken, user], { cwd: '/x' })
  assert.deepEqual(result.items.map(row => row.path), ['/u/a'])
  assert.deepEqual(result.warnings, ['broken: disk exploded'])
  assert.deepEqual(result.providers, ['user'])
})

test('provider warnings are namespaced and order follows priority', () => {
  const project = provider('project', 'project', 100, [], ['late unreadable file'])
  const bundled = provider('bundled', 'bundled', 10, [], ['missing package file'])
  const result = loadCapability(byName, [bundled, project], { cwd: '/x' })
  assert.deepEqual(result.warnings, ['project: late unreadable file', 'bundled: missing package file'])
})

test('items without a path property record empty provenance path', () => {
  interface Bare { readonly name: string }
  const capability: Capability<Bare> = { id: 'bare', key: row => row.name }
  const bundledProvider: Provider<Bare> = {
    id: 'bundled',
    level: 'bundled',
    priority: 10,
    load: () => ({ items: [{ name: 'x' }] }),
  }
  const result = loadCapability(capability, [bundledProvider], { cwd: '/x' })
  assert.equal(result.items[0]?._source.path, '')
  assert.equal(result.items[0]?._source.level, 'bundled')
})

test('equal priorities fall back to registration order', () => {
  const first = provider('first', 'project', 100, [{ name: 'a', path: '/1' }])
  const second = provider('second', 'project', 100, [{ name: 'a', path: '/2' }])
  const result = loadCapability(byName, [first, second], { cwd: '/x' })
  assert.equal(result.items[0]?.path, '/1', 'stable sort keeps the earlier registration on top')
})
