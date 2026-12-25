/**
 * Unified configuration center: one tabbed TUI page over terminal settings,
 * providers, models, built-in/external plugins and the other management panels.
 *
 * The page occupies the entire terminal viewport by default and reuses the
 * existing specialized panels for provider edits and host sub-panels; only
 * context changes happen inline so the center stays open.
 *
 * @module dsh-pi/terminal/chat/settings-center
 */

import { Key, matchesKey } from '#omp-tui'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {} from '../../../shared/contracts/events.js'
import { messageOf } from '../../../shared/text/utils.js'
import type { AuxiliarySelection, AuxiliaryTaskId } from '../../../shared/contracts/provider-options.js'
import { getService } from '../../../shared/contracts/services.js'
import { currentLocale, messages } from '../../core/i18n.ts'
import {
  FULL_PAGE_OVERLAY,
  PiPanel,
  sectionRow,
  type PanelRow,
  type PiPanelController,
  type PiPanelDeps,
} from '../../components/panels.ts'
import {
  formatSettingsPanelRows,
  settingsRows,
  toggleSetting,
  type SettingsSnapshot,
  type TuiSettings,
} from '../../core/settings-file.ts'
import { readModelChoices, type ModelChoice } from '../../components/dialogs/dialogs.ts'
import type { Palette } from '../../core/theme.ts'
import { modelProviderRow, providerSectionRow } from './provider-view.ts'
import { formatOcrSummary } from './ocr-settings.ts'
import { formatWebSearchSummary } from './web-search-settings.ts'
import { pluginMarketplaceView } from '../marketplace/plugin-marketplace.ts'
import { profilePackagePath, readProfilePackages } from '../marketplace/marketplace.ts'
import type { BuiltinPluginId } from '../../../shared/contracts/bridges.js'

/** Stable tab identity; new management panels add a tab here and a builder below. */
export type SettingsCenterTabId = 'settings' | 'providers' | 'models' | 'plugins' | 'advanced'

/** One row in a center tab with its Enter action. */
export interface SettingsCenterEntry {
  readonly row: PanelRow
  readonly activate?: (controller: PiPanelController) => void | Promise<void>
}

/** One host-row settings bridge row shown under Settings. */
export interface CenterHostSettingsEntry {
  readonly label: string
  readonly value: string
  readonly tone?: PanelRow['tone']
  readonly open: () => void
}

/** Host services and existing panel openers the center delegates to. */
export interface SettingsCenterDeps {
  readonly panel: PiPanelDeps
  readonly readSettingsSnapshot: () => SettingsSnapshot
  readonly applySetting: (key: keyof SettingsSnapshot, patch: TuiSettings, label: string) => boolean | void
  readonly hostSettings: () => readonly CenterHostSettingsEntry[]
  readonly configurableProviderIds: () => ReadonlySet<string>
  readonly openProviderPicker: () => void
  readonly openProviderRoute: (name: string, profile?: Record<string, unknown>) => void
  readonly openOcrSettings: () => void
  readonly openWebSearchSettings: () => void
  readonly openAuxiliaryModels?: (task?: AuxiliaryTaskId) => void
  readonly openDshPluginSearch?: () => void
  readonly selectModel: (provider: string, model: string, reasoningEffort?: ReasoningEffortId) => Promise<void>
  /** Whether a stored provider profile has an editable credential field. */
  readonly providerEditable?: (name: string, profile: Record<string, unknown>) => boolean
  readonly notify: (text: string, tone?: 'info' | 'warning' | 'error') => void
  readonly openDataCenter?: () => void
  readonly openSessionSecrets?: () => void
  readonly openMcp?: () => void
  readonly openPresets?: () => void
  readonly openLoaderPlugins?: () => void
  readonly openWorkspaces?: () => void
}

interface TabSpec {
  readonly id: SettingsCenterTabId
  readonly en: string
  readonly zh: string
}

