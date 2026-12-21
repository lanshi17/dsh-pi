/**
 * Pure formatting helpers for the `/events` status/task panel and the
 * `/settings events` configuration panel.
 * @module dsh-pi/terminal/chat/events-format
 */

import { visibleWidth } from '#omp-tui'
import type { InboundSourceStatus } from '../../inbound-service.js'
import type { TaskQueueSnapshot } from '../../tasks.js'
import type { TriggerRuleDescription, TriggerWhenConfig } from '../../triggers.js'
import type { PanelRow } from '../pi.js'

/** Left-pad a label to an aligned column using terminal display width. */
export function padColumn(label: string, width = 20): string {
  return `${label}${' '.repeat(Math.max(1, width - visibleWidth(label)))}`
}

/** Truncate one line of untrusted display text for compact panel cells. */
export function compactText(text: string, max = 72): string {
  const flat = text.replace(/[\r\n\t]+/gu, ' ').replace(/\s{2,}/gu, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1))}…`
}

/** Compact `when` condition summary for one trigger rule. */
export function formatTriggerConditions(when: TriggerWhenConfig | undefined, zh: boolean): string {
  if (when === undefined) return zh ? '所有任务' : 'any task'
  const parts: string[] = []
  const list = (label: string, values: readonly string[] | undefined): void => {
    if (values !== undefined && values.length > 0) parts.push(`${label}=${values.join(',')}`)
  }
  list('source', when.sources)
  list('event', when.events)
  list('level', when.levels)
  list('tag?', when.tagsAny)
  list('tag+', when.tagsAll)
  list('mention', when.mentionsAny)
  list('chat', when.chatIds)
  list('chatType', when.chatTypes)
  if (when.titleContains !== undefined && when.titleContains !== '') parts.push(`title~"${when.titleContains}"`)
  if (when.promptContains !== undefined && when.promptContains !== '') parts.push(`prompt~"${when.promptContains}"`)
  if (when.idPrefix !== undefined && when.idPrefix !== '') parts.push(`id^${when.idPrefix}`)
  if (when.metadata !== undefined) {
    for (const [key, value] of Object.entries(when.metadata)) parts.push(`meta.${key}=${value}`)
  }
  return parts.length === 0 ? (zh ? '所有任务' : 'any task') : parts.join(' · ')
}

/** Trigger rule value/status summary and tone for the events panel. */
export function formatTriggerRule(rule: TriggerRuleDescription, zh: boolean): { readonly text: string; readonly tone?: PanelRow['tone'] } {
  const state = rule.enabled ? (zh ? '启用' : 'enabled') : (zh ? '停用' : 'disabled')
  const template = rule.promptTemplate === undefined
    ? undefined
    : rule.template?.source === 'missing'
      ? zh ? `模板缺失:${rule.promptTemplate}` : `template missing:${rule.promptTemplate}`
      : zh ? `模板 ${rule.promptTemplate}(${rule.template?.source ?? 'unknown'})` : `template ${rule.promptTemplate} (${rule.template?.source ?? 'unknown'})`
  const parts = [
    state,
    rule.action,
    rule.reply === undefined ? undefined : `reply=${rule.reply}`,
    template,
    formatTriggerConditions(rule.when, zh),
  ].filter((part): part is string => part !== undefined)
  const tone: PanelRow['tone'] | undefined = !rule.enabled
    ? 'dim'
    : rule.action === 'ignore'
      ? 'warning'
      : rule.template?.source === 'missing'
        ? 'error'
        : 'accent'
  return { text: parts.join(' · '), tone }
}

/** Source status line text and tone. */
export function formatSourceStatus(status: InboundSourceStatus, zh: boolean): { readonly text: string; readonly tone: PanelRow['tone'] } {
  const label = status.state === 'started'
    ? zh ? '运行中' : 'running'
    : status.state === 'warning'
      ? zh ? '警告' : 'warning'
      : zh ? '失败' : 'failed'
  const target = status.url ?? status.host ?? status.transport ?? ''
  const detail = status.state === 'warning'
    ? ({
        'no-secret': zh ? '缺少签名密钥或 Token' : 'missing secret or token',
        'no-key': zh ? '缺少 Encrypt Key' : 'missing Encrypt Key',
        'no-credentials': zh ? '缺少飞书 App 凭据' : 'missing Feishu app credentials',
        'no-token': zh ? '缺少通知 Token' : 'missing notification token',
      } as Record<string, string>)[status.code ?? ''] ?? ''
    : status.message ?? ''
  const parts = [label, target, detail].filter(part => part !== '')
  return {
    text: parts.join(' · '),
    tone: status.state === 'failed' ? 'error' : status.state === 'warning' ? 'warning' : 'success',
  }
}

/** Format a remaining lifetime for a queued task. */
export function formatTaskExpiry(expiresAt: number, now: number, zh: boolean): string {
  const remaining = expiresAt - now
  if (remaining <= 0) return zh ? '已过期' : 'expired'
  const minutes = Math.ceil(remaining / 60_000)
  if (minutes < 60) return zh ? `${String(minutes)} 分钟后` : `in ${String(minutes)}m`
  const hours = Math.round(minutes / 60)
  return zh ? `${String(hours)} 小时后` : `in ${String(hours)}h`
}

/** Compact one task row for the task list. */
export function formatTaskRow(snapshot: TaskQueueSnapshot, now: number, zh: boolean): { readonly text: string; readonly tone: PanelRow['tone'] } {
  const state = snapshot.state === 'accepted' ? (zh ? '已接收' : 'accepted') : (zh ? '排队中' : 'queued')
  const what = snapshot.task.title && snapshot.task.title.trim() !== ''
    ? snapshot.task.title
    : compactText(snapshot.task.prompt, 42)
  const attempts = snapshot.attempts > 0 ? ` · ${zh ? '重试' : 'retries'} ${String(snapshot.attempts)}` : ''
  return {
    text: `${state.padEnd(8)} ${snapshot.task.source} · ${compactText(what, 42)} · ${snapshot.task.id}${attempts} · ${formatTaskExpiry(snapshot.expiresAt, now, zh)}`,
    tone: snapshot.state === 'accepted' ? 'success' : 'accent',
  }
}

/** Detail lines for one task row. */
export function taskDetailLines(snapshot: TaskQueueSnapshot, now: number, zh: boolean): readonly string[] {
  const task = snapshot.task
  let metadata = '{}'
  try {
    metadata = JSON.stringify(task.metadata ?? {}, null, 2)
  } catch {
    metadata = '{}'
  }
  return [
    `State     ${snapshot.state}${snapshot.attempts > 0 ? ` · attempts ${String(snapshot.attempts)}` : ''}`,
    `Source    ${task.source}`,
    `Id        ${task.id}`,
    `Title     ${task.title ?? ''}`,
    `Expires   ${formatTaskExpiry(snapshot.expiresAt, now, zh)} (${new Date(snapshot.expiresAt).toISOString()})`,
    `Received  ${task.receivedAt}`,
    `Tags      ${(task.tags ?? []).join(', ')}`,
    `Mentions  ${(task.mentions ?? []).join(', ')}`,
    `Level     ${task.level ?? ''}`,
    `Reply     ${task.replyTo === undefined ? 'none' : `${task.replyTo.kind}${task.replyTo.chatId === undefined ? '' : ` · chat ${task.replyTo.chatId}`}${task.replyTo.requestId === undefined ? '' : ` · request ${task.replyTo.requestId}`}`}`,
    '',
    'Prompt:',
    ...task.prompt.split('\n').slice(0, 40),
    '',
    'Metadata:',
    ...metadata.split('\n').slice(0, 40),
  ]
}
