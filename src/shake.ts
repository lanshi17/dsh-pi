/**
 * Replayable message-level shake projections for `/shake images` and
 * `/shake thinking`.
 *
 * The durable log keeps the original messages; a `plugin:dsh-pi/shake` record
 * makes the surface fold hide image or reasoning blocks from the model on
 * replay, the same mechanism `image/offload` uses for retained image
 * occurrences. A reader without this plugin retains and skips the ignorable
 * record and still reconstructs the session.
 * @module dsh-pi/shake
 */
import type { Context } from '@deepseek-ai/cordis'
import { freezeMessage, type ContentBlock, type Message } from '@deepseek-ai/dsh-llm'
import {
  deriveEventMessage,
  type Session,
  type SessionEvent,
  type SessionMessageProjection,
  type SessionSeq,
  type SessionStore,
} from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { getService } from './services.js'

/** Plugin record type carrying one durable shake decision. */
export const SHAKE_RECORD_TYPE = 'plugin:dsh-pi/shake'

/** Message-block kinds a shake projection removes. */
export type ShakeRecordMode = 'images' | 'thinking'

/** Persisted payload of one shake projection record. */
export interface ShakeRecord {
  readonly mode: ShakeRecordMode
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    'plugin:dsh-pi/shake': ShakeRecord
  }
}

function recordMode(event: SessionEvent): ShakeRecordMode {
  const data: unknown = event.data
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error(`${SHAKE_RECORD_TYPE}: data must be an object`)
  }
  const record = data as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length !== 1 || keys[0] !== 'mode' || (record['mode'] !== 'images' && record['mode'] !== 'thinking')) {
    throw new Error(`${SHAKE_RECORD_TYPE}: data.mode must be "images" or "thinking"`)
  }
  return record['mode']
}

/** Strip matching blocks from one content array, keeping a text placeholder for otherwise empty content. */
export function stripShakeBlocks(
  content: readonly ContentBlock[],
  mode: ShakeRecordMode,
): ContentBlock[] | undefined {
  const kept = mode === 'images'
    ? content.filter(block => block.type !== 'image')
    : content.filter(block => block.type !== 'reasoning')
  if (kept.length === content.length) return undefined
  if (kept.length > 0) return kept
  return [{ type: 'text', text: mode === 'images' ? '[image removed]' : '[thinking removed]' }]
}

/**
 * Surface projection hiding images or reasoning from all currently visible
 * messages whenever its durable record lands. Later messages are unaffected.
 */
export const shakeMessageProjection: SessionMessageProjection = {
  type: SHAKE_RECORD_TYPE as SessionMessageProjection['type'],
  project(event, context) {
    const mode = recordMode(event)
    const changed = new Map<SessionSeq, Message>()
    for (const seq of context.nodes) {
      const source = context.events[seq - context.baseSeq]
      if (source === undefined) continue
      const message = context.messages.get(seq) ?? deriveEventMessage(source, context.messages)
      if (message === null) continue
      const content = stripShakeBlocks(message.content, mode)
      if (content === undefined) continue
      changed.set(seq, freezeMessage({ ...message, content }))
    }
    return changed
  },
}

/**
 * Register the shake projection on the session store once per service.
 * @param ctx - context that may carry the session store.
 */
export function ensureShakeProjection(ctx: Context): void {
  const sessions = getService<SessionStore>(ctx, 'sessions')
  if (sessions === undefined || typeof sessions.registerMessageProjection !== 'function') return
  if (sessions.messageProjections.some(projection => projection.type === shakeMessageProjection.type)) return
  sessions.registerMessageProjection(shakeMessageProjection)
}

/**
 * Persist one durable shake projection decision.
 * @param session - live session whose surface should lose matching blocks.
 * @param mode - block kind to strip from all current surface messages.
 */
export function appendShakeRecord(session: Session, mode: ShakeRecordMode): void {
  appendPluginRecord(session, SHAKE_RECORD_TYPE, { mode })
}
