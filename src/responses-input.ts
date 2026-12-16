/** Responses declarations and stateless history for one DSH tool scope. */
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { FileBlock, GenerateOptions, ImageBlock, ToolSchema } from '@deepseek-ai/dsh-llm'
import type { ResolvedConfig } from './config.js'
import { isRecord } from './typesafe.js'

export type Item = Record<string, unknown>
export interface ResponsesCapabilities {
  vision: boolean
  documents: boolean
  toolSearch: boolean
  webSearch: string
}

// Keep the common file workflow directly callable. Only definitions already
// admitted by the current DSH scope are eligible for discovery or replay.
const immediate = ['read', 'read_image', 'edit', 'write', 'bash', 'run_code', 'apply_patch', 'web_search', 'web_fetch']

export class ResponsesTools {
  readonly declarations: Item[] = []
  readonly deferred = new Map<string, Item>()
  readonly customPatch: boolean
  readonly nativeWeb: boolean

  constructor(schemas: readonly ToolSchema[], capabilities: ResponsesCapabilities, config: ResolvedConfig) {
    const web = config.responsesWebSearch
    const extension = capabilities.webSearch === 'deepseek_web_search'
    const search = capabilities.toolSearch && config.responsesToolSearch && schemas.some(tool => !immediate.includes(tool.name))
    const patch = config.responsesCustomPatch && schemas.some(tool => tool.name === 'apply_patch')
    this.nativeWeb = schemas.some(tool => tool.name === 'web_search') && (web === 'native' ||
      (web === 'auto' && !process.env.DSH_WEB_SEARCH_PROVIDER && !(extension && (search || patch))))
    // Flash's web extensions cannot coexist with custom tools or discovery.
    const exclusive = extension && this.nativeWeb
    this.customPatch = patch && !exclusive
    for (const schema of schemas) {
      const { name, description, parameters } = schema
      if (name === 'web_search' && web === 'off') continue
      if (name === 'web_search' && this.nativeWeb) {
        this.declarations.push({ type: capabilities.webSearch })
      } else if (name === 'web_fetch' && exclusive) {
        this.declarations.push({ type: 'deepseek_read_url' })
      } else if (name === 'apply_patch' && this.customPatch) {
        this.declarations.push({ type: 'custom', name, description })
      } else {
        const tool = { type: 'function', name, description, parameters }
        if (search && !exclusive && !immediate.includes(name)) this.deferred.set(name, tool)
        else this.declarations.push(tool)
      }
    }
    if (this.deferred.size) this.declarations.push({
      type: 'tool_search', execution: 'client',
      description: `Load tools by name or keyword. Available: ${[...this.deferred.keys()].join(', ')}`,
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    })
  }

  /** Store identities, never a second copy of every tool schema, in replay state. */
  search(call: Item): Item {
    const query = isRecord(call.arguments) ? call.arguments.query : undefined
    if (!this.deferred.size || typeof call.call_id !== 'string' || !call.call_id || call.execution !== 'client' || typeof query !== 'string') {
      throw new LlmError('Unexpected tool_search_call or missing query', 'INVALID_RESPONSE')
    }
    const terms = query.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(Boolean)
    const matches: { name: string, score: number }[] = []
    for (const [name, tool] of this.deferred) {
      const text = `${name} ${tool.description}`.toLowerCase()
      const score = terms.reduce((n, term) => n + (name.toLowerCase() === term ? 10 : text.includes(term) ? 1 : 0), 0)
      if (score) matches.push({ name, score })
    }
    const names = matches.sort((a, b) => b.score - a.score).slice(0, 8).map(entry => entry.name)
    return { type: 'tool_search_call', call_id: call.call_id, query, names }
  }

  restore(record: Item, input: Item[]): void {
    if (record.type === 'web_search_call' && this.nativeWeb) input.push(record)
    if (record.type !== 'tool_search_call' || !this.deferred.size || !Array.isArray(record.names)) return
    const tools = record.names.flatMap(name => this.deferred.get(name) ?? [])
    const shared = { call_id: record.call_id, execution: 'client' }
    input.push({ type: 'tool_search_call', ...shared, arguments: { query: record.query } }, { type: 'tool_search_output', ...shared, tools })
  }
}

type MediaPart = (block: ImageBlock | FileBlock, role: string) => Promise<Item>

/** DSH retains role messages. Responses represents calls and their outputs as adjacent items. */
export async function responsesInput(options: GenerateOptions, tools: ResponsesTools, project: MediaPart): Promise<Item[]> {
  const input: Item[] = []
  const patches = new Set<string>()
  for (const message of options.messages) {
    const { role, content } = message
    if (role === 'assistant') {
      if (content.some(block => block.type === 'image')) throw new LlmError('Responses does not accept assistant images', 'UNSUPPORTED_CONTENT')
      const replay = message.source.provider === options.provider && message.source.model === options.model ? message.source.replayState : undefined
      if (isRecord(replay) && Array.isArray(replay.response)) {
        for (const record of replay.response) if (isRecord(record)) tools.restore(record, input)
      }
      for (const block of content) {
        if (block.type === 'text') input.push({ role, content: block.text })
        if (block.type === 'reasoning' && message.source.provider === options.provider) {
          input.push({ type: 'reasoning', content: [{ type: 'reasoning_text', text: block.text }] })
        }
        if (block.type === 'tool-call') {
          const { name, id: call_id } = block
          if (name === 'apply_patch' && tools.customPatch) {
            const args: unknown = JSON.parse(block.arguments)
            if (isRecord(args) && typeof args.input === 'string' && Object.keys(args).length === 1) {
              patches.add(call_id)
              input.push({ type: 'custom_tool_call', name, call_id, input: args.input })
              continue
            }
          }
          input.push({ type: 'function_call', name, call_id, arguments: block.arguments })
        }
      }
      continue
    }
    const parts: Item[] = []
    for (const block of content) {
      if (block.type === 'text') parts.push({ type: 'input_text', text: block.text })
      if (block.type === 'image' || block.type === 'file') parts.push(await project(block, role))
    }
    if (role === 'tool') {
      const call_id = message.toolCallId
      input.push({ type: patches.has(call_id) ? 'custom_tool_call_output' : 'function_call_output', call_id,
        output: parts.length ? parts : '' })
    } else if (parts.length) input.push({ role, content: parts })
  }
  return input
}
