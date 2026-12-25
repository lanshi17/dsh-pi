/**
 * Content-block primitives shared across the terminal front door: flattening
 * session content to display text and parsing tool-call arguments.
 * @module dsh-pi/terminal/components/content
 */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'

/**
 * Flatten content blocks into a single display string, naming unknown
 * (plugin-extended) block types.
 * @param content - Content blocks to flatten.
 * @returns The concatenated display text.
 */
export function contentText(content: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of content) {
    switch (block.type) {
      case 'reasoning':
        break
      case 'text':
        parts.push(block.text)
        break
      case 'tool-call':
        parts.push(`${block.name}(${block.arguments})`)
        break
      default: {
        const rawType = (block as { type?: unknown }).type
        parts.push(`[${typeof rawType === 'string' ? rawType : 'content'}]`)
        break
      }
    }
  }
  return parts.join('')
}

const ATTACHMENT_CONTEXT = /^<attachment id="\d+" type="(?:paste|image|code|file)"(?:\s|>)/u

/**
 * Whether one text block is the hidden attachment payload companion of a user prompt.
 * @param text - text block content.
 * @returns true when the block starts as an attachment context record.
 */
export function isAttachmentContextText(text: string): boolean {
  return ATTACHMENT_CONTEXT.test(text.trimStart())
}

/** Drop the separate attachment context block, including records written by older versions. */
export function withoutAttachmentContext(content: readonly ContentBlock[]): ContentBlock[] {
  return content.filter(block => block.type !== 'text' || !isAttachmentContextText(block.text))
}

/** Keep the original prompt and hide its separate attachment block, including older logs. */
export function transcriptUserText(content: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of content) {
    if (block.type !== 'text') continue
    if (isAttachmentContextText(block.text)) continue
    parts.push(block.text)
  }
  return parts.join('\n\n')
    .replace(/\[(paste|image) #(\d+) — attachment \d+\]/gu, '[$1 #$2]')
    .replace(/\[(paste|image|file|code) #(\d+) — attachment missing\]/gu, '[$1 #$2 — missing]')
}

/** Flatten an assistant message without duplicating tool-call blocks rendered separately. */
export function assistantText(content: readonly ContentBlock[]): string {
  return contentText(content.filter(block => block.type !== 'tool-call'))
}

/** A tool call's arguments parsed from their JSON source, with a validity flag. */
export interface ParsedArguments {
  value: unknown
  valid: boolean
}

/**
 * Parse tool-call arguments from their JSON source.
 * @param raw - Raw JSON arguments text.
 * @returns The parsed value, or the raw text with `valid: false` on parse failure.
 */
export function parseArguments(raw: string): ParsedArguments {
  try {
    return { value: JSON.parse(raw), valid: true }
  } catch {
    return { value: raw, valid: false }
  }
}
