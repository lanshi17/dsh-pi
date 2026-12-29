/** DeepSeek capabilities for existing openai-responses profiles on every DSH surface. */
import type { Context } from '@deepseek-ai/cordis'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { whenService } from '../../shared/contracts/services.js'
import { decodeAttachmentUri } from '../../shared/text/attachment-uri.js'
import { attributionHeaders, LlmError } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { ResolvedConfig } from '../../shared/config/config.js'
import { readProviderProfiles } from '../../shared/providers/provider-profiles.js'
import { resolveRouteKey } from '../models/model-catalog.js'
import { responsesDefaults } from '../../shared/providers/provider-catalog.js'
import { DEEPSEEK_API_KEY_REF } from '../../shared/config/provider-namespaces.js'
import { responsesInput, ResponsesTools } from './input.js'
import type { Item, ResponsesCapabilities } from './input.js'
import { ResponsesMedia } from './media.js'
import { classifyFailureDetail, classifyHttpFailure, classifyProviderFailure } from '../stream.js'
import { responseChunks } from './stream.js'
import { parseResponsesUsage } from '../../shared/providers/responses-usage.js'
import type { ResponsesUsage } from '../../shared/providers/responses-usage.js'
import { isRecord } from '../../shared/contracts/guards.js'

function addUsage(previous: ResponsesUsage | undefined, current: ResponsesUsage): ResponsesUsage {
  if (!previous) return current
  const inputTokens = previous.inputTokens + current.inputTokens
  const outputTokens = previous.outputTokens + current.outputTokens
  const cacheReadTokens = (previous.cacheReadTokens ?? 0) + (current.cacheReadTokens ?? 0)
  const a = previous.serverToolUse, b = current.serverToolUse
  return {
    inputTokens, outputTokens, cacheReadTokens, totalTokens: inputTokens + outputTokens + cacheReadTokens,
    reasoningTokens: (previous.reasoningTokens ?? 0) + (current.reasoningTokens ?? 0),
    ...a || b ? { serverToolUse: {
      tool_search: (a?.tool_search ?? 0) + (b?.tool_search ?? 0),
      tool_fetch: (a?.tool_fetch ?? 0) + (b?.tool_fetch ?? 0),
      tool_image_search: (a?.tool_image_search ?? 0) + (b?.tool_image_search ?? 0),
    } } : {},
  }
}

async function post(baseURL: string, body: Item, headers: Record<string, string>, signal?: AbortSignal) {
  const json = JSON.stringify(body)
  if (Buffer.byteLength(json) > 48 * 1024 * 1024) throw new LlmError('Responses request exceeds 48 MiB', 'INVALID_REQUEST')
  const response = await fetch(`${baseURL}/responses`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json', accept: 'text/event-stream' },
    body: json, redirect: 'error', signal,
  })
  if (!response.ok) {
    const { status } = response
    const data: unknown = await response.json().catch(() => undefined)
    const detail = isRecord(data) && isRecord(data.error) && typeof data.error.message === 'string' ? data.error.message : response.statusText
    throw LlmError.fromFailure(classifyHttpFailure(status, `DeepSeek Responses HTTP ${status}: ${detail}`, detail, response.headers))
  }
  return response
}

interface Connection {
  baseURL: string
  reference: string
  capabilities: ResponsesCapabilities
  effort?: string
}