const TABS: readonly TabSpec[] = [
  { id: 'settings', en: 'Settings', zh: '设置' },
  { id: 'providers', en: 'Providers', zh: '供应商' },
  { id: 'models', en: 'Models', zh: '模型' },
  { id: 'plugins', en: 'Plugins', zh: '插件' },
  { id: 'advanced', en: 'Advanced', zh: '高级' },
]

const TAB_IDS = TABS.map(tab => tab.id)

function text(en: string, zh: string): string {
  return currentLocale() === 'zh' ? zh : en
}

function tabLabel(tab: TabSpec | undefined): string {
  return tab === undefined ? '' : text(tab.en, tab.zh)
}

function tabBarRow(active: SettingsCenterTabId, palette: Palette): PanelRow {
  const labels = TABS.map(tab => tab.id === active
    ? palette.bold(palette.accent(`[${tabLabel(tab)}]`))
    : palette.dim(tabLabel(tab)))
  return {
    text: labels.join(palette.dim(' · ')),
    selectable: false,
  }
}

/** One-line guidance or status shown above the page footer. */
function tabDescription(id: SettingsCenterTabId): string {
  switch (id) {
    case 'settings':
      return text(
        'Enter toggles the selected option; next-launch items apply after restart.',
        'Enter 切换当前偏好；标注“下次启动”的项需重启后生效。',
      )
    case 'providers':
      return text(
        'Enter opens the selected provider or adds a new provider route.',
        'Enter 打开所选供应商，或添加新的供应商路由。',
      )
    case 'models':
      return text(
        'Enter selects the highlighted route for this chat and new chats.',
        'Enter 为当前对话和新对话选择高亮的模型路由。',
      )
    case 'plugins':
      return text(
        'Enter toggles a built-in plugin; pending changes apply after restart.',
        'Enter 切换内置插件；待生效的改动需重启后应用。',
      )
    case 'advanced':
      return text(
        'Enter opens the selected management panel full-screen.',
        'Enter 全屏打开所选管理面板。',
      )
  }
}

function sectionText(title: string): PanelRow {
  return sectionRow(title)
}

function hintRow(value: string): PanelRow {
  return { text: value, tone: 'dim', selectable: false }
}

function handoff(controller: PiPanelController, open: () => void): void {
  controller.close()
  open()
}

function tabBarEntries(active: SettingsCenterTabId, palette: Palette): SettingsCenterEntry[] {
  return [{ row: tabBarRow(active, palette) }]
}

