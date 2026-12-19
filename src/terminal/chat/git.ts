/**
 * `/git` panel rows: repository status, the working-tree or staged diff, and
 * the recent log. Read-only by design — staging, discarding and committing
 * stay with the shell or the agent's own tools, so the panel can never mutate
 * a repository behind the approval gate.
 *
 * @module dsh-pi/terminal/chat/git
 */

import { execFile } from 'node:child_process'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import type { PanelRow } from '../pi.ts'

/** Which repository view `/git` opens. */
export type GitView = 'status' | 'diff' | 'log'

/** One parsed `/git` invocation. */
export interface GitRequest {
  readonly view: GitView
  readonly staged: boolean
  readonly path?: string
  readonly limit: number
}

/** Result of parsing `/git` arguments. */
export type GitRequestParse = { readonly request: GitRequest } | { readonly error: string }

/** Exit status and streams of one git invocation. */
export interface GitCommandOutput {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/** Runs one git invocation in a working directory. */
export type GitRunner = (args: readonly string[], cwd: string, signal?: AbortSignal) => Promise<GitCommandOutput>

/** One `git status --porcelain=v1` entry. */
export interface GitStatusEntry {
  /** Index (staged) status letter. */
  readonly index: string
  /** Worktree status letter. */
  readonly worktree: string
  /** Path shown by git (the new path for renames). */
  readonly path: string
  /** Original path for a rename or copy. */
  readonly origin?: string
}

/** Parsed `git status --branch --porcelain=v1 -z` output. */
export interface GitStatus {
  readonly branch: string
  readonly upstream?: string
  readonly ahead: number
  readonly behind: number
  readonly entries: readonly GitStatusEntry[]
}

/** One `git log` row. */
export interface GitCommit {
  readonly hash: string
  readonly date: string
  readonly subject: string
}

/** Rendered view ready for the panel overlay. */
export interface GitPanelView {
  readonly title: string
  readonly rows: PanelRow[]
}

/** A repository question git could not answer. */
export class GitError extends Error {}

/** Argument grammar shared by parse failures. */
export const GIT_USAGE = '/git [status|diff [--staged] [path]|log [n]]'

/** Default and maximum commit count for `/git log`. */
export const GIT_LOG_DEFAULT = 20
/** Maximum commit count accepted by `/git log`. */
export const GIT_LOG_MAX = 50

/** Most status entries, patch lines and stat lines one panel keeps. */
export const GIT_MAX_ENTRIES = 400
export const GIT_MAX_PATCH_LINES = 400

/** Status letters that mean an unresolved conflict. */
const CONFLICT_PAIRS = new Set(['AA', 'DD', 'AU', 'UA', 'DU', 'UD', 'UU'])

/**
 * Parse `/git` arguments into one request.
 * @param rawInput - text after `/git`.
 * @returns the request, or a usage error.
 */
export function parseGitRequest(rawInput: string): GitRequestParse {
  const tokens = rawInput.trim().split(/\s+/u).filter(token => token !== '')
  const head = (tokens[0] ?? '').toLowerCase()
  if (head === '' || head === 'status') {
    if (tokens.length > 1) return { error: `Usage: ${GIT_USAGE}` }
    return { request: { view: 'status', staged: false, limit: GIT_LOG_DEFAULT } }
  }
  if (head === 'diff') return parseDiffRequest(tokens.slice(1))
  if (head === 'log') return parseLogRequest(tokens.slice(1))
  return { error: `Unknown /git view "${tokens[0] ?? ''}". ${GIT_USAGE}` }
}

/** Parse `/git diff` flags: one optional `--staged`/`--cached` and one path. */
function parseDiffRequest(tokens: readonly string[]): GitRequestParse {
  let staged = false
  let path: string | undefined
  let literal = false
  for (const token of tokens) {
    if (!literal && token === '--') {
      literal = true
      continue
    }
    if (!literal && (token === '--staged' || token === '--cached')) {
      if (staged) return { error: `Usage: ${GIT_USAGE}` }
      staged = true
      continue
    }
    if (!literal && token.startsWith('-') && token !== '-') {
      return { error: `Unknown /git diff flag "${token}". ${GIT_USAGE}` }
    }
    if (path !== undefined) return { error: `Usage: ${GIT_USAGE}` }
    path = token
  }
  return { request: { view: 'diff', staged, ...path === undefined ? {} : { path }, limit: GIT_LOG_DEFAULT } }
}

/** Parse `/git log [n]`: one bounded integer. */
function parseLogRequest(tokens: readonly string[]): GitRequestParse {
  if (tokens.length === 0) return { request: { view: 'log', staged: false, limit: GIT_LOG_DEFAULT } }
  if (tokens.length > 1) return { error: `Usage: ${GIT_USAGE}` }
  const limit = Number(tokens[0])
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > GIT_LOG_MAX) {
    return { error: `Usage: ${GIT_USAGE} (log n is 1-${String(GIT_LOG_MAX)})` }
  }
  return { request: { view: 'log', staged: false, limit } }
}

