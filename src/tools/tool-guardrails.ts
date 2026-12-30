/**
 * Model-aware tool guardrails.
 *
 * Two deterministic failure modes dominate agent tool errors:
 * - image-returning tools called while the active route does not accept image
 *   input (`ImageInputError: MODEL_DOES_NOT_SUPPORT_IMAGES`);
 * - edits and patches built from stale or non-exact file text
 *   (`FS_EDIT_NOT_FOUND`, `FS_PATCH_MISMATCH`).
 *
 * The first is prevented by hiding the image tools from an Agent's tool
 * visibility while its resolved route lacks image input; the second is
 * mitigated by appending the missing recovery step to the failed result so
 * the model re-reads instead of guessing again.
 *
 * @module dsh-pi/tool-guardrails
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type { PostToolDecision, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type { LoggerLike } from '../shared/contracts/contracts.js'
import { messageOf } from '../shared/text/utils.js'
import { getService } from '../shared/contracts/services.js'

/** Tools that return or require an image block; hidden while the route is not image-capable. */
export const IMAGE_INPUT_TOOLS: readonly string[] = Object.freeze([
  'read_image',
  'document_render',
  'office_render',
])

/** Actionable recovery hints appended to matching failed tool results. */
export const TOOL_FAILURE_HINTS: Readonly<Record<string, string>> = Object.freeze({
  FS_EDIT_NOT_FOUND: 'Recovery: re-read the target file with `read`, then copy `old_string`/`old_str` verbatim from the current text (no line-number prefixes or whitespace changes) and retry once.',
  FS_AMBIGUOUS_EDIT: 'Recovery: re-read the target file and include more surrounding context in `old_string`/`old_str` so it matches one unique location, or replace every occurrence when that is intended.',
  FS_PATCH_MISMATCH: 'Recovery: re-read every affected file with `read`, then rebuild the patch from the current content with exact context lines and enough context for each hunk to match one place. A rejected patch changes nothing, so correct the patch and retry.',
  MODEL_DOES_NOT_SUPPORT_IMAGES: 'Recovery: the active model route does not accept image input. Do not call image-reading tools again; use text reads, `dsh_ocr`/OCR, or ask the user to switch to an image-capable model.',
})

/** Whether resolved input modalities explicitly declare image input. */
export function routeSupportsImages(inputModalities: readonly string[] | undefined): boolean {
  return inputModalities?.includes('image') === true
}

/** Recovery hint for one structured tool failure code, when known. */
export function failureHintFor(code: string | undefined): string | undefined {
  return code === undefined ? undefined : TOOL_FAILURE_HINTS[code]
}

interface RouteSelection {
  readonly provider: string
  readonly model: string
}

interface LlmCapabilityLike {
  resolveModelInfo(provider: string, model: string, signal?: AbortSignal): Promise<{ readonly inputModalities?: readonly string[] }>
}

interface RestrictableToolsLike {
  restrict(filter: { readonly deny?: readonly string[] }): () => void
  get?(name: string, scope?: unknown): unknown
  getAll?(scope?: unknown): readonly { readonly name?: string }[]
}

interface AgentScopeLike {
  get?(name: string, strict?: boolean): unknown
}

interface AgentLike {
  readonly ctx?: AgentScopeLike
  readonly model?: { current(): RouteSelection | undefined }
  readonly session?: object
}

interface GateState {
  readonly agent: Agent
  generation: number
  routeKey?: string
  release?: () => void
  disposed: boolean
}

function readRoute(agent: Agent): RouteSelection | undefined {
  try {
    const selected = (agent as AgentLike).model?.current?.()
    if (selected === undefined || typeof selected.provider !== 'string' || typeof selected.model !== 'string') return undefined
    return selected
  } catch {
    return undefined
  }
}

function agentTools(agent: Agent): RestrictableToolsLike | undefined {
  const scope = (agent as AgentLike).ctx
  if (scope === undefined || typeof scope.get !== 'function') return undefined
  try {
    const tools = scope.get('tools', false)
    return tools !== null && typeof tools === 'object' && typeof (tools as RestrictableToolsLike).restrict === 'function'
      ? tools as RestrictableToolsLike
      : undefined
  } catch {
    return undefined
  }
}

function releaseGate(state: GateState): void {
  const release = state.release
  state.release = undefined
  if (release === undefined) return
  try {
    release()
  } catch {
    // The Agent scope may already be disposing; its own unwind owns the disposer too.
  }
}