function providerEntries(deps: SettingsCenterDeps): SettingsCenterEntry[] {
  const entries = tabBarEntries('providers', deps.panel.palette)
  const ctx: Context = deps.panel.ctx
  const t = text
  const push = (row: PanelRow, activate?: (controller: PiPanelController) => void): void => {
    entries.push(activate === undefined ? { row: { ...row, selectable: false } } : { row, activate })
  }
  push(sectionText(t('Model providers', '模型供应商')))
  push(
    { text: `＋ ${t('Add model provider', '添加模型供应商')}…`, tone: 'accent' },
    controller => handoff(controller, deps.openProviderPicker),
  )
  let providers: readonly { readonly id: string, readonly name: string }[] = []
  try {
    providers = ctx.llm.listProviders()
  } catch {
    // A provider service that is still registering lists no routes yet.
  }
  const current = deps.panel.agent.model.current()
  const profiles = ctx.bail('dsh-pi/providers')?.readProfiles() ?? new Map<string, Record<string, unknown>>()
  const defaults = getService<{
    currentSelection(): { provider: string; model: string } | undefined
  }>(ctx, 'agentDefaultModel')?.currentSelection()
  const configurable = deps.configurableProviderIds()
  const listed = new Set<string>()
  for (const provider of providers) {
    listed.add(provider.id)
    const profile = profiles.get(provider.id)
    const configurableRoute = configurable.has(provider.id)
    const editableProfile = profile !== undefined && (deps.providerEditable?.(provider.id, profile) ?? true)
    const action = editableProfile
      ? () => deps.openProviderRoute(provider.id, profile)
      : profile === undefined && configurableRoute
        ? () => deps.openProviderRoute(provider.id)
        : undefined
    push(modelProviderRow({
      name: provider.id,
      label: provider.name,
      ...profile === undefined ? {} : { profile },
      registered: true,
      current: current?.provider === provider.id,
      isDefault: defaults?.provider === provider.id,
      configurable: configurableRoute,
      actionable: action !== undefined,
    }, t), action === undefined ? undefined : controller => handoff(controller, action))
  }
  for (const [name, profile] of profiles) {
    if (listed.has(name)) continue
    listed.add(name)
    const editable = deps.providerEditable?.(name, profile) ?? true
    const action = editable ? () => deps.openProviderRoute(name, profile) : undefined
    push(modelProviderRow({
      name,
      profile,
      registered: false,
      current: current?.provider === name,
      isDefault: defaults?.provider === name,
      configurable: configurable.has(name),
      actionable: action !== undefined,
    }, t), action === undefined ? undefined : controller => handoff(controller, action))
  }
  const zh = currentLocale() === 'zh'
  const ocr = ctx.bail('dsh-pi/ocr-settings')
  if (ocr !== undefined) {
    push(sectionText(t('OCR providers', 'OCR 供应商')))
    push(
      { text: `${t('OCR service', 'OCR 服务')}  ${formatOcrSummary(ocr.values, zh)}  ›` },
      controller => handoff(controller, deps.openOcrSettings),
    )
  }
  const search = ctx.bail('dsh-pi/web-search-settings')
  if (search !== undefined) {
    push(sectionText(t('Web Search providers', 'Web Search 供应商')))
    push(
      { text: `${t('Search service', '搜索服务')}  ${formatWebSearchSummary(search.values, zh)}  ›` },
      controller => handoff(controller, deps.openWebSearchSettings),
    )
  }
  return entries
}

