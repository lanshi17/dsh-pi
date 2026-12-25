/**
 * Launcher handoff protocol. The app cannot replace its own process, so an
 * in-place session switch leaves a small JSON request for `bin/dsh-pi`, which
 * reads it after this process exits and re-execs in the requested workspace.
 * The file is the only contract between the two halves of the CLI, so both
 * request shapes live here.
 * @module dsh-pi/terminal/chat/handoff
 */

import { dirname } from 'node:path'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { checkedDataPath, writeAtomic } from '../../../shared/config/data-paths.js'

/** Environment variable through which the launcher names this process's request file. */
export const HANDOFF_FILE_ENV = 'DSH_PI_HANDOFF_FILE'

/**
 * Read the launcher's request-file path from the environment.
 * @param env - Environment to read; defaults to the process environment.
 * @returns The path, or `undefined` when the app was not started by the launcher.
 */
export function handoffFileFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env[HANDOFF_FILE_ENV]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/** Durably record the request before this process exits. */
function writeHandoff(file: string, request: object): void {
  writeAtomic(checkedDataPath(dirname(file), file), `${JSON.stringify(request)}\n`)
}

/** The parent must wait for this process to exit before replacing the database. */
export function writeRestoreHandoff(file: string, backup: string): void {
  writeHandoff(file, { kind: 'restore', backup })
}

/**
 * Ask the launcher to reopen one persisted session in its own workspace.
 * @param file - Request-file path from {@link handoffFileFromEnv}.
 * @param target - The validated session and its workspace.
 */
export function writeResumeHandoff(file: string, target: { id: SessionId; cwd: string }): void {
  writeHandoff(file, { kind: 'resume', id: String(target.id), cwd: target.cwd })
}

/**
 * Ask the launcher to boot a fresh session in `cwd`. No session id travels:
 * the restarted app creates its own session, exactly like a cold start.
 * @param file - Request-file path from {@link handoffFileFromEnv}.
 * @param cwd - Workspace the new conversation belongs to.
 */
export function writeNewSessionHandoff(file: string, cwd: string): void {
  writeHandoff(file, { kind: 'new', cwd })
}

/**
 * Ask the launcher to install a checked dsh-pi release and reopen this session
 * once the update succeeds or fails.
 * @param file - Request-file path from {@link handoffFileFromEnv}.
 * @param target - Session to reopen and exact package version to install.
 */
export function writeUpdateHandoff(file: string, target: { id: SessionId; cwd: string; target: string }): void {
  writeHandoff(file, { kind: 'update', id: String(target.id), cwd: target.cwd, target: target.target })
}
