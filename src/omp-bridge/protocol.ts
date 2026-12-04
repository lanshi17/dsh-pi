import type { PromptContentPart } from '@deepseek-ai/dsh-attachment'

export type Request =
  | { type: 'prompt'; id: string; content: PromptContentPart[] }
  | { type: 'command'; id: string; input: string }
  | { type: 'cancel'; id: string }
  | { type: 'answer'; id: string; questionId: string; value: string | null }
  | { type: 'models'; id: string }
  | { type: 'select-model'; id: string; provider: string; model: string; reasoningEffort?: string }
  | { type: 'skills'; id: string }
  | { type: 'skill'; id: string; name: string }
  | { type: 'sessions'; id: string }
  | { type: 'a2a-agents'; id: string }
  | { type: 'preview'; id: string; sessionId: string }
  | { type: 'close' }

export interface HistoryMessage {
  role: 'user' | 'assistant'
  text: string
}

/**
 * One persisted session the frontend may reopen.
 *
 * Only metadata travels: a resume row needs a stable id, the workspace the
 * session belongs to and a human label. Reading the log itself stays on the
 * host, which owns the session store.
 */
export interface BridgeSession {
  id: string
  /** Human title, absent for a session the title provider has not named. */
  title?: string
  /** Absolute workspace the launcher must reopen the session in. */
  cwd?: string
  /** Epoch milliseconds of the last recorded activity. */
  updatedAt: number
}

/** One discovered A2A agent, projected for the frontend's picker. */
export interface BridgeA2aAgent {
  /** Stable key: the configured label when present, else the card's name. */
  key: string
  /** The card's own name. */
  name: string
  /** JSON-RPC endpoint the card names. */
  url: string
  description?: string
  version?: string
  /** Skill names, already flattened for a one-line row. */
  skills?: string[]
  streaming?: boolean
}

/** Host-only credential lookup projected without a credential value. */
export interface ModelAuthSetup {
  reference: string
  configured: boolean
}

/** One exact route the DSH profile can select. */
export interface BridgeModel {
  provider: string
  model: string
  name: string
  description?: string
  contextWindow?: number
  reasoningEfforts?: { id: string; name: string }[]
  defaultReasoningEffort?: string
}

/** The agent's durable route, projected for a selector. */
export interface BridgeSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

/**
 * Token accounting of one DSH turn, projected for the frontend's footer.
 *
 * The billable buckets are summed over the turn's steps for cost lines; the
 * context is the prompt of the newest step, which is what the meter occupies.
 */
export interface BridgeUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  totalTokens: number
  /** Prompt tokens of the newest step, when the adapter reports them. */
  contextTokens?: number
}

/** One user-invocable skill discovered by the DSH registry. */
export interface BridgeSkill {
  name: string
  description: string
  source: string
  provider: string
  path?: string
}

export type Response =
  | {
    type: 'ready'
    sessionId: string
    model?: string
    providers?: string[]
    auth?: ModelAuthSetup
    history?: HistoryMessage[]
    commands?: { name: string; description: string }[]
    /** Exact window of the current route, so the frontend's meter is not a guess. */
    contextWindow?: number
    /** Adapter-owned output cap of the current route. */
    maxTokens?: number
  }
  | { type: 'text' | 'thinking'; id: string; text: string }
  | { type: 'tool'; id: string; name: string; status: 'start' | 'done' | 'error' }
  | { type: 'question'; id: string; questionId: string; title: string; options: string[] }
  | { type: 'question-withdrawn'; id: string; questionId: string }
  | { type: 'models'; id: string; current?: BridgeSelection; models: BridgeModel[] }
  | {
    type: 'model-selected'
    id: string
    selection: BridgeSelection
    name: string
    reasoningEffortName?: string
    warning?: string
    contextWindow?: number
    maxTokens?: number
  }
  | { type: 'skills'; id: string; skills: BridgeSkill[]; complete: boolean }
  | { type: 'skill-content'; id: string; name: string; content: string }
  | {
    type: 'sessions'
    id: string
    /** Newest activity first, capped by the host. */
    sessions: BridgeSession[]
    /** False when the store held more sessions than one listing carries. */
    complete: boolean
  }
  | {
    type: 'a2a-agents'
    id: string
    /** Verified A2A agents only; an endpoint without a card is never listed. */
    agents: BridgeA2aAgent[]
    /** Configured endpoints that answered no usable card. */
    skipped: number
  }
  | {
    type: 'preview'
    id: string
    sessionId: string
    /** One-line excerpts of the session's newest messages, oldest first. */
    lines: string[]
  }
  | { type: 'done'; id: string; text?: string; reason: 'completed' | 'cancelled'; usage?: BridgeUsage }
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
      case 'models':
        return { type: 'models', id }
      case 'skills':
        return { type: 'skills', id }
      case 'sessions':
        return { type: 'sessions', id }
      case 'a2a-agents':
        return { type: 'a2a-agents', id }
      case 'preview':
        if (!('sessionId' in value) || typeof value.sessionId !== 'string'
          || value.sessionId === '' || value.sessionId.length > 200) {
          throw new Error('Preview requires a DSH session id.')
        }
        return { type: 'preview', id, sessionId: value.sessionId }
      case 'select-model':
        if (!('provider' in value) || typeof value.provider !== 'string' || value.provider === ''
          || !('model' in value) || typeof value.model !== 'string' || value.model === ''
          || ('reasoningEffort' in value && value.reasoningEffort !== undefined
            && (typeof value.reasoningEffort !== 'string' || value.reasoningEffort === ''))) {
          throw new Error('Model selection requires provider and model strings.')
        }
        return {
          type: 'select-model', id,
          provider: value.provider,
          model: value.model,
          ...('reasoningEffort' in value && typeof value.reasoningEffort === 'string' ? { reasoningEffort: value.reasoningEffort } : {}),
        }
      case 'skill':
        if (!('name' in value) || typeof value.name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value.name)) {
          throw new Error('Skill lookup requires a kebab-case name.')
        }
        return { type: 'skill', id, name: value.name }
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