async function modelEntries(deps: SettingsCenterDeps, agent: Agent): Promise<SettingsCenterEntry[]> {
  const entries = tabBarEntries('models', deps.panel.palette)
  const ctx = deps.panel.ctx
  const current = agent.model.current()
  const choices = await readModelChoices(ctx, current)
  if (deps.panel.isDisposed()) return entries
  const defaults = getService<{
    currentSelection(): { provider: string; model: string } | undefined
  }>(ctx, 'agentDefaultModel')?.currentSelection()
  const isCurrent = (choice: ModelChoice): boolean =>
    current?.provider === choice.provider && current.model === choice.model
  const sorted = [...choices].sort((left, right) => {
    const currentDelta = Number(isCurrent(right)) - Number(isCurrent(left))
    if (currentDelta !== 0) return currentDelta
    return left.provider.localeCompare(right.provider) || left.model.localeCompare(right.model)
  })
  if (choices.length === 0) {
    entries.push({ row: sectionText(text('Model routes', '模型路由')) })
    entries.push({ row: hintRow(text('No models are advertised by registered providers.', '已注册供应商未公布任何模型。')) })
    entries.push({ row: hintRow(text('Use Providers to add or configure a route.', '请在“供应商”中添加或配置路由。')) })
  } else {
    entries.push({ row: sectionText(`${text('Model routes', '模型路由')} · ${String(sorted.length)}`) })
    for (const choice of sorted) {
      const currentChoice = isCurrent(choice)
      const defaultChoice = defaults?.provider === choice.provider && defaults.model === choice.model
      const parts = [`${currentChoice ? '●' : ' '} ${choice.provider}/${choice.model}`]
      if (choice.modelName !== '' && choice.modelName !== choice.model) parts.push(choice.modelName)
      if (defaultChoice) parts.push(text('default', '默认'))
      if (currentChoice) parts.push(text('current', '当前'))
      if ((choice.reasoning?.efforts.length ?? 0) > 0) {
        parts.push(`${text('reasoning', '推理')} ${String(choice.reasoning?.efforts.length ?? 0)}`)
      }
      const route = `${choice.provider}/${choice.model}`
      entries.push({
        row: {
          text: parts.join(' · '),
          ...currentChoice ? { tone: 'accent' as const } : {},
        },
        activate: async controller => {
          controller.notify(text(`Selecting ${route}…`, `正在选择 ${route}…`), 'accent')
          try {
            const activeModel = agent.model.current()
            const sameRoute = activeModel?.provider === choice.provider && activeModel.model === choice.model
            const effort = sameRoute
              ? activeModel?.reasoningEffort ?? choice.reasoning?.defaultEffort
              : choice.reasoning?.defaultEffort
            await deps.selectModel(choice.provider, choice.model, effort)
            const message = text(
              `Model selected: ${route}. New steps use it; new chats default to it.`,
              `已选择模型：${route}。后续步骤使用该模型，新对话默认使用该模型。`,
            )
            deps.notify(message)
            controller.notify(message, 'success')
          } catch (error: unknown) {
            const message = text(
              `Could not select model: ${messageOf(error)}`,
              `无法选择模型：${messageOf(error)}`,
            )
            deps.notify(message, 'error')
            controller.notify(message, 'error')
          }
        },
      })
    }
  }
  const auxiliary = ctx.bail('dsh-pi/providers')?.readAuxiliary()
  if (auxiliary !== undefined && deps.openAuxiliaryModels !== undefined) {
    const open = deps.openAuxiliaryModels
    const labelFor = (selection: AuxiliarySelection | undefined): string => {
      if (selection === undefined) return text('declared default', '声明默认')
      if (typeof selection === 'object') return `${selection.provider}/${selection.model}`
      if (selection === 'automatic') return text('automatic', '自动')
      if (selection === 'primary') return text('primary model', '主模型')
      return text('shared auxiliary model', '共享辅助模型')
    }
    const taskLabels: Record<AuxiliaryTaskId, readonly [string, string]> = {
      'session-title': ['Session titles', '会话标题'],
      'timeline-report': ['Timeline reports', '时间线报告'],
      translation: ['Translation', '翻译'],
      'auto-review': ['Auto review', '自动审查'],
    }
    entries.push({ row: sectionText(`${text('Auxiliary models', '辅助模型')} · ${String(auxiliary.tasks.filter(task => task.available).length + 1)}`) })
    entries.push({
      row: { text: `  ${text('Shared default', '共享默认')} · ${labelFor(auxiliary.shared)}  ›`, tone: 'accent' },
      activate: controller => handoff(controller, () => open()),
    })
    for (const task of auxiliary.tasks) {
      if (!task.available) continue
      const label = taskLabels[task.id]
      const selection = task.selection === undefined
        ? text(`default (${task.defaultModel === 'primary' ? 'primary model' : 'shared auxiliary model'})`,
            `默认（${task.defaultModel === 'primary' ? '主模型' : '共享辅助模型'}）`)
        : labelFor(task.selection)
      entries.push({
        row: { text: `  ${text(label[0], label[1])} · ${selection}  ›` },
        activate: controller => handoff(controller, () => open(task.id)),
      })
    }
  }
  return entries
}

