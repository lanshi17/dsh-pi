/**
 * Pending inbox messages: what the queue band shows, what Alt+Up / the
 * `/queue` panel pulls back into the editor, and how the original attachment
 * blocks survive an edit.
 *
 * @module dsh-pi/terminal/chat/queue
 */

import type { InboxTarget } from '@deepseek-ai/dsh-agent'
import type { ContentBlock, MessageId } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import { isAttachmentContextText, transcriptUserText } from '../../components/transcript/content.ts'

/** The two durable pending lists owned by the agent inbox. */
export interface InboxQueues {
  readonly nextStep: readonly UserMessage[]
  readonly nextTurn: readonly UserMessage[]
}

/** One user-authored pending message presented for display or editing. */
export interface QueuedUserMessage {
  readonly id: MessageId
  readonly target: InboxTarget
  readonly message: UserMessage
  /** User-visible text ready for the editor; hidden attachment context is excluded. */
  readonly text: string
}

/** Text the editor receives for a queued message. */
export function editableQueueText(content: readonly ContentBlock[]): string {
  return transcriptUserText(content).trim()
}

/**
 * Compose recalled queued prompt texts ahead of the existing draft, preserving
 * queue order. Empty drafts or texts do not add separator lines.
 * @param texts - queued prompt texts in delivery order.
 * @param draft - current editor draft.
 */
export function recalledQueueDraft(texts: readonly string[], draft: string): string {
  const queued = texts.filter(text => text.trim() !== '').join('\n\n')
  if (queued === '') return draft
  if (draft.trim() === '') return queued
  return `${queued}\n\n${draft}`
}

/**
 * Collapse one message into a single preview line. Line breaks become a visible
 * return marker so a multi-line queued prompt still fits one row.
 * @param text - message text.
 * @param limit - optional character budget before an ellipsis.
 */
export function queuedPreviewText(text: string, limit?: number): string {
  const collapsed = text
    .replaceAll('\t', ' ')
    .replace(/\s*\r?\n\s*/gu, ' ↵ ')
    .replace(/ {2,}/gu, ' ')
    .trim()
  if (limit === undefined || collapsed.length <= limit) return collapsed
  return `${collapsed.slice(0, Math.max(0, limit - 1))}…`
}

function entry(target: InboxTarget, message: UserMessage): QueuedUserMessage {
  return { id: message.id, target, message, text: editableQueueText(message.content) }
}

function isEditable(message: UserMessage): boolean {
  return message.source.kind === 'user'
}

/**
 * Every user-authored pending message, steering first then queued follow-ups.
 * Injected context and agent-authored items stay out of the editable queue.
 * @param inbox - live inbox queues.
 */
export function queuedUserMessages(inbox: InboxQueues): QueuedUserMessage[] {
  const entries: QueuedUserMessage[] = []
  for (const message of inbox.nextStep) {
    if (isEditable(message)) entries.push(entry('next-step', message))
  }
  for (const message of inbox.nextTurn) {
    if (isEditable(message)) entries.push(entry('next-turn', message))
  }
  return entries
}

/** Last user-authored pending message, steering before follow-ups. */
export function lastQueuedUserMessage(inbox: InboxQueues): QueuedUserMessage | undefined {
  for (const [target, list] of [['next-step', inbox.nextStep], ['next-turn', inbox.nextTurn]] as const) {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const message = list[index]
      if (message !== undefined && isEditable(message)) return entry(target, message)
    }
  }
  return undefined
}

/** Content blocks that carry attachments or injected attachment context, not editable prompt text. */
export function recalledExtraBlocks(content: readonly ContentBlock[]): ContentBlock[] {
  return content.filter(block => block.type !== 'text' || isAttachmentContextText(block.text))
}

const ATTACHMENT_SECTION = /<attachment id="(\d+)" type="(paste|image|file|code)"[^>]*>[\s\S]*?<\/attachment>/gu
const ATTACHMENT_ID = /<attachment id="(\d+)" type="(paste|image|file|code)"/gu
const MARKER_ID = /\[(?:paste|image|file|code) #(\d+)/gu

/** Attachment ids referenced by markers in prompt content. */
export function queuedAttachmentIds(content: readonly ContentBlock[]): number[] {
  const ids: number[] = []
  for (const block of content) {
    if (block.type !== 'text') continue
    for (const match of block.text.matchAll(MARKER_ID)) ids.push(Number(match[1]))
  }
  return ids
}

/**
 * Attachment ids and kinds preserved by recalled extra blocks. Passing this map
 * to {@link expandPasteSubmission} keeps old markers from being downgraded to
 * "attachment missing" while the editor has no payload for them.
 */
export function recalledMarkerKinds(extras: readonly ContentBlock[]): ReadonlyMap<number, string> {
  const kinds = new Map<number, string>()
  for (const block of extras) {
    if (block.type !== 'text' || !isAttachmentContextText(block.text)) continue
    for (const match of block.text.matchAll(ATTACHMENT_ID)) {
      const id = Number(match[1])
      const kind = match[2]
      if (kind !== undefined && !kinds.has(id)) kinds.set(id, kind)
    }
  }
  return kinds
}

/**
 * Merge preserved attachment blocks back beside edited prompt blocks, keeping
 * only the attachments whose marker is still written in the edited text.
 * @param blocks - blocks built from the edited editor draft.
 * @param extras - attachment blocks saved from the recalled queued message.
 */
export function mergeRecalledBlocks(
  blocks: readonly ContentBlock[],
  extras: readonly ContentBlock[],
): ContentBlock[] {
  if (extras.length === 0) return [...blocks]
  const referenced = new Set<number>()
  for (const block of blocks) {
    if (block.type !== 'text') continue
    for (const match of block.text.matchAll(MARKER_ID)) referenced.add(Number(match[1]))
  }
  if (referenced.size === 0) return [...blocks]
  const orderedIds: Record<'image' | 'file', number[]> = { image: [], file: [] }
  for (const block of extras) {
    if (block.type !== 'text' || !isAttachmentContextText(block.text)) continue
    for (const match of block.text.matchAll(ATTACHMENT_ID)) {
      const id = Number(match[1])
      const kind = match[2]
      if (kind === 'image') orderedIds.image.push(id)
      else if (kind === 'file') orderedIds.file.push(id)
    }
  }
  const kept: ContentBlock[] = []
  let images = 0
  let files = 0
  for (const block of extras) {
    if (block.type === 'text') {
      if (!isAttachmentContextText(block.text)) continue
      let any = false
      const text = block.text.replace(ATTACHMENT_SECTION, (section, idText: string) => {
        if (!referenced.has(Number(idText))) return ''
        any = true
        return section
      })
      const trimmed = text.replace(/\n{3,}/gu, '\n\n').trim()
      if (any && trimmed !== '') kept.push({ type: 'text', text: trimmed })
      continue
    }
    if (block.type === 'image') {
      const id = orderedIds.image[images++]
      if (id === undefined || referenced.has(id)) kept.push(block)
      continue
    }
    if (block.type === 'file') {
      const id = orderedIds.file[files++]
      if (id === undefined || referenced.has(id)) kept.push(block)
      continue
    }
    kept.push(block)
  }
  return [...blocks, ...kept]
}
