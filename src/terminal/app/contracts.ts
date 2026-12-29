/**
 * Public contracts of the interactive terminal channel.
 *
 * These types are shared by the chat implementation, session mount/swap state
 * machine and the package entry facade without pulling the chat closure into
 * either caller.
 *
 * @module dsh-pi/terminal/app/contracts
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId, UserMessage } from '@deepseek-ai/dsh-session'
import type { Config } from '../core/config.ts'
import type { TuiRuntime } from '../core/runtime.ts'

/** Launcher-chosen identity for the app's `main` session. */
export interface MainSessionIdentity {
  /** Exact session id `main` binds to. */
  readonly id: SessionId
  /**
   * Whether that session already has persisted history to load. `true` requires
   * an existing log and fails loud when absent; `false` creates it fresh.
   */
  readonly resume: boolean
}

/** One resolved manual skill invocation ready to dispatch as a user turn. */
export interface PreparedSkillInvocation {
  readonly prompt: string
  readonly context: UserMessage
}

/** Lifecycle handle for a mounted interactive terminal channel. */
export interface TuiController {
  /** Stop rendering, restore the terminal, and reject pending questions. */
  dispose(): Promise<void>
}

/** Factory that mounts one live agent's interactive terminal channel. */
export type CreateTuiChat = (
  ctx: Context,
  config: Config,
  runtime: TuiRuntime,
  targetSessionId?: SessionId,
) => TuiController
