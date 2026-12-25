/**
 * Worktree parsing, naming, rows and git calls.
 * @module dsh-pi/test/worktree
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addWorktree,
  defaultWorktreeBranch,
  isValidWorktreeBranch,
  listWorktrees,
  parseWorktreeList,
  removeWorktree,
  repositoryRoot,
  resolveWorktreeTarget,
  worktreePathFor,
  worktreeRows,
} from '../src/terminal/chat/git/worktree.ts'
import { GitError, type GitCommandOutput, type GitRunner } from '../src/terminal/chat/git/git.ts'

function ok(stdout: string): GitCommandOutput {
  return { code: 0, stdout, stderr: '' }
}

function fakeRunner(respond: (args: readonly string[]) => GitCommandOutput): GitRunner & { readonly calls: string[][] } {
  const calls: string[][] = []
  const runner: GitRunner = async (args) => {
    calls.push([...args])
    return respond(args)
  }
  return Object.assign(runner, { calls })
}

const porcelain = [
  'worktree /repo',
  'HEAD abc123',
  'branch refs/heads/main',
  '',
  'worktree /home/u/.dsh-pi/worktrees/repo-wt-2026',
  'HEAD def456',
  'branch refs/heads/wt/2026',
  '',
  'worktree /tmp/detached-checkout',
  'HEAD 999999',
  'detached',
  'locked reason',
  '',
].join('\n')

test('defaultWorktreeBranch uses a timestamped wt/ name', () => {
  assert.equal(defaultWorktreeBranch(new Date(2026, 10, 30, 12, 34, 56)), 'wt/20261130-123456')
})

test('isValidWorktreeBranch accepts plain refs and refuses git-hostile names', () => {
  for (const branch of ['wt/foo', 'feature-x', 'a.b_c']) assert.equal(isValidWorktreeBranch(branch), true)
  for (const branch of ['', 'a b', 'a~b', 'a^b', 'a:b', 'a?b', 'a*b', 'a[b', 'a\\b', '-x', '/x', 'x/', 'a..b', 'x.lock', 'x'.repeat(201)]) {
    assert.equal(isValidWorktreeBranch(branch), false, `${branch} should be refused`)
  }
})

test('parseWorktreeList reads branches, detached and locked worktrees', () => {
  assert.deepEqual(parseWorktreeList(porcelain), [
    { path: '/repo', head: 'abc123', branch: 'main', detached: false, locked: false },
    { path: '/home/u/.dsh-pi/worktrees/repo-wt-2026', head: 'def456', branch: 'wt/2026', detached: false, locked: false },
    { path: '/tmp/detached-checkout', head: '999999', detached: true, locked: true },
  ])
  assert.deepEqual(parseWorktreeList(''), [])
})

test('worktreePathFor keeps worktrees out of the repository', () => {
  assert.equal(
    worktreePathFor('/home/u', '/work/my repo', 'wt/2026-01'),
    '/home/u/.dsh-pi/worktrees/my-repo-wt-2026-01',
  )
})

test('worktreeRows marks the current worktree and locks', () => {
  const rows = worktreeRows(parseWorktreeList(porcelain), '/repo')
  assert.match(rows[0]?.text ?? '', /^● \/repo · main$/u)
  assert.equal(rows[0]?.tone, 'accent')
  assert.equal(rows[0]?.selectable, false)
  assert.match(rows[1]?.text ?? '', /^ {2}\/home\/u/u)
  assert.equal(rows[1]?.tone, 'dim')
  assert.equal(rows[1]?.selectable, true)
  assert.match(rows[2]?.text ?? '', /detached HEAD · locked$/u)
})

test('resolveWorktreeTarget matches path, branch and directory name', () => {
  const entries = parseWorktreeList(porcelain)
  assert.equal(resolveWorktreeTarget(entries, '/repo')?.path, '/repo')
  assert.equal(resolveWorktreeTarget(entries, 'wt/2026')?.path, '/home/u/.dsh-pi/worktrees/repo-wt-2026')
  assert.equal(resolveWorktreeTarget(entries, 'repo-wt-2026')?.path, '/home/u/.dsh-pi/worktrees/repo-wt-2026')
  assert.equal(resolveWorktreeTarget(entries, '  '), undefined)
  assert.equal(resolveWorktreeTarget(entries, 'nope'), undefined)
})

test('listWorktrees runs porcelain and parses it', async () => {
  const runner = fakeRunner(args => args[0] === 'worktree' ? ok(porcelain) : ok(''))
  const entries = await listWorktrees(runner, '/repo')
  assert.equal(entries.length, 3)
  assert.deepEqual(runner.calls[0], ['worktree', 'list', '--porcelain'])
})

test('repositoryRoot requires a repository', async () => {
  const runner = fakeRunner(() => ok('/repo\n'))
  assert.equal(await repositoryRoot(runner, '/repo'), '/repo')
  assert.deepEqual(runner.calls[0], ['rev-parse', '--show-toplevel'])
  const outside = fakeRunner(() => ok('\n'))
  await assert.rejects(repositoryRoot(outside, '/tmp'), (error: unknown) => {
    assert.ok(error instanceof GitError)
    assert.match(error.message, /Not inside a git repository/u)
    return true
  })
})

test('addWorktree and removeWorktree call git and surface failures', async () => {
  const runner = fakeRunner(() => ok(''))
  await addWorktree(runner, '/repo', 'wt/x', '/home/u/.dsh-pi/worktrees/repo-wt-x')
  assert.deepEqual(runner.calls[0], ['worktree', 'add', '-b', 'wt/x', '/home/u/.dsh-pi/worktrees/repo-wt-x', 'HEAD'])
  await removeWorktree(runner, '/repo', '/home/u/.dsh-pi/worktrees/repo-wt-x')
  assert.deepEqual(runner.calls[1], ['worktree', 'remove', '/home/u/.dsh-pi/worktrees/repo-wt-x'])

  const failing = fakeRunner(() => ({ code: 128, stdout: '', stderr: 'fatal: already exists\n' }))
  await assert.rejects(addWorktree(failing, '/repo', 'wt/x', '/p'), /already exists/u)
  await assert.rejects(removeWorktree(failing, '/repo', '/p'), /already exists/u)
})
