/**
 * Conditional rules: `[when: term|term]` entries outside the always-on prompt.
 *
 * Unconditional rules are injected by the system-prompt section. A
 * conditional rule stays out of that section and is injected as a hidden
 * notice only on a step whose admitted user text contains one of its
 * case-insensitive terms. This is the small, host-independent slice of
 * oh-my-pi's rulebook matching: no regex, no globs, no mid-stream abort.
 *
 * @module dsh-pi/conditional-rules
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import { MessageId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm/message'
import type { ResolvedConfig } from '../shared/config/config.js'
import type { LoggerLike } from '../shared/contracts/contracts.js'
import type { AgentMessageLike, PreStepDecisionLike, PreStepPayloadLike } from '../shared/contracts/events.js'
import { loadRules, type Rule, type RuleSet } from './rules.js'

/** Producer source stamped on conditional-rule notices. */
export const CONDITIONAL_NOTICE_SOURCE = 'dsh-pi-conditional-rule'

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    'dsh-pi-conditional-rule': {
      readonly kind: 'dsh-pi-conditional-rule'
      readonly form: 'notice'
      readonly summary: string
      readonly terms: readonly string[]
    }
  }
}

/** Most conditional notices injected on one step. */
export const MAX_CONDITIONAL_NOTICES = 20

/** One rule matched by a term. */
export interface ConditionalMatch {
  readonly rule: Rule
  readonly term: string
}

/** A hidden, user-attributed conditional-rule notice. */
export interface ConditionalNotice {
  readonly id: MessageId
  readonly role: 'user'
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  readonly source: {
    readonly kind: typeof CONDITIONAL_NOTICE_SOURCE
    readonly form: 'notice'
    readonly summary: string
    readonly terms: readonly string[]
  }
}

/**
 * Match conditional rules against one step's admitted prose.
 * @param set - loaded rules.
 * @param text - combined admitted user text.
 * @returns matched rules in file order, deduplicated and capped.
 */
export function matchConditionalRules(set: RuleSet, text: string): ConditionalMatch[] {
  const haystack = text.toLowerCase()
  if (haystack === '') return []
  const matches: ConditionalMatch[] = []
  const seen = new Set<string>()
  for (const rule of set.all) {
    if (rule.when === undefined || rule.when.length === 0) continue
    if (seen.has(rule.text)) continue
    const term = rule.when.find(candidate => haystack.includes(candidate))
    if (term === undefined) continue
    seen.add(rule.text)
    matches.push({ rule, term })
    if (matches.length >= MAX_CONDITIONAL_NOTICES) break
  }
  return matches
}

/**
 * Build one hidden notice for a matched conditional rule.
 * @param match - matched rule and term.
 * @returns a frozen user-role message.
 */
export function createConditionalNotice(match: ConditionalMatch): ConditionalNotice {
  const rule = match.rule
  const text = rule.body.replace(/<\/system-reminder>/giu, '<\\/system-reminder>')
  return Object.freeze({
    id: MessageId(randomUUID()),
    role: 'user',
    content: Object.freeze([
      Object.freeze({
        type: 'text' as const,
        text: `<system-reminder>\nConditional dsh-pi rule (matched "${match.term}"):\n${text}\n</system-reminder>`,
      }),
    ]),
    source: Object.freeze({
      kind: CONDITIONAL_NOTICE_SOURCE,
      form: 'notice' as const,
      summary: `rule · ${match.term}`,
      terms: rule.when ?? Object.freeze([match.term]),
    }),
  })
}

/**
 * Install the pre-step listener. It appends notices after `next()` so it
 * composes with DSH's own providers and the magic-keyword listener.
 * @param ctx - host row activation.
 * @param config - resolved plugin config.
 * @param logger - host logger for soft warnings.
 * @returns a disposer, or undefined when rules are disabled or registration failed.
 */
export function registerConditionalRules(
  ctx: Context,
  config: ResolvedConfig,
  logger: LoggerLike,
): (() => void) | undefined {
  if (!config.rules) return undefined
  try {
    return ctx.on('agent/pre-step', async (
      payload: PreStepPayloadLike,
      next: () => Promise<PreStepDecision>,
    ): Promise<PreStepDecision> => {
      const decision = await next()
      if (decision.kind === 'reject') return decision
      try {
        const text = payload.messages
          .filter(message => message.source?.kind === 'user')
          .map(textOf)
          .join('\n')
        if (text.trim() === '') return decision
        const matches = matchConditionalRules(loadRules(config, sessionCwd(payload.agent)), text)
        if (matches.length === 0) return decision
        return {
          ...decision,
          messages: [...(decision.messages ?? []), ...matches.map(createConditionalNotice)],
        }
      } catch (error) {
        logger.warn?.(`dsh-pi: conditional rule notice skipped: ${error instanceof Error ? error.message : String(error)}`)
        return decision
      }
    })
  } catch (error) {
    logger.warn?.(`dsh-pi: conditional rules could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

function sessionCwd(agent: unknown): string {
  const record = typeof agent === 'object' && agent !== null ? agent as Record<string, unknown> : undefined
  const session = typeof record?.session === 'object' && record.session !== null
    ? record.session as Record<string, unknown>
    : undefined
  const header = typeof session?.header === 'object' && session.header !== null
    ? session.header as Record<string, unknown>
    : undefined
  return typeof header?.cwd === 'string' && header.cwd.trim() !== '' ? header.cwd : process.cwd()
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
