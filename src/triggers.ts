/**
 * Declarative inbound task triggers.
 *
 * Trigger rules match normalized {@link InboundTask} fields (source, event,
 * level, tags, mentions, chat metadata, title/prompt substrings, id prefix)
 * and choose one outcome: enqueue with an optional static prompt template,
 * selected reply policy, or ignore. Rules evaluate in configuration order;
 * the first matching enabled rule wins. Prompt templates live in
 * `prompts/<name>.md` and accept the same project/user overlay overrides as
 * every other dsh-pi prompt asset.
 *
 * @module dsh-pi/triggers
 */

import { resolvePromptAsset, type PromptOverlayDirs } from './prompts.js'
import type { InboundReplyTarget, InboundTask } from './tasks.js'

/** Rule actions: enqueue the task or ignore the event. */
export const TRIGGER_ACTIONS = ['enqueue', 'ignore'] as const
export type TriggerAction = typeof TRIGGER_ACTIONS[number]

/** Reply policy for a matched task. */
export const TRIGGER_REPLY_POLICIES = ['origin', 'none', 'notify'] as const
export type TriggerReplyPolicy = typeof TRIGGER_REPLY_POLICIES[number]

/** Declarative match conditions; all present conditions must match. */
export interface TriggerWhenConfig {
  /** Allowed task sources (webhook, feishu, notify-websocket, ...). */
  readonly sources?: readonly string[]
  /** Allowed `metadata.event` values. */
  readonly events?: readonly string[]
  /** Allowed notification levels (`info`/`success`/`warning`/`error`). */
  readonly levels?: readonly string[]
  /** At least one task tag must be present. */
  readonly tagsAny?: readonly string[]
  /** Every listed tag must be present. */
  readonly tagsAll?: readonly string[]
  /** At least one mention must be present. */
  readonly mentionsAny?: readonly string[]
  /** Allowed `metadata.chatId` values. */
  readonly chatIds?: readonly string[]
  /** Allowed `metadata.chatType` values (`p2p`/`group`). */
  readonly chatTypes?: readonly string[]
  /** Case-insensitive title substring. */
  readonly titleContains?: string
  /** Prompt substring. */
  readonly promptContains?: string
  /** Event id prefix. */
  readonly idPrefix?: string
  /** Exact `metadata.*` matches (values compared as strings). */
  readonly metadata?: Readonly<Record<string, string>>
}

/** One declarative trigger rule. */
export interface TriggerRuleConfig {
  /** Stable rule id reported in logs and task metadata. */
  readonly id?: string
  /** Disabled rules are skipped; default true. */
  readonly enabled?: boolean
  /** Match conditions; omitted matches every inbound task. */
  readonly when?: TriggerWhenConfig
  /** `enqueue` (default) or `ignore`. */
  readonly action?: TriggerAction
  /** Entry under `prompts/` without `.md`; rendered with task variables. */
  readonly promptTemplate?: string
  /** Reply policy override: preserve origin (default), clear, or force notify. */
  readonly reply?: TriggerReplyPolicy
}

/** One routing decision. */
export type TriggerDecision =
  | { readonly action: 'ignore', readonly ruleId?: string }
  | {
      readonly action: 'enqueue'
      readonly ruleId?: string
      /** Rendered or original prompt; undefined means keep `task.prompt`. */
      readonly prompt?: string
      /** Reply target override; undefined leaves the task's target unchanged. */
      readonly replyTo?: InboundReplyTarget
    }

/** Template provenance shown in the events panel. */
export interface TriggerTemplateDescription {
  readonly source: 'project' | 'user' | 'packaged' | 'missing'
  readonly path?: string
}

/** One configured rule described for status panels. */
export interface TriggerRuleDescription {
  readonly index: number
  readonly id: string
  readonly enabled: boolean
  readonly action: TriggerAction
  readonly when?: TriggerWhenConfig
  readonly reply?: TriggerReplyPolicy
  readonly promptTemplate?: string
  readonly template?: TriggerTemplateDescription
}

function metadataString(task: InboundTask, key: string): string {
  const value = task.metadata?.[key]
  return typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
}

function includesAny(allowed: readonly string[] | undefined, value: string): boolean {
  if (allowed === undefined || allowed.length === 0) return true
  return allowed.includes(value)
}

/**
 * Whether a task matches all present trigger conditions.
 * @param when - declarative match conditions.
 * @param task - normalized inbound task.
 * @returns true when every present condition matches.
 */
export function matchesTriggerWhen(when: TriggerWhenConfig | undefined, task: InboundTask): boolean {
  if (when === undefined) return true
  if (!includesAny(when.sources, task.source)) return false
  if (!includesAny(when.events, metadataString(task, 'event'))) return false
  if (!includesAny(when.levels, task.level ?? '')) return false
  if (when.tagsAny !== undefined && when.tagsAny.length > 0) {
    if (!when.tagsAny.some(tag => task.tags?.includes(tag) === true)) return false
  }
  if (when.tagsAll !== undefined && when.tagsAll.length > 0) {
    if (!when.tagsAll.every(tag => task.tags?.includes(tag) === true)) return false
  }
  if (when.mentionsAny !== undefined && when.mentionsAny.length > 0) {
    if (!when.mentionsAny.some(mention => task.mentions?.includes(mention) === true)) return false
  }
  if (!includesAny(when.chatIds, metadataString(task, 'chatId'))) return false
  if (!includesAny(when.chatTypes, metadataString(task, 'chatType'))) return false
  if (when.titleContains !== undefined && when.titleContains !== '') {
    if (!(task.title ?? '').toLowerCase().includes(when.titleContains.toLowerCase())) return false
  }
  if (when.promptContains !== undefined && when.promptContains !== '') {
    if (!task.prompt.includes(when.promptContains)) return false
  }
  if (when.idPrefix !== undefined && when.idPrefix !== '') {
    if (!task.id.startsWith(when.idPrefix)) return false
  }
  if (when.metadata !== undefined) {
    for (const [key, expected] of Object.entries(when.metadata)) {
      const actual = task.metadata?.[key]
      if (actual === undefined || actual === null) return false
      if (typeof actual === 'object' && actual !== null) return false
      if (String(actual) !== expected) return false
    }
  }
  return true
}

