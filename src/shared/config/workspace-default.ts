/**
 * Default workspace for new sessions started from a user or root directory.
 *
 * Launching a coding agent directly in the user's home directory, `/root`, or
 * the filesystem root `/` makes scratch files look like home/dotfile edits.
 * New sessions therefore run in `<dir>/tmp/`; project directories (including
 * Git repository roots), explicit workspaces (`--cwd`, `/move`, worktrees),
 * and resumed sessions keep the directory they were given.
 * @module dsh-pi/workspace-default
 */

import { mkdirSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'

/** Temporary directory created under a user or root directory for new sessions. */
export const TMP_WORKSPACE_DIR = 'tmp'

/** Host home directory; the launcher records it before isolating HOME. */
export function userHomeDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.DSH_PI_HOST_HOME?.trim()
  if (configured) return resolve(configured)
  try {
    return resolve(userInfo().homedir)
  } catch {
    return resolve(homedir())
  }
}

/** Whether `cwd` is the user's home directory, `/root`, or the filesystem root. */
export function usesTmpWorkspace(cwd: string, home: string = userHomeDirectory()): boolean {
  const root = resolve(cwd)
  if (root === resolve(home)) return true
  if (process.platform === 'win32') return false
  return root === '/' || root === '/root'
}

/** Resolve the workspace a fresh session should use; cwd is directory the launcher or session started in; home is host user home directory used to recognize the user directory; returns `<cwd>/tmp` at the user or root directories, otherwise `cwd` itself. */
export function defaultSessionWorkspace(cwd: string, home: string = userHomeDirectory()): string {
  const root = resolve(cwd)
  return usesTmpWorkspace(root, home) ? join(root, TMP_WORKSPACE_DIR) : root
}

/** Create the default workspace when it differs from the launch directory. */
export function prepareSessionWorkspace(cwd: string, home: string = userHomeDirectory()): string {
  const root = resolve(cwd)
  const workspace = defaultSessionWorkspace(root, home)
  if (workspace !== root) mkdirSync(workspace, { recursive: true })
  return workspace
}
