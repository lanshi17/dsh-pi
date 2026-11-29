/**
 * oh-my-pi magic keywords: `ultrathink`, `chillax`, `orchestrate` and
 * `workflowz`.
 *
 * A keyword is plain prose in a user prompt. When the agent is about to take
 * a step, this listener appends one hidden, user-attributed notice for the
 * turn — the same shape oh-my-pi injects. The visible word stays in the
 * transcript and the notice is never persisted as a normal prompt.
 *
 * Matching is deliberately narrow: lowercase, standalone prose, outside
 * fenced and inline code. File names (`ultrathink.ts`), symbol references and
 * call syntax do not trigger.
 *
 * @module dsh-pi/magic-keywords
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from './config.js'
import type { LoggerLike, ToolCatalogLike } from './contracts.js'
import type { AgentMessageLike, PreStepDecisionLike, PreStepPayloadLike } from './events.js'
import { getService } from './services.js'

/** Keywords implemented by dsh-pi. */
export const MAGIC_KEYWORDS = ['ultrathink', 'chillax', 'orchestrate', 'workflowz'] as const
/** One supported keyword. */
export type MagicKeyword = (typeof MAGIC_KEYWORDS)[number]

/** Tools whose presence makes `orchestrate` actionable. */
const ORCHESTRATION_TOOLS: ReadonlySet<string> = new Set(['subagent', 'workflow', 'task'])
/** Tools whose presence makes `workflowz` actionable. */
const WORKFLOW_TOOLS: ReadonlySet<string> = new Set(['workflow'])

/** Producer source stamped on every injected notice. */
const NOTICE_SOURCE = 'dsh-pi-magic-keyword'

/** One-line account shown by a `notice` context row. */
const SUMMARIES: Readonly<Record<MagicKeyword, string>> = Object.freeze({
  ultrathink: 'ultrathink · extended reasoning requested',
  chillax: 'chillax · brief reasoning requested',
  orchestrate: 'orchestrate · parallel delegation requested',
  workflowz: 'workflowz · deterministic workflow requested',
})

const NOTICES: Readonly<Record<MagicKeyword, string>> = Object.freeze({
  ultrathink: [
    'The user wrote "ultrathink".',
    '',
    'Use extended reasoning before acting: restate the goal and its constraints, enumerate the failure modes, compare at least two plausible approaches, and only then choose one. Verify the result before claiming it. Do not narrate the reasoning step by step — the extra depth is for the work, not for ceremony.',
  ].join('\n'),
  chillax: [
    'The user wrote "chillax".',
    '',
    'Keep the reasoning brief and the change minimal. Answer the actual question, do not widen the scope, do not add speculative abstractions, and do not narrate effort. If the request is genuinely one line, make it one line.',
  ].join('\n'),
  orchestrate: [
    'The user wrote "orchestrate".',
    '',
    'Treat the request as an orchestration, not a single-agent pass. Scope the complete task first, split off substantial independent slices, and delegate those slices in parallel with the available subagent/workflow tools when they share no state. Verify each phase before moving on, keep context-critical work local, and continue until the whole request is complete.',
  ].join('\n'),
  workflowz: [
    'The user wrote "workflowz".',
    '',
    'Plan this as a deterministic workflow instead of ad-hoc sequential calls. Use the workflow tool to script it: define the item list, the per-item stages, the phase boundaries, and the check each phase must pass. Prefer a pipeline for independent items and use a barrier only when a stage genuinely needs every prior result. Keep the workflow result structured so the final answer can cite the phases and their evidence.',
  ].join('\n'),
})

/** A message this listener can safely inject. */
export interface InjectedNotice {
  readonly id: string
  readonly role: 'user'
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  readonly source: {
    readonly kind: typeof NOTICE_SOURCE
    readonly keyword: MagicKeyword
    readonly form: 'notice'
    readonly summary: string
  }
}

/**
 * Strip the regions oh-my-pi excludes from keyword matching: fenced code
 * blocks, inline code spans, and HTML comments.
 * @param text - raw prompt text.
 * @returns text with code and comments blanked out.
 */
export function stripCodeRegions(text: string): string {
  return text
    .replace(/```[\s\S]*?```/gu, ' ')
    .replace(/~~~[\s\S]*?~~~/gu, ' ')
    .replace(/`[^`\n]*`/gu, ' ')
    .replace(/<!--[\s\S]*?-->/gu, ' ')
}

/**
 * Recognize the supported keywords in one prompt. Every recognized, enabled
 * keyword is returned; the `chillax`-over-`ultrathink` conflict is resolved
 * by {@link noticesFor}, because it is a reasoning-mode conflict rather than
 * a matching rule.
 * @param text - one user message's text.
 * @param enabled - keywords the caller accepts; defaults to all of them.
 * @returns the recognized keywords, deduplicated, in a fixed order.
 */
export function detectMagicKeywords(
  text: string,
  enabled: readonly MagicKeyword[] = MAGIC_KEYWORDS,
): MagicKeyword[] {
  const prose = stripCodeRegions(text)
  const accepted = new Set(enabled)
  const found: MagicKeyword[] = []
  for (const keyword of MAGIC_KEYWORDS) {
    if (!accepted.has(keyword)) continue
    // Standalone prose only: a keyword inside a word, path, symbol reference,
    // file name, or call expression is not a request. A trailing sentence
    // period is fine; `ultrathink.ts` is not.
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_./\\\\:()$-])${keyword}(?![A-Za-z0-9_/\\\\:()$-]|\\.[A-Za-z0-9])`,
      'u',
    )
    if (pattern.test(prose)) found.push(keyword)
  }
  return found
}

