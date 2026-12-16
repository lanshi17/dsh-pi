/** Anthropic Messages request serialization for DeepSeek deployments. */
import { LlmError } from '@deepseek-ai/dsh-llm'
import type {
  ContentBlock, FileBlock, GenerateOptions, ImageBlock, Message, RequestMessage, ToolSchema, ToolUpdate,
} from '@deepseek-ai/dsh-llm'
import type { ResolvedConfig } from './config.js'
import type { ProtocolModel } from './provider-catalog.js'
import { isRecord } from './typesafe.js'

export type WireBlock = Record<string, unknown>
export type WireMessage = { role: 'user' | 'assistant' | 'system', content: WireBlock[] }
export type AnthropicWebMode = 'deepseek' | 'standard' | 'none'

type MediaPart = (block: ImageBlock | FileBlock, role: string) => Promise<WireBlock>

const IMMEDIATE_TOOLS = ['read', 'read_image', 'edit', 'write', 'bash', 'run_code', 'apply_patch', 'web_search', 'web_fetch']

/** Required beta header for Messages requests that reference uploaded files. */
export const ANTHROPIC_FILES_BETA = 'files-api-2025-04-14'

/** DeepSeek maps accepted Claude model aliases to its own chargeable models. */
export function mapAnthropicModel(model: string): string | undefined {
  if (model === 'deepseek-flash' || model === 'deepseek-v4-pro') return model
  if (model === 'deepseek-v4-flash-vision-exp') return 'deepseek-flash'
  const lower = model.toLowerCase()
  if (lower.startsWith('claude-opus')) return 'deepseek-v4-pro'
  if (lower.startsWith('claude')) return 'deepseek-flash'
  return undefined
}

/** Resolve the one DeepSeek model whose advertised capabilities govern a profile model. */
export function anthropicCapability(model: string, capabilities: readonly ProtocolModel[]): ProtocolModel | undefined {
  const mapped = mapAnthropicModel(model)
  return mapped === undefined ? undefined : capabilities.find(entry => entry.id === mapped)
}

/** Select which server-side web capability, if any, the admitted tools request. */
export function anthropicWebMode(
  schemas: readonly ToolSchema[],
  capability: ProtocolModel,
  config: ResolvedConfig,
  env: NodeJS.ProcessEnv = process.env,
): AnthropicWebMode {
  const option = config.anthropicWebSearch
  if (option === 'off' || option === 'external') return 'none'
  if (option === 'auto' && env.DSH_WEB_SEARCH_PROVIDER) return 'none'
  const wantsSearch = schemas.some(tool => tool.name === 'web_search')
  const wantsFetch = schemas.some(tool => tool.name === 'web_fetch')
  const deferred = capability.toolSearch
    && config.anthropicDeferLoading !== false
    && schemas.some(tool => tool.deferLoading === true || !IMMEDIATE_TOOLS.includes(tool.name))
  if (option === 'auto' && deferred) return 'none'
  if (capability.webSearch === 'deepseek_web_search') {
    return wantsSearch || wantsFetch ? 'deepseek' : 'none'
  }
  if (capability.webSearch === 'web_search_20250305' || capability.webSearch === 'web_search') {
    return wantsSearch ? 'standard' : 'none'
  }
  return 'none'
}

/**
 * Deferred loading is available only on Flash and cannot coexist with the
 * DeepSeek server web tools. Disabling it sends immediate declarations.
 */
export function anthropicToolUpdate(
  capability: ProtocolModel,
  config: ResolvedConfig,
  web: AnthropicWebMode,
): ToolUpdate | undefined {
  if (config.anthropicDeferLoading === false || web === 'deepseek') return undefined
  return capability.toolUpdate
}

