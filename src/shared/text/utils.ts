import { homedir } from 'node:os'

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
