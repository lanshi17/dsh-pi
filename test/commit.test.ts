/**
 * `/commit`: staging, the one-commit flow and the message draft.
 * @module dsh-pi/test/commit
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { commitChanges, draftCommitMessage, parseCommitRequest, type CommitStreamer } from '../src/terminal/chat/commit.ts'
import { createGitRunner } from '../src/terminal/chat/git.ts'

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-commit-'))
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 't@e'], { cwd: dir })
  execFileSync('git', ['commit', '--allow-empty', '-q', '-m', 'init'], { cwd: dir })
  return dir
}

test('parseCommitRequest takes the message and rejects flags', () => {
  assert.deepEqual(parseCommitRequest('feat: add thing'), { request: { message: 'feat: add thing' } })
  assert.deepEqual(parseCommitRequest('   '), { request: {} })
  assert.match((parseCommitRequest('--push') as { error: string }).error, /Usage: \/commit/u)
})

test('commitChanges stages and commits once', async t => {
  const dir = repo()
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  const outcome = await commitChanges(createGitRunner(), dir, 'feat: add a')
  assert.match(outcome.hash, /^[0-9a-f]{7,}$/u)
  assert.equal(outcome.subject, 'feat: add a')
  const log = execFileSync('git', ['log', '-1', '--format=%s'], { cwd: dir, encoding: 'utf8' }).trim()
  assert.equal(log, 'feat: add a')
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).trim()
  assert.equal(status, '')
})

test('commitChanges refuses a clean tree and a non-repository', async t => {
  const dir = repo()
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  await assert.rejects(commitChanges(createGitRunner(), dir, 'chore: nothing'), /Nothing to commit/u)
  const plain = mkdtempSync(join(tmpdir(), 'dsh-pi-plain-'))
  t.after(() => { rmSync(plain, { recursive: true, force: true }) })
  await assert.rejects(commitChanges(createGitRunner(), plain, 'x'), /not a git repository|fatal/u)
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
