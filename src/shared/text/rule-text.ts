/**
 * Pure normalization helpers shared by rules, memory and custom tool paths.
 *
 * Keeping these string/path helpers in `shared/text/` lets lower layers
 * (`storage`, `tools`) reuse them without depending on `security/`.
 *
 * @module dsh-pi/shared/text/rule-text
 */

import { resolve } from 'node:path'
import { homeDirectory } from './utils.js'

/**
 * Flatten one rule or memory line and strip terminal controls.
 * @param raw - raw text from a command, file, or model.
 * @returns a single normalized line.
 */
export function sanitizeRuleText(raw: string): string {
  return raw
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, '')
    .replace(/[\x00-\x1f\x7f-\x9f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * Expand a leading `~` or `~/` to the current home directory.
 * @param path - configured filesystem path.
 * @returns an absolute path when the input starts with `~`.
 */
export function expandHome(path: string): string {
  if (path === '~') return homeDirectory()
  if (path.startsWith('~/') || path.startsWith('~\\')) return resolve(homeDirectory(), path.slice(2))
  return path
}
