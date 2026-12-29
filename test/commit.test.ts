/**
 * `/commit`: attributed changes, index isolation and the message draft.
 * @module dsh-pi/test/commit
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Session } from '@deepseek-ai/dsh-session'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { draftCommitMessage, parseCommitRequest, registerCommitRecorder, type CommitStreamer } from '../src/terminal/chat/git/commit.ts'
import { createFakeContext } from './helpers.ts'

function repo(t: TestContext, unborn = false) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-pi-commit-')))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env })
  git('init', '-q')
  git('config', 'user.name', 'T')
  git('config', 'user.email', 't@e')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.hooksPath', join(dir, '.git', 'hooks'))
  const path = join(dir, 'a.txt')
  const base = 'one\ntwo\nthree\nfour\nfive\n'
  if (!unborn) {
    writeFileSync(path, base)
    git('add', 'a.txt')
    git('commit', '-q', '-m', 'init')
  }
  const root = { id: 'root', header: { cwd: dir } }
  const child = { id: 'child', header: { origin: 'subagent', parentSession: root.id } }
  const fake = createFakeContext({ agents: new Map([[child.id, { session: child }]]) })
  const recorder = registerCommitRecorder(fake.ctx, () => root as unknown as Session)
  t.after(() => recorder.dispose())
  const emit = (name: string, value: unknown, session: unknown = root, isError = false) => {
    fake.emit('tools/result', { name, agent: { session } }, { value, isError })
  }
  const edit = (before: string, after: string, session: unknown = root) => {
    writeFileSync(path, after)
    emit('edit', { path, before, after }, session)
  }
  const preview = () => recorder.preview(dir)
  return { dir, git, path, base, root, child, emit, edit, preview }
}

test('parseCommitRequest takes the message and rejects flags', () => {
  assert.deepEqual(parseCommitRequest('feat: add thing'), { request: { message: 'feat: add thing' } })
  assert.deepEqual(parseCommitRequest('   '), { request: {} })
  assert.match((parseCommitRequest('--push') as { error: string }).error, /Usage: \/commit/u)
})

test('only the chat hunk reaches preview and HEAD; staged and concurrent hunks stay in their original layers', async t => {
  const { dir, git, path, base, edit, preview } = repo(t)
  const staged = base.replace('one', 'staged')
  writeFileSync(path, staged)
  writeFileSync(join(dir, 'other'), 'other staged file')
  git('add', 'a.txt', 'other')
  writeFileSync(join(dir, 'scratch'), 'untracked note')
  const before = staged.replace('two', 'unstaged')
  const after = before.replace('three', 'agent')
  edit(before, after)
  const disk = after.replace('four', 'concurrent')
  writeFileSync(path, disk)
  const draft = await preview()
  assert.match(draft.stat, /a\.txt/u)
  assert.match(draft.diff, /-three\n\+agent/u)
  assert.doesNotMatch(draft.diff + draft.stat, /staged|concurrent|other|scratch/u)
  assert.equal(git('show', ':a.txt'), staged)
  const result = await draft.commit('feat: improve three')
  assert.equal(git('log', '-1', '--format=%s').trim(), result.subject)
  assert.ok(git('rev-parse', 'HEAD').startsWith(result.hash))
  assert.equal(git('show', 'HEAD:a.txt'), base.replace('three', 'agent'))
  assert.equal(git('show', ':a.txt'), staged.replace('three', 'agent'))
  assert.equal(readFileSync(path, 'utf8'), disk)
  assert.equal(git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'), 'a.txt\n')
  assert.equal(git('status', '--porcelain'), 'MM a.txt\nA  other\n?? scratch\n')
  await assert.rejects(preview(), /no verified/iu)
})

test('an agent append after a staged and unstaged tail does not take either tail', async t => {
  const { git, path, base, edit, preview } = repo(t)
  const staged = `${base}staged\n`
  writeFileSync(path, staged)
  git('add', 'a.txt')
  const before = `${staged}unstaged\n`
  edit(before, `${before}draft\n`)
  edit(`${before}draft\n`, `${before}agent\n`)
  const draft = await preview()
  assert.doesNotMatch(draft.diff, /staged|draft/u)
  await draft.commit('feat: append')
  assert.equal(git('show', 'HEAD:a.txt'), `${base}agent\n`)
  assert.equal(git('show', ':a.txt'), `${staged}agent\n`)
  assert.equal(readFileSync(path, 'utf8'), `${before}agent\n`)
})

test('child and grandchild edits compose without taking interleaved changes from another chat', async t => {
  const { git, base, root, child, edit, preview } = repo(t)
  const first = base.replace('one', 'child')
  const foreign = first.replace('three', 'foreign')
  edit(base, first, child)
  edit(first, foreign, { id: 'fork', header: { parentSession: root.id } })
  edit(foreign, foreign.replace('five', 'grandchild'), { id: 'nested', header: { origin: 'subagent', parentSession: child.id } })
  const draft = await preview()
  assert.doesNotMatch(draft.diff, /foreign/u)
  await draft.commit('feat: children')
  assert.equal(git('show', 'HEAD:a.txt'), first.replace('five', 'grandchild'))
  assert.match(git('diff'), /\+foreign/u)
})

test('canonical patch handles a delete and a literal new path; write creates the first commit', async t => {
  const { dir, path, git, emit, preview } = repo(t, true)
  const after = 'no final newline'
  writeFileSync(path, after)
  emit('write', { path, before: null, after, operation: 'create' })
  await (await preview()).commit('feat: initial')
  assert.equal(git('show', 'HEAD:a.txt'), after)
  const destination = join(dir, 'file [1].txt')
  rmSync(path)
  writeFileSync(destination, after)
  emit('apply_patch', { phase: 'commit', cancelled: false, operations: [
    { kind: 'delete', status: 'completed', changes: [{ path, before: after, after: null }] },
    { kind: 'add', status: 'completed', changes: [{ path: destination, before: null, after }] },
  ] })
  await (await preview()).commit('refactor: rename')
  assert.equal(git('ls-tree', '--name-only', 'HEAD'), 'file [1].txt\n')
  assert.equal(git('status', '--porcelain'), '')
})

test('shell, failed calls, another session, partial patches and missing before-images never establish ownership', async t => {
  const { path, base, emit, preview } = repo(t)
  const value = { path, before: base, after: 'unknown\n' }
  writeFileSync(path, value.after)
  emit('bash', value)
  emit('edit', value, undefined, true)
  emit('edit', value, { id: 'other', header: {} })
  emit('write', { ...value, operation: 'update', before: null })
  emit('apply_patch', { phase: 'commit', cancelled: false, operations: [
    { status: 'completed', kind: 'update', changes: [value] }, { status: 'unknown' },
  ] })
  await assert.rejects(preview(), /no verified/iu)
})

test('overlapping user changes and ambiguous duplicate lines are refused', async t => {
  const { path, base, edit, preview } = repo(t)
  const after = base.replace('three', 'agent')
  edit(base, after)
  writeFileSync(path, after.replace('agent', 'user'))
  await assert.rejects(preview(), /overlapping/iu)
  const other = repo(t)
  other.edit(base.replace('one', 'user'), base.replace('one', 'agent'))
  await assert.rejects(other.preview(), /overlapping/iu)
  const duplicate = repo(t)
  duplicate.edit(base + base, base.replace('three', 'agent') + base)
  await assert.rejects(duplicate.preview(), /ambiguous/iu)
  const adjacent = repo(t)
  const repeated = base.replace('three', 'three\nthree')
  adjacent.edit(repeated, repeated.replace('three', 'agent'))
  await assert.rejects(adjacent.preview(), /ambiguous/iu)
})

for (const layer of ['worktree', 'index', 'HEAD', 'session', 'edits'] as const) {
  test(`a changed ${layer} invalidates confirmation without touching unrelated work`, async t => {
    const { dir, git, base, path, edit, preview, root } = repo(t)
    const after = base.replace('one', 'agent')
    edit(base, after)
    const draft = await preview()
    switch (layer) {
      case 'worktree': writeFileSync(path, after + 'late\n'); break
      case 'index': git('add', 'a.txt'); break
      case 'HEAD': git('commit', '--allow-empty', '-qm', 'outside'); break
      case 'session': root.id = 'other'; break
      case 'edits': edit(after, after + 'more\n'); break
    }
    const head = git('rev-parse', 'HEAD')
    const index = git('show', ':a.txt')
    await assert.rejects(draft.commit('feat: stale'), /changed since preview/iu)
    assert.equal(git('rev-parse', 'HEAD'), head)
    assert.equal(git('show', ':a.txt'), index)
    assert.ok(!existsSync(join(dir, '.git', 'index.lock')))
  })
}

test('a pre-commit hook cannot add another file to the confirmed tree', async t => {
  const { dir, git, base, edit, preview } = repo(t)
  edit(base, base.replace('one', 'agent'))
  writeFileSync(join(dir, 'private'), 'do not stage')
  writeFileSync(join(dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\ngit add private\n', { mode: 0o755 })
  const draft = await preview()
  await assert.rejects(draft.commit('feat: hook'), /hook changed/iu)
  assert.equal(git('log', '-1', '--format=%s').trim(), 'init')
  assert.equal(git('diff', '--cached'), '')
})

test('ignored files and symlinks do not enter a preview', async t => {
  const { dir, emit, preview } = repo(t)
  const path = join(dir, 'ignored')
  writeFileSync(join(dir, '.gitignore'), 'ignored\n')
  writeFileSync(path, 'ignored')
  emit('write', { path, operation: 'create', before: null, after: 'ignored' })
  await assert.rejects(preview(), /ignored path/u)
  const link = repo(t)
  const target = join(link.dir, 'linked')
  symlinkSync(link.path, target)
  link.emit('write', { path: target, operation: 'create', before: null, after: link.base })
  await assert.rejects(link.preview(), /safely read/u)
})

test('draftCommitMessage takes the first non-empty line and falls back empty', async () => {
  const streamer = (lines: string[]): CommitStreamer => ({
    async *stream() {
      for (const line of lines) yield { type: 'text-delta', text: line } as StreamChunk
    },
  })
  const message = await draftCommitMessage(streamer(['\n', 'feat: x', '\n']), { provider: 'p', model: 'm' }, 'diff')
  assert.equal(message, 'feat: x')
  const failing: CommitStreamer = { stream() { throw new Error('down') } }
  assert.equal(await draftCommitMessage(failing, { provider: 'p', model: 'm' }, 'diff'), '')
})
