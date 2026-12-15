/**
 * Session listing for the bridge: the metadata the frontend's `/resume` rows
 * show, read from the profile's session store.
 *
 * Only metadata travels — id, title, workspace and last activity. Reading the
 * log stays on the host, which owns the store; the frontend never learns more
 * than it needs to render one row.
 * @module dsh-pi/omp-bridge/sessions
 */

import { stat } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-projection-cache'
import type { SessionQueryEngine, SessionRecord } from '@deepseek-ai/dsh-session-query'
import { summarizeSessionPreview } from '../terminal/chat/session-preview.js'
import type { BridgeSession } from './protocol.js'

/** Bound on one session listing: enough to find a conversation, cheap enough to scan on demand. */
const SESSION_LIST_LIMIT = 100
/** Metadata reads in flight; a large store must not open every descriptor at once. */
const SESSION_METADATA_CONCURRENCY = 8
/** Titles are labels, so a slow log read must not hold the listing hostage. */
const SESSION_TITLE_TIMEOUT_MS = 10_000
/** Preview rows the picker has room to show, matching the in-tree picker. */
const PREVIEW_LINES = 5

/** Run `work` over `values` with at most `concurrency` promises in flight, preserving order. */
async function mapPool<Value, Result>(
  values: readonly Value[],
  concurrency: number,
  work: (value: Value, index: number) => Promise<Result>,
): Promise<Result[]> {
  const results = new Array<Result>(values.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor
      if (index >= values.length) return
      cursor += 1
      results[index] = await work(values[index] as Value, index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, () => worker()))
  return results
}

/**
 * Metadata-only activity time: a live session's newest in-memory event, else
 * the persisted artifact's mtime. Never reads a log, so the listing's cost
 * stays independent of log size.
 */
async function sessionActivity(ctx: Context, record: SessionRecord): Promise<number | undefined> {
  const live = ctx.sessions.get(record.header.id)
  if (live !== undefined) return live.snapshotEvents().at(-1)?.time
  const persistence = ctx.get('sessionPersistence')
  if (persistence === undefined) return undefined
  try {
    const path = (await persistence.stat(record.header.id))?.location?.path
    if (path === undefined) return undefined
    return (await stat(path)).mtimeMs
  } catch {
    // A just-deleted or never-materialized artifact falls back to the header's created-at.
    return undefined
  }
}

/**
 * Fold one title per record: the projection cache answers without I/O when it
 * holds the row, and the remaining logs are read in one bounded batch. A title
 * is a label, so a slow or corrupt read leaves the row untitled instead of
 * failing the listing it belongs to.
 */
async function readSessionTitles(
  ctx: Context,
  query: SessionQueryEngine,
  records: readonly SessionRecord[],
): Promise<(string | undefined)[]> {
  const cache = ctx.get('sessionProjectionCache')
  const projections = ctx.get('sessionProjections')
  const titles = new Array<string | undefined>(records.length)
  const missing: { index: number; id: SessionId }[] = []
  for (const [index, record] of records.entries()) {
    if (cache === undefined) {
      missing.push({ index, id: record.header.id })
      continue
    }
    try {
      const live = ctx.sessions.get(record.header.id)
      const snapshot = live !== undefined
        ? projections?.getProjections(live, ['title'])
        : projections?.getProjectionsFromCache(record.header, ['title'])
          ?? projections?.getProjectionsFromCache(record.header, ['title'], { acceptLowerFormatVersion: true })
      const title = snapshot !== undefined && 'title' in snapshot.values ? snapshot.values.title : undefined
      if (typeof title === 'string' && title !== '') titles[index] = title
      else missing.push({ index, id: record.header.id })
    } catch {
      missing.push({ index, id: record.header.id })
    }
  }
  if (missing.length === 0) return titles
  try {
    const observed = await query.readTitleSnapshots(
      missing.map(item => item.id),
      AbortSignal.timeout(SESSION_TITLE_TIMEOUT_MS),
    )
    for (const [position, item] of missing.entries()) {
      const result = observed[position]
      if (result?.status !== 'fulfilled') continue
      const title = result.value.title?.title
      if (typeof title === 'string' && title !== '') titles[item.index] = title
    }
  } catch {
    // Degraded but usable: untitled rows still resume by id.
  }
  return titles
}

/** One bounded, newest-first listing of the sessions the user can reopen. */
export async function readSessionList(ctx: Context): Promise<{ sessions: BridgeSession[]; complete: boolean }> {
  const query = ctx.get('sessionQuery')
  if (query === undefined) throw new Error('The DSH profile does not provide the session query service.')
  // A subagent child is delegated work inside a conversation, not a conversation to reopen.
  const records = (await query.listSessions()).filter(record => record.header.origin !== 'subagent')
  const activity = await mapPool(records, SESSION_METADATA_CONCURRENCY, record => sessionActivity(ctx, record))
  const ordered = records
    .map((record, index) => ({ record, updatedAt: activity[index] ?? record.header.createdAt }))
    .sort((left, right) => right.updatedAt - left.updatedAt
      || String(left.record.header.id).localeCompare(String(right.record.header.id)))
  const visible = ordered.slice(0, SESSION_LIST_LIMIT)
  const titles = await readSessionTitles(ctx, query, visible.map(entry => entry.record))
  return {
    complete: ordered.length <= SESSION_LIST_LIMIT,
    sessions: visible.map((entry, index) => ({
      id: String(entry.record.header.id),
      updatedAt: entry.updatedAt,
      ...entry.record.header.cwd === undefined ? {} : { cwd: entry.record.header.cwd },
      ...titles[index] === undefined ? {} : { title: titles[index] },
    })),
  }
}

/**
 * The newest conversation lines of one persisted session, for the picker's
 * preview pane: one bounded read, flattened to one line per message. The
 * session is never made live by looking at it.
 *
 * @param ctx - context that owns the session query service.
 * @param sessionId - session to preview.
 * @returns excerpts oldest first, prefixed with their local time.
 */
export async function readSessionPreview(ctx: Context, sessionId: string): Promise<string[]> {
  const query = ctx.get('sessionQuery')
  if (query === undefined) throw new Error('The DSH profile does not provide the session query service.')
  const snapshot = await query.readSession(SessionId(sessionId))
  return summarizeSessionPreview(snapshot.events, PREVIEW_LINES, true)
}
