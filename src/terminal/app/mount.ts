/**
 * Terminal mount lifecycle: boot one live agent, mount its interactive chat
 * channel, and swap that channel atomically for `/new`, `/resume`, `/fork` and
 * `/rewind`.
 *
 * The chat closure is injected as {@link CreateTuiChat}; this module owns only
 * agent/session switching, contribution state and disposal ordering.
 *
 * @module dsh-pi/terminal/app/mount
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import { errorChain } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import { resetContributionState, setContributionState } from '../../shared/config/registry-state.js'
import { bootAgent } from '../../shared/runtime/agent-start.js'
import { checkpointSessionCache } from '../chat/session/checkpoint.ts'
import { forkBoundary } from '../chat/session/session-family.ts'
import type { Config } from '../core/config.ts'
import type { TuiRuntime } from '../core/runtime.ts'
import { displayText } from '../core/text.ts'
import type { CreateTuiChat, TuiController } from './contracts.ts'
import { matchesConfiguredIdentity } from './identity.ts'

/**
 * Open the pi-tui channel once its configured agent exists.
 * @param createChat - factory constructing one chat controller for a live agent.
 * @param ctx - Context supplying the agent registry, tools, and event stream.
 * @param config - Target agent and presentation configuration.
 * @param runtime - Terminal and process-exit boundary.
 */
