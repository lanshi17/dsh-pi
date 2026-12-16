/**
 * Minimal shared core utilities (single source of truth for error formatting
 * and OS process-liveness checks).
 * @module dsh-pi/utils
 */

/** Render any thrown value into a readable message string. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