/**
 * Build the panel view for one request.
 * @param runner - git invocation seam, injected for tests.
 * @param cwd - repository working directory.
 * @param request - parsed `/git` arguments.
 * @returns the title and rows for the overlay.
 * @throws GitError when the directory is not a repository or git fails.
 */
export async function gitViewRows(runner: GitRunner, cwd: string, request: GitRequest): Promise<GitPanelView> {
  const probe = await runner(['rev-parse', '--is-inside-work-tree'], cwd)
  if (probe.code !== 0) throw new GitError('Not a git repository: /git needs one.')
  if (request.view === 'status') return statusView(runner, cwd)
  if (request.view === 'diff') return diffView(runner, cwd, request)
  return logView(runner, cwd, request.limit)
}

/** Parse `git status --branch --porcelain=v1 -z` output. */
export function parseGitStatus(stdout: string): GitStatus {
  const records = stdout.split('\0')
  let branch = ''
  let upstream: string | undefined
  let ahead = 0
  let behind = 0
  const entries: GitStatusEntry[] = []
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]
    if (record === undefined || record === '') continue
    if (record.startsWith('## ')) {
      const header = parseStatusHeader(record.slice(3))
      branch = header.branch
      upstream = header.upstream
      ahead = header.ahead
      behind = header.behind
      continue
    }
    const indexLetter = record[0] ?? ' '
    const worktreeLetter = record[1] ?? ' '
    const path = record.slice(3)
    if (indexLetter === 'R' || indexLetter === 'C' || worktreeLetter === 'R' || worktreeLetter === 'C') {
      const origin = records[index + 1]
      if (origin !== undefined) index += 1
      entries.push({ index: indexLetter, worktree: worktreeLetter, path, ...origin === undefined ? {} : { origin } })
      continue
    }
    entries.push({ index: indexLetter, worktree: worktreeLetter, path })
  }
  return { branch: branch === '' ? 'unknown' : branch, ...upstream === undefined ? {} : { upstream }, ahead, behind, entries }
}

/** Split the `## …` header into branch, upstream and divergence. */
function parseStatusHeader(header: string): { branch: string, upstream?: string, ahead: number, behind: number } {
  const bracket = header.indexOf(' [')
  const body = bracket === -1 ? header : header.slice(0, bracket)
  const flags = bracket === -1 ? '' : header.slice(bracket + 2, header.lastIndexOf(']'))
  const ahead = /ahead (\d+)/u.exec(flags)?.[1]
  const behind = /behind (\d+)/u.exec(flags)?.[1]
  if (body === 'HEAD (no branch)') return { branch: 'HEAD (detached)', ahead: ahead === undefined ? 0 : Number(ahead), behind: behind === undefined ? 0 : Number(behind) }
  const dots = body.indexOf('...')
  const branch = dots === -1 ? body : body.slice(0, dots)
  const upstream = dots === -1 ? undefined : body.slice(dots + 3)
  const gone = flags.includes('gone')
  return {
    branch: branch === '' ? 'unknown' : branch,
    ...upstream === undefined ? {} : { upstream: gone ? `${upstream} (gone)` : upstream },
    ahead: ahead === undefined ? 0 : Number(ahead),
    behind: behind === undefined ? 0 : Number(behind),
  }
}

/** The file picker needs individual paths even in wholly untracked directories. */
export async function readGitStatus(runner: GitRunner, cwd: string, untracked: 'normal' | 'all'): Promise<GitStatus> {
  return parseGitStatus(await runGitCommand(runner, cwd, ['status', '--branch', '--porcelain=v1', '-z', '--untracked-files=' + untracked]))
}

async function statusView(runner: GitRunner, cwd: string): Promise<GitPanelView> {
  const parsed = await readGitStatus(runner, cwd, 'normal')
  const title = `⬢ Git · ${parsed.branch}`
  return { title, rows: statusRows(parsed) }
}

