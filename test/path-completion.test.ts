import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathArgumentCompletions } from '../src/terminal/chat/composer/path-completion.ts'

function workspace(t: { after(fn: () => void): void }): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-paths-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'notes.md'), 'x', 'utf8')
  writeFileSync(join(root, 'Notebook.txt'), 'x', 'utf8')
  writeFileSync(join(root, '.hidden'), 'x', 'utf8')
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'main.ts'), 'x', 'utf8')
  mkdirSync(join(root, 'zeta'))
  return root
}

test('pathArgumentCompletions lists directories first and files by prefix', (t) => {
  const root = workspace(t)
  const all = pathArgumentCompletions('', root)
  assert.deepEqual(all.map(item => item.value), ['src/', 'zeta/', 'Notebook.txt', 'notes.md'])
  assert.deepEqual(all.map(item => item.description), ['Folder', 'Folder', 'File', 'File'])
  assert.deepEqual(pathArgumentCompletions('no', root).map(item => item.value), ['Notebook.txt', 'notes.md'])
  assert.deepEqual(pathArgumentCompletions('NO', root).map(item => item.value), ['Notebook.txt', 'notes.md'])
})

test('pathArgumentCompletions descends into a directory and appends a slash', (t) => {
  const root = workspace(t)
  assert.deepEqual(pathArgumentCompletions('src/', root).map(item => item.value), ['src/main.ts'])
  assert.deepEqual(pathArgumentCompletions('src/m', root).map(item => item.value), ['src/main.ts'])
  assert.deepEqual(pathArgumentCompletions('missing/', root), [])
})

test('pathArgumentCompletions only shows hidden entries for a dot prefix', (t) => {
  const root = workspace(t)
  assert.deepEqual(pathArgumentCompletions('', root).some(item => item.value === '.hidden'), false)
  assert.deepEqual(pathArgumentCompletions('.', root).map(item => item.value), ['.hidden'])
})

test('pathArgumentCompletions expands a tilde prefix and preserves it in values', (t) => {
  const root = workspace(t)
  const home = join(root, 'home')
  mkdirSync(join(home, 'sub'), { recursive: true })
  writeFileSync(join(home, 'notes.md'), 'x', 'utf8')
  assert.deepEqual(pathArgumentCompletions('~/', root, home).map(item => item.value), ['~/sub/', '~/notes.md'])
  assert.deepEqual(pathArgumentCompletions('~/no', root, home).map(item => item.value), ['~/notes.md'])
  assert.deepEqual(pathArgumentCompletions('~/missing/', root, home), [])
})

test('pathArgumentCompletions accepts an absolute directory', (t) => {
  const root = workspace(t)
  const absolute = pathArgumentCompletions(`${root}/`, root)
  assert.deepEqual(absolute.map(item => item.value), [`${root}/src/`, `${root}/zeta/`, `${root}/Notebook.txt`, `${root}/notes.md`])
})
