/**
 * `/find` argument parsing: an optional `--role` scope before the free-text
 * query.
 * @module dsh-pi/terminal/chat/find-request
 */

import type { TranscriptMatch } from './search.ts'

/** Speaker buckets `/find` can restrict to. */
export const FIND_ROLES = ['you', 'assistant', 'tool', 'result'] as const
export type FindRole = TranscriptMatch['role']

/** Parsed `/find` request. */
export interface FindRequest {
  readonly role?: FindRole
  readonly query: string
}

/** Usage line shared by errors and docs. */
export const FIND_USAGE = 'Usage: /find [--role you|assistant|tool|result] [text]'

/**
 * Parse `/find` input.
 * @param raw - text after the command name.
 * @returns the role/query or an error message.
 */
export function parseFindRequest(raw: string): FindRequest | { readonly error: string } {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('--role')) return { query: trimmed }
  const match = /^--role(?:\s+(\S+))?\s*(.*)$/u.exec(trimmed)
  if (match === null) return { error: FIND_USAGE }
  const role = (match[1] ?? '').toLowerCase()
  if (!(FIND_ROLES as readonly string[]).includes(role)) return { error: FIND_USAGE }
  return { role: role as FindRole, query: (match[2] ?? '').trim() }
}
