/**
 * Provider management list rows shared by `/provider` and the data center.
 *
 * One row vocabulary across surfaces: a configured route shows its display
 * name, declared model count, credential reference and whether it serves the
 * current session or the new-session default; an unconfigured built-in
 * adapter is labelled as such instead of looking like a dead end. Callers add
 * the action closure, so every selectable row opens something useful.
 *
 * @module dsh-pi/terminal/chat/provider-view
 */

import { isRecord } from '../../typesafe.js'
import type { PanelRow } from '../pi.ts'

/** Localized copy lookup: English fallback, Chinese when active. */
export type ProviderText = (en: string, cn: string) => string

/** One model provider route as it appears in a management list. */
export interface ModelProviderRowSpec {
  /** Route id used in `provider/model` selections. */
  readonly name: string
  /** Human label reported by the host's registered adapter, when any. */
  readonly label?: string
  /** Stored profile from `llm-pi-ai.providers`, when configured. */
  readonly profile?: Record<string, unknown>
  /** Whether the LLM service currently registers an adapter for this route. */
  readonly registered: boolean
  /** Whether this provider serves the current session's model. */
  readonly current: boolean
  /** Whether this provider owns the new-session default model. */
  readonly isDefault: boolean
  /** Whether the route can be set up through `/provider add`. */
  readonly configurable: boolean
  /** Whether the row itself has an action and may take the panel selection. */
  readonly actionable: boolean
}

function displayNameOf(profile: Record<string, unknown> | undefined): string | undefined {
  const value = profile?.['displayName']
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Count valid model ids declared by one stored provider profile. */
export function declaredModelCount(profile: Record<string, unknown>): number {
  const models = profile['models']
  if (!Array.isArray(models)) return 0
  let count = 0
  for (const entry of models) {
    if (isRecord(entry) && typeof entry['id'] === 'string' && entry['id'] !== '') count += 1
  }
  return count
}

/**
 * Format one model provider route row.
 * @param spec - route facts and available actions.
 * @param t - localized text lookup.
 * @returns the panel row with selection enabled only when actionable.
 */
export function modelProviderRow(spec: ModelProviderRowSpec, t: ProviderText): PanelRow {
  const hasProfile = spec.profile !== undefined
  const display = displayNameOf(spec.profile) ?? spec.label
  const parts: string[] = [spec.name]
  if (display !== undefined && display !== '' && display !== spec.name) parts.push(display)

  if (spec.profile === undefined) {
    parts.push(spec.configurable ? t('not configured', '未配置') : t('built-in', '内置'))
  } else {
    const models = spec.profile['models']
    if (Array.isArray(models)) {
      const count = declaredModelCount(spec.profile)
      parts.push(count === 1
        ? t('1 model', '1 个模型')
        : count === 0 ? t('no models', '无模型') : t(`${String(count)} models`, `${String(count)} 个模型`))
    }
    const key = spec.profile['apiKeyEnv']
    if (typeof key === 'string' && key.trim() !== '') parts.push(`${t('key', '密钥')} ${key.trim()}`)
    if (!spec.registered) parts.push(t('adapter not registered', '适配器未注册'))
  }
  if (spec.isDefault) parts.push(t('default', '默认'))
  if (spec.current) parts.push(t('current', '当前'))

  const marker = spec.current ? '●' : ' '
  const unregistered = hasProfile && !spec.registered
  const tone: PanelRow['tone'] = unregistered
    ? 'warning'
    : spec.current
      ? 'accent'
      : hasProfile
        ? undefined
        : spec.configurable ? undefined : 'dim'
  return {
    text: `${marker} ${parts.join(' · ')}`,
    ...tone === undefined ? {} : { tone },
    selectable: spec.actionable,
  }
}

/** A non-selectable, bold accent section heading inside a provider panel. */
export function providerSectionRow(title: string): PanelRow {
  return { text: title, tone: 'accent', bold: true, selectable: false }
}
