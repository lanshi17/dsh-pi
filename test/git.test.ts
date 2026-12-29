/**
 * `/git` parsing and panel rows: porcelain status, unified diff tones, the log
 * list, the not-a-repository path and the panel caps.
 * @module dsh-pi/test/git
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  GIT_LOG_DEFAULT,
  GIT_LOG_MAX,
  GIT_MAX_ENTRIES,
  GitError,
  gitViewRows,
  parseGitLog,
  parseGitRequest,
  parseGitStatus,
  statusRows,
  type GitCommandOutput,
  type GitRequest,
  type GitRunner,
} from '../src/terminal/chat/git/git.ts'

function ok(stdout: string): GitCommandOutput {
  return { code: 0, stdout, stderr: '' }
}

function request(overrides: Partial<GitRequest> = {}): GitRequest {
  return { view: 'status', staged: false, limit: GIT_LOG_DEFAULT, ...overrides }
}

/** A runner that records every invocation and answers through `respond`. */
function fakeRunner(respond: (args: readonly string[]) => GitCommandOutput): GitRunner & { readonly calls: string[][] } {
  const calls: string[][] = []
  const runner: GitRunner = async (args) => {
    calls.push([...args])
    return respond(args)
  }
  return Object.assign(runner, { calls })
}

/** The standard probe answer: inside a work tree. */
function respond(args: readonly string[], answers: Record<string, string>, fail: Record<string, GitCommandOutput> = {}): GitCommandOutput {
  const key = args.join(' ')
  const failed = fail[key]
  if (failed !== undefined) return failed
  const stdout = answers[key]
  return stdout === undefined ? ok('') : ok(stdout)
}

test('parseGitRequest accepts the documented views and flags', () => {
  assert.deepEqual(parseGitRequest(''), { request: request() })
  assert.deepEqual(parseGitRequest('status'), { request: request() })
  assert.deepEqual(parseGitRequest('diff'), { request: request({ view: 'diff' }) })
  assert.deepEqual(parseGitRequest('diff --staged'), { request: request({ view: 'diff', staged: true }) })
  assert.deepEqual(parseGitRequest('diff --cached src/a.ts'), {
    request: request({ view: 'diff', staged: true, path: 'src/a.ts' }),
  })
  assert.deepEqual(parseGitRequest('diff -- src/a.ts'), { request: request({ view: 'diff', path: 'src/a.ts' }) })
  assert.deepEqual(parseGitRequest('log'), { request: request({ view: 'log' }) })
  assert.deepEqual(parseGitRequest('log 5'), { request: request({ view: 'log', limit: 5 }) })
})

test('parseGitRequest rejects bad arguments with one usage prefix', () => {
  for (const input of ['status extra', 'diff a b', 'diff --staged --staged', 'log 0', `log ${String(GIT_LOG_MAX + 1)}`, 'log x', 'log 1 2']) {
    const parsed = parseGitRequest(input)
    assert.ok('error' in parsed, `${input} should fail`)
    assert.match(parsed.error, /^Usage: \/git /u)
    assert.doesNotMatch(parsed.error, /Usage: Usage:/u)
  }
  const flag = parseGitRequest('diff --stat')
  assert.ok('error' in flag)
  assert.match(flag.error, /^Unknown \/git diff flag "--stat"/u)
  const unknown = parseGitRequest('blame')
  assert.ok('error' in unknown)
  assert.match(unknown.error, /Unknown \/git view "blame"/u)
})

test('parseGitStatus reads branch, divergence, renames and untracked entries', () => {
  const status = parseGitStatus('## main...origin/main [ahead 2, behind 1]\0A  staged.txt\0 M sub/keep.txt\0?? untracked.txt\0R  new.txt\0old.txt\0')
  assert.equal(status.branch, 'main')
  assert.equal(status.upstream, 'origin/main')
  assert.equal(status.ahead, 2)
  assert.equal(status.behind, 1)
  assert.deepEqual(status.entries, [
    { index: 'A', worktree: ' ', path: 'staged.txt' },
    { index: ' ', worktree: 'M', path: 'sub/keep.txt' },
    { index: '?', worktree: '?', path: 'untracked.txt' },
    { index: 'R', worktree: ' ', path: 'new.txt', origin: 'old.txt' },
  ])
})

