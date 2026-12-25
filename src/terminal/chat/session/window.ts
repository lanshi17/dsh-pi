/**
 * Transcript view windowing shared by `/clear` and every transcript rebuild.
 *
 * The session log keeps every event; `/clear` only moves the view forward. A
 * durable `seq` marker survives later rebuilds (theme, reasoning, resize), so
 * cleared history cannot reappear when a component is reconstructed.
 * @module dsh-pi/terminal/chat/window
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** The newest sequence number in a snapshot, or `undefined` for an empty log. */
export function lastSeq(events: readonly SessionEvent[]): SessionEvent['seq'] | undefined {
  return events.at(-1)?.seq
}

/**
 * Events the transcript view should render.
 * @param events - full session snapshot in append order.
 * @param clearedThrough - newest sequence hidden by `/clear`, if any.
 * @returns every event when nothing was cleared, otherwise only later events.
 */
export function eventsAfterSeq(
  events: readonly SessionEvent[],
  clearedThrough: SessionEvent['seq'] | undefined,
): readonly SessionEvent[] {
  if (clearedThrough === undefined) return events
  return events.filter(event => event.seq > clearedThrough)
}