/** Client tools omit `type`; server tools carry their type and matching name. */
export function anthropicToolDeclarations(
  schemas: readonly ToolSchema[],
  capability: ProtocolModel,
  config: ResolvedConfig,
  web: AnthropicWebMode,
): WireBlock[] {
  const declarations: WireBlock[] = []
  for (const schema of schemas) {
    const { name, description, parameters } = schema
    if (name === 'web_search') {
      if (config.anthropicWebSearch === 'off') continue
      if (web === 'deepseek') {
        declarations.push({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
        continue
      }
      if (web === 'standard') {
        declarations.push({ type: 'web_search_20250305', name: 'web_search' })
        continue
      }
    }
    if (name === 'web_fetch' && web === 'deepseek') {
      declarations.push({ type: 'deepseek_read_url', name: 'deepseek_read_url' })
      continue
    }
    const deferred = schema.deferLoading === true
      && capability.toolSearch
      && config.anthropicDeferLoading !== false
      && web !== 'deepseek'
    declarations.push({
      name,
      description,
      input_schema: parameters,
      ...deferred ? { defer_loading: true } : {},
    })
  }
  return declarations
}

function systemText(content: readonly ContentBlock[]): string {
  return content
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text.trim())
    .filter(Boolean)
    .join('\n\n')
}

/** Historical tool arguments Anthropic Messages can represent as tool_use.input. */
function toolInput(raw: string): Record<string, unknown> {
  let value: unknown
  try { value = JSON.parse(raw) } catch (_invalidProviderToolJson) { return {} }
  return isRecord(value) ? value : {}
}

interface DurablePreview {
  type: string
  text?: string
  id?: unknown
  name?: unknown
}

/** Validate native replay against durable blocks before reusing its untouched content. */
function replayMatches(content: readonly WireBlock[], durable: readonly DurablePreview[]): boolean {
  const emitted: DurablePreview[] = []
  for (const block of content) {
    if (block.type === 'text') emitted.push({ type: 'text', text: typeof block.text === 'string' ? block.text : '' })
    else if (block.type === 'thinking') emitted.push({ type: 'reasoning', text: typeof block.thinking === 'string' ? block.thinking : '' })
    else if (block.type === 'tool_use') emitted.push({ type: 'tool-call', id: block.id, name: block.name })
  }
  if (emitted.length !== durable.length) return false
  for (const [index, expected] of emitted.entries()) {
    const actual = durable[index]
    if (actual === undefined || actual.type !== expected.type) return false
    if (expected.type === 'tool-call') {
      if (String(actual.id) !== String(expected.id) || actual.name !== expected.name) return false
    } else if (actual.text !== expected.text) return false
  }
  return true
}

function replayContent(message: Extract<Message, { role: 'assistant' }>, options: GenerateOptions): WireBlock[] | undefined {
  if (message.source.provider !== options.provider || message.source.model !== options.model) return undefined
  const state = message.source.replayState
  if (!isRecord(state) || !isRecord(state.response)) return undefined
  const response = state.response
  if (response.kind !== 'deepseek-anthropic' || response.version !== 1) return undefined
  if (response.model !== options.model || !Array.isArray(response.content)) return undefined
  if (!response.content.every(isRecord)) return undefined
  const content = response.content as WireBlock[]
  return replayMatches(content, message.content) ? structuredClone(content) : undefined
}

function assistantBlocks(message: Extract<Message, { role: 'assistant' }>, options: GenerateOptions): WireBlock[] {
  const replay = replayContent(message, options)
  if (replay !== undefined) return replay
  const blocks: WireBlock[] = []
  for (const block of message.content) {
    switch (block.type) {
      case 'text':
        if (block.text.length > 0) blocks.push({ type: 'text', text: block.text })
        break
      case 'reasoning': {
        blocks.push({ type: 'thinking', thinking: block.text })
        break
      }
      case 'tool-call':
        blocks.push({ type: 'tool_use', id: block.id, name: block.name, input: toolInput(block.arguments) })
        break
      default:
        throw new LlmError(`Anthropic Messages cannot represent assistant content ${block.type}`, 'UNSUPPORTED_CONTENT')
    }
  }
  return blocks
}

async function contentBlocks(blocks: readonly ContentBlock[], role: string, project: MediaPart): Promise<WireBlock[]> {
  const out: WireBlock[] = []
  for (const block of blocks) {
    switch (block.type) {
      case 'text':
        if (block.text.length > 0) out.push({ type: 'text', text: block.text })
        break
      case 'image':
      case 'file':
        out.push(await project(block, role))
        break
      case 'reasoning':
      case 'tool-call':
        break
      default:
        throw new LlmError(`Anthropic Messages cannot represent ${role} content ${block.type}`, 'UNSUPPORTED_CONTENT')
    }
  }
  return out
}

function hasFileSource(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasFileSource)
  if (!isRecord(value)) return false
  if (isRecord(value.source) && value.source.type === 'file' && typeof value.source.file_id === 'string') return true
  return Object.values(value).some(hasFileSource)
}

