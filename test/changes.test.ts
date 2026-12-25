import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chatChanges, gitChanges, readChangeDiff } from '../src/terminal/chat/git/changes.ts'
import { PREVIEW_BYTES, PREVIEW_LINES } from '../src/terminal/chat/workspace/file-preview.ts'
import { createGitRunner } from '../src/terminal/chat/git/git.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { stripAnsi } from '../src/terminal/core/text.ts'

const palette = createPalette(true)
const runner = createGitRunner()

test('changes preview keeps staged and unstaged versions separate and uses literal paths from a nested workspace', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-changes-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  git('init', '-q')
  const path = 'my [a].txt'
  writeFileSync(join(root, path), 'base\n')
  writeFileSync(join(root, 'my a.txt'), 'not selected\n')
  writeFileSync(join(root, 'old.txt'), 'renamed file\n')
  writeFileSync(join(root, 'deleted.md'), 'removed file\n')
  git('add', '.')
  git('-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-qm', 'init')
  writeFileSync(join(root, path), 'index\n')
  renameSync(join(root, 'old.txt'), join(root, 'new.txt'))
  git('add', '-A')
  writeFileSync(join(root, path), 'worktree\x1b[2J\n')
  writeFileSync(join(root, 'my a.txt'), 'wrong file\n')
  rmSync(join(root, 'deleted.md'))
  mkdirSync(join(root, 'docs'))
  writeFileSync(join(root, 'docs', '新 文档.md'), 'untracked\n')
  const before = readFileSync(join(root, '.git', 'index'))
  const view = await gitChanges(runner, join(root, 'docs'))
  assert.equal(view.root, root)
  assert.deepEqual(view.files.filter(file => file.path === path).map(file => file.scope), ['staged', 'unstaged'])
  const patches = new Map<string, string>()
  for (const file of view.files) {
    const patch = await readChangeDiff(runner, root, file, palette, 1000)
    assert.doesNotMatch(patch.lines.join('\n'), /\x1b\[2J/u)
    patches.set(file.scope + '/' + file.path, stripAnsi(patch.lines.join('\n')))
  }
  assert.match(patches.get('staged/' + path)!, /-base\n\+index/u)
  assert.match(patches.get('unstaged/' + path)!, /-index\n\+worktree\\x1b\[2J/u)
  assert.doesNotMatch(patches.get('unstaged/' + path)!, /wrong file/u)
  assert.match(patches.get('staged/new.txt')!, /rename from old.txt/u)
  assert.match(patches.get('unstaged/deleted.md')!, /-removed file/u)
  assert.match(patches.get('untracked/docs/新 文档.md')!, /\+.*untracked/u)
  assert.deepEqual(readFileSync(join(root, '.git', 'index')), before)
})

test('chat edits use the completed card hunks for each file in order without a Git dependency', async () => {
  const changes = chatChanges('/repo', [
    { appliedDiffs: [{ path: 'a.md', oldText: 'first', newText: 'second' }] },
    { appliedDiffs: [] },
    { appliedDiffs: [{ path: 'b.ts', oldText: null, newText: 'new' }, { path: 'a.md', oldText: 'second', newText: 'third' }] },
  ])
  assert.deepEqual(changes.files.map(file => file.path), ['a.md', 'b.ts'])
  const patch = await readChangeDiff(async () => { throw new Error('unexpected Git') }, '/repo', changes.files[0]!, palette, 1000)
  const text = stripAnsi(patch.lines.join('\n'))
  assert.match(text, /- first\n\+ second/u)
  assert.match(text, /- second\n\+ third/u)
})

test('oversized edits retain a readable prefix and never present partial change counts as totals', async () => {
  const long = 'start\n' + '文'.repeat(PREVIEW_BYTES) + '\nend'
  for (const oldText of [null, 'previous\n']) {
    const changes = chatChanges('/repo', [{ appliedDiffs: [{ path: 'doc.md', oldText, newText: long }] }])
    const doc = await readChangeDiff(runner, '/repo', changes.files[0]!, palette, 1000)
    assert.equal(doc.truncated, true)
    assert.equal(doc.stats, undefined)
    const text = stripAnsi(doc.lines.join('\n'))
    assert.match(text, /\+ start/u)
    assert.doesNotMatch(text, /end|\uFFFD/u)
    assert.ok(Buffer.byteLength(text) <= PREVIEW_BYTES + 16)
  }
  const many = chatChanges('/repo', [{ appliedDiffs: [{ path: 'doc.md', oldText: '', newText: 'row\n'.repeat(PREVIEW_LINES + 1) }] }])
  const doc = await readChangeDiff(runner, '/repo', many.files[0]!, palette, 1000)
  assert.equal(doc.truncated, true)
  assert.equal(doc.lines.length, PREVIEW_LINES)
})
