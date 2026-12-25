/**
 * Session pins: the ids `/resume` keeps at the top of its list.
 *
 * Pins are a user-level preference beside `~/.dsh-pi/settings.json`, not
 * session data: they survive across workspaces and do not touch the durable
 * log. The store is one small JSON object, rewritten atomically, and every
 * read tolerates absence, corruption and unknown keys so a bad file can only
 * cost the pins, never the picker.
 *
 * @module dsh-pi/terminal/chat/pins
 */

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homeDirectory } from '../../../shared/text/utils.js'

/** Most pinned sessions the store keeps; older pins fall off the end. */
export const MAX_PINNED_SESSIONS = 200

/** Longest session id accepted, matching the durable id vocabulary. */
export const MAX_PINNED_ID_CHARS = 200

/**
 * Default pin store, beside the user's settings and history.
 * @param home - home directory override (tests).
 * @returns the absolute pin file path.
 */
export function pinsFilePath(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'pins.json')
}

/**
 * Whether one string can be stored as a session id.
 * @param value - candidate id.
 * @returns true for a non-empty, bounded id without whitespace or controls.
 */
export function isPinnableId(value: string): boolean {
  return value.length > 0
    && value.length <= MAX_PINNED_ID_CHARS
    && !/[\s\u0000-\u001f\u007f-\u009f]/u.test(value)
}

/**
 * Normalize whatever the store held into a clean pin list.
 * @param value - parsed JSON value.
 * @returns trimmed, deduplicated ids in stored order, capped.
 */
export function normalizePinnedIds(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'object' && value !== null && Array.isArray((value as { pinned?: unknown }).pinned)
      ? (value as { pinned: unknown[] }).pinned
      : []
  const seen = new Set<string>()
  const ids: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const id = entry.trim()
    if (!isPinnableId(id) || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
    if (ids.length >= MAX_PINNED_SESSIONS) break
  }
  return ids
}

/**
 * Read the pin store, tolerating absence and corruption.
 * @param file - pin file path.
 * @returns the stored ids, newest first.
 */
export function readPins(file: string): readonly string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return []
  }
  return normalizePinnedIds(parsed)
}

/**
 * Rewrite the pin store atomically.
 * @param file - pin file path.
 * @param ids - ids to persist, newest first.
 */
export function writePins(file: string, ids: readonly string[]): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${String(process.pid)}.tmp`
  writeFileSync(temporary, `${JSON.stringify({ version: 1, pinned: [...ids] }, null, 2)}\n`, 'utf8')
  try {
    renameSync(temporary, file)
  } catch (error: unknown) {
    try {
      unlinkSync(temporary)
    } catch {
      // The temporary file is already gone; the original rename failure is the one to report.
    }
    throw error
  }
}

/**
 * Pin one session at the front of the list.
 * @param file - pin file path.
 * @param id - session id to pin.
 * @returns whether the store changed.
 */
export function pinSession(file: string, id: string): boolean {
  if (!isPinnableId(id)) throw new Error(`Invalid session id: "${id}"`)
  const current = readPins(file)
  if (current.includes(id)) return false
  writePins(file, [id, ...current].slice(0, MAX_PINNED_SESSIONS))
  return true
}

/**
 * Remove one session from the pin list.
 * @param file - pin file path.
 * @param id - session id to unpin.
 * @returns whether the store changed.
 */
export function unpinSession(file: string, id: string): boolean {
  const current = readPins(file)
  const next = current.filter(entry => entry !== id)
  if (next.length === current.length) return false
  writePins(file, next)
  return true
}

/**
 * Stable partition: items the predicate accepts first, original order kept in
 * both groups. Used after the activity sort, so pinned rows stay newest-first
 * among themselves.
 * @param items - ordered items.
 * @param pinned - whether one item is pinned.
 * @returns a new array with pinned items first.
 */
export function orderPinnedFirst<T>(items: readonly T[], pinned: (item: T) => boolean): T[] {
  const first: T[] = []
  const rest: T[] = []
  for (const item of items) {
    if (pinned(item)) first.push(item)
    else rest.push(item)
  }
  return [...first, ...rest]
}
