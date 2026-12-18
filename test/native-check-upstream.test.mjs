import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { checkNative } from '../scripts/upstream/native-check.mjs'

async function fixture(t, { tui, utils = '', runtime = '', binding }) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-native-check-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  async function put(path, text) {
    const file = join(root, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
    return file
  }
  for (const [name, source] of [['pi-tui', tui], ['pi-utils', utils]]) {
    const path = `node_modules/@oh-my-pi/${name}`
    await put(`${path}/package.json`, JSON.stringify({ type: 'module', exports: { import: './src/index.ts' } }))
    await put(`${path}/src/index.ts`, source)
  }
  await put('scripts/tui-runtime.mjs', runtime)
  const binary = await put(`lib/dsh-tui.${process.platform}-${process.arch}.node`, '')
  const { cache } = createRequire(import.meta.url)
  cache[binary] = { loaded: true, exports: binding }
  t.after(() => { delete cache[binary] })
  return root
}

test('reports removed bindings in deferred calls and re-exports by native name, ignoring types', async t => {
  const root = await fixture(t, {
    tui: `
      import type { Options } from '@oh-my-pi/pi-natives'
      import { type Result, parseKey as parse } from '@oh-my-pi/pi-natives'
      export type { Flags as PublicFlags } from '@oh-my-pi/pi-natives'
      export { Ellipsis as Mode, type Width } from '@oh-my-pi/pi-natives'
      export function handle(options: Options): Result { return parse(options) }
    `,
    runtime: `import { visibleWidth as width } from '@oh-my-pi/pi-natives'
      export const Bun = { stringWidth: text => width(text) }`,
    binding: { Ellipsis: {}, visibleWidth() {} },
  })
  assert.deepEqual(await checkNative(root), {
    required: ['Ellipsis', 'parseKey', 'visibleWidth'], missing: ['parseKey'],
  })
})

test('checks only live pi-utils bindings even when unused helpers share their import', async t => {
  const root = await fixture(t, {
    tui: `export { render } from '@oh-my-pi/pi-utils'`,
    utils: `
      import { FileLock, Process, wrapText as wrap } from '@oh-my-pi/pi-natives'
      export const lock = () => new FileLock()
      export const running = pid => Process.fromPid(pid)
      export const render = value => wrap(value)
    `,
    binding: {},
  })
  assert.deepEqual(await checkNative(root), { required: ['wrapText'], missing: ['wrapText'] })
})

test('finds a removed binding in a lazily imported feature without running that feature', async t => {
  const root = await fixture(t, {
    tui: `export async function preview() {
      const { encodeSixel: encode } = await import('@oh-my-pi/pi-natives')
      return encode()
    }`,
    binding: {},
  })
  assert.deepEqual(await checkNative(root), { required: ['encodeSixel'], missing: ['encodeSixel'] })
})

test('refuses to declare a dynamic binding lookup compatible', async t => {
  const root = await fixture(t, {
    tui: `import * as native from '@oh-my-pi/pi-natives'
      export const render = name => native[name]()`,
    binding: {},
  })
  await assert.rejects(checkNative(root), /Cannot check dynamic access/)
})

test('recognizes static namespace access and deduplicates bindings across entry points', async t => {
  const root = await fixture(t, {
    tui: `import * as native from '@oh-my-pi/pi-natives'
      export const render = t => native.visibleWidth(t) + native['extraWidth'](t)`,
    runtime: `export { visibleWidth } from '@oh-my-pi/pi-natives'`,
    binding: { extraWidth() {}, visibleWidth() {} },
  })
  assert.deepEqual(await checkNative(root), { required: ['extraWidth', 'visibleWidth'], missing: [] })
})
