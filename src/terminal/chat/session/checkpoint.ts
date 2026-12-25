/**
 * Projection-cache checkpoint at the process boundary. The cache's own
 * disposal write is fire-and-forget, so a process that exits right after
 * disposal can persist the checkpoint taken before its last events — a pinned
 * `/title` or a model switch — and a later `/resume` lists the older value.
 * The app owns its exit boundary, so it awaits one exact checkpoint while the
 * session and its projections are still live.
 * @module dsh-pi/terminal/chat/checkpoint
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection-cache'
import { errorChain } from '@deepseek-ai/dsh-llm'

/** The narrow logging seam this checkpoint needs. */
export interface CheckpointLogger {
  warn(...args: unknown[]): void
}

/**
 * Durably checkpoint one live session's projections before the process gives
 * it up. Fail-soft: a missing cache service or a failed write only means the
 * next cold read replays a longer tail, never that exit fails.
 * @param ctx - Any context whose service scope can see `sessionProjectionCache`.
 * @param session - The live session this process is leaving.
 * @param logger - Sink for the fail-soft warning.
 * @returns resolution after the write attempt settles.
 */
export async function checkpointSessionCache(
  ctx: Context,
  session: Session,
  logger: CheckpointLogger,
): Promise<void> {
  const cache = ctx.get('sessionProjectionCache')
  if (cache === undefined) return
  try {
    await cache.write(session)
  } catch (error: unknown) {
    logger.warn(`ui-tui: projection-cache checkpoint for "${session.id}" failed: ${errorChain(error)}`)
  }
}
