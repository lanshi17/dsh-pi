/**
 * Compact the session between automatic `/goal` continuation rounds.
 *
 * The DSH goal-round driver starts the next round as soon as the previous turn
 * reaches idle. Long autonomous goals most often overflow the context window
 * because every round appends another full turn. When the goal remains active
 * and armed with capacity left, start the host's idle compaction before that
 * next round wakes, so maintenance latches the wake and the round starts on
 * the compacted surface.
 *
 * @module dsh-pi/goal-compaction
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type { LoggerLike } from '../shared/contracts/contracts.js'
import { getService } from '../shared/contracts/services.js'

/** Minimal goal view needed to decide whether another automatic round follows. */
interface GoalViewLike {
  readonly id?: unknown
  readonly phase?: unknown
  readonly activation?: unknown
  readonly roundsStarted?: unknown
  readonly maxGoalRounds?: unknown
}

/** Goal service subset used by the round-boundary check. */
interface GoalServiceLike {
  get(agent: Agent): GoalViewLike | undefined
}

/** Idle-session compaction entry point (BasicCompactionEngine / CompactionEngine). */
interface IdleCompactionServiceLike {
  compactNow?(agent: Agent, signal: AbortSignal): Promise<unknown> | undefined
}

interface LastRound {
  readonly goalId: unknown
  round: number
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Register the goal-round compaction listener.
 * @param ctx - host row activation context.
 * @param logger - host logger for compaction failures.
 * @returns disposer for the status listener.
 */
export function registerGoalRoundCompaction(ctx: Context, logger: LoggerLike): () => void {
  const lastRounds = new WeakMap<Session, LastRound>()

  return ctx.on('agent/status', ({ agent, status }): undefined => {
    if (status !== 'idle') return undefined
    try {
      const goal = getService<GoalServiceLike>(ctx, 'goals')?.get(agent)
      if (goal === undefined) {
        lastRounds.delete(agent.session)
        return undefined
      }
      const rounds = typeof goal.roundsStarted === 'number' ? goal.roundsStarted : 0
      let state = lastRounds.get(agent.session)
      if (state === undefined || state.goalId !== goal.id) {
        state = { goalId: goal.id, round: 0 }
        lastRounds.set(agent.session, state)
      }
      if (rounds <= state.round) return undefined
      state.round = rounds
      if (goal.phase !== 'active' || goal.activation !== 'armed') return undefined
      if (typeof goal.maxGoalRounds === 'number' && rounds >= goal.maxGoalRounds) return undefined
      const engine = getService<IdleCompactionServiceLike>(ctx, 'compaction')
      if (typeof engine?.compactNow !== 'function') return undefined
      const pending = engine.compactNow(agent, new AbortController().signal)
      void Promise.resolve(pending).catch((error: unknown) => {
        logger.warn?.(`dsh-pi: goal round compaction failed: ${errorText(error)}`)
      })
    } catch (error) {
      logger.warn?.(`dsh-pi: goal round compaction skipped: ${errorText(error)}`)
    }
    return undefined
  })
}