function applyGate(state: GateState, imageCapable: boolean, logger: LoggerLike, routeKey: string): boolean {
  if (state.disposed) return true
  if (imageCapable) {
    releaseGate(state)
    return true
  }
  if (state.release !== undefined) return true
  const tools = agentTools(state.agent)
  if (tools === undefined) return false
  const deny = presentImageTools(tools, state.agent)
  if (deny === undefined || deny.length === 0) return false
  try {
    state.release = tools.restrict({ deny })
    logger.debug?.(`dsh-pi: hid image input tools for ${routeKey}`)
    return true
  } catch (error: unknown) {
    logger.warn?.(`dsh-pi: could not hide image input tools for ${routeKey}: ${messageOf(error)}`)
    return false
  }
}

/** Prefer restricting only tools the registry currently offers, so registries that reject unknown deny names stay compatible. */
function presentImageTools(tools: RestrictableToolsLike, agent: Agent): readonly string[] | undefined {
  if (typeof tools.get !== 'function' && typeof tools.getAll !== 'function') return IMAGE_INPUT_TOOLS
  const present: string[] = []
  for (const name of IMAGE_INPUT_TOOLS) {
    try {
      const offered = typeof tools.get === 'function'
        ? tools.get(name, agent) !== undefined
        : tools.getAll?.(agent)?.some(tool => tool.name === name) === true
      if (offered) present.push(name)
    } catch {
      return undefined
    }
  }
  return present
}

function hasRecoveryHint(content: readonly ContentBlock[]): boolean {
  return content.some(block => block.type === 'text' && block.text.includes('Recovery:'))
}

/**
 * Install the model-capability tool restriction and failed-edit recovery hints.
 * Every listener is soft: missing services and malformed Agents degrade to no
 * change instead of failing activation or a tool call.
 * @param ctx - host row activation context.
 * @param logger - host logger for soft warnings.
 */
export function registerToolGuardrails(ctx: Context, logger: LoggerLike): void {
  const states = new WeakMap<Session, GateState>()
  const active = new Set<GateState>()

  const refresh = async (state: GateState, signal?: AbortSignal, force = false): Promise<undefined> => {
    const route = readRoute(state.agent)
    if (route === undefined) return undefined
    const routeKey = `${route.provider}/${route.model}`
    if (!force && state.routeKey === routeKey) return undefined
    const generation = ++state.generation
    const llm = getService<LlmCapabilityLike>(ctx, 'llm')
    if (llm === undefined || typeof llm.resolveModelInfo !== 'function') return undefined
    let info: { readonly inputModalities?: readonly string[] } | undefined
    try {
      info = await llm.resolveModelInfo(route.provider, route.model, signal)
    } catch (error: unknown) {
      logger.debug?.(`dsh-pi: image capability check skipped for ${routeKey}: ${messageOf(error)}`)
      return undefined
    }
    if (state.disposed || generation !== state.generation) return undefined
    if (applyGate(state, routeSupportsImages(info?.inputModalities), logger, routeKey)) state.routeKey = routeKey
    return undefined
  }

  ctx.on('agent/created', ({ agent, signal }): Promise<undefined> | undefined => {
    if (agent === null || typeof agent !== 'object' || agent.session === undefined) return undefined
    const session = agent.session as Session
    const existing = states.get(session)
    if (existing !== undefined) return refresh(existing, signal)
    const state: GateState = { agent, generation: 0, disposed: false }
    states.set(session, state)
    active.add(state)
    return refresh(state, signal)
  })

  ctx.on('agent/disposed', ({ agent }): undefined => {
    const session = agent?.session as Session | undefined
    if (session === undefined) return undefined
    const state = states.get(session)
    if (state === undefined) return undefined
    states.delete(session)
    active.delete(state)
    state.disposed = true
    releaseGate(state)
    return undefined
  })

  ctx.on('session/event', (session, event): undefined => {
    if (event.type !== 'model/selection') return undefined
    const state = states.get(session)
    if (state !== undefined) void refresh(state)
    return undefined
  })

  ctx.on('llm/adapters-updated', (): undefined => {
    for (const state of active) void refresh(state, undefined, true)
    return undefined
  })

  ctx.on('tools/post-execute', async (_exec, result: Readonly<ToolExecutionResult>, next): Promise<PostToolDecision> => {
    const decision = await next()
    if (decision.kind !== 'accept' || !result.isError) return decision
    if ('value' in decision) return decision
    const hint = failureHintFor(result.error.info?.code)
    if (hint === undefined) return decision
    const content = ('content' in decision && decision.content !== undefined ? decision.content : result.content)
    if (hasRecoveryHint(content)) return decision
    const additionalContexts = decision.additionalContexts
    return {
      kind: 'accept',
      content: [...content, { type: 'text', text: `\n\n${hint}` }],
      ...additionalContexts === undefined ? {} : { additionalContexts },
    }
  })
}
