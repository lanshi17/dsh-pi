/**
 * Live Git branch tracking for the terminal prompt: HEAD parsing, worktree
 * resolution and change notification across checkouts and fallback polling.
 * @module dsh-pi/test/git-branch
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  gitBranchFromHead,
  resolveGitDirectory,
  watchGitBranch,
} from '../src/terminal/chat/git/git-branch.ts'

async function waitFor(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for branch update')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

test('HEAD parsing reads a symbolic branch and rejects detached or malformed heads', () => {
  assert.equal(gitBranchFromHead('ref: refs/heads/main\n'), 'main')
  assert.equal(gitBranchFromHead('ref: refs/heads/feature/nested\r\n'), 'feature/nested')
  assert.equal(gitBranchFromHead('a'.repeat(40) + '\n'), undefined)
  assert.equal(gitBranchFromHead('ref: refs/tags/v1\n'), undefined)
  assert.equal(gitBranchFromHead('ref: refs/heads/\n'), undefined)
})

test('Git directory resolution follows parent repositories and worktree .git files', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-git-dir-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
  mkdirSync(join(repo, 'tmp', 'nested'), { recursive: true })
  assert.equal(resolveGitDirectory(repo), join(repo, '.git'))
  assert.equal(resolveGitDirectory(join(repo, 'tmp', 'nested')), join(repo, '.git'))

  const gitDir = join(root, 'main', '.git', 'worktrees', 'wt')
  const worktree = join(root, 'wt')
  mkdirSync(gitDir, { recursive: true })
  mkdirSync(worktree, { recursive: true })
  writeFileSync(join(worktree, '.git'), 'gitdir: ../main/.git/worktrees/wt\n')
  assert.equal(resolveGitDirectory(worktree), gitDir)

  const plain = join(root, 'plain')
  mkdirSync(plain)
  assert.equal(resolveGitDirectory(plain), undefined)
})

test('watching a nested workspace updates on checkout and detach', { timeout: 10_000 }, async t => {
  const repo = mkdtempSync(join(tmpdir(), 'dsh-pi-git-watch-'))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q'], { cwd: repo })
  execFileSync('git', ['checkout', '-q', '-b', 'main'], { cwd: repo })
  writeFileSync(join(repo, 'README.md'), 'test\n')
  execFileSync('git', ['add', 'README.md'], { cwd: repo })
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-q', '-m', 'init'], { cwd: repo })
  const nested = join(repo, 'tmp')
  mkdirSync(nested)

  const changes: (string | undefined)[] = []
  const dispose = watchGitBranch(nested, value => { changes.push(value) }, {
    debounceMs: 10,
    pollIntervalMs: 50,
  })
  t.after(dispose)
  await waitFor(() => changes.at(-1) === 'main')

  execFileSync('git', ['checkout', '-q', '-b', 'feature'], { cwd: repo })
  await waitFor(() => changes.at(-1) === 'feature')

  execFileSync('git', ['checkout', '-q', '--detach'], { cwd: repo })
  await waitFor(() => changes.length > 0 && changes.at(-1) === undefined)
})

test('watching falls back to polling when filesystem events are unavailable', { timeout: 5_000 }, async t => {
  const repo = mkdtempSync(join(tmpdir(), 'dsh-pi-git-poll-'))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  mkdirSync(join(repo, '.git'))
  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  const changes: (string | undefined)[] = []
  const dispose = watchGitBranch(repo, value => { changes.push(value) }, {
    debounceMs: 5,
    pollIntervalMs: 20,
    watchDirectory: (() => { throw new Error('watch unavailable') }) as never,
  })
  t.after(dispose)
  await waitFor(() => changes.at(-1) === 'main')
  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/next\n')
  await waitFor(() => changes.at(-1) === 'next')
  dispose()
  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/after-dispose\n')
  await new Promise(resolve => setTimeout(resolve, 80))
  assert.equal(changes.at(-1), 'next')
})
