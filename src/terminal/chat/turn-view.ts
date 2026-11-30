/**
 * Single-turn transcript window used by `/view`: resolve a turn number to the
 * durable `seq` range of its `turn/start` … `turn/end`, and test whether an
 * event belongs to it.
 * @module dsh-pi/terminal/chat/turn-view
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** Inclusive sequence window for one turn. */
export interface TurnViewRange {
  readonly turn: number
  readonly from: SessionEvent['seq']
  readonly to: SessionEvent['seq']
}

/**
 * Find the sequence window for one turn.
 *
 * A turn that has not ended yet (no `turn/end`) is capped at the current last
 * event, so the view is a snapshot rather than silently absorbing later turns.
 *
 * @param events - full session snapshot in append order.
 * @param turn - turn number to isolate.
 * @returns the inclusive range, or `undefined` when the turn never started.
 */
export function turnViewRange(
  events: readonly SessionEvent[],
  turn: number,
): TurnViewRange | undefined {
  let from: SessionEvent['seq'] | undefined
  for (const event of events) {
    if (event.type === 'turn/start' && event.data.turn === turn) {
      from = event.seq
      continue
    }
    if (from !== undefined && event.type === 'turn/end' && event.data.turn === turn) {
      return { turn, from, to: event.seq }
    }
  }
  if (from === undefined) return undefined
  const last = events.at(-1)
  return last === undefined ? undefined : { turn, from, to: last.seq }
}

/**
 * Whether one event belongs to a turn view window.
 * @param event - session event.
 * @param range - inclusive turn window.
 * @returns true when the event sits inside the window.
 */
export function withinTurnView(event: SessionEvent, range: TurnViewRange): boolean {
  return event.seq >= range.from && event.seq <= range.to
}
