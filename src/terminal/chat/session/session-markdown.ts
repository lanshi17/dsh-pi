/**
 * Markdown transcript export for `/save`: the durable human/assistant/tool log
 * rendered as one readable document, independent of the on-screen scroll or
 * turn view.
 * @module dsh-pi/terminal/chat/session-markdown
 */

import { isReplacementSurfaceEvent, type SessionEvent } from '@deepseek-ai/dsh-session'
import { assistantText, contentText, withoutAttachmentContext } from '../../components/transcript/content.ts'
import { displayText } from '../../core/text.ts'
import { toolCallLabel } from '../../components/transcript/tool-label.ts'
import { COMPACTION_MARKER, transcriptToolCallIdsFrom } from '../../core/helpers.ts'

/** Header metadata supplied by the terminal at save time. */
export interface SessionMarkdownMeta {
  readonly sessionId: string
  readonly title: string
  readonly cwd: string
  readonly createdAt: number
  readonly exportedAt: number
}

/** CommonMark fence longer than any backtick run inside the content. */
function fence(text: string, language = ''): string {
  const runs = text.match(/`+/gu) ?? []
  const ticks = '`'.repeat(Math.max(3, ...runs.map(run => run.length + 1)))
  return `${ticks}${language}\n${text}\n${ticks}`
}

/** ISO timestamp, or `unknown` for a missing value. */
function timestamp(value: number): string {
  return Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : 'unknown'
}

/**
 * Render a complete session log as Markdown.
 *
 * Only conversation prose, tool calls and tool results are emitted; titles are
 * metadata, injected context is omitted, and the document is independent of
 * `/clear` or a single-turn view.
 *
 * @param events - durable session events in append order.
 * @param meta - session header values captured by the caller.
 * @returns the Markdown document, ending with a newline.
 */
export function renderSessionMarkdown(
  events: readonly SessionEvent[],
  meta: SessionMarkdownMeta,
): string {
  const title = meta.title.trim() === '' ? `Session ${meta.sessionId}` : meta.title
  const lines: string[] = [
    `# ${displayText(title)}`,
    '',
    `- Session: ${displayText(meta.sessionId)}`,
    `- Workspace: ${displayText(meta.cwd)}`,
    `- Created: ${timestamp(meta.createdAt)}`,
    `- Exported: ${timestamp(meta.exportedAt)}`,
    `- Events: ${String(events.length)}`,
    '',
  ]
  const transcriptCalls = transcriptToolCallIdsFrom(events)
  for (const event of events) {
    if (isReplacementSurfaceEvent(event)) {
      if (event.type === 'user/message') lines.push(`*${COMPACTION_MARKER}*`, '')
      continue
    }
    switch (event.type) {
      case 'turn/start':
        lines.push(`## Turn ${String(event.data.turn)}`, '')
        break
      case 'user/message': {
        if (event.data.source.kind !== 'user') break
        const text = contentText(withoutAttachmentContext(event.data.content)).trim()
        if (text === '') break
        lines.push('### You', '', displayText(text), '')
        break
      }
      case 'assistant/message': {
        const text = assistantText(event.data.message.content).trim()
        if (text === '') break
        lines.push('### Assistant', '', displayText(text), '')
        break
      }
      case 'tool/call':
        if (!transcriptCalls.has(event.data.callId)) break
        lines.push(
          `### Tool call · ${displayText(toolCallLabel(event.data.name))}`,
          '',
          fence(displayText(event.data.arguments), 'json'),
          '',
        )
        break
      case 'tool/result': {
        if (event.data.error !== undefined) {
          const parts = [event.data.error.name, event.data.error.code]
          if (event.data.error.reason !== undefined) parts.push(event.data.error.reason)
          lines.push('### Tool result · error', '', displayText(parts.join(': ')), '')
        }
        const text = contentText(event.data.message.content).trim()
        if (text === '') break
        lines.push('### Tool result', '', fence(displayText(text)), '')
        break
      }
      default:
        break
    }
  }
  return `${lines.join('\n').trimEnd()}\n`
}
