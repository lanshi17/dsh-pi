/**
 * Shared auxiliary model editor opened from `/settings` and `/model settings`.
 *
 * Reads and saves through the host `dsh-pi/providers` bridge while reusing the
 * model selector's choice list for route candidates.
 *
 * @module dsh-pi/terminal/chat/auxiliary-model-panel
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { PanelRow } from '../../../shared/contracts/contracts.js'
import type {} from '../../../shared/contracts/events.js'
import type { AuxiliarySelection, AuxiliaryTaskId } from '../../../shared/contracts/provider-options.js'
import { readModelChoices } from '../../components/dialogs/dialogs.ts'
import { displayInlineText } from '../../core/text.ts'
import { currentLocale } from '../../core/i18n.ts'
import { FULL_PAGE_OVERLAY, PiPanel, type PiPanelDeps } from '../../components/panels.ts'

/** Collaborators the auxiliary model editor needs. */
export interface AuxiliaryModelPanelDeps {
  readonly ctx: Context
  readonly agent: Agent
  readonly piPanelDeps: PiPanelDeps
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
  readonly requestRender: () => void
  readonly isDisposed: () => boolean
}

/**
 * Open the shared auxiliary model editor or one built-in task preference row.
 * @param deps - terminal context and collaborators.
 * @param task - task id, or undefined for the shared default.
 */
export async function openAuxiliaryModelEditor(deps: AuxiliaryModelPanelDeps, task?: AuxiliaryTaskId): Promise<void> {
  const { ctx, agent, piPanelDeps, appendNotice, requestRender, isDisposed } = deps
  const providerBridge = ctx.bail('dsh-pi/providers')
  const overview = providerBridge?.readAuxiliary()
  if (overview === undefined) {
    appendNotice(currentLocale() === 'zh'
      ? '当前配置未挂载 DSH 辅助模型设置。'
      : 'Auxiliary model settings are not mounted in this profile.', 'warning')
    return
  }
  const target = task === undefined ? undefined : overview.tasks.find(entry => entry.id === task)
  if (task !== undefined && (target === undefined || !target.available)) {
    appendNotice(currentLocale() === 'zh'
      ? `当前配置未挂载辅助任务 ${task}。`
      : `Auxiliary task ${task} is not mounted in this profile.`, 'warning')
    return
  }
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string): string => zh ? cn : en
  const same = (left: AuxiliarySelection | undefined, right: AuxiliarySelection | undefined): boolean => {
    if (left === right) return true
    if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false
    return left.provider === right.provider && left.model === right.model
  }
  const currentValue = task === undefined ? overview.shared : target?.selection
  const entries: Array<{ readonly row: PanelRow; readonly value: AuxiliarySelection | undefined; readonly label: string }> = []
  const taskLabels: Record<AuxiliaryTaskId, string> = {
    'session-title': t('Session titles', '会话标题'),
    'timeline-report': t('Timeline reports', '时间线报告'),
    translation: t('Translation', '翻译'),
    'auto-review': t('Auto review', '自动审查'),
  }
  const title = task === undefined
    ? `⬢ ${t('Shared auxiliary model', '共享辅助模型')}`
    : `⬢ ${t('Auxiliary model', '辅助模型')} · ${taskLabels[task]}`
  const loadingRow: PanelRow = { text: t('Loading model catalog…', '正在读取模型目录…'), tone: 'dim', selectable: false }
  let loaded = false
  let loadError: string | undefined
  let panel: PiPanel | undefined
  let active = true
  const rows = (): readonly PanelRow[] => {
    if (loadError !== undefined) {
      return [
        { text: `${t('Could not read models', '无法读取模型目录')}: ${displayInlineText(loadError)}`, tone: 'error', selectable: false },
        { text: t('Check the provider routes and try again.', '请检查供应商路由后重试。'), tone: 'dim', selectable: false },
      ]
    }
    return loaded ? entries.map(entry => entry.row) : [loadingRow]
  }
  const loadedStatus = (): string => t(
    'Select a model and press Enter; Esc closes.',
    '选择模型后按 Enter；Esc 关闭。',
  )
  const session = piPanelDeps.overlayManager.open({
    create: host => {
      panel = new PiPanel(rows(), piPanelDeps.palette, host, title, {
        actionLabel: t('use', '使用'),
        initialStatus: loaded ? loadedStatus() : t('Loading model catalog…', '正在读取模型目录…'),
        activate: controller => {
          const entry = entries[controller.index]
          if (entry === undefined) return
          controller.close()
          void (providerBridge?.setAuxiliary(task, entry.value)
            ?? Promise.reject(new Error('Provider settings are unavailable in this profile.'))).then(
            () => {
              appendNotice(`${title.replace(/^⬢\s*/u, '')}: ${entry.label}`)
              requestRender()
            },
            (error: unknown) => {
              appendNotice(`${t('Could not save auxiliary model', '无法保存辅助模型')}: ${errorChain(error)}`, 'error')
              requestRender()
            },
          )
        },
      }, FULL_PAGE_OVERLAY)
      return panel
    },
    options: FULL_PAGE_OVERLAY,
  }, 'overlay')
  void session.closed.then(() => {
    active = false
    panel = undefined
  })
  piPanelDeps.requestRender()
  let choices
  try {
    choices = await readModelChoices(ctx, agent.model.current())
  } catch (error: unknown) {
    if (isDisposed() || !active) return
    loaded = true
    loadError = errorChain(error)
    if (panel !== undefined) {
      panel.setRows(rows())
      panel.setStatus(`${t('Could not read models', '无法读取模型目录')}: ${displayInlineText(loadError)}`, 'error')
    }
    piPanelDeps.requestRender()
    return
  }
  if (isDisposed() || !active) return
  const add = (label: string, value: AuxiliarySelection | undefined): void => {
    const selected = same(currentValue, value)
    entries.push({
      row: {
        text: `${selected ? '●' : ' '} ${label}`,
        ...selected ? { tone: 'accent' as const } : {},
      },
      value,
      label,
    })
  }
  if (task === undefined) {
    add(t('Automatic (preferred candidates, then the primary model)', '自动（按候选顺序，其次主模型）'), 'automatic')
  } else {
    const defaultLabel = target!.defaultModel === 'primary'
      ? t('primary model', '主模型')
      : t('shared auxiliary model', '共享辅助模型')
    add(t(`Declared default (${defaultLabel})`, `声明默认（${defaultLabel}）`), undefined)
    add(t('Primary model (current conversation route)', '主模型（当前对话路由）'), 'primary')
    add(t('Shared auxiliary model', '共享辅助模型'), 'auxiliary')
  }
  const sorted = [...choices].sort((left, right) =>
    left.provider.localeCompare(right.provider) || left.model.localeCompare(right.model))
  for (const choice of sorted) {
    const route = { provider: choice.provider, model: choice.model }
    add(`${choice.provider}/${choice.model}${choice.modelName !== '' && choice.modelName !== choice.model ? ` · ${choice.modelName}` : ''}`, route)
  }
  if (typeof currentValue === 'object' && !entries.some(entry => same(currentValue, entry.value))) {
    add(`${currentValue.provider}/${currentValue.model} · ${t('current (not in catalog)', '当前（未在目录中）')}`, currentValue)
  }
  loaded = true
  const selectedIndex = Math.max(0, entries.findIndex(entry => same(currentValue, entry.value)))
  if (panel !== undefined) {
    panel.setRows(rows())
    panel.selectRow(selectedIndex)
    panel.setStatus(loadedStatus(), 'dim')
  }
  piPanelDeps.requestRender()
}