test('parseGitStatus handles detached, gone and unborn branches', () => {
  assert.equal(parseGitStatus('## HEAD (no branch)\0').branch, 'HEAD (detached)')
  const gone = parseGitStatus('## main...origin/main [gone]\0')
  assert.equal(gone.upstream, 'origin/main (gone)')
  assert.equal(parseGitStatus('## No commits yet on master\0').branch, 'No commits yet on master')
  assert.equal(parseGitStatus('').branch, 'unknown')
})

test('statusRows groups entries and paints each group', () => {
  const rows = statusRows(parseGitStatus('## main...origin/main [ahead 2]\0A  staged.txt\0 M sub/keep.txt\0?? untracked.txt\0UU conflict.txt\0'))
  const byText = new Map(rows.map(row => [row.text.trim(), row]))
  assert.equal(byText.get('A  staged.txt')?.tone, 'success')
  assert.equal(byText.get('M sub/keep.txt')?.tone, 'warning')
  assert.equal(byText.get('?? untracked.txt')?.tone, 'dim')
  assert.equal(byText.get('UU conflict.txt')?.tone, 'error')
  assert.match(rows[0]?.text ?? '', /^Branch\s+main · → origin\/main · ahead 2$/u)
  assert.match(rows[1]?.text ?? '', /^Changes\s+1 staged · 1 unstaged · 1 untracked · 1 conflict$/u)
  assert.ok(rows.some(row => row.text === 'Conflicts · 1'))
  assert.ok(rows.some(row => row.text === 'Staged · 1'))
  assert.ok(rows.some(row => row.text === 'Unstaged · 1'))
  assert.ok(rows.some(row => row.text === 'Untracked · 1'))
  assert.ok(rows.findIndex(row => row.text === 'Conflicts · 1') < rows.findIndex(row => row.text === 'Staged · 1'))
})

test('statusRows names a rename and reports a clean tree', () => {
  const renamed = statusRows(parseGitStatus('## main\0R  new.txt\0old.txt\0'))
  assert.ok(renamed.some(row => row.text === 'R  new.txt ← old.txt'))
  const clean = statusRows(parseGitStatus('## main\0'))
  assert.equal(clean.at(-1)?.text, 'Working tree clean.')
  assert.equal(clean.at(-1)?.tone, 'dim')
})

test('statusRows caps the entry list', () => {
  const entries = Array.from({ length: GIT_MAX_ENTRIES + 5 }, (_, index) => ` M file-${String(index)}.txt\0`).join('')
  const rows = statusRows(parseGitStatus(`## main\0${entries}`))
  assert.match(rows.at(-1)?.text ?? '', /^… 5 entries omitted \(panel cap\)$/u)
  assert.equal(rows.filter(row => row.text.startsWith(' M ')).length, GIT_MAX_ENTRIES)
})

test('gitViewRows refuses a directory outside a repository', async () => {
  const runner = fakeRunner(args => args[0] === 'rev-parse' ? { code: 128, stdout: '', stderr: 'fatal: not a git repository' } : ok(''))
  await assert.rejects(gitViewRows(runner, '/tmp', request()), (error: unknown) => {
    assert.ok(error instanceof GitError)
    assert.equal(error.message, 'Not a git repository: /git needs one.')
    return true
  })
})

test('the status view runs porcelain with the branch header', async () => {
  const runner = fakeRunner(args => respond(args, {
    'rev-parse --is-inside-work-tree': 'true\n',
    'status --branch --porcelain=v1 -z --untracked-files=normal': '## main\0 M a.txt\0',
  }))
  const view = await gitViewRows(runner, '/repo', request())
  assert.equal(view.title, '⬢ Git · main')
  assert.ok(view.rows.some(row => row.text === ' M a.txt'))
  assert.deepEqual(runner.calls[1], ['status', '--branch', '--porcelain=v1', '-z', '--untracked-files=normal'])
})

