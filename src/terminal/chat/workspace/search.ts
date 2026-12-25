/**
 * Read-only transcript search for the terminal: flatten the searchable text of
 * each conversation event and locate a case-insensitive query with a bounded
 * snippet. The `/find` command renders these rows in a scrollable panel.
 * @module dsh-pi/terminal/chat/search
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { contentText, transcriptUserText } from '../../components/transcript/content.ts'
import { displayInlineText } from '../../core/text.ts'

/** Longest searchable text taken from one event. */
const MAX_EVENT_TEXT = 100_000
/** Characters of context kept on each side of the match. */
const SNIPPET_RADIUS = 55
/** Default number of rows a search returns. */
export const MAX_SEARCH_MATCHES = 80

/** Where one matching event sits in the transcript. */
export interface TranscriptMatch {
  /** Zero-based event index in the session snapshot. */
  readonly index: number
  /** Enclosing turn number, or `undefined` before the first `turn/start`. */
  readonly turn: number | undefined
  /** Speaker bucket used for the row tone. */
  readonly role: 'you' | 'assistant' | 'tool' | 'result'
  /** Match with surrounding context, collapsed to one line. */
  readonly snippet: string
  /** Non-overlapping occurrences of the query inside this event. */
  readonly occurrences: number
}

/** One search pass over a session snapshot. */
export interface TranscriptSearch {
  /** Rows to render, capped at the requested limit. */
  readonly matches: readonly TranscriptMatch[]
  /** Matching events found before the cap. */
  readonly total: number
}

/**
 * The searchable role and text of one event, or `undefined` for events that
 * carry no conversation prose worth searching (bookkeeping, titles, injected
 * developer messages, and the agent's own context injections).
 *
 * @param event - one durable session event.
 * @returns role and text when the event should be searched.
 */
function eventSearchText(event: SessionEvent): { role: TranscriptMatch['role']; text: string } | undefined {
  switch (event.type) {
    case 'user/message': {
      // Non-user sources are plugin/goal context, not human prompts.
      if (event.data.source.kind !== 'user') return undefined
      return { role: 'you', text: transcriptUserText(event.data.content) }
    }
    case 'assistant/message': {
      const textParts: string[] = []
      for (const block of event.data.message.content) {
        if (block.type === 'text') textParts.push(block.text)
      }
      const text = textParts.join('\n\n')
      return text === '' ? undefined : { role: 'assistant', text }
    }
    case 'tool/call':
      return { role: 'tool', text: `${event.data.name} ${event.data.arguments}` }
    case 'tool/result':
      return { role: 'result', text: contentText(event.data.message.content) }
    default:
      return undefined
  }
}

/**
 * Collapse text to one line and keep the first match plus surrounding context.
 * @param text - searchable event text.
 * @param query - lowercased query.
 * @returns the snippet, with `…` where text was cut.
 */
function buildSnippet(text: string, query: string): string {
  const flat = text.replace(/\s+/gu, ' ').trim()
  const at = flat.toLowerCase().indexOf(query)
  if (at === -1) return displayInlineText(flat.slice(0, SNIPPET_RADIUS * 2))
  const start = Math.max(0, at - SNIPPET_RADIUS)
  const end = Math.min(flat.length, at + query.length + SNIPPET_RADIUS)
  return displayInlineText(`${start === 0 ? '' : '…'}${flat.slice(start, end)}${end === flat.length ? '' : '…'}`)
}

/**
 * Find every conversation event containing a query.
 *
 * Matching is a case-insensitive substring test over human prompts, assistant
 * replies, tool calls and tool results. Each event contributes at most one row,
 * carrying a one-line snippet around its first match.
 *
 * @param events - durable session events in log order.
 * @param query - user-typed search text; empty returns no matches.
 * @param limit - maximum rows returned (default {@link MAX_SEARCH_MATCHES}).
 * @param role - optional speaker bucket to search.
 * @returns capped rows plus the total number of matching events.
 */
export function searchTranscript(
  events: readonly SessionEvent[],
  query: string,
  limit = MAX_SEARCH_MATCHES,
  role?: TranscriptMatch['role'],
): TranscriptSearch {
  const needle = query.trim().replace(/\s+/gu, ' ').toLowerCase()
  if (needle === '') return { matches: [], total: 0 }
  const matches: TranscriptMatch[] = []
  let turn: number | undefined
  let total = 0
  for (const [index, event] of events.entries()) {
    if (event.type === 'turn/start') turn = event.data.turn
    const searchable = eventSearchText(event)
    if (searchable === undefined) continue
    if (role !== undefined && searchable.role !== role) continue
    const text = searchable.text.slice(0, MAX_EVENT_TEXT)
    const flat = text.replace(/\s+/gu, ' ').toLowerCase()
    let occurrences = 0
    for (let from = 0; from < flat.length;) {
      const at = flat.indexOf(needle, from)
      if (at < 0) break
      occurrences += 1
      from = at + needle.length
    }
    if (occurrences === 0) continue
    total += 1
    if (matches.length >= Math.max(1, limit)) continue
    matches.push({
      index,
      turn,
      role: searchable.role,
      snippet: buildSnippet(text, needle),
      occurrences,
    })
  }
  return { matches, total }
}
