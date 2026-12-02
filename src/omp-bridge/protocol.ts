import type { PromptContentPart } from '@deepseek-ai/dsh-attachment'

export type Request =
  | { type: 'prompt'; id: string; content: PromptContentPart[] }
  | { type: 'command'; id: string; input: string }
  | { type: 'cancel'; id: string }
  | { type: 'answer'; id: string; questionId: string; value: string | null }
  | { type: 'close' }

export interface HistoryMessage {
  role: 'user' | 'assistant'
  text: string
}

/** Host-only credential lookup projected without a credential value. */
export interface ModelAuthSetup {
  reference: string
  configured: boolean
}

export type Response =
  | { type: 'ready'; sessionId: string; model?: string; providers?: string[]; auth?: ModelAuthSetup; history?: HistoryMessage[]; commands?: { name: string; description: string }[] }
  | { type: 'text' | 'thinking'; id: string; text: string }
  | { type: 'tool'; id: string; name: string; status: 'start' | 'done' | 'error' }
  | { type: 'question'; id: string; questionId: string; title: string; options: string[] }
  | { type: 'question-withdrawn'; id: string; questionId: string }
  | { type: 'done'; id: string; text?: string; reason: 'completed' | 'cancelled' }
  | { type: 'error'; id?: string; message: string }

function readPart(value: unknown): PromptContentPart {
  if (typeof value === 'object' && value !== null && 'type' in value) {
    if (value.type === 'text' && 'text' in value && typeof value.text === 'string') {
      return { type: 'text', text: value.text }
    }
    if (value.type === 'image' && 'data' in value && typeof value.data === 'string') {
      const mime = 'mimeType' in value ? value.mimeType : undefined
      if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp' || mime === 'image/gif') {
        return { type: 'image', mediaType: mime, data: value.data }
      }
      throw new Error('Unsupported image MIME type; DSH accepts PNG, JPEG, WebP, and GIF.')
    }
  }
  throw new Error('Prompt content must contain text or base64 image blocks.')
}

export function readRequest(line: string): Request | Extract<Response, { type: 'error' }> {
  let id: string | undefined
  try {
    const value: unknown = JSON.parse(line)
    if (typeof value !== 'object' || value === null || !('type' in value)) throw new Error('Expected a JSON request with a type.')
    if (value.type === 'close') return { type: 'close' }
    if (!('id' in value) || typeof value.id !== 'string' || value.id === '') throw new Error('Request requires a nonempty string id.')
    id = value.id
    switch (value.type) {
      case 'prompt':
        if (!('content' in value) || !Array.isArray(value.content) || value.content.length === 0) {
          throw new Error('Prompt requires at least one content block.')
        }
        return { type: 'prompt', id, content: value.content.map(readPart) }
      case 'cancel':
        return { type: 'cancel', id }
      case 'command':
        if (!('input' in value) || typeof value.input !== 'string' || !/^\/\S/u.test(value.input)) {
          throw new Error('Command requires slash-prefixed input.')
        }
        return { type: 'command', id, input: value.input }
      case 'answer':
        if (!('questionId' in value) || typeof value.questionId !== 'string' || !('value' in value)
          || (value.value !== null && typeof value.value !== 'string')) {
          throw new Error('Answer requires a questionId and a string or null value.')
        }
        return { type: 'answer', id, questionId: value.questionId, value: value.value }
      default:
        throw new Error('Unknown request type.')
    }
  } catch (error: unknown) {
    return { type: 'error', ...(id === undefined ? {} : { id }), message: error instanceof Error ? error.message : String(error) }
  }
}