test('the diff view passes scope and path, and paints patch lines', async () => {
  const stat = ' a.txt | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)\n'
  const patch = 'diff --git a/a.txt b/a.txt\nindex 111..222 100644\n--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n-old\n+new\n'
  const runner = fakeRunner(args => respond(args, {
    'rev-parse --is-inside-work-tree': 'true\n',
    'diff --cached --stat -- a.txt': stat,
    'diff --cached -- a.txt': patch,
  }))
  const view = await gitViewRows(runner, '/repo', request({ view: 'diff', staged: true, path: 'a.txt' }))
  assert.equal(view.title, '⬢ Git · staged diff · a.txt')
  const byText = new Map(view.rows.map(row => [row.text, row]))
  assert.equal(byText.get('Summary  1 file changed, 1 insertion(+), 1 deletion(-)')?.tone, 'dim')
  assert.equal(byText.get('a.txt | 2 +-')?.tone, 'dim')
  assert.equal(byText.get('@@ -1,2 +1,2 @@')?.tone, 'accent')
  assert.equal(byText.get('-old')?.tone, 'error')
  assert.equal(byText.get('+new')?.tone, 'success')
  assert.equal(byText.get('--- a/a.txt')?.tone, 'dim')
  assert.ok(view.rows.some(row => row.text === 'Files'))
  assert.ok(view.rows.some(row => row.text === 'Patch'))
  assert.deepEqual(runner.calls[1], ['diff', '--cached', '--stat', '--', 'a.txt'])
  assert.deepEqual(runner.calls[2], ['diff', '--cached', '--', 'a.txt'])
})

test('an empty diff says which scope is clean', async () => {
  const runner = fakeRunner(args => respond(args, { 'rev-parse --is-inside-work-tree': 'true\n' }))
  const view = await gitViewRows(runner, '/repo', request({ view: 'diff' }))
  assert.equal(view.rows.at(-1)?.text, 'No working-tree changes.')
  assert.equal(view.rows.at(-1)?.tone, 'dim')
  const staged = await gitViewRows(runner, '/repo', request({ view: 'diff', staged: true }))
  assert.equal(staged.rows.at(-1)?.text, 'No staged changes.')
})

test('the log view counts commits and caps the requested limit', async () => {
  const runner = fakeRunner(args => respond(args, {
    'rev-parse --is-inside-work-tree': 'true\n',
    'log --pretty=format:%h%x09%ad%x09%s --date=short -n 2': 'abc1234\t2026-11-30\tinit\n',
  }))
  const view = await gitViewRows(runner, '/repo', request({ view: 'log', limit: 2 }))
  assert.equal(view.title, '⬢ Git log · 1 commit')
  assert.deepEqual(view.rows.map(row => row.text), ['abc1234  2026-11-30  init'])
  assert.deepEqual(runner.calls[1], ['log', '--pretty=format:%h%x09%ad%x09%s', '--date=short', '-n', '2'])
})

test('the log view states an unborn branch instead of listing nothing', async () => {
  const runner = fakeRunner(args => respond(args, { 'rev-parse --is-inside-work-tree': 'true\n' }))
  const view = await gitViewRows(runner, '/repo', request({ view: 'log' }))
  assert.equal(view.rows.at(-1)?.text, 'No commits yet.')
})

test('parseGitLog keeps tabs inside a subject', () => {
  assert.deepEqual(parseGitLog('abc\t2026-11-30\tsub\tject\n\n'), [{ hash: 'abc', date: '2026-11-30', subject: 'sub\tject' }])
})

test('a failing git command surfaces its stderr', async () => {
  const runner = fakeRunner(args => respond(args, { 'rev-parse --is-inside-work-tree': 'true\n' }, {
    'status --branch --porcelain=v1 -z --untracked-files=normal': { code: 128, stdout: '', stderr: 'fatal: bad object\n' },
  }))
  await assert.rejects(gitViewRows(runner, '/repo', request()), (error: unknown) => {
    assert.ok(error instanceof GitError)
    assert.equal(error.message, 'git status failed: fatal: bad object')
    return true
  })
})
