/**
 * Session-family operations behind `/fork`, `/rewind` and `/tree`: slice a
 * turn-closed boundary out of the live log, map user turns to rewind
 * boundaries, and lay a lineage out for the tree panel. The host builds the
 * fork seed; this module only validates the prefix the user chose so a fork
 * still refuses to end inside an open turn.
 * @module dsh-pi/terminal/chat/session-family
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionRecord } from '@deepseek-ai/dsh-session-query'
import type { PanelRow } from '../../components/panels.ts'

/** One user turn as the rewind picker lists it. */
export interface TurnChoice {
  readonly turn: number
  readonly at: number
  readonly snippet: string
}

/** First text block of a user message, or undefined for non-text content. */
function firstText(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const content = (data as { content?: unknown }).content
  if (!Array.isArray(content)) return undefined
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const candidate = block as { type?: unknown; text?: unknown }
    if (candidate.type === 'text' && typeof candidate.text === 'string') return candidate.text
  }
  return undefined
}

/** Whether a logged message is a person's prompt rather than injected context. */
function isHumanPrompt(event: SessionEvent): boolean {
  if (event.type !== 'user/message') return false
  const data = event.data as { source?: { kind?: string } }
  if (data.source?.kind !== 'user') return false
  const text = firstText(data)
  return text !== undefined && !text.startsWith('<')
}

/**
 * Collapse one prompt to a single bounded display line.
 * @param text - full prompt text.
 * @returns the snippet.
 */
