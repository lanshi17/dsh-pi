/**
 * `/local` file resolution, listing, creation and editor-command parsing.
 * @module dsh-pi/test/local-file
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  MAX_LOCAL_NAME_CHARS,
  createLocalFile,
  editorCommandFromEnv,
  listLocalFiles,
  localRoot,
  parseEditorCommand,
  resolveLocalTarget,
  runEditor,
} from '../src/terminal/chat/workspace/local-file.ts'

function tempRoot(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-local-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  return join(dir, '.dsh-pi')
}

test('localRoot sits under the session workspace', () => {
  assert.equal(localRoot('/work/project'), join('/work/project', '.dsh-pi'))
})

test('resolveLocalTarget defaults to markdown and keeps subdirectories', () => {
  const root = '/work/.dsh-pi'
  assert.deepEqual(resolveLocalTarget(root, 'notes'), {
    target: { path: join(root, 'notes.md'), name: 'notes.md' },
  })
  assert.deepEqual(resolveLocalTarget(root, 'notes.md'), {
    target: { path: join(root, 'notes.md'), name: 'notes.md' },
  })
  assert.deepEqual(resolveLocalTarget(root, 'plans/today'), {
    target: { path: join(root, 'plans', 'today.md'), name: 'plans/today.md' },
  })
  assert.deepEqual(resolveLocalTarget(root, '  spaced.md  '), {
    target: { path: join(root, 'spaced.md'), name: 'spaced.md' },
  })
})

test('resolveLocalTarget refuses escapes and unusable names', () => {
  const root = '/work/.dsh-pi'
  for (const name of ['', '   ', '../outside.md', 'a/../../outside.md', '/etc/passwd', 'nul\u0000byte']) {
    const resolved = resolveLocalTarget(root, name)
    assert.ok('error' in resolved, `${JSON.stringify(name)} should be refused`)
  }
  assert.ok('error' in resolveLocalTarget(root, `${'x'.repeat(MAX_LOCAL_NAME_CHARS)}.md`))
})

test('listLocalFiles lists markdown only, skipping generated trees', t => {
  const root = tempRoot(t)
  mkdirSync(join(root, 'plans'), { recursive: true })
  mkdirSync(join(root, 'exports'), { recursive: true })
  mkdirSync(join(root, 'node_modules'), { recursive: true })
  writeFileSync(join(root, 'b.md'), '')
  writeFileSync(join(root, 'a.md'), '')
  writeFileSync(join(root, 'notes.txt'), '')
  writeFileSync(join(root, 'plans', 'today.md'), '')
  writeFileSync(join(root, 'exports', 'session.md'), '')
  writeFileSync(join(root, 'node_modules', 'dep.md'), '')
  assert.deepEqual(listLocalFiles(root), ['a.md', 'b.md', 'plans/today.md'])
  assert.deepEqual(listLocalFiles(join(root, 'missing')), [])
})

test('createLocalFile makes parents and preserves existing content', t => {
  const root = tempRoot(t)
  const path = join(root, 'plans', 'today.md')
  createLocalFile(path)
  assert.equal(readFileSync(path, 'utf8'), '')
  writeFileSync(path, 'keep me')
  createLocalFile(path)
  assert.equal(readFileSync(path, 'utf8'), 'keep me')
})

test('parseEditorCommand splits quotes, escapes and arguments', () => {
  assert.deepEqual(parseEditorCommand('vim'), { command: 'vim', args: [] })
  assert.deepEqual(parseEditorCommand('code --wait --new-window'), { command: 'code', args: ['--wait', '--new-window'] })
  assert.deepEqual(parseEditorCommand('"/opt/my editor/bin/edit" -x'), { command: '/opt/my editor/bin/edit', args: ['-x'] })
  assert.deepEqual(parseEditorCommand("'single quoted' --flag"), { command: 'single quoted', args: ['--flag'] })
  assert.deepEqual(parseEditorCommand('editor a\\ b'), { command: 'editor', args: ['a b'] })
  assert.equal(parseEditorCommand(''), undefined)
  assert.equal(parseEditorCommand('   '), undefined)
  assert.equal(parseEditorCommand(undefined), undefined)
})

test('editorCommandFromEnv prefers VISUAL over EDITOR', () => {
  assert.deepEqual(editorCommandFromEnv({ VISUAL: 'nvim', EDITOR: 'vim' }), { command: 'nvim', args: [] })
  assert.deepEqual(editorCommandFromEnv({ EDITOR: 'vim -u NONE' }), { command: 'vim', args: ['-u', 'NONE'] })
  assert.equal(editorCommandFromEnv({}), undefined)
  assert.equal(editorCommandFromEnv({ VISUAL: '  ', EDITOR: '  ' }), undefined)
})

test('runEditor passes the file to a shell wrapper as its first positional argument', { skip: process.platform === 'win32' }, t => {
  const root = tempRoot(t)
  const path = join(root, 'note.md')
  createLocalFile(path)
  const outcome = runEditor({ command: 'sh', args: ['-c', 'printf edited >> "$1"', 'sh'] }, path)
  assert.equal(outcome.status, 0)
  assert.equal(readFileSync(path, 'utf8'), 'edited')
})

test('runEditor reports a missing executable instead of throwing', t => {
  const root = tempRoot(t)
  const path = join(root, 'note.md')
  createLocalFile(path)
  const outcome = runEditor({ command: 'dsh-pi-no-such-editor-binary', args: [] }, path)
  assert.equal(outcome.status, null)
  assert.match(outcome.error ?? '', /ENOENT/u)
})