export function gitStatusGroups(status: GitStatus) {
  const conflicts = status.entries.filter(conflict)
  const staged = status.entries.filter(entry => !conflict(entry) && entry.index !== ' ' && entry.index !== '?')
  const unstaged = status.entries.filter(entry => !conflict(entry) && entry.index !== '?' && entry.worktree !== ' ')
  const untracked = status.entries.filter(entry => entry.index === '?')
  return { conflicts, staged, unstaged, untracked }
}

export function branchSummary(status: GitStatus): string {
  const divergence = [
    status.ahead === 0 ? undefined : `ahead ${String(status.ahead)}`,
    status.behind === 0 ? undefined : `behind ${String(status.behind)}`,
  ].filter((part): part is string => part !== undefined)
  return [
    status.branch,
    ...status.upstream === undefined ? [] : [`→ ${status.upstream}`],
    ...divergence,
  ].join(' · ')
}

/** Build the status rows: branch/divergence, then staged, unstaged and untracked groups. */
export function statusRows(status: GitStatus): PanelRow[] {
  const { conflicts, staged, unstaged, untracked } = gitStatusGroups(status)
  const fields: { readonly label: string, readonly value: string }[] = [
    { label: 'Branch', value: branchSummary(status) },
    {
      label: 'Changes',
      value: [
        formatCount(staged.length, 'staged', 'staged'),
        formatCount(unstaged.length, 'unstaged', 'unstaged'),
        formatCount(untracked.length, 'untracked', 'untracked'),
        ...conflicts.length === 0 ? [] : [formatCount(conflicts.length, 'conflict')],
      ].join(' · '),
    },
  ]
  const labelWidth = Math.max(...fields.map(field => field.label.length))
  const rows: PanelRow[] = fields.map(field => ({ text: `${field.label.padEnd(labelWidth)}  ${field.value}` }))
  if (status.entries.length === 0) {
    rows.push({ text: '', selectable: false }, { text: 'Working tree clean.', tone: 'dim', selectable: false })
    return rows
  }
  const groups: { readonly title: string, readonly entries: readonly GitStatusEntry[], readonly tone: PanelRow['tone'] }[] = [
    { title: 'Conflicts', entries: conflicts, tone: 'error' },
    { title: 'Staged', entries: staged, tone: 'success' },
    { title: 'Unstaged', entries: unstaged, tone: 'warning' },
    { title: 'Untracked', entries: untracked, tone: 'dim' },
  ]
  let shown = 0
  for (const group of groups) {
    if (group.entries.length === 0) continue
    rows.push({ text: '', selectable: false }, { text: `${group.title} · ${String(group.entries.length)}`, tone: 'accent', bold: true, selectable: false })
    for (const entry of group.entries) {
      if (shown >= GIT_MAX_ENTRIES) continue
      shown += 1
      rows.push({ text: entryText(entry), tone: group.tone, selectable: false })
    }
  }
  const omitted = groups.reduce((total, group) => total + group.entries.length, 0) - shown
  if (omitted > 0) rows.push({ text: `… ${formatCount(omitted, 'entry', 'entries')} omitted (panel cap)`, tone: 'dim', selectable: false })
  return rows
}

/** One status entry as `XY path`, with a rename's origin appended. */
function entryText(entry: GitStatusEntry): string {
  const base = `${entry.index}${entry.worktree} ${entry.path}`
  return entry.origin === undefined ? base : `${base} ← ${entry.origin}`
}

/** Whether one entry is an unresolved conflict. */
function conflict(entry: GitStatusEntry): boolean {
  return CONFLICT_PAIRS.has(`${entry.index}${entry.worktree}`)
}