/** Variables available to trigger prompt templates. */
export function triggerTemplateValues(task: InboundTask): Readonly<Record<string, string>> {
  return {
    source: task.source,
    id: task.id,
    title: task.title ?? '',
    prompt: task.prompt,
    event: metadataString(task, 'event'),
    level: task.level ?? '',
    tags: (task.tags ?? []).join(', '),
    mentions: (task.mentions ?? []).join(', '),
    chatId: metadataString(task, 'chatId'),
    chatType: metadataString(task, 'chatType'),
    userId: metadataString(task, 'userId'),
    messageId: metadataString(task, 'messageId'),
    metadata: (() => {
      try {
        return JSON.stringify(task.metadata ?? {}, null, 2)
      } catch {
        return '{}'
      }
    })(),
    receivedAt: task.receivedAt,
  }
}

/**
 * Render one packaged or overlaid prompt template with task variables.
 * @param template - prompt asset name below `prompts/`, without `.md`.
 * @param task - normalized task.
 * @param dirs - optional overlay directories; defaults to the active overlays.
 * @returns rendered prompt text.
 * @throws when the template asset does not exist.
 */
export function renderTriggerTemplate(template: string, task: InboundTask, dirs?: PromptOverlayDirs): string {
  const asset = resolvePromptAsset(template, dirs)
  if (asset === undefined) throw new Error(`Trigger prompt template prompts/${template}.md is missing`)
  let text = asset.content
  for (const [key, value] of Object.entries(triggerTemplateValues(task))) {
    text = text.replaceAll(`{{${key}}}`, value)
  }
  return text
}

/**
 * Evaluate ordered trigger rules for one task.
 * @param task - normalized inbound task.
 * @param rules - ordered declarative rules.
 * @param defaultAction - outcome when no rule matches (`enqueue` by default).
 * @param dirs - optional prompt overlay directories.
 * @returns the first matching decision or the default.
 * @throws when the matched rule's prompt template is missing.
 */
export function evaluateTriggers(
  task: InboundTask,
  rules: readonly TriggerRuleConfig[],
  defaultAction: TriggerAction = 'enqueue',
  dirs?: PromptOverlayDirs,
): TriggerDecision {
  for (const [index, rule] of rules.entries()) {
    if (rule.enabled === false) continue
    if (!matchesTriggerWhen(rule.when, task)) continue
    const ruleId = rule.id?.trim() || `rule-${String(index + 1)}`
    if (rule.action === 'ignore') return { action: 'ignore', ruleId }
    const prompt = rule.promptTemplate === undefined || rule.promptTemplate.trim() === ''
      ? undefined
      : renderTriggerTemplate(rule.promptTemplate.trim(), task, dirs)
    let replyTo: InboundReplyTarget | undefined
    if (rule.reply === 'none') replyTo = { kind: 'none' }
    else if (rule.reply === 'notify') {
      const requestId = task.replyTo?.requestId?.trim() ?? ''
      replyTo = { kind: 'notify', ...requestId === '' ? {} : { requestId } }
    } else if (rule.reply === 'origin') {
      replyTo = task.replyTo
    }
    return {
      action: 'enqueue',
      ruleId,
      ...prompt === undefined ? {} : { prompt },
      ...replyTo === undefined ? {} : { replyTo },
    }
  }
  if (defaultAction === 'ignore') return { action: 'ignore' }
  return { action: 'enqueue', ...task.prompt === '' ? {} : { prompt: task.prompt }, ...task.replyTo === undefined ? {} : { replyTo: task.replyTo } }
}

/**
 * Describe configured rules and resolve prompt template provenance for TUI
 * status panels. Invalid/missing templates are reported as `missing`.
 * @param rules - configured trigger rules.
 * @param dirs - optional prompt overlay directories.
 * @returns one description per rule in configuration order.
 */
export function describeTriggers(
  rules: readonly TriggerRuleConfig[],
  dirs?: PromptOverlayDirs,
): readonly TriggerRuleDescription[] {
  return rules.map((rule, index) => {
    const promptTemplate = rule.promptTemplate?.trim()
    let template: TriggerTemplateDescription | undefined
    if (promptTemplate !== undefined && promptTemplate !== '') {
      try {
        const asset = resolvePromptAsset(promptTemplate, dirs)
        template = asset === undefined
          ? { source: 'missing' }
          : { source: asset.source, ...asset.path === undefined ? {} : { path: asset.path } }
      } catch {
        template = { source: 'missing' }
      }
    }
    return {
      index,
      id: rule.id?.trim() || `rule-${String(index + 1)}`,
      enabled: rule.enabled !== false,
      action: rule.action ?? 'enqueue',
      ...rule.when === undefined ? {} : { when: rule.when },
      ...rule.reply === undefined ? {} : { reply: rule.reply },
      ...promptTemplate === undefined || promptTemplate === '' ? {} : { promptTemplate },
      ...template === undefined ? {} : { template },
    }
  })
}