export function snippet(text: string, limit = 60): string {
  const collapsed = text.replace(/[\x00-\x1f\x7f-\x9f]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  return collapsed.length <= limit ? collapsed : `${collapsed.slice(0, limit - 1)}…`
}

/**
 * List the conversation's user turns, oldest first.
 * @param events - session log, ascending by seq.
 * @returns one choice per turn that has a human prompt.
 */
export function turnChoices(events: readonly SessionEvent[]): TurnChoice[] {
  const choices: TurnChoice[] = []
  let pending: { turn: number; at: number } | undefined
  for (const event of events) {
    if (event.type === 'turn/start') {
      const turn = (event.data as { turn?: number }).turn
      if (typeof turn === 'number') pending = { turn, at: event.time }
      continue
    }
    if (event.type === 'turn/end') {
      pending = undefined
      continue
    }
    if (pending === undefined || !isHumanPrompt(event)) continue
    const text = firstText(event.data)
    if (text === undefined) continue
    choices.push({ turn: pending.turn, at: pending.at, snippet: snippet(text) })
    pending = undefined
  }
  return choices
}

/** Verify the log is contiguous from seq 0, as the fork contract requires. */
function assertContiguous(events: readonly SessionEvent[]): void {
  for (const [index, event] of events.entries()) {
    if (event.seq !== index) throw new Error(`session log is not contiguous at seq ${event.seq} (expected ${index})`)
  }
}

/** Reject a seed that ends inside an open turn. */
function assertTurnClosed(sliced: readonly SessionEvent[], label: string): void {
  const lastTurn = sliced.findLast(event => event.type === 'turn/start' || event.type === 'turn/end')
  if (lastTurn?.type === 'turn/start') {
    throw new Error(`cannot fork at ${label}: it ends inside open turn ${String((lastTurn.data as { turn?: number }).turn)}`)
  }
}

/**
 * Resolve the inclusive fork cut for `/fork` or `/rewind`: the whole log, or
 * a contiguous prefix through `boundary`.
 * @param events - session log, ascending by seq.
 * @param boundary - inclusive last seq to copy; omitted copies the whole log.
 * @returns a non-negative inclusive boundary that ends outside an open turn.
 */
export function forkBoundary(events: readonly SessionEvent[], boundary?: number): number {
  assertContiguous(events)
  if (events.length === 0) throw new Error('nothing to fork: this session has no events yet')
  if (!events.some(event => event.type === 'turn/start')) {
    throw new Error('nothing to fork: this session has no completed turn')
  }
  const end = boundary ?? events.length - 1
  if (!Number.isSafeInteger(end) || end < 0) throw new Error(`fork boundary must be a non-negative integer, got ${String(boundary)}`)
  if (end >= events.length) throw new Error(`fork boundary ${end} is past the last event (${events.length - 1})`)
  const sliced = events.slice(0, end + 1)
  assertTurnClosed(sliced, String(end))
  return end
}

/**
 * Resolve the inclusive slice end for `/rewind <turn>`: the event just before
 * that turn's first `turn/start`.
 * @param events - current session log.
 * @param turn - 1-based turn number as listed by {@link turnChoices}.
 * @returns the inclusive boundary seq.
 */
export function rewindBoundary(events: readonly SessionEvent[], turn: number): number {
  if (!Number.isSafeInteger(turn) || turn < 1) throw new Error(`turn must be a positive integer, got ${String(turn)}`)
  const start = events.find(event => event.type === 'turn/start' && (event.data as { turn?: number }).turn === turn)
  if (start === undefined) throw new Error(`no turn ${turn} in this session`)
  if (start.seq === 0) throw new Error('cannot rewind before the first turn')
  return start.seq - 1
}

/** Relation of one family row to the current session. */
export type FamilyRelation = 'current' | 'parent' | 'child' | 'sibling'

/** One laid-out row of `/tree`. */
export interface FamilyEntry {
  readonly id: string
  readonly relation: FamilyRelation
  readonly parent?: string
  readonly createdAt: number
}

/**
 * Lay out the current session's lineage: ancestors, the session itself, and
 * every descendant. Siblings are not included (the tree is this lineage).
 * @param records - listed sessions.
 * @param currentId - the session the terminal drives.
 * @returns rows sorted by creation time.
 */
export function familyEntries(records: readonly SessionRecord[], currentId: string): FamilyEntry[] {
  const byId = new Map(records.map(record => [String(record.header.id), record]))
  const parentOf = (id: string): string | undefined => {
    const parent = byId.get(id)?.header.parentSession
    return parent === undefined ? undefined : String(parent)
  }
  const ancestors = new Set<string>()
  for (let cursor = parentOf(currentId), guard = 0; cursor !== undefined && guard < 64; cursor = parentOf(cursor), guard += 1) {
    if (ancestors.has(cursor)) break
    ancestors.add(cursor)
  }
  const descendants = new Set<string>()
  for (const record of records) {
    const id = String(record.header.id)
    if (id === currentId) continue
    const seen = new Set<string>([id])
    let cursor = parentOf(id)
    while (cursor !== undefined && !seen.has(cursor)) {
      seen.add(cursor)
      if (cursor === currentId) {
        descendants.add(id)
        break
      }
      cursor = parentOf(cursor)
    }
  }
  const entries: FamilyEntry[] = []
  for (const record of records) {
    const id = String(record.header.id)
    const relation: FamilyRelation | undefined = id === currentId
      ? 'current'
      : ancestors.has(id)
        ? 'parent'
        : descendants.has(id)
          ? 'child'
          : undefined
    if (relation === undefined) continue
    entries.push({
      id,
      relation,
      ...record.header.parentSession === undefined ? {} : { parent: String(record.header.parentSession) },
      createdAt: record.header.createdAt,
    })
  }
  return entries.sort((left, right) => left.createdAt - right.createdAt)
}

/**
 * Render family entries with resolved titles.
 * @param entries - laid-out lineage.
 * @param titles - id → title.
 * @param clock - created-at formatter.
 * @returns panel rows.
 */
export function familyRows(
  entries: readonly FamilyEntry[],
  titles: ReadonlyMap<string, string>,
  clock: (at: number) => string,
): PanelRow[] {
  const marker: Record<FamilyRelation, string> = { current: '●', parent: '↑', child: '↳', sibling: '·' }
  return entries.map(entry => ({
    text: `${marker[entry.relation]} ${titles.get(entry.id) ?? 'Untitled session'}  · ${clock(entry.createdAt)} · ${entry.id.slice(0, 22)}`,
    tone: entry.relation === 'current' ? 'accent' : 'dim',
    selectable: false,
  }))
}
