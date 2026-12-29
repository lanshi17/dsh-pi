/**
 * `/new`: start a fresh conversation in the current workspace without leaving
 * the terminal. The host owns agent creation and the channel swap
 * ({@link TuiRuntime.newSession}); this controller guards the request, then
 * hands it over. Hosts without an in-process registry fall back to the
 * launcher's cold restart through the handoff file.
 * @module dsh-pi/terminal/chat/new-session
 */

import { mkdirSync } from 'node:fs'
import type { TUI } from '#omp-tui'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { ChatChannelDeps, ChannelNotice } from '../shared/channel.ts'
import { checkpointSessionCache } from './checkpoint.ts'
import type { HintEditor } from '../../core/helpers.ts'
import { handoffFileFromEnv, writeNewSessionHandoff } from './handoff.ts'
import type { TuiRuntime } from '../../core/runtime.ts'
import type { ScreenController } from '../../core/screen.ts'
import { defaultSessionWorkspace } from '../../../shared/config/workspace-default.ts'

/** Collaborators the new-conversation handoff needs. */
export interface NewSessionDeps extends ChatChannelDeps, ChannelNotice {
  readonly agent: Agent
  readonly runtime: TuiRuntime
  readonly ui: TUI
  readonly editor: HintEditor
  /** Alternate-screen owner; released for the handoff and re-entered if it fails. */
  readonly screen: ScreenController
}

let handoffInFlight = false

/** Where the fresh conversation should open. */
export interface NewSessionOptions {
  /** Target workspace; omitted keeps the current session's workspace. */
  readonly cwd?: string
}

/**
 * Leave this session and let the launcher boot a fresh one in the same
 * workspace, or in an explicit one (a worktree). Refuses while a turn is
 * running (the handoff would strand it) and without a launcher to restart into.
 * @param deps - channel collaborators, terminal handles and runtime.
 * @param options - target workspace for the new conversation.
 * @returns resolution once the handoff is requested, or after the notice that
 *   explains why it was refused.
 */
export async function startNewSession(deps: NewSessionDeps, options: NewSessionOptions = {}): Promise<void> {
  if (handoffInFlight) return
  const { ctx, agent, runtime, ui, editor, screen, appendNotice, isDisposed } = deps
  if (agent.status !== 'idle') {
    appendNotice('A new conversation requires the current turn to finish or be cancelled first.', 'warning')
    return
  }
  const current = agent.session.header.cwd ?? process.cwd()
  const target = options.cwd ?? defaultSessionWorkspace(current)
  if (options.cwd === undefined && target !== current) {
    try {
      mkdirSync(target, { recursive: true })
    } catch (error: unknown) {
      appendNotice(`New conversation failed: ${errorChain(error)}`, 'error')
      return
    }
  }
  // The in-process factory always mints the session in the agent's own
  // workspace, so a relocation has to go through the launcher handoff.
  const hostNewSession = target === current ? runtime.newSession : undefined
  if (hostNewSession !== undefined) {
    handoffInFlight = true
    appendNotice('Starting a new conversation…')
    try {
      await hostNewSession()
    } catch (error: unknown) {
      if (!isDisposed()) appendNotice(`New conversation failed: ${errorChain(error)}`, 'error')
    } finally {
      handoffInFlight = false
    }
    return
  }
  const handoffFile = handoffFileFromEnv()
  if (handoffFile === undefined) {
    appendNotice(target === current
      ? 'This host cannot start a new conversation in place; restart dsh-pi.'
      : `The new workspace is ready at ${target}; start dsh-pi there.`, 'warning')
    return
  }
  handoffInFlight = true
  let terminalReleased = false
  try {
    // The session is persisted from here on; checkpoint before the process
    // gives it up so a later listing sees its final title and route.
    await checkpointSessionCache(ctx, agent.session, ctx.logger)
    if (isDisposed()) return
    const cwd = target
    await runtime.terminal.drainInput(100, 20)
    // Disposal can run while terminal draining is pending.
    if (isDisposed()) return
    ui.stop()
    // The launcher re-execs into its own UI, which enters its own alternate
    // screen: restore the normal one first, without replaying this session.
    screen.leave()
    terminalReleased = true
    writeNewSessionHandoff(handoffFile, cwd)
    runtime.exit(0)
  } catch (error: unknown) {
    if (!isDisposed()) {
      if (terminalReleased) {
        screen.enter()
        ui.start()
        // The renderer kept geometry from before the release; a re-entered
        // screen it comes back to is blank, so the next frame must be a full one.
        ui.requestRender(true)
        ui.setFocus(editor)
      }
      appendNotice(`New conversation handoff failed: ${errorChain(error)}`, 'error')
    }
  } finally {
    handoffInFlight = false
  }
}
