/** DeepSeek capabilities for existing anthropic-messages profiles on every DSH surface. */
import type { Context } from '@deepseek-ai/cordis'
import { attributionHeaders, LlmError, projectToolUpdates } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { ResolvedConfig } from '../../shared/config/config.js'
import { readProviderProfiles } from '../../shared/providers/provider-profiles.js'
import { resolveRouteKey } from '../models/model-catalog.js'
import { anthropicDefaults } from '../../shared/providers/provider-catalog.js'
import type { ProtocolModel } from '../../shared/providers/provider-catalog.js'
import { DEEPSEEK_API_KEY_REF } from '../../shared/config/provider-namespaces.js'
import {
  ANTHROPIC_FILES_BETA, anthropicRequestBody, anthropicToolUpdate, anthropicWebMode,
  mapAnthropicModel,
} from './input.js'
import { AnthropicMedia } from './media.js'
import { anthropicChunks, providerError } from './stream.js'
import { classifyProviderFailure } from '../stream.js'
import { isRecord } from '../../shared/contracts/guards.js'

/** Resolve the API root without duplicating an explicit `/v1` segment. */
export function anthropicApiRoot(baseURL: string): string {
  const base = baseURL.replace(/\/+$/u, '')
  const url = URL.parse(base)
  return url?.pathname.replace(/\/+$/u, '').endsWith('/v1') ? base : `${base}/v1`
}

async function post(baseURL: string, body: Record<string, unknown>, headers: Record<string, string>, signal?: AbortSignal) {
  const json = JSON.stringify(body)
  if (Buffer.byteLength(json) > 48 * 1024 * 1024) {
    throw new LlmError('Anthropic Messages request exceeds 48 MiB', 'INVALID_REQUEST')
  }
  const response = await fetch(`${baseURL}/messages`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json', accept: 'text/event-stream' },
    body: json,
    redirect: 'error',
    signal,
  })
  if (!response.ok) {
    const { status } = response
    const data: unknown = await response.json().catch(() => undefined)
    const failure = providerError(data, status, response.headers)
    const detail = isRecord(data) && isRecord(data.error) && typeof data.error.message === 'string'
      ? data.error.message
      : failure.message
    throw LlmError.fromFailure({ ...failure.failure, message: `DeepSeek Anthropic HTTP ${status}: ${detail}` })
  }
  return response
}

interface Connection {
  baseURL: string
  apiRoot: string
  reference: string
  capability: ProtocolModel
  effort?: string
}

async function* stream(
  ctx: Context,
  config: ResolvedConfig,
  media: AnthropicMedia,
  options: GenerateOptions,
  connection: Connection,
): AsyncGenerator<StreamChunk> {
  const { signal } = options
  const { apiRoot, capability, reference, effort } = connection
  signal?.throwIfAborted()
  const key = (await resolveRouteKey(ctx, reference))?.trim()
  if (!key) throw new LlmError(`Set ${reference} in Credentials or the launch environment`, 'MISSING_CREDENTIAL')
  const headers = {
    ...attributionHeaders(),
    'x-api-key': key,
    'anthropic-version': '2023-06-01',
  }
  const web = anthropicWebMode(options.tools ?? [], capability, config)
  const projected = projectToolUpdates(
    options.messages,
    options.tools,
    anthropicToolUpdate(capability, config, web),
    options.toolHistory,
  )
  const project = media.forRequest({
    baseURL: apiRoot,
    headers,
    vision: capability.vision,
    documents: capability.documents,
    signal,
  })
  const { body, usesFileSource } = await anthropicRequestBody(
    options, capability, projected, config, web, effort, project,
  )
  const requestHeaders = {
    ...headers,
    ...usesFileSource ? { 'anthropic-beta': ANTHROPIC_FILES_BETA } : {},
  }
  const response = await post(apiRoot, body, requestHeaders, signal)
  yield* anthropicChunks(response, options.model)
}

/** Install one waterfall listener serving recognized DeepSeek Anthropic profiles. */
export function registerAnthropic(ctx: Context, config: ResolvedConfig): void {
  const media = new AnthropicMedia(ctx, config)
  ctx.on('llm/stream', async function* (options, next) {
    const profile = readProviderProfiles(ctx).get(options.provider)
    const defaults = anthropicDefaults(profile?.api, profile?.baseURL)
    if (!profile || !defaults || typeof profile.baseURL !== 'string') return yield* next()
    const mapped = mapAnthropicModel(options.model)
    const capability = mapped === undefined ? undefined : defaults.models.find(model => model.id === mapped)
    if (!capability) return yield* next()
    const baseURL = profile.baseURL.replace(/\/+$/u, '')
    const reference = typeof profile.apiKeyEnv === 'string' && profile.apiKeyEnv || DEEPSEEK_API_KEY_REF
    const selected = options.reasoningEffort ?? profile.reasoning
    const effort = typeof selected === 'string' ? defaults.reasoningEfforts[selected] ?? selected : undefined
    try {
      yield* stream(ctx, config, media, options, {
        baseURL,
        apiRoot: anthropicApiRoot(baseURL),
        reference,
        capability,
        effort,
      })
    } catch (error) {
      const aborted = options.signal?.aborted === true
      const failure = classifyProviderFailure(error, aborted)
      yield { type: 'finish', reason: { kind: aborted ? 'aborted' : 'error', failure } }
    }
  })
}
