import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { planNative } from '../scripts/upstream/native-merge.mjs'

const current = '1.0.0'
const target = '1.0.1'
const before = 'a'.repeat(40)
const after = 'b'.repeat(40)
const pin = {
  version: current, commit: before, source: 'crates/pi-natives/src',
  files: ['js.rs', 'keys.rs', 'text.rs', 'sixel.rs', 'fd.rs'],
}
const base = 'original\nshared\nshared again\nold\n'
const local = base.replace('original', 'local')
const lib = `//! Node-API subset of oh-my-pi v${current} (${before}).\nmod custom;\n`

async function fixture(t, incoming = {}) {
  const root = await mkdtemp(join(tmpdir(), 'native-plan-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'native/src'), { recursive: true })
  await writeFile(join(root, 'native/upstream.json'), JSON.stringify(pin))
  await writeFile(join(root, 'native/src/lib.rs'), lib)
  for (const file of pin.files) await writeFile(join(root, 'native/src', file), local)
  const api = 'https://api.github.com/repos/can1357/oh-my-pi/git'
  const raw = 'https://raw.githubusercontent.com/can1357/oh-my-pi'
  const tag = 'c'.repeat(40)
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === `${api}/ref/tags/v${target}`) return Response.json({ object: { type: 'tag', sha: tag } })
    if (url === `${api}/tags/${tag}`) return Response.json({ object: { type: 'commit', sha: after } })
    for (const file of pin.files) {
      if (url === `${raw}/${before}/${pin.source}/${file}`) return new Response(base)
      if (url === `${raw}/${after}/${pin.source}/${file}`) {
        if (incoming[file] === null) return new Response('Not found', { status: 404 })
        return new Response(incoming[file] ?? base)
      }
    }
    assert.fail(`Unexpected request: ${url}`)
  })
  return root
}

test('native merge preserves local edits and advances only the planned source and provenance', async t => {
  const root = await fixture(t, { 'fd.rs': base.replace('old', 'new') })
  const { changes, conflicts } = await planNative(root, current, target)
  assert.deepEqual(conflicts, [])
  assert.equal(changes.size, 3)
  assert.equal(changes.get('native/src/fd.rs'), local.replace('old', 'new'))
  assert.deepEqual(JSON.parse(changes.get('native/upstream.json')), { ...pin, version: target, commit: after })
  assert.equal(changes.get('native/src/lib.rs'), lib.replace(current, target).replace(before, after))
  assert.equal(await readFile(join(root, 'native/src/fd.rs'), 'utf8'), local)
})

test('conflicts discard even clean earlier merges and leave local files untouched', async t => {
  const root = await fixture(t, { 'js.rs': base.replace('old', 'new'), 'fd.rs': base.replace('original', 'other') })
  const { changes, conflicts } = await planNative(root, current, target)
  assert.deepEqual(conflicts, ['native/src/fd.rs'])
  assert.equal(changes.size, 0)
  assert.equal(await readFile(join(root, 'native/src/fd.rs'), 'utf8'), local)
  assert.equal(await readFile(join(root, 'native/src/lib.rs'), 'utf8'), lib)
})

test('unchanged version validates provenance offline', async t => {
  const root = await fixture(t)
  assert.equal((await planNative(root, current, current)).changes.size, 0)
  await assert.rejects(planNative(root, target, target), /provenance/)
  await writeFile(join(root, 'native/src/lib.rs'), lib.replace(before, after))
  await assert.rejects(planNative(root, current, current), /provenance/)
  assert.equal(globalThis.fetch.mock.callCount(), 0)
})

test('missing upstream files abort rather than treating a failed download as source', async t => {
  const root = await fixture(t, { 'keys.rs': null })
  await assert.rejects(planNative(root, current, target), /keys\.rs.*HTTP 404/)
  assert.equal(await readFile(join(root, 'native/upstream.json'), 'utf8'), JSON.stringify(pin))
})
