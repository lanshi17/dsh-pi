/**
 * Raw JSONL transcript export for `/save --json`: one durable session event per
 * line, ready for `jq`, fixtures or a replay tool.
 * @module dsh-pi/terminal/chat/session-jsonl
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'

/**
 * Render events as newline-delimited JSON.
 * @param events - durable session events in append order.
 * @returns one JSON object per line, with a trailing newline; empty for no events.
 */
export function renderSessionJsonl(events: readonly SessionEvent[]): string {
  if (events.length === 0) return ''
  return `${events.map(event => JSON.stringify(event)).join('\n')}\n`
}
