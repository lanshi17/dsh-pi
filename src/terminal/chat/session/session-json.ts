/**
 * Single-document JSON transcript export for `/save --json-doc`: header
 * metadata plus the durable event array in one pretty-printed object.
 * @module dsh-pi/terminal/chat/session-json
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionMarkdownMeta } from './session-markdown.ts'

/** Exported document shape. */
export interface SessionJsonDocument extends SessionMarkdownMeta {
  readonly events: readonly SessionEvent[]
}

/**
 * Render a session as one pretty-printed JSON document.
 * @param events - durable session events in append order.
 * @param meta - session header values captured by the caller.
 * @returns the JSON document, ending with a newline.
 */
export function renderSessionJson(
  events: readonly SessionEvent[],
  meta: SessionMarkdownMeta,
): string {
  const document: SessionJsonDocument = { ...meta, events }
  return `${JSON.stringify(document, null, 2)}\n`
}