/** Run the diff and build the diff panel. */
async function diffView(runner: GitRunner, cwd: string, request: GitRequest): Promise<GitPanelView> {
  const scope = request.staged ? ['--cached'] : []
  const paths = request.path === undefined ? [] : ['--', request.path]
  const stat = await runGitCommand(runner, cwd, ['diff', ...scope, '--stat', ...paths])
  const patch = await runGitCommand(runner, cwd, ['diff', ...scope, ...paths])
  const suffix = request.path === undefined ? '' : ` · ${request.path}`
  const title = `⬢ Git · ${request.staged ? 'staged diff' : 'diff'}${suffix}`
  const statLines = stat.split('\n').map(line => line.trim()).filter(line => line !== '')
  const patchLines = patch.split('\n').filter(line => line !== '')
  const rows: PanelRow[] = []
  const summary = statLines.at(-1)
  if (summary !== undefined && /changed|insertion|deletion/u.test(summary)) {
    rows.push({ text: `Summary  ${summary}`, tone: 'dim', selectable: false })
  }
  if (patchLines.length === 0) {
    rows.push({
      text: request.staged ? 'No staged changes.' : 'No working-tree changes.',
      tone: 'dim',
      selectable: false,
    })
    return { title, rows }
  }
  if (statLines.length > 1) {
    rows.push({ text: '', selectable: false }, { text: 'Files', tone: 'accent', bold: true, selectable: false })
    for (const line of statLines.slice(0, -1)) rows.push({ text: line, tone: 'dim', selectable: false })
  }
  rows.push({ text: '', selectable: false }, { text: 'Patch', tone: 'accent', bold: true, selectable: false })
  const shown = patchLines.slice(0, GIT_MAX_PATCH_LINES)
  for (const line of shown) rows.push({ text: line, tone: patchTone(line), selectable: false })
  const omitted = patchLines.length - shown.length
  if (omitted > 0) rows.push({ text: `… ${formatCount(omitted, 'line')} omitted (panel cap)`, tone: 'dim', selectable: false })
  return { title, rows }
}

/** Tone for one unified-diff line. */
export function patchTone(line: string): PanelRow['tone'] {
  if (line.startsWith('@@')) return 'accent'
  if (line.startsWith('+++') || line.startsWith('---')) return 'dim'
  if (line.startsWith('+')) return 'success'
  if (line.startsWith('-')) return 'error'
  if (line.startsWith('diff --git') || line.startsWith('index ')) return 'dim'
  return undefined
}

/** Run the log and build the log panel. */
async function logView(runner: GitRunner, cwd: string, limit: number): Promise<GitPanelView> {
  const output = await runGitCommand(runner, cwd, ['log', '--pretty=format:%h%x09%ad%x09%s', '--date=short', '-n', String(limit)])
  const commits = parseGitLog(output)
  const title = `⬢ Git log · ${formatCount(commits.length, 'commit')}`
  if (commits.length === 0) return { title, rows: [{ text: 'No commits yet.', tone: 'dim', selectable: false }] }
  return {
    title,
    rows: commits.map(commit => ({ text: `${commit.hash}  ${commit.date}  ${commit.subject}`, selectable: false })),
  }
}

/** Parse `git log --pretty=format:%h%x09%ad%x09%s` output. */
export function parseGitLog(stdout: string): GitCommit[] {
  const commits: GitCommit[] = []
  for (const line of stdout.split('\n')) {
    if (line.trim() === '') continue
    const [hash = '', date = '', ...subject] = line.split('\t')
    commits.push({ hash, date, subject: subject.join('\t') })
  }
  return commits
}

/** Run one git command and fail loudly on a non-zero exit. */
export async function runGitCommand(runner: GitRunner, cwd: string, args: readonly string[]): Promise<string> {
  const result = await runner(args, cwd)
  if (result.code !== 0) {
    const detail = result.stderr.trim() === '' ? `git ${args.join(' ')} exited ${String(result.code)}` : result.stderr.trim()
    throw new GitError(`git ${args[0] ?? ''} failed: ${detail}`)
  }
  return result.stdout
}

/** Singular/plural count with an optional irregular plural. */
function formatCount(value: number, singular: string, plural = `${singular}s`): string {
  return `${String(value)} ${value === 1 ? singular : plural}`
}

/**
 * The production runner: `git` with a scrubbed environment, a 5 s bound and a
 * bounded buffer. Spawn failures reject; non-zero exits resolve.
 * @returns the runner used by `/git`.
 */
export function createGitRunner(): GitRunner {
  return (args, cwd, signal) => new Promise<GitCommandOutput>((resolve, reject) => {
    execFile('git', [...args], {
      cwd,
      signal,
      env: { ...scrubbedParentEnv(), GIT_OPTIONAL_LOCKS: '0' },
      encoding: 'utf8',
      timeout: 5_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error === null) {
        resolve({ code: 0, stdout, stderr })
        return
      }
      const code = (error as { readonly code?: unknown }).code
      if (typeof code === 'number') {
        resolve({ code, stdout, stderr })
        return
      }
      reject(error)
    })
  })
}

