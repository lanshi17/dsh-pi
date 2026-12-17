/**
 * Host and process boundary the interactive TUI runs against: the resume-handoff
 * host and the {@link TuiRuntime} the shipped CLI supplies (terminal, process
 * exit, clock, and optional prompt/git overrides). These are plain interfaces so
 * tests can drive the channel with a fake terminal.
 * @module dsh-pi/terminal/runtime
 */

import type { Terminal } from '@earendil-works/pi-tui'
import type { SessionId } from '@deepseek-ai/dsh-session'

/** Process-lifecycle owner used by the shipped CLI for an atomic resume handoff. */
export interface TuiResumeHost {
  /**
   * Dispose the current app and replace it with a runtime for `sessionId` in
   * `cwd`. Success does not return. A host may reject before it commits
   * teardown; after commit it owns fatal reporting and process exit.
   * @param sessionId - validated persisted session selected by the user.
   * @param cwd - the selected session's own workspace, which the replacement
   *   process must run in: process cwd, not the restored session header, is what
   *   filesystem and shell tools resolve against. It may differ from the current
   *   workspace, so a host that cannot enter it must reject before committing
   *   teardown.
   */
  handoff(sessionId: SessionId, cwd: string): Promise<never>
}

/** Runtime boundary used by the interactive TUI. */
export interface TuiRuntime {
  /** Terminal implementation; production uses pi-tui's `ProcessTerminal`. */
  terminal: Terminal
  /** Exit hook used by terminal shutdown or a target-agent startup failure. */
  exit(code: number): void
  /** Prompt supplied by the launcher for the first mount only. */
  initialPrompt?: string
  /**
   * Override the prompt's logical working-directory label without changing the session directory used by tools.
   * @param cwd - Operational working directory from the session header.
   * @returns Unescaped label; the TUI makes terminal controls visible.
   */
  formatCwd?: (cwd: string | undefined) => string
  /**
   * Override the Git branch shown in the prompt context line; production
   * watches the repository's HEAD so checkouts refresh the prompt live.
   * @param cwd - Operational working directory from the session header.
   * @returns Unescaped branch name, or `undefined` outside a Git worktree.
   */
  gitBranch?: (cwd: string) => string | undefined
  /** Monotonic-enough wall clock for elapsed status rendering. Defaults to `Date.now`. */
  now?(): number
  /** Host-owned process handoff; absent leaves the session selectable but not resumable in place. */
  handoffResume?: TuiResumeHost['handoff']
  /**
   * Host-owned in-process replacement: create a fresh agent/session and move
   * the mounted channel onto it. Resolves once the new conversation is live;
   * rejects with the reason the swap did not happen, leaving the current one
   * mounted. Absent hosts fall back to a cold restart through the launcher.
   */
  newSession?: () => Promise<void>
  /**
   * Host-owned in-process adoption of a session that is already live in this
   * runtime (the boot agent, or one this mount created): move the channel onto
   * it without a restart. Absent hosts treat live sessions as unresumable.
   */
  adoptSession?: (sessionId: SessionId) => Promise<void>
  /**
   * Host-owned copy of the mounted conversation into a fresh session, seeded
   * through `boundary` (inclusive) or the whole log, then switched to. Rejects
   * with a user-facing reason when the cut is not forkable. Absent leaves
   * `/fork` and `/rewind` unavailable.
   */
  forkSession?: (options: { boundary?: number; title?: string }) => Promise<void>
  /**
   * Line the host wants printed once the terminal is released on exit, such as
   * the command that resumes this session. Absent prints nothing. The host owns
   * the wording; the TUI owns rendering and escapes terminal controls, so
   * embedded ANSI is shown literally rather than applied.
   */
  goodbyeMessage?: string
}
