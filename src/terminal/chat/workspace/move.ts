/**
 * `/move <directory>`: relocate the session to another workspace.
 *
 * DSH sessions carry their workspace in the durable header, so moving means
 * opening a fresh conversation in the target directory through the launcher
 * handoff — the same path `/new` and `/wt` use. This module only resolves and
 * validates the target; the terminal owns the handoff.
 *
 * @module dsh-pi/terminal/chat/move
 */

import { isAbsolute, join, resolve } from 'node:path'
import { homeDirectory } from '../../../shared/text/utils.js'

/** Filesystem facts the resolver needs, injected for tests. */
export interface MoveFs {
  exists(path: string): boolean
  isDirectory(path: string): boolean
}

/** Resolution result. */
export type MoveTarget = { readonly target: string } | { readonly error: string }

/**
 * Expand a leading `~` against the home directory.
 * @param value - typed path.
 * @param home - home directory.
 * @returns the expanded path.
 */
export function expandMoveHome(value: string, home: string): string {
  if (value === '~') return home
  if (value.startsWith('~/')) return join(home, value.slice(2))
  return value
}

/**
 * Resolve and validate one `/move` argument.
 * @param cwd - current workspace.
 * @param rawInput - text after `/move`.
 * @param fs - filesystem probes.
 * @param home - home directory for `~` expansion.
 * @returns the absolute target, or a usage/validation error.
 */
export function resolveMoveTarget(
  cwd: string,
  rawInput: string,
  fs: MoveFs,
  home: string = homeDirectory(),
): MoveTarget {
  const typed = rawInput.trim()
  if (typed === '') return { error: 'Usage: /move <directory>' }
  const expanded = expandMoveHome(typed, home)
  const target = isAbsolute(expanded) ? expanded : resolve(cwd, expanded)
  if (!fs.exists(target)) return { error: `Directory does not exist: ${target}` }
  if (!fs.isDirectory(target)) return { error: `Not a directory: ${target}` }
  if (target === resolve(cwd)) return { error: `Already in ${target}.` }
  return { target }
}
