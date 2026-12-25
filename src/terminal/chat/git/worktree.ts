/**
 * `/wt`: managed git worktrees for the session.
 *
 * oh-my-pi moves a session into a fresh worktree with uncommitted changes
 * carried over. dsh-pi keeps the honest half: create a linked worktree from
 * `HEAD` on a new branch, move the session there through the launcher handoff,
 * list what exists, and remove one explicitly. Uncommitted changes stay in the
 * source checkout instead of being transplanted.
 *
 * Worktrees live beside the user's settings (`~/.dsh-pi/worktrees/<repo>-<branch>`),
 * not inside the repository, so tools and searches never walk into a nested
 * checkout.
 *
 * @module dsh-pi/terminal/chat/worktree
 */

import { basename, join } from 'node:path'
import { homeDirectory } from '../../../shared/text/utils.js'
import type { PanelRow } from '../../components/panels.ts'
import { GitError, runGitCommand, type GitRunner } from './git.ts'

/** One `git worktree list --porcelain` record. */
export interface WorktreeEntry {
  /** Absolute worktree path. */
  readonly path: string
  /** Commit the worktree has checked out. */
  readonly head: string
  /** Branch name without `refs/heads/`, when attached. */
  readonly branch?: string
  /** Whether the worktree is on a detached HEAD. */
  readonly detached: boolean
  /** Whether git marks the worktree locked. */
  readonly locked: boolean
}

/** Default branch name for `/wt` without an argument, matching oh-my-pi's shape. */
export function defaultWorktreeBranch(now: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `wt/${String(now.getFullYear())}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/**
 * Whether a branch name is usable for a new worktree.
 * @param branch - candidate branch name.
 * @returns true for a plain ref name git will accept.
 */
export function isValidWorktreeBranch(branch: string): boolean {
  return branch.length > 0
    && branch.length <= 200
    && !/[\s~^:?*[\\\u0000-\u001f]/u.test(branch)
    && !branch.startsWith('-')
    && !branch.startsWith('/')
    && !branch.endsWith('/')
    && !branch.includes('..')
    && !branch.endsWith('.lock')
}

/**
 * Parse `git worktree list --porcelain` output.
 * @param stdout - porcelain records separated by blank lines.
 * @returns one entry per worktree, in git's order (main checkout first).
 */
export function parseWorktreeList(stdout: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = []
  for (const record of stdout.split(/\n\s*\n/u)) {
    let path: string | undefined
    let head = ''
    let branch: string | undefined
    let detached = false
    let locked = false
    for (const line of record.split('\n')) {
      if (line.startsWith('worktree ')) {
        path = line.slice('worktree '.length).trim()
        continue
      }
      if (line.startsWith('HEAD ')) {
        head = line.slice('HEAD '.length).trim()
        continue
      }
      if (line.startsWith('branch refs/heads/')) {
        branch = line.slice('branch refs/heads/'.length).trim()
        continue
      }
      if (line === 'detached') detached = true
      if (line === 'locked' || line.startsWith('locked ')) locked = true
    }
    if (path === undefined || path === '') continue
    entries.push({
      path,
      head,
      ...branch === undefined ? {} : { branch },
      detached,
      locked,
    })
  }
  return entries
}

/**
 * The managed worktree path for one branch.
 * @param home - home directory (tests override it).
 * @param repoRoot - the repository's top-level directory.
 * @param branch - validated branch name.
 * @returns the absolute worktree directory.
 */
export function worktreePathFor(home: string, repoRoot: string, branch: string): string {
  const repo = basename(repoRoot).replace(/[^A-Za-z0-9._-]/gu, '-')
  const slug = branch.replace(/[^A-Za-z0-9._-]/gu, '-')
  return join(home, '.dsh-pi', 'worktrees', `${repo}-${slug}`)
}

/**
 * Panel rows for the worktree list.
 * @param entries - parsed worktrees.
 * @param currentPath - the session's current directory.
 * @returns one row per worktree, marking the current one.
 */
export function worktreeRows(entries: readonly WorktreeEntry[], currentPath: string): PanelRow[] {
  return entries.map(entry => {
    const current = entry.path === currentPath
    const label = entry.branch ?? (entry.detached ? 'detached HEAD' : 'unknown')
    return {
      text: `${current ? '●' : ' '} ${entry.path} · ${label}${entry.locked ? ' · locked' : ''}`,
      tone: current ? 'accent' : 'dim',
      selectable: !current,
    }
  })
}

/**
 * Resolve a `/wt switch`/`remove` target by absolute path, directory name or branch.
 * @param entries - parsed worktrees.
 * @param target - typed target.
 * @returns the matching entry, or `undefined`.
 */
export function resolveWorktreeTarget(entries: readonly WorktreeEntry[], target: string): WorktreeEntry | undefined {
  const trimmed = target.trim()
  if (trimmed === '') return undefined
  return entries.find(entry => entry.path === trimmed)
    ?? entries.find(entry => entry.branch === trimmed)
    ?? entries.find(entry => basename(entry.path) === trimmed)
}

/** Run `git worktree list --porcelain` in one repository. */
export async function listWorktrees(runner: GitRunner, cwd: string): Promise<WorktreeEntry[]> {
  const stdout = await runGitCommand(runner, cwd, ['worktree', 'list', '--porcelain'])
  return parseWorktreeList(stdout)
}

/** The repository's top-level directory. */
export async function repositoryRoot(runner: GitRunner, cwd: string): Promise<string> {
  const stdout = await runGitCommand(runner, cwd, ['rev-parse', '--show-toplevel'])
  const root = stdout.trim()
  if (root === '') throw new GitError('Not inside a git repository: /wt needs one.')
  return root
}

/**
 * Create one linked worktree from HEAD on a new branch.
 * @param runner - git seam.
 * @param cwd - any directory inside the repository.
 * @param branch - validated new branch name.
 * @param path - absolute worktree directory.
 */
export async function addWorktree(runner: GitRunner, cwd: string, branch: string, path: string): Promise<void> {
  await runGitCommand(runner, cwd, ['worktree', 'add', '-b', branch, path, 'HEAD'])
}

/**
 * Remove one linked worktree. Git refuses when it has uncommitted changes.
 * @param runner - git seam.
 * @param cwd - any directory inside the repository.
 * @param path - absolute worktree directory.
 */
export async function removeWorktree(runner: GitRunner, cwd: string, path: string): Promise<void> {
  await runGitCommand(runner, cwd, ['worktree', 'remove', path])
}

/** The default home used by {@link worktreePathFor}. */
export function worktreesHome(): string {
  return homeDirectory()
}
