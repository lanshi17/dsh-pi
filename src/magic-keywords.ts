/**
 * oh-my-pi magic keywords: `ultrathink`, `chillax`, `orchestrate`, `workflowz`
 * and `jevify`.
 *
 * A keyword is plain prose in a user prompt. When the agent is about to take
 * a step, this listener appends one hidden, user-attributed notice for the
 * turn — the same shape oh-my-pi injects. The visible word stays in the
 * transcript and the notice is never persisted as a normal prompt.
 *
 * Matching mirrors oh-my-pi's matcher: lowercase only, standalone prose,
 * outside fenced and inline code and outside HTML/XML sections. File names
 * (`ultrathink.ts`), symbol references (`foo::chillax`) and call syntax
 * (`chillax()`) do not trigger.
 *
 * @module dsh-pi/magic-keywords
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import { MessageId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm/message'
import type { ResolvedConfig } from './config.js'
import type { LoggerLike, ToolCatalogLike } from './contracts.js'
import type { AgentMessageLike, PreStepDecisionLike, PreStepPayloadLike } from './events.js'
import { getService } from './services.js'

/** Keywords implemented by dsh-pi. */
export const MAGIC_KEYWORDS = ['ultrathink', 'chillax', 'orchestrate', 'workflowz', 'jevify'] as const
/** One supported keyword. */
export type MagicKeyword = (typeof MAGIC_KEYWORDS)[number]

/** Tools whose presence makes `orchestrate` actionable. */
const ORCHESTRATION_TOOLS: ReadonlySet<string> = new Set(['subagent', 'subagent_fork', 'workflow', 'task'])
/** Tools whose presence makes `workflowz` actionable. */
const WORKFLOW_TOOLS: ReadonlySet<string> = new Set(['workflow'])
/** Tools whose presence makes `jevify` actionable: batch execution or delegation. */
const BATCH_TOOLS: ReadonlySet<string> = new Set(['run_code', 'subagent', 'subagent_fork', 'workflow'])

/** Producer source stamped on every injected notice. */
const NOTICE_SOURCE = 'dsh-pi-magic-keyword'

declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    'dsh-pi-magic-keyword': {
      readonly kind: 'dsh-pi-magic-keyword'
      readonly keyword: MagicKeyword
      readonly form: 'notice'
      readonly summary: string
    }
  }
}

/** One-line account shown by a `notice` context row. */
const SUMMARIES: Readonly<Record<MagicKeyword, string>> = Object.freeze({
  ultrathink: 'ultrathink · extended reasoning requested',
  chillax: 'chillax · brief reasoning requested',
  orchestrate: 'orchestrate · parallel delegation requested',
  workflowz: 'workflowz · deterministic workflow requested',
  jevify: 'jevify · bulk classification requested',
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
  jevify: [
    'The user wrote "jevify".',
    '',
    'Treat this as a bulk classification, not a one-by-one review. Before touching the data, freeze the question, the yes/no (or bucket) rubric, the cheap pre-filter, and the escalation threshold. Then judge every item in one batch — with the available batch or delegation tooling — and read the full evidence only for the items the batch flags. Report the counts and the exact rule you applied; never silently redefine the rubric mid-run.',
  ].join('\n'),
})

/** A message this listener can safely inject. */
export interface InjectedNotice {
  readonly id: MessageId
  readonly role: 'user'
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  readonly source: {
    readonly kind: typeof NOTICE_SOURCE
    readonly keyword: MagicKeyword
    readonly form: 'notice'
    readonly summary: string
  }
}