async function* stream(ctx: Context, config: ResolvedConfig, media: ResponsesMedia, options: GenerateOptions, connection: Connection): AsyncGenerator<StreamChunk> {
  const { signal, model } = options
  const { baseURL, capabilities: spec, reference, effort } = connection
  signal?.throwIfAborted()
  if (options.stop?.length) throw new LlmError('Responses does not support stop sequences', 'UNSUPPORTED_OPTION')
  const key = (await resolveRouteKey(ctx, reference))?.trim()
  if (!key) throw new LlmError(`Set ${reference} in Credentials or the launch environment`, 'MISSING_CREDENTIAL')
  const headers = { ...attributionHeaders(), authorization: `Bearer ${key}` }
  const tools = new ResponsesTools(options.tools ?? [], spec, config)
  const project = media.forRequest({ baseURL, headers, vision: spec.vision, documents: spec.documents, signal })
  const input = await responsesInput(options, tools, project)
  const body = { model, input, stream: true, instructions: options.system, temperature: options.temperature,
    max_output_tokens: options.maxTokens, reasoning: effort && { effort },
    tools: tools.declarations.length ? tools.declarations : undefined }
  const replay: Item[] = []
  let usage: ResponsesUsage | undefined
  let offset = 0
  for (let round = 0; ; round++) {
    signal?.throwIfAborted()
    const response = await post(baseURL, body, headers, signal)
    const end = yield* responseChunks(response, offset)
    offset += end.blockCount
    if (end.usage) usage = addUsage(usage, parseResponsesUsage(end.usage))
    const hasCalls = end.output.some(item => item.type === 'function_call' || item.type === 'custom_tool_call')
    const searchOnly = !hasCalls && end.output.some(item => item.type === 'tool_search_call')
    if (end.status === 'completed') {
      for (const item of end.output) {
        if (item.type === 'web_search_call') replay.push(item)
        if (item.type === 'tool_search_call') {
          const record = tools.search(item)
          replay.push(record)
          if (searchOnly) tools.restore(record, input)
        } else if (searchOnly) input.push(item)
      }
      // Discovery only returns scoped schemas. Real calls always go to DSH for execution.
      if (searchOnly && round < 8) continue
    }
    if (usage) yield { type: 'usage', usage }
    if (end.incompleteReason === 'content_filter') {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'CONTENT_REFUSED', message: 'DeepSeek declined this response' } } }
    } else if (end.status === 'failed' || (end.status === 'completed' && searchOnly)) {
      const message = end.error || 'Tool discovery did not converge'
      const code = end.status === 'failed' ? classifyFailureDetail(message) ?? 'INVALID_RESPONSE' : 'INVALID_RESPONSE'
      yield { type: 'finish', reason: { kind: 'error', failure: { code, message } } }
    } else {
      yield { type: 'finish', reason: { kind: end.status === 'incomplete' ? 'max-tokens' : hasCalls ? 'tool-calls' : 'stop' },
        ...replay.length ? { replayState: { response: replay } } : {} }
    }
    return
  }
}

/** This waterfall receives typed attachments before generic file-to-text projection. */
export function registerResponses(ctx: Context, config: ResolvedConfig): void {
  const media = new ResponsesMedia(ctx, config)
  // The launcher already produces data URIs for terminal paste. A piped
  // transfer uses the same decoder and attachment store before step admission.
  whenService(ctx, 'headlessStartup', () => {
    ctx.on('agent/pre-step', async ({ modelSelection, agent }, next) => {
      const decision = await next()
      if (decision.kind !== 'enter' || agent.session.header.origin === 'subagent' || config.responsesMedia === 'off') return decision
      const index = decision.messages.findIndex(message => message.source.kind === 'user' && message.content[0]?.type === 'text'
        && /^data:(?:application\/x-dsh-file;|image\/)/u.test(message.content[0].text))
      if (index < 0) return decision
      const profile = readProviderProfiles(ctx).get(modelSelection.provider)
      if (!responsesDefaults(profile?.api, profile?.baseURL)?.models.some(spec => spec.id === modelSelection.model)) return decision
      const message = decision.messages[index]!
      const first = message.content[0]!
      if (first.type !== 'text') return decision
      const newline = first.text.indexOf('\n')
      const payload = decodeAttachmentUri(newline < 0 ? first.text : first.text.slice(0, newline))
      if (!payload || (payload.kind !== 'file' && payload.kind !== 'image')) throw new Error('Invalid dsh-pi attach transfer')
      const store = ctx.get('attachments')
      if (!store) throw new Error('DSH attachment storage is unavailable')
      const attachment = payload.kind === 'file'
        ? { type: 'file' as const, attachment: await store.admitEncodedFile(payload) }
        : { type: 'image' as const, attachment: await store.saveImage({ data: Buffer.from(payload.data, 'base64'), mediaType: payload.mediaType as ImageMediaType }) }
      const question = newline < 0 ? '' : first.text.slice(newline + 1)
      const content = [attachment, ...question ? [{ type: 'text' as const, text: question }] : [], ...message.content.slice(1)]
      return { ...decision, messages: decision.messages.with(index, { ...message, content }) }
    })
  })
  ctx.on('llm/stream', async function* (options, next) {
    const profile = readProviderProfiles(ctx).get(options.provider)
    const defaults = responsesDefaults(profile?.api, profile?.baseURL)
    const capabilities = defaults?.models.find(model => model.id === options.model)
    if (!profile || !defaults || !capabilities || typeof profile.baseURL !== 'string') return yield* next()
    const baseURL = profile.baseURL.replace(/\/$/u, '')
    const reference = typeof profile.apiKeyEnv === 'string' && profile.apiKeyEnv || DEEPSEEK_API_KEY_REF
    const selected = options.reasoningEffort ?? profile.reasoning
    const effort = typeof selected === 'string' ? defaults.reasoningEfforts[selected] ?? selected : undefined
    try {
      yield* stream(ctx, config, media, options, { baseURL, reference, capabilities, effort })
    } catch (error) {
      const aborted = options.signal?.aborted === true
      const failure = classifyProviderFailure(error, aborted)
      yield { type: 'finish', reason: { kind: aborted ? 'aborted' : 'error', failure } }
    }
  })
}
