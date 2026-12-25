/**
 * Compact tail preview for the `/resume` picker: the last human and assistant
 * messages, flattened to one line each, without reading or ranking the whole
 * session again.
 * @module dsh-pi/terminal/chat/session-preview
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { contentText, transcriptUserText } from '../../components/transcript/content.ts'

/** Preview rows the picker has room to show. */
export const MAX_PREVIEW_LINES = 5
/** Longest one-line message excerpt. */
export const MAX_PREVIEW_CHARS = 160

/** Compact local `MM-DD HH:MM` timestamp for a preview row. */
function previewTime(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return ''
  const date = new Date(value)
  const pad = (part: number): string => String(part).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * The last few conversation messages, oldest first.
 *
 * Tool traffic, injected context, developer messages and empty bodies are
 * skipped so the preview reads like a conversation, not a log dump.
 *
 * @param events - durable session events in append order.
 * @param maxLines - maximum excerpts to return.
 * @param timestamps - prefix each excerpt with its local `MM-DD HH:MM` time.
 * @returns plain one-line excerpts prefixed with `You:` or `Assistant:`.
 */
export function summarizeSessionPreview(
  events: readonly SessionEvent[],
  maxLines = MAX_PREVIEW_LINES,
  timestamps = false,
): string[] {
  const lines: string[] = []
  for (let index = events.length - 1; index >= 0 && lines.length < Math.max(1, maxLines); index -= 1) {
    const event = events[index]
    if (event === undefined) continue
    let label: string
    let text: string
    if (event.type === 'user/message') {
      if (event.data.source.kind !== 'user') continue
      label = 'You'
      text = transcriptUserText(event.data.content)
    } else if (event.type === 'assistant/message') {
      label = 'Assistant'
      text = contentText(event.data.message.content)
    } else {
      continue
    }
    const flat = text.replace(/\s+/gu, ' ').trim()
    if (flat === '') continue
    const excerpt = flat.length > MAX_PREVIEW_CHARS
      ? `${flat.slice(0, MAX_PREVIEW_CHARS)}…`
      : flat
    const stamp = timestamps ? previewTime(event.time) : ''
    lines.push(stamp === '' ? `${label}: ${excerpt}` : `${stamp}  ${label}: ${excerpt}`)
  }
  return lines.reverse()
}
