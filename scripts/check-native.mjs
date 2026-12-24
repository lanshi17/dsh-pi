import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const platform = `${process.platform}-${process.arch}`
const tui = await import('../lib/omp-native.js')
const terminal = await import('#omp-tui')
assert.equal(terminal.visibleWidth('你好'), 4)
assert.equal(typeof terminal.Editor, 'function')
assert.equal(typeof terminal.TUI, 'function')
assert.equal(tui.visibleWidth('\x1b[32m你好\x1b[0m', 3), 4)
assert.equal(tui.truncateToWidth('a你好', 4, tui.Ellipsis.Unicode, false, 3), 'a你…')
assert.equal(tui.sliceWithWidth('a你好', 1, 2, true, 3).text, '你')
assert.deepEqual(tui.wrapTextWithAnsi('你好', 2, 3), ['你', '好'])
assert.equal(tui.matchesKey('\r', 'enter', false), true)
assert.equal(tui.parseKey('\x03', false), 'ctrl+c')
assert.equal(tui.parseKittySequence('\x1b[97;5:3u').eventType, 3)
if (process.platform === 'darwin') {
  const probe = createRequire(import.meta.url)(`../lib/dsh-tui.${platform}.node`)
  assert.equal(typeof probe.commandKeyDown(), 'boolean')
}
const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001049444154789c63f8cfc000470cc47100ae930ff1d05f239e0000000049454e44ae426082', 'hex')
assert.match(tui.encodeSixel(png, 4, 4, 0), /^\x1bP.*q/s)
const path = await mkdtemp(join(tmpdir(), 'dsh-tui-'))
try {
  await mkdir(join(path, '.git'))
  await writeFile(join(path, '.gitignore'), 'ignored.ts\n')
  for (const name of ['ignored.ts', 'example.ts', 'example.test.ts']) await writeFile(join(path, name), '')
  const result = await tui.fuzzyFind({ path, query: 'ts', hidden: true, gitignore: true, maxResults: 1 })
  assert.equal(result.totalMatches, 2)
  assert.equal(result.matches[0].path, 'example.test.ts')
} finally {
  await rm(path, { recursive: true, force: true })
}
console.log(`TUI native checks passed on ${platform}`)
