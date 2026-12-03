/**
 * Token accounting of one DSH turn, folded for the frontend.
 *
 * DSH owns the model calls and therefore the only authoritative usage numbers;
 * the OMP frontend renders its footer, context meter and cost lines from the
 * assistant message's `usage`. One DSH turn can contain many billed steps (a
 * tool round trip re-sends the prompt), while the bridge streams one message
 * per turn, so the projection keeps two distinct numbers:
 *
 * - the billable buckets are summed over every step, because the frontend adds
 *   them to its session totals;
 * - the context is the prompt of the newest step, because that is the text the
 *   model last saw and what OMP's context meter anchors on.
 * @module dsh-pi/omp-bridge/usage
 */

import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import type { BridgeUsage } from './protocol.js'

/** Mutable fold of `BridgeUsage` while a turn runs. */
export type TurnUsage = BridgeUsage

/** An empty fold, ready to accumulate steps. */
export function createTurnUsage(): TurnUsage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }
}

/**
 * Fold one step's provider usage into the turn.
 *
 * Buckets are disjoint in DSH exactly as in the frontend, so they add directly;
 * a missing provider total is derived from them. The prompt of the step becomes
 * the turn's context, and only when it reports one: an adapter without prompt
 * accounting must not reset the occupancy to zero and unpin the meter.
 * @param totals - Turn fold mutated in place.
 * @param usage - The step's provider usage.
 */
export function recordStepUsage(totals: TurnUsage, usage: TokenUsage): void {
  const cacheRead = usage.cacheReadTokens ?? 0
  const cacheWrite = usage.cacheWriteTokens ?? 0
  totals.input += usage.inputTokens
  totals.output += usage.outputTokens
  totals.cacheRead += cacheRead
  totals.cacheWrite += cacheWrite
  totals.totalTokens += usage.totalTokens ?? usage.inputTokens + usage.outputTokens + cacheRead + cacheWrite
  const prompt = usage.inputTokens + cacheRead + cacheWrite
  if (prompt > 0) totals.contextTokens = prompt
}