export interface AnthropicRequestBody {
  body: Record<string, unknown>
  usesFileSource: boolean
}

const EFFORT_ALIASES: Record<string, string> = { minimal: 'low', medium: 'high', xhigh: 'high', ultra: 'max' }

function effortFields(effort: string | undefined): { thinking?: WireBlock, output_config?: WireBlock } {
  if (effort === undefined) return {}
  const selected = effort.trim().toLowerCase()
  const value = selected === 'off' || selected === 'disabled' ? 'none' : EFFORT_ALIASES[selected] ?? selected
  if (value === 'none') return { thinking: { type: 'disabled' } }
  if (value !== 'low' && value !== 'high' && value !== 'max') {
    throw new LlmError(`Anthropic Messages does not support reasoning effort ${effort}`, 'UNSUPPORTED_REASONING_EFFORT')
  }
  return { thinking: { type: 'enabled' }, output_config: { effort: value } }
}

/** Convert one provider-neutral request into the exact DeepSeek Anthropic Messages body. */
export async function anthropicRequestBody(
  options: GenerateOptions,
  capability: ProtocolModel,
  projected: { messages: readonly RequestMessage[], tools: readonly ToolSchema[] | undefined },
  config: ResolvedConfig,
  web: AnthropicWebMode,
  effort: string | undefined,
  project: MediaPart,
): Promise<AnthropicRequestBody> {
  const messages: WireMessage[] = []
  const topSystem: string[] = []
  const systemUpdates: WireMessage[] = []
  const inHistory = capability.systemPromptUpdate === 'in-history'
  const flushSystemUpdates = (): void => {
    if (systemUpdates.length === 0) return
    if (messages.at(-1)?.role !== 'user') {
      throw new LlmError('Anthropic Messages cannot represent system update without a preceding user or tool-result turn', 'UNSUPPORTED_CONTENT')
    }
    messages.push(...systemUpdates.splice(0))
  }

  for (const message of projected.messages) {
    if (message.role !== 'developer'
      && message.content.some(block => block.type === 'tool-addition' || block.type === 'tool-removal')) {
      throw new LlmError('Anthropic Messages cannot represent tool-change blocks outside developer messages', 'UNSUPPORTED_CONTENT')
    }
    if (message.role === 'developer') {
      const content: WireBlock[] = []
      for (const block of message.content) {
        switch (block.type) {
          case 'text':
            if (block.text.length > 0) content.push({ type: 'text', text: block.text })
            break
          case 'tool-addition':
            content.push({ type: 'tool_addition', tool: { type: 'tool_reference', name: block.toolName } })
            break
          case 'tool-removal':
            throw new LlmError('Anthropic Messages cannot represent developer tool-removal', 'UNSUPPORTED_CONTENT')
          default:
            throw new LlmError(`Anthropic Messages cannot represent developer content ${block.type}`, 'UNSUPPORTED_CONTENT')
        }
      }
      if (content.length > 0) systemUpdates.push({ role: 'system', content })
      continue
    }
    if (message.role === 'system') {
      if (message.content.some(block => block.type !== 'text')) {
        throw new LlmError('Anthropic Messages cannot represent non-text system messages', 'UNSUPPORTED_CONTENT')
      }
      const text = systemText(message.content)
      if (text.length === 0) continue
      if (inHistory && messages.length > 0) systemUpdates.push({ role: 'system', content: [{ type: 'text', text }] })
      else topSystem.push(text)
      continue
    }
    if (message.role === 'assistant') {
      const content = assistantBlocks(message, options)
      if (content.length === 0) continue
      flushSystemUpdates()
      const previous = messages.at(-1)
      if (previous?.role === 'assistant') previous.content.push(...content)
      else messages.push({ role: 'assistant', content })
      continue
    }
    if (message.role === 'tool') {
      const resultContent = await contentBlocks(message.content, 'tool', project)
      const content: WireBlock[] = [{
        type: 'tool_result',
        tool_use_id: String(message.toolCallId),
        content: resultContent,
        ...message.isError === undefined ? {} : { is_error: message.isError },
      }]
      const previous = messages.at(-1)
      if (previous?.role === 'user') previous.content.push(...content)
      else messages.push({ role: 'user', content })
      continue
    }
    const content = await contentBlocks(message.content, 'user', project)
    if (content.length === 0) continue
    const previous = messages.at(-1)
    if (previous?.role === 'user') previous.content.push(...content)
    else messages.push({ role: 'user', content })
  }
  flushSystemUpdates()

  let pending = new Set<string>()
  for (const message of messages) {
    if (message.role === 'assistant') {
      const calls = message.content.filter(block => block.type === 'tool_use')
      pending = new Set(calls.map(block => String(block.id)))
      if (pending.size !== calls.length) throw new LlmError('Anthropic Messages duplicate tool call id', 'INVALID_REQUEST')
    } else if (message.role === 'user') {
      const results = message.content.filter(block => block.type === 'tool_result')
      for (const result of results) {
        if (!pending.delete(String(result.tool_use_id))) {
          throw new LlmError('Anthropic Messages tool result has no matching call', 'INVALID_REQUEST')
        }
      }
      if (pending.size > 0) throw new LlmError('Anthropic Messages tool calls need immediate results', 'INVALID_REQUEST')
      message.content = [...results, ...message.content.filter(block => block.type !== 'tool_result')]
    }
  }
  if (pending.size > 0) throw new LlmError('Anthropic Messages history ends with unresolved tools', 'INVALID_REQUEST')

  const system = [options.system, ...topSystem].filter(Boolean).join('\n\n')
  const declarations = anthropicToolDeclarations(projected.tools ?? [], capability, config, web)
  const body: Record<string, unknown> = {
    model: options.model,
    messages,
    stream: true,
    ...typeof options.maxTokens === 'number' ? { max_tokens: options.maxTokens } : {},
    ...system.length > 0 ? { system } : {},
    ...effortFields(effort),
    ...options.temperature === undefined ? {} : { temperature: options.temperature },
    ...config.anthropicSafetyCheck === 'off' ? {} : { safety_check: { level: config.anthropicSafetyCheck } },
    ...config.anthropicTitle ? { title: { enabled: true } } : {},
    ...declarations.length > 0 ? { tools: declarations } : {},
  }
  if (options.stop !== undefined) {
    if (options.stop.length > 16) throw new LlmError('Anthropic Messages accepts at most 16 stop sequences', 'INVALID_REQUEST')
    for (const stop of options.stop) {
      if (typeof stop !== 'string' || stop.length === 0 || Buffer.byteLength(stop, 'utf8') > 512) {
        throw new LlmError('Anthropic Messages stop sequences must be non-empty strings up to 512 bytes', 'INVALID_REQUEST')
      }
    }
    body.stop_sequences = [...options.stop]
  }
  return { body, usesFileSource: hasFileSource(messages) }
}