/**
 * Build one injected notice.
 * @param keyword - the recognized keyword.
 * @returns a frozen user-role message carrying the notice.
 */
export function createNotice(keyword: MagicKeyword): InjectedNotice {
  const notice: InjectedNotice = {
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text' as const, text: `<system-reminder>\n${NOTICES[keyword]}\n</system-reminder>` })]),
    source: Object.freeze({
      kind: NOTICE_SOURCE,
      keyword,
      form: 'notice' as const,
      summary: SUMMARIES[keyword],
    }),
  }
  return Object.freeze(notice)
}

/** Which tool-gated keywords the current step can act on. */
export interface KeywordAvailability {
  readonly orchestrate?: boolean
  readonly workflowz?: boolean
}

/**
 * Find the notices a step's admitted user messages earned.
 * @param messages - the messages admitted for this step.
 * @param config - resolved plugin config.
 * @param availability - which tool-gated keywords are actionable this step.
 * @returns one notice per recognized, enabled and actionable keyword.
 */
export function noticesFor(
  messages: readonly AgentMessageLike[],
  config: ResolvedConfig,
  availability: KeywordAvailability = {},
): InjectedNotice[] {
  if (!config.magicKeywords) return []
  const enabled = new Set<MagicKeyword>()
  if (config.magicKeywordsUltrathink) enabled.add('ultrathink')
  if (config.magicKeywordsChillax) enabled.add('chillax')
  if (config.magicKeywordsOrchestrate && availability.orchestrate === true) enabled.add('orchestrate')
  if (config.magicKeywordsWorkflowz && availability.workflowz === true) enabled.add('workflowz')
  if (enabled.size === 0) return []
  const found = new Set<MagicKeyword>()
  for (const message of messages) {
    if (message.source?.kind !== 'user') continue
    for (const keyword of detectMagicKeywords(textOf(message), [...enabled])) {
      found.add(keyword)
    }
  }
  // `chillax` cancels the extended-reasoning mode; delegation keywords still
  // apply, so "chillax, orchestrate this" stays a terse orchestration.
  if (found.has('chillax')) found.delete('ultrathink')
  return [...found].map(createNotice)
}

/**
 * Install the pre-step listener. A host without the agent loop never fires
 * the event; a malformed payload is ignored rather than breaking the step.
 * @param ctx - the host row activation.
 * @param config - resolved plugin config.
 * @param logger - host logger for soft warnings.
 * @returns a disposer, or undefined when the listener could not be installed.
 */
export function registerMagicKeywords(
  ctx: Context,
  config: ResolvedConfig,
  logger: LoggerLike,
): (() => void) | undefined {
  if (!config.magicKeywords) return undefined
  try {
    return ctx.on('agent/pre-step', async (
      payload: PreStepPayloadLike,
      next: () => Promise<PreStepDecisionLike>,
    ): Promise<PreStepDecisionLike> => {
      const decision = await next()
      if (decision.kind === 'reject') return decision
      try {
        const notices = noticesFor(payload.messages, config, availabilityFor(ctx, config, payload))
        if (notices.length === 0) return decision
        return { ...decision, messages: [...(decision.messages ?? []), ...notices] }
      } catch (error) {
        logger.warn?.(`dsh-pi: magic keyword notice skipped: ${error instanceof Error ? error.message : String(error)}`)
        return decision
      }
    })
  } catch (error) {
    logger.warn?.(`dsh-pi: magic keywords could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

/** Map a visible tool-name list to the tool-gated keyword availability. */
export function keywordAvailability(names: readonly string[]): KeywordAvailability {
  return {
    orchestrate: names.some(name => ORCHESTRATION_TOOLS.has(name)),
    workflowz: names.some(name => WORKFLOW_TOOLS.has(name)),
  }
}

/**
 * Resolve which tool-gated keywords this step can act on. The tools registry
 * is touched only when a prompt actually names one of them, so the common
 * path never pays for the probe.
 * @param ctx - host row activation.
 * @param config - resolved plugin config.
 * @param payload - the pre-step payload.
 * @returns the availability flags `noticesFor` consumes.
 */
function availabilityFor(ctx: Context, config: ResolvedConfig, payload: PreStepPayloadLike): KeywordAvailability {
  if (!config.magicKeywords) return {}
  const wantsOrchestrate = config.magicKeywordsOrchestrate && namedByUser(payload, 'orchestrate')
  const wantsWorkflowz = config.magicKeywordsWorkflowz && namedByUser(payload, 'workflowz')
  if (!wantsOrchestrate && !wantsWorkflowz) return {}
  const availability = keywordAvailability(visibleToolNames(ctx, payload.agent))
  return {
    orchestrate: wantsOrchestrate && availability.orchestrate === true,
    workflowz: wantsWorkflowz && availability.workflowz === true,
  }
}

function namedByUser(payload: PreStepPayloadLike, keyword: MagicKeyword): boolean {
  return payload.messages.some(message =>
    message.source?.kind === 'user' && detectMagicKeywords(textOf(message), [keyword]).includes(keyword))
}

function visibleToolNames(ctx: Context, agent: unknown): string[] {
  const tools = getService<ToolCatalogLike>(ctx, 'tools')
  if (tools === undefined) return []
  try {
    return tools.schemas(agent).flatMap(schema => (schema.name === undefined ? [] : [schema.name]))
  } catch {
    return []
  }
}

function textOf(message: AgentMessageLike): string {
  const content = message.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block === 'string') {
      parts.push(block)
      continue
    }
    if (typeof block !== 'object' || block === null) continue
    const record = block as Record<string, unknown>
    if (record.type === 'text' && typeof record.text === 'string') parts.push(record.text)
  }
  return parts.join('\n')
}
