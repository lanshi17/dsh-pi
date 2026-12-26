import { homedir } from 'node:os'
import { resolve } from 'node:path'

/**
 * Minimal shared core utilities (single source of truth for error formatting
 * and OS process-liveness checks).
 * @module dsh-pi/utils
 */

/** Current home directory, read from the environment on every call.
 *
 * Bun caches `os.homedir()` at process start, while the launcher swaps HOME to
 * its private data directory before importing compiled modules. Reading the
 * environment keeps one process and the test suite on the active home.
 */
export function homeDirectory(): string {
  const home = process.env.HOME?.trim() || process.env.USERPROFILE?.trim()
  return home !== undefined && home !== '' ? home : homedir()
}

/** Render any thrown value into a readable message string. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Expand a leading `~` or `~/` to the current home directory.
 * @param path - configured filesystem path.
 * @returns an absolute path when the input starts with `~`.
 */
export function expandHomePath(path: string): string {
  if (path === '~') return homeDirectory()
  if (path.startsWith('~/') || path.startsWith('~\\')) return resolve(homeDirectory(), path.slice(2))
  return path
}

/**
 * Truncate one string at `max` characters, marking a cut with an ellipsis.
 * @param value - source text.
 * @param max - longest retained prefix, in characters.
 * @returns the original text or a bounded prefix ending in `…`.
 */
export function truncateText(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`
}

/**
 * Escape a closing prompt tag so untrusted text cannot end its enclosing block.
 * @param text - content rendered inside a tagged section.
 * @param tag - enclosing tag name.
 * @returns text with closing occurrences escaped.
 */
export function escapeClosingTag(text: string, tag: string): string {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return text.replace(new RegExp(`</${escaped}>`, 'giu'), `<\\/${tag}>`)
}

/** Keep the longest prefix within a UTF-8 byte budget, never splitting a code point. */
export function prefixBytes(value: string, limit: number): string {
  if (limit <= 0 || value === '') return ''
  if (Buffer.byteLength(value) <= limit) return value
  let used = 0
  let index = 0
  for (const char of value) {
    const size = Buffer.byteLength(char)
    if (used + size > limit) break
    used += size
    index += char.length
  }
  return value.slice(0, index)
}

/**
 * Check whether an OS process ID is alive.
 * Non-positive or non-integer PIDs return `false` without signalling process groups.
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ESRCH') return false
    if (code === 'EPERM') return true
    throw error
  }
}
