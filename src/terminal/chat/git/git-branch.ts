/**
 * Live Git branch resolution for the terminal prompt.
 *
 * The checked-out branch lives in the repository's `HEAD` file. Watching the
 * resolved Git directory (with a light file-read poll as a fallback) keeps the
 * prompt and panels in sync with checkouts made in a shell line or another
 * terminal.
 * @module dsh-pi/terminal/chat/git-branch
 */

import { readFileSync, statSync, watch, type FSWatcher } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** How long branch-change notifications are coalesced before reading HEAD. */
export const GIT_BRANCH_DEBOUNCE_MS = 50
/** Low-cost fallback poll when filesystem events are unavailable or missed. */
export const GIT_BRANCH_POLL_INTERVAL_MS = 1_000

/** Read the current branch name from the contents of a `HEAD` file. */
export function gitBranchFromHead(head: string): string | undefined {
  const line = head.split(/\r?\n/u)[0]?.trim() ?? ''
  const prefix = 'ref: refs/heads/'
  if (!line.startsWith(prefix)) return undefined
  const name = line.slice(prefix.length)
  return name === '' ? undefined : name
}

/**
 * Resolve the Git directory governing `cwd`.
 *
 * Walks up to the nearest `.git` directory or worktree/submodule `.git` file.
 * A directory nested inside a repository resolves to the repository's Git
 * directory, so a session running in `<root>/tmp/` still tracks `<root>`.
 * @param cwd - session working directory.
 * @returns absolute Git directory, or `undefined` outside a Git worktree.
 */
export function resolveGitDirectory(cwd: string): string | undefined {
  let current = resolve(cwd)
  for (;;) {
    const dotGit = join(current, '.git')
    const info = statSync(dotGit, { throwIfNoEntry: false })
    if (info !== undefined) {
      if (info.isDirectory()) return dotGit
      if (!info.isFile()) return undefined
      try {
        const match = /^gitdir:\s*(.+?)\s*$/mu.exec(readFileSync(dotGit, 'utf8'))
        if (match === null) return undefined
        const gitDir = resolve(current, match[1]!)
        return statSync(gitDir, { throwIfNoEntry: false })?.isDirectory() === true ? gitDir : undefined
      } catch {
        return undefined
      }
    }
    const parent = dirname(current)
    if (parent === current) return undefined
    current = parent
  }
}

/** Options for {@link watchGitBranch}. */
export interface GitBranchWatchOptions {
  /** Coalesce bursts of filesystem events; defaults to {@link GIT_BRANCH_DEBOUNCE_MS}. */
  readonly debounceMs?: number
  /** Fallback poll interval; defaults to {@link GIT_BRANCH_POLL_INTERVAL_MS}. */
  readonly pollIntervalMs?: number
  /** Filesystem watcher factory, injectable for tests. */
  readonly watchDirectory?: typeof watch
}

/**
 * Watch the current branch and report changes, including the initial value.
 * @param cwd - session working directory.
 * @param onChange - called with the branch name, or `undefined` for a detached HEAD.
 * @param options - debounce, poll and watcher overrides.
 * @returns disposer that stops watching and polling.
 */
export function watchGitBranch(
  cwd: string,
  onChange: (branch: string | undefined) => void,
  options: GitBranchWatchOptions = {},
): () => void {
  const gitDir = resolveGitDirectory(cwd)
  if (gitDir === undefined) return () => {}
  const debounceMs = options.debounceMs ?? GIT_BRANCH_DEBOUNCE_MS
  const pollIntervalMs = options.pollIntervalMs ?? GIT_BRANCH_POLL_INTERVAL_MS
  let disposed = false
  let initialized = false
  let last: string | undefined
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let pollTimer: ReturnType<typeof setInterval> | undefined
  let watcher: FSWatcher | undefined

  const read = (): string | undefined => {
    try {
      return gitBranchFromHead(readFileSync(join(gitDir, 'HEAD'), 'utf8'))
    } catch {
      return undefined
    }
  }
  const check = (): void => {
    if (disposed) return
    const next = read()
    if (initialized && next === last) return
    initialized = true
    last = next
    onChange(next)
  }
  const schedule = (): void => {
    if (disposed || debounceTimer !== undefined) return
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined
      check()
    }, debounceMs)
  }
  try {
    watcher = (options.watchDirectory ?? watch)(gitDir, (_event, filename) => {
      if (filename === undefined || filename === null || filename.toString().toLowerCase() === 'head') schedule()
    })
    watcher.on('error', () => {
      try { watcher?.close() } catch { /* already closed */ }
      watcher = undefined
    })
    watcher.unref?.()
  } catch {
    watcher = undefined
  }
  pollTimer = setInterval(check, pollIntervalMs)
  pollTimer.unref?.()
  check()
  return () => {
    if (disposed) return
    disposed = true
    if (debounceTimer !== undefined) clearTimeout(debounceTimer)
    if (pollTimer !== undefined) clearInterval(pollTimer)
    try { watcher?.close() } catch { /* already closed */ }
    watcher = undefined
  }
}