export function mountTuiWith(
  createChat: CreateTuiChat,
  ctx: Context,
  config: Config,
  runtime: TuiRuntime,
): void {
  const sessionId = SessionId(config.sessionId ?? 'main')
  const label = String(sessionId)
  const isTarget = (agentId: SessionId): boolean => matchesConfiguredIdentity(label, String(agentId))
  const matchesTuiIdentity = (agent: Agent): boolean => isTarget(agent.id)
  let settled = false
  /** The channel on screen and the session it drives; replaced by `/new`. */
  let mounted: TuiController | undefined
  let mountedAgent: Agent | undefined
  let mountedHandle: AgentHandle | undefined
  let switching = false
  /** Launcher-seeded first turn applies to the boot mount only, never a swap. */
  let pendingInitialSkill = config.initialSkill
  let pendingInitialPrompt = runtime.initialPrompt

  /**
   * Put one live agent on screen. The caller owns `handle`, if any: the
   * configured boot agent belongs to the loop, a `/new` agent to this mount.
   */
  const present = (agent: Agent, handle?: AgentHandle): void => {
    mountedAgent = agent
    mountedHandle = handle
    const mountConfig = pendingInitialSkill === undefined ? config : { ...config, initialSkill: pendingInitialSkill }
    pendingInitialSkill = undefined
    mounted = createChat(ctx, mountConfig, {
      ...runtime,
      initialPrompt: pendingInitialPrompt,
      // In-process `/new` and live-session resume: the host owns agent creation
      // and the channel swap, so the chat only asks and keeps its boundary.
      newSession: () => replaceSession(),
      adoptSession: target => adoptSession(target),
      forkSession: options => forkSession(options),
    }, agent.id)
    pendingInitialPrompt = undefined
    // The host row's `/dsh` probes read one in-process record of what the
    // terminal actually mounted. Hub, settings sections and the stats scene
    // live in the terminal extension surface and are not mounted yet.
    setContributionState({ active: true, themes: 1, hub: true, footer: true, settings: 0, completion: true, scene: true })
  }
  /**
   * Move the terminal onto another live agent: checkpoint the conversation
   * being left, tear its channel down without exiting, mount the next one, and
   * only then dispose the previous session (if this mount owns it). A failure
   * after teardown puts the previous channel back.
   * @param nextAgent - live agent to mount.
   * @param nextHandle - disposal capability for `nextAgent`, when this mount owns it.
   * @returns resolution once the replacement is on screen.
   */
  const swapTo = async (nextAgent: Agent, nextHandle?: AgentHandle): Promise<void> => {
    const previous = mounted
    const previousAgent = mountedAgent
    const previousHandle = mountedHandle
    if (previous === undefined || previousAgent === undefined) throw new Error('no conversation is mounted')
    await checkpointSessionCache(ctx, previousAgent.session, ctx.logger)
    mounted = undefined
    mountedAgent = undefined
    mountedHandle = undefined
    try {
      await previous.dispose()
      resetContributionState()
      present(nextAgent, nextHandle)
    } catch (error: unknown) {
      // The old channel is gone but the new one did not land: restore the
      // previous conversation rather than leave the terminal blank.
      if (mounted === undefined) {
        try {
          present(previousAgent, previousHandle)
        } catch (remountError: unknown) {
          ctx.logger.warn(`ui-tui: could not restore the previous session after a failed swap: ${errorChain(remountError)}`)
        }
      }
      throw error
    }
    if (previousHandle !== undefined && previousHandle.agent.id !== nextAgent.id) {
      await previousHandle.dispose().catch((error: unknown) => {
        ctx.logger.warn(`ui-tui: previous session disposal failed: ${errorChain(error)}`)
      })
    }
  }
  /**
   * `/new` in the shipped CLI: create a fresh session through the same factory
   * the loop uses at boot, then swap the channel onto it.
   * @returns resolution once the new conversation is on screen.
   */
  const replaceSession = async (): Promise<void> => {
    if (switching) throw new Error('a new conversation is already starting')
    switching = true
    try {
      const previousAgent = mountedAgent
      if (mounted === undefined || previousAgent === undefined) throw new Error('no conversation is mounted')
      // The same identity shape the loop derives from the configured label, so
      // the new conversation sorts and resumes like every other one.
      const created = await ctx.agents.create({
        sessionId: SessionId(`${label}-session-${randomUUID()}`),
        meta: { cwd: previousAgent.session.header.cwd ?? process.cwd() },
      })
      try {
        await swapTo(created.agent, created)
      } catch (error: unknown) {
        await created.dispose().catch((disposeError: unknown) => {
          ctx.logger.warn(`ui-tui: abandoned /new session disposal failed: ${errorChain(disposeError)}`)
        })
        throw error
      }
    } finally {
      switching = false
    }
  }
  /**
   * `/fork` and `/rewind`: seed a fresh session from a turn-closed slice of
   * this log, then swap the channel onto it. The source session is untouched
   * and stays resumable.
   * @param options - inclusive boundary to copy, and the child's title.
   * @returns resolution once the child conversation is on screen.
   */
  const forkSession = async (options: { boundary?: number; title?: string }): Promise<void> => {
    if (switching) throw new Error('another conversation switch is already running')
    const source = mountedAgent
    if (mounted === undefined || source === undefined) throw new Error('no conversation is mounted')
    // Throws a user-facing reason when the cut is empty or ends inside a turn.
    const at = forkBoundary(source.session.snapshotEvents(), options.boundary)
    const childId = SessionId(`${label}-session-${randomUUID()}`)
    const route = source.model.current()
    switching = true
    try {
      const data = await source.session.readonlyView().fork(childId, {
        at: SessionSeq(at),
        meta: {
          cwd: source.session.header.cwd ?? process.cwd(),
          parentSession: source.id,
        },
      })
      const created = await ctx.agents.createFromData(data, {
        ...route === undefined ? {} : {
          agentOptions: {
            provider: route.provider,
            model: route.model,
            ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort },
          },
        },
      })
      try {
        if (options.title !== undefined) {
          const titles = ctx.get('sessionTitle')
          try {
            titles?.rename(created.agent.session, options.title)
          } catch (error: unknown) {
            ctx.logger.warn(`ui-tui: fork title failed: ${errorChain(error)}`)
          }
        }
        await swapTo(created.agent, created)
      } catch (error: unknown) {
        await created.dispose().catch((disposeError: unknown) => {
          ctx.logger.warn(`ui-tui: abandoned fork disposal failed: ${errorChain(disposeError)}`)
        })
        throw error
      }
    } finally {
      switching = false
    }
  }
  /**
   * `/resume` on a session that is already live here (the boot agent, or one
   * `/new` created): move the channel onto it instead of restarting.
   * @param target - live session identity selected in the picker.
   * @returns resolution once that conversation is on screen.
   */
  const adoptSession = async (target: SessionId): Promise<void> => {
    if (switching) throw new Error('another conversation switch is already running')
    const agent = ctx.agents.get(target)
    if (agent === undefined) throw new Error(`session "${target}" is not live in this runtime`)
    if (agent === mountedAgent) return
    switching = true
    try {
      await swapTo(agent)
    } finally {
      switching = false
    }
  }
  const fail = (error: unknown): void => {
    if (settled) return
    settled = true
    runtime.terminal.write(displayText(`ui-tui: session "${sessionId}" failed to start: ${errorChain(error)}\n`))
    runtime.exit(1)
  }
  ctx.effect(() => async () => {
    const controller = mounted
    const handle = mountedHandle
    mounted = undefined
    mountedAgent = undefined
    mountedHandle = undefined
    resetContributionState()
    await Promise.all([
      controller?.dispose().catch((error: unknown) => {
        ctx.logger.warn(`ui-tui: terminal dispose failed: ${errorChain(error)}`)
      }),
      handle?.dispose().catch((error: unknown) => {
        ctx.logger.warn(`ui-tui: agent handle dispose failed: ${errorChain(error)}`)
      }),
    ])
  }, 'ui-tui')

  const boot = async (): Promise<void> => {
    const resume = process.env.DSH_RESUME_SESSION || undefined
    const existing = resume === undefined
      ? ctx.agents.list().find(agent => matchesTuiIdentity(agent))
      : ctx.agents.get(SessionId(resume)) ?? ctx.agents.list().find(agent => matchesTuiIdentity(agent))
    if (existing !== undefined) {
      if (settled) return
      settled = true
      present(existing)
      return
    }
    const handle = await bootAgent(ctx, label, resume)
    if (settled) { await handle.dispose(); return }
    settled = true
    present(handle.agent, handle)
  }
  void boot().catch(fail)
}