/** Markdown fence opener, matching oh-my-pi's scanner: up to 3 spaces, 3+ markers. */
const FENCE_RE = /^( {0,3})([`~]{3,})/u

/** HTML/XML tag name, sticky so it can probe one exact offset. */
const TAG_NAME = /[A-Za-z][A-Za-z0-9-]*/y

/**
 * Work budget for one mask pass. A prompt full of unclosed tags or inline-code
 * runs can make a naive "scan forward for the close" loop quadratic; the budget
 * caps the total characters scanned while leaving normal prompts untouched.
 */
interface MaskScanState {
  remaining: number
  readonly noBacktickAfter: Map<number, number>
}

/** Spend `count` scan steps; false once the budget is exhausted. */
function spendScan(state: MaskScanState, count = 1): boolean {
  state.remaining -= count
  return state.remaining >= 0
}

/** Characters that bind a magic keyword into an identifier or path segment. */
const LEFT_BOUNDARY = String.raw`(?<![\p{L}\p{N}_./\\-])(?<!::)`
/** Characters that cannot immediately follow a standalone magic keyword. */
const RIGHT_BOUNDARY = String.raw`(?![\p{L}\p{N}_/\\-])(?!\.[\p{L}\p{N}_-])(?!\()`

/** Non-global standalone-prose matcher per word, shared by detection paths. */
const matchers = new Map<MagicKeyword, RegExp>()

/**
 * Build the case-sensitive matcher for one keyword. The escaped word is
 * bounded so sentence punctuation and quotes may touch it while letters,
 * digits, identifiers, paths, extensions, `::` references and calls do not.
 * @param keyword - a supported keyword literal.
 * @returns the matcher to run against masked prose.
 */
function matcherFor(keyword: MagicKeyword): RegExp {
  let matcher = matchers.get(keyword)
  if (matcher === undefined) {
    const escaped = keyword.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&')
    matcher = new RegExp(`${LEFT_BOUNDARY}${escaped}${RIGHT_BOUNDARY}`, 'u')
    matchers.set(keyword, matcher)
  }
  return matcher
}

/**
 * Index just past the run of backticks beginning at `i`.
 * @param text - source text.
 * @param i - first backtick.
 * @param n - text length.
 * @returns the index just past the run.
 */
function backtickRunEnd(text: string, i: number, n: number): number {
  let j = i
  while (j < n && text[j] === '`') j++
  return j
}

/**
 * Find the closing backtick run that matches an opening run of `runLen`
 * backticks, scanning from `from`.
 * @param text - source text.
 * @param from - first index to inspect.
 * @param n - text length.
 * @param runLen - opening run length.
 * @param masked - positions already masked by an earlier phase.
 * @returns the index just past the closing run, or -1 when unmatched.
 */
function findBacktickClose(
  text: string,
  from: number,
  n: number,
  runLen: number,
  masked: Uint8Array,
  state: MaskScanState,
): number {
  const failedAfter = state.noBacktickAfter.get(runLen)
  if (failedAfter !== undefined && from >= failedAfter) return -1
  let k = from
  while (k < n) {
    if (!spendScan(state)) return -2
    if (masked[k]) {
      k++
      continue
    }
    if (text[k] === '`') {
      const end = backtickRunEnd(text, k, n)
      if (end - k === runLen) return end
      k = end
      continue
    }
    k++
  }
  // A run that fails to find its close makes every later opening of the same
  // length a guaranteed miss (backticks do not nest), so record the position.
  state.noBacktickAfter.set(runLen, Math.min(failedAfter ?? Number.POSITIVE_INFINITY, from))
  return -1
}

/**
 * Index of the `>` that closes a tag whose attributes begin at `j`.
 * @param text - source text.
 * @param j - first character after the tag name.
 * @param n - text length.
 * @returns the closing `>` index, or -1 when malformed.
 */
function findTagEnd(text: string, j: number, n: number): number {
  let quote = ''
  for (let k = j; k < n; k++) {
    const ch = text[k]
    if (quote !== '') {
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '>') return k
    if (ch === '<') return -1
  }
  return -1
}

/**
 * Locate the `</name>` that balances an opening `<name>` at `start`, counting
 * nested same-name tags.
 * @param text - source text.
 * @param start - first index after the opening tag.
 * @param n - text length.
 * @param name - the opening tag name.
 * @param masked - positions already masked by an earlier phase.
 * @returns the index just past the matching close tag, or -1 when unclosed.
 */
function findMatchingClose(
  text: string,
  start: number,
  n: number,
  name: string,
  masked: Uint8Array,
  state: MaskScanState,
): number {
  const lower = name.toLowerCase()
  let depth = 1
  let k = start
  while (k < n) {
    if (!spendScan(state)) return -2
    if (masked[k] || text[k] !== '<') {
      k++
      continue
    }
    let m = k + 1
    let closing = false
    if (text[m] === '/') {
      closing = true
      m++
    }
    TAG_NAME.lastIndex = m
    const match = TAG_NAME.exec(text)
    if (!match) {
      k++
      continue
    }
    const gt = findTagEnd(text, TAG_NAME.lastIndex, n)
    if (gt < 0) {
      k++
      continue
    }
    if (match[0].toLowerCase() === lower) {
      if (closing) {
        depth--
        if (depth === 0) return gt + 1
      } else if (text[gt - 1] !== '/') {
        depth++
      }
    }
    k = gt + 1
  }
  return -1
}

/**
 * Mask the HTML/XML construct beginning at `<`: a comment, a self-closing or
 * closing tag (the tag alone), or an opening tag together with the content
 * through its matching close tag.
 * @param text - source text.
 * @param i - index of `<`.
 * @param n - text length.
 * @param masked - mutable mask.
 * @returns the index just past the masked region, or `i` for a stray `<`.
 */
function maskTagAt(text: string, i: number, n: number, masked: Uint8Array, state: MaskScanState): number {
  if (text.startsWith('<!--', i)) {
    const end = text.indexOf('-->', i + 4)
    const stop = end < 0 ? n : end + 3
    for (let p = i; p < stop; p++) masked[p] = 1
    return stop
  }
  let j = i + 1
  let closing = false
  if (text[j] === '/') {
    closing = true
    j++
  }
  TAG_NAME.lastIndex = j
  const match = TAG_NAME.exec(text)
  if (!match) return i
  const gt = findTagEnd(text, TAG_NAME.lastIndex, n)
  if (gt < 0) return i
  const tagEnd = gt + 1
  const selfClosing = text[gt - 1] === '/'
  for (let p = i; p < tagEnd; p++) masked[p] = 1
  if (closing || selfClosing) return tagEnd
  const close = findMatchingClose(text, tagEnd, n, match[0], masked, state)
  if (close < 0) return tagEnd
  for (let p = tagEnd; p < close; p++) masked[p] = 1
  return close
}

/**
 * Return a length-preserving copy of `text` where every character inside a
 * non-prose region is replaced by a space (newlines preserved). Non-prose
 * regions are markdown fences, inline code spans, and HTML/XML tags together
 * with the content they enclose.
 *
 * The length is preserved so a matcher run against the mask reports indices
 * that still address the original text.
 * @param text - raw prompt text.
 * @returns the masked copy.
 */
export function maskNonProse(text: string): string {
  if (!text.includes('`') && !text.includes('<') && !text.includes('~~~')) return text
  const n = text.length
  const masked = new Uint8Array(n)
  const state: MaskScanState = {
    // Normal prompts spend far less than this; the floor keeps a small prompt
    // with several short elements exact. The multiplier keeps the bound linear.
    remaining: Math.max(100_000, n * 4),
    noBacktickAfter: new Map(),
  }

  // Fenced code blocks, line by line.
  let fenceChar = ''
  let fenceLen = 0
  let lineStart = 0
  while (lineStart <= n) {
    let newline = text.indexOf('\n', lineStart)
    if (newline < 0) newline = n
    const line = text.slice(lineStart, newline)
    const open = FENCE_RE.exec(line)
    if (fenceChar !== '') {
      for (let p = lineStart; p < newline; p++) masked[p] = 1
      // A closing fence is the same char, at least as long, with nothing else.
      if (
        open
        && open[2]?.[0] === fenceChar
        && (open[2]?.length ?? 0) >= fenceLen
        && line.slice((open[1]?.length ?? 0) + (open[2]?.length ?? 0)).trim() === ''
      ) {
        fenceChar = ''
        fenceLen = 0
      }
    } else if (open) {
      const marker = open[2] ?? ''
      const ch = marker[0] ?? ''
      // A backtick fence's info string may not contain a backtick.
      if (!(ch === '`' && line.slice((open[1]?.length ?? 0) + marker.length).includes('`'))) {
        fenceChar = ch
        fenceLen = marker.length
        for (let p = lineStart; p < newline; p++) masked[p] = 1
      }
    }
    if (newline === n) break
    lineStart = newline + 1
  }

  // Inline code spans and HTML/XML, over not-yet-masked regions.
  let i = 0
  while (i < n) {
    if (masked[i]) {
      i++
      continue
    }
    const ch = text[i]
    if (ch === '`') {
      const runEnd = backtickRunEnd(text, i, n)
      const close = findBacktickClose(text, runEnd, n, runEnd - i, masked, state)
      if (close >= 0) {
        for (let p = i; p < close; p++) masked[p] = 1
        i = close
      } else {
        i = runEnd
      }
      continue
    }
    if (ch === '<') {
      const end = maskTagAt(text, i, n, masked, state)
      i = end > i ? end : i + 1
      continue
    }
    i++
  }

  const characters = text.split('')
  for (let p = 0; p < n; p++) {
    if (masked[p] && characters[p] !== '\n') characters[p] = ' '
  }
  return characters.join('')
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
  const accepted = new Set(enabled)
  const candidates = MAGIC_KEYWORDS.filter(keyword => accepted.has(keyword) && text.includes(keyword))
  if (candidates.length === 0) return []
  const prose = maskNonProse(text)
  const found: MagicKeyword[] = []
  for (const keyword of candidates) {
    if (matcherFor(keyword).test(prose)) found.push(keyword)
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
    id: MessageId(randomUUID()),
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
  readonly jevify?: boolean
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
  if (config.magicKeywordsJevify && availability.jevify === true) enabled.add('jevify')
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
      next: () => Promise<PreStepDecision>,
    ): Promise<PreStepDecision> => {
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
    jevify: names.some(name => BATCH_TOOLS.has(name)),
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
  const wantsJevify = config.magicKeywordsJevify && namedByUser(payload, 'jevify')
  if (!wantsOrchestrate && !wantsWorkflowz && !wantsJevify) return {}
  const availability = keywordAvailability(visibleToolNames(ctx, payload.agent))
  return {
    orchestrate: wantsOrchestrate && availability.orchestrate === true,
    workflowz: wantsWorkflowz && availability.workflowz === true,
    jevify: wantsJevify && availability.jevify === true,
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