function pluginEntries(deps: SettingsCenterDeps): SettingsCenterEntry[] {
  const bridge = deps.panel.ctx.bail('dsh-pi/builtin-plugins')
  const packages = readProfilePackages(profilePackagePath())
  const states = bridge?.list() ?? []
  const view = pluginMarketplaceView(states, packages, currentLocale() === 'zh', bridge !== undefined)
  const entries: SettingsCenterEntry[] = [...tabBarEntries('plugins', deps.panel.palette)]
  const heading = view.rows[0]
  if (heading !== undefined) entries.push({ row: heading })
  if (deps.openDshPluginSearch !== undefined) {
    const openSearch = deps.openDshPluginSearch
    entries.push({
      row: { text: text('Search dsh-plugin online…', '联网搜索 dsh-plugin…'), tone: 'accent' },
      activate: controller => handoff(controller, openSearch),
    })
  }
  for (let index = 1; index < view.rows.length; index += 1) {
    const row = view.rows[index]!
    const id = view.pluginIds[index]
    if (id === undefined || bridge === undefined || row.selectable === false) {
      entries.push({ row })
      continue
    }
    entries.push({
      row,
      activate: async controller => {
        const plugin = bridge.list().find(state => state.id === id)
        if (plugin === undefined) return
        const enabled = !plugin.enabled
        const label = currentLocale() === 'zh' ? plugin.title.zh : plugin.title.en
        controller.notify(text(`Saving ${label}…`, `正在保存 ${label}…`), 'accent')
        try {
          await bridge.setEnabled(id, enabled)
          controller.notify(text(
            `${label}: ${enabled ? 'enabled' : 'disabled'} · restart dsh-pi to apply.`,
            `${label}：${enabled ? '已启用' : '未启用'} · 重启 dsh-pi 后生效。`,
          ), 'success')
        } catch (error: unknown) {
          const message = text(
            `Could not save plugin state: ${messageOf(error)}`,
            `无法保存插件状态：${messageOf(error)}`,
          )
          deps.notify(message, 'error')
          controller.notify(message, 'error')
        }
      },
    })
  }
  return entries
}

function advancedEntries(deps: SettingsCenterDeps): SettingsCenterEntry[] {
  const entries = tabBarEntries('advanced', deps.panel.palette)
  const t = text
  entries.push({ row: sectionText(t('Other management panels', '其他管理面板')) })
  const links: [string | undefined, () => void][] = [
    [deps.openDataCenter === undefined ? undefined
      : `${t('Data center', '数据中心')} · ${t('conversations, providers, models, keys, backups', '会话、供应商、模型、密钥、备份')}  ›`, deps.openDataCenter ?? (() => {})],
    [deps.openSessionSecrets === undefined ? undefined
      : `${t('Session secrets', '会话密钥')} · ${t('temporary credentials for this session', '当前会话的临时凭据')}  ›`, deps.openSessionSecrets ?? (() => {})],
    [deps.openMcp === undefined ? undefined
      : `${t('MCP servers', 'MCP 服务器')} · ${t('managed servers and state', '托管服务器与状态')}  ›`, deps.openMcp ?? (() => {})],
    [deps.openPresets === undefined ? undefined
      : `${t('Agent presets', '代理预设')} · ${t('declared agent presets', '已声明的代理预设')}  ›`, deps.openPresets ?? (() => {})],
    [deps.openLoaderPlugins === undefined ? undefined
      : `${t('Loader plugins', '加载器插件')} · ${t('profile Loader entries', '当前配置的 Loader 条目')}  ›`, deps.openLoaderPlugins ?? (() => {})],
    [deps.openWorkspaces === undefined ? undefined
      : `${t('Workspaces', '工作区')} · ${t('workspace session counts', '工作区会话数量')}  ›`, deps.openWorkspaces ?? (() => {})],
  ]
  let linked = 0
  for (const [label, open] of links) {
    if (label === undefined) continue
    linked += 1
    entries.push({
      row: { text: label },
      activate: controller => handoff(controller, open),
    })
  }
  if (linked === 0) {
    entries.push({ row: hintRow(t('No management panels are available in this profile.', '当前配置没有可用的管理面板。')) })
  }
  return entries
}

/**
 * Open the unified configuration center.
 * @param deps - host services and the existing panel openers.
 * @param initial - optional starting tab.
 */
