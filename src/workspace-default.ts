/**
 * Default workspace for new sessions started from a project root.
 *
 * Launching a coding agent directly in a repository root makes scratch files
 * look like project edits. New sessions therefore run in `<root>/tmp/`; an
 * explicit workspace (`--cwd`, `/move`, worktrees) or a resumed session keeps
 * the directory it was given.
 * @module dsh-pi/workspace-default
 */

import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** Temporary directory created under a repository root for new sessions. */
export const REPOSITORY_TMP_DIR = 'tmp'

/** Whether `cwd` itself is the root of a Git worktree. */
export function isRepositoryRoot(cwd: string): boolean {
  return existsSync(join(resolve(cwd), '.git'))
}

/**
 * Resolve the workspace a fresh session should use.
 * @param cwd - directory the launcher or session started in.
 * @returns `<cwd>/tmp` at a repository root, otherwise `cwd` itself.
 */
export function defaultSessionWorkspace(cwd: string): string {
  const root = resolve(cwd)
  return isRepositoryRoot(root) ? join(root, REPOSITORY_TMP_DIR) : root
}

/** Create the default workspace when it differs from the launch directory. */
export function prepareSessionWorkspace(cwd: string): string {
  const root = resolve(cwd)
  const workspace = defaultSessionWorkspace(root)
  if (workspace !== root) mkdirSync(workspace, { recursive: true })
  return workspace
}