export function openSettingsCenter(
  deps: SettingsCenterDeps,
  initial: { readonly tab?: SettingsCenterTabId } = {},
): void {
  const panelDeps = deps.panel
  if (panelDeps.isDisposed()) return
  const center = {
    tab: initial.tab ?? 'settings' as SettingsCenterTabId,
    settings: deps.readSettingsSnapshot(),
    entries: [] as SettingsCenterEntry[],
    closed: false,
  }
  let currentPanel: PiPanel | undefined
  let modelGeneration = 0
  let pending = false
  const selectionByTab = new Map<SettingsCenterTabId, number>()

  const title = (): string => `⬢ ${text('Configuration center', '配置中心')}`

  const settingsEntries = (): SettingsCenterEntry[] => {
    const entries = tabBarEntries('settings', panelDeps.palette)
    const base = settingsRows(center.settings)
    const extras = deps.hostSettings()
    const formatted = formatSettingsPanelRows(base, extras)
    const baseRows = formatted.slice(0, base.length)
    const extraRows = formatted.slice(base.length)
    entries.push({ row: sectionText(`${text('Terminal preferences', '终端偏好')} · ${String(base.length)}`) })
    for (const [index, row] of baseRows.entries()) {
      const key = base[index]!.key
      entries.push({
        row: {
          text: row!.text,
          ...row!.tone === undefined ? {} : { tone: row!.tone },
          ...row!.bold === undefined ? {} : { bold: row!.bold },
          ...row!.highlight === undefined ? {} : { highlight: row!.highlight },
        },
        activate: controller => {
          const patch = toggleSetting(center.settings, key)
          const applied = deps.applySetting(key, patch, base[index]!.label) !== false
          if (!applied) {
            controller.notify(text(`Could not save ${base[index]!.label}.`, `无法保存 ${base[index]!.label}。`), 'error')
            return
          }
          center.settings = { ...center.settings, ...patch } as SettingsSnapshot
          const updated = settingsRows(center.settings).find(entry => entry.key === key)
          const value = updated?.value ?? String(patch[key])
          const note = updated?.live === false ? ` · ${messages().settings.nextLaunch}` : ''
          controller.notify(`${base[index]!.label}: ${value}${note}`, 'success')
        },
      })
    }
    entries.push({
      row: sectionText(`${text('Host settings', '宿主设置')}${extras.length === 0 ? '' : ` · ${String(extras.length)}`}`),
    })
    if (extras.length === 0) {
      entries.push({ row: hintRow(text('No optional host settings are mounted in this profile.', '当前配置未挂载可选宿主设置。')) })
    } else {
      for (const [index, extra] of extras.entries()) {
        entries.push({
          row: {
            text: extraRows[index]?.text ?? `${extra.label}  ${extra.value}`,
            ...extra.tone === undefined ? {} : { tone: extra.tone },
          },
          activate: controller => handoff(controller, extra.open),
        })
      }
    }
    return entries
  }

  const loadingEntries = (): SettingsCenterEntry[] => [
    ...tabBarEntries(center.tab, panelDeps.palette),
    {
      row: {
        text: text('Loading model catalog…', '正在读取模型目录…'),
        tone: 'accent',
        selectable: false,
      },
    },
  ]

  const buildForTab = (tab: SettingsCenterTabId): SettingsCenterEntry[] => {
    switch (tab) {
      case 'settings': return settingsEntries()
      case 'providers': return providerEntries(deps)
      case 'models': return loadingEntries()
      case 'plugins': return pluginEntries(deps)
      case 'advanced': return advancedEntries(deps)
    }
  }

  const updatePanel = (entries: SettingsCenterEntry[]): void => {
    center.entries = entries
    if (center.closed || currentPanel === undefined) return
    currentPanel.setRows(entries.map(entry => entry.row))
    currentPanel.setTitle(title())
  }

  const loadModels = (): void => {
    const generation = ++modelGeneration
    updatePanel(loadingEntries())
    void modelEntries(deps, panelDeps.agent).then(
      entries => {
        if (generation !== modelGeneration || center.closed || center.tab !== 'models') return
        updatePanel(entries)
      },
      (error: unknown) => {
        if (generation !== modelGeneration || center.closed || center.tab !== 'models') return
        updatePanel([
          ...tabBarEntries('models', panelDeps.palette),
          {
            row: {
              text: text(`Could not read models: ${messageOf(error)}`, `无法读取模型目录：${messageOf(error)}`),
              tone: 'error',
              selectable: false,
            },
          },
          { row: hintRow(text('Check the provider routes, then retry.', '请检查供应商路由后重试。')) },
          {
            row: { text: text('Retry loading models', '重试加载模型'), tone: 'accent' },
            activate: () => {},
          },
        ])
      },
    )
  }

  const switchTab = (index: number): void => {
    const next = TABS[(index + TABS.length) % TABS.length]!
    if (center.tab === next.id && next.id !== 'models') return
    center.tab = next.id
    modelGeneration += 1
    updatePanel(buildForTab(center.tab))
    if (center.tab === 'models') loadModels()
  }

  const openOverlay = (): void => {
    if (panelDeps.isDisposed()) return
    center.closed = false
    modelGeneration += 1
    const initialEntries = buildForTab(center.tab)
    center.entries = initialEntries
    const activateTab = (controller: PiPanelController, index: number): void => {
      selectionByTab.set(center.tab, controller.index)
      switchTab(index)
      controller.setRows(center.entries.map(entry => entry.row))
      controller.setTitle(title())
      controller.select(selectionByTab.get(center.tab) ?? 0)
      controller.notify(tabDescription(center.tab), 'dim')
    }
    const session = panelDeps.overlayManager.open({
      create: host => {
        currentPanel = new PiPanel(
          initialEntries.map(entry => entry.row),
          panelDeps.palette,
          host,
          title(),
          {
            actionLabel: text('change', '修改'),
            footerHint: text(
              '1–5/Tab/←→ tabs · ↑↓ select · Enter change · Home/End · Esc close',
              '1–5/Tab/←→ 分区 · ↑↓ 选择 · Enter 修改 · Home/End · Esc 关闭',
            ),
            onInput: (data, controller) => {
              if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
                activateTab(controller, TAB_IDS.indexOf(center.tab) + 1)
                return true
              }
              if (matchesKey(data, Key.shift(Key.tab)) || matchesKey(data, Key.left)) {
                activateTab(controller, TAB_IDS.indexOf(center.tab) - 1)
                return true
              }
              const digit = /^[1-9]$/u.exec(data)?.[0]
              if (digit !== undefined) {
                const index = Number(digit) - 1
                if (index < TABS.length) {
                  activateTab(controller, index)
                  return true
                }
              }
              return false
            },
            activate: controller => {
              const entry = center.entries[controller.index]
              if (entry?.activate === undefined || pending) return
              pending = true
              void Promise.resolve(entry.activate(controller)).then(() => {
                if (center.closed) return
                if (center.tab === 'settings') updatePanel(settingsEntries())
                else if (center.tab === 'models') loadModels()
                else if (center.tab === 'plugins') updatePanel(pluginEntries(deps))
              }, (error: unknown) => {
                const message = text(
                  `Configuration action failed: ${messageOf(error)}`,
                  `配置操作失败：${messageOf(error)}`,
                )
                deps.notify(message, 'error')
                controller.notify(message, 'error')
              }).finally(() => {
                pending = false
              })
            },
          },
          FULL_PAGE_OVERLAY,
        )
        currentPanel.setStatus(tabDescription(center.tab), 'dim')
        return currentPanel
      },
      options: FULL_PAGE_OVERLAY,
    }, 'overlay')
    void session.closed.then(() => {
      currentPanel = undefined
      center.closed = true
    })
    panelDeps.requestRender()
    if (center.tab === 'models') loadModels()
  }

  openOverlay()
}
