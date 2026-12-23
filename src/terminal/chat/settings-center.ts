/**
 * Unified configuration center: one tabbed TUI page over terminal settings,
 * providers, models, built-in/external plugins and the other management panels.
 *
 * The page reuses the existing specialized panels for provider edits and host
 * sub-panels; only context changes happen inline so the center stays open.
 * `f` toggles the overlay between a centered frame and the full terminal.
 *
 * @module dsh-pi/terminal/chat/settings-center
 */

import { Key, matchesKey } from '#omp-tui'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { messageOf } from '../../utils.js'
import { readProviderProfiles } from '../../model-catalog.js'
import { getService } from '../../services.js'
import { currentLocale, messages } from '../i18n.ts'
import {
  PiPanel,
  type PanelRow,
  type PiPanelController,
  type PiPanelDeps,
} from '../pi.ts'
import type { TuiOverlayOptions, TuiOverlaySession } from '../extension/types.ts'
import {
  formatSettingsPanelRows,
  settingsRows,
  toggleSetting,
  type SettingsSnapshot,
  type TuiSettings,
} from '../settings-file.ts'
import { readModelChoices, type ModelChoice } from '../components/dialogs.ts'
import { modelProviderRow, providerSectionRow } from './provider-view.ts'
import { formatOcrSummary } from './ocr-settings.ts'
import { formatWebSearchSummary } from './web-search-settings.ts'
import { pluginMarketplaceView } from './plugin-marketplace.ts'
import { profilePackagePath, readProfilePackages } from './marketplace.ts'
import type { BuiltinPluginId } from '../../builtin-plugins.js'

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
  readonly applySetting: (key: keyof SettingsSnapshot, patch: TuiSettings, label: string) => void
  readonly hostSettings: () => readonly CenterHostSettingsEntry[]
  readonly configurableProviderIds: () => ReadonlySet<string>
  readonly openProviderPicker: () => void
  readonly openProviderRoute: (name: string, profile?: Record<string, unknown>) => void
  readonly openOcrSettings: () => void
  readonly openWebSearchSettings: () => void
  readonly openDshPluginSearch?: () => void
  readonly selectModel: (provider: string, model: string) => Promise<void>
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

function tabBarRow(active: SettingsCenterTabId): PanelRow {
  const labels = TABS.map(tab => tab.id === active ? `[${tabLabel(tab)}]` : tabLabel(tab))
  return {
    text: `${String(TAB_IDS.indexOf(active) + 1)}/${String(TABS.length)} · ${labels.join(' · ')}`,
    tone: 'dim',
    selectable: false,
  }
}

function sectionText(title: string): PanelRow {
  return { text: title, tone: 'accent', bold: true, selectable: false }
}

function hintRow(value: string): PanelRow {
  return { text: value, tone: 'dim', selectable: false }
}

function handoff(controller: PiPanelController, open: () => void): void {
  controller.close()
  open()
}

function tabBarEntries(active: SettingsCenterTabId): SettingsCenterEntry[] {
  return [{ row: tabBarRow(active) }]
}

function providerEntries(deps: SettingsCenterDeps): SettingsCenterEntry[] {
  const entries = tabBarEntries('providers')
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
  const profiles = readProviderProfiles(ctx)
  const defaults = getService<{
    currentSelection(): { provider: string; model: string } | undefined
  }>(ctx, 'agentDefaultModel')?.currentSelection()
  const configurable = deps.configurableProviderIds()
  const listed = new Set<string>()
  for (const provider of providers) {
    listed.add(provider.id)
    const profile = profiles.get(provider.id)
    const configurableRoute = configurable.has(provider.id)
    const action = profile !== undefined
      ? () => deps.openProviderRoute(provider.id, profile)
      : configurableRoute ? () => deps.openProviderRoute(provider.id) : undefined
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
    const action = () => deps.openProviderRoute(name, profile)
    push(modelProviderRow({
      name,
      profile,
      registered: false,
      current: current?.provider === name,
      isDefault: defaults?.provider === name,
      configurable: configurable.has(name),
      actionable: true,
    }, t), controller => handoff(controller, action))
  }
  const zh = currentLocale() === 'zh'
  const ocr = ctx.bail('dsh-pi/ocr-settings')
  if (ocr !== undefined) {
    push(sectionText(t('OCR providers', 'OCR 供应商')))
    push(
      { text: `${t('OCR service', 'OCR 服务')}  ${formatOcrSummary(ocr.values, zh)}  ›`, tone: 'accent' },
      controller => handoff(controller, deps.openOcrSettings),
    )
  }
  const search = ctx.bail('dsh-pi/web-search-settings')
  if (search !== undefined) {
    push(sectionText(t('Web Search providers', 'Web Search 供应商')))
    push(
      { text: `${t('Search service', '搜索服务')}  ${formatWebSearchSummary(search.values, zh)}  ›`, tone: 'accent' },
      controller => handoff(controller, deps.openWebSearchSettings),
    )
  }
  return entries
}

async function modelEntries(deps: SettingsCenterDeps, agent: Agent): Promise<SettingsCenterEntry[]> {
  const entries = tabBarEntries('models')
  const ctx = deps.panel.ctx
  const current = agent.model.current()
  const choices = await readModelChoices(ctx, current)
  if (deps.panel.isDisposed()) return entries
  const defaults = getService<{
    currentSelection(): { provider: string; model: string } | undefined
  }>(ctx, 'agentDefaultModel')?.currentSelection()
  entries.push({ row: sectionText(text('Model routes', '模型路由')) })
  if (choices.length === 0) {
    entries.push({ row: hintRow(text('No models are advertised by registered providers.', '已注册供应商未公布任何模型。')) })
    entries.push({ row: hintRow(text('Use Providers to add or configure a route.', '请在“供应商”中添加或配置路由。')) })
    return entries
  }
  const isCurrent = (choice: ModelChoice): boolean =>
    current?.provider === choice.provider && current.model === choice.model
  const sorted = [...choices].sort((left, right) => {
    const currentDelta = Number(isCurrent(right)) - Number(isCurrent(left))
    if (currentDelta !== 0) return currentDelta
    return left.provider.localeCompare(right.provider) || left.model.localeCompare(right.model)
  })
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
    entries.push({
      row: {
        text: parts.join(' · '),
        ...currentChoice ? { tone: 'accent' as const } : {},
      },
      activate: async () => {
        try {
          await deps.selectModel(choice.provider, choice.model)
          deps.notify(text(
            `Model selected: ${choice.provider}/${choice.model}. New steps use it; new chats default to it.`,
            `已选择模型：${choice.provider}/${choice.model}。后续步骤使用该模型，新对话默认使用该模型。`,
          ))
        } catch (error: unknown) {
          deps.notify(text(
            `Could not select model: ${messageOf(error)}`,
            `无法选择模型：${messageOf(error)}`,
          ), 'error')
        }
      },
    })
  }
  entries.push({
    row: hintRow(text(
      'Enter selects the route and saves it as the default for new chats.',
      'Enter 选择该路由并设为新对话的默认模型。',
    )),
  })
  return entries
}

function pluginEntries(deps: SettingsCenterDeps): SettingsCenterEntry[] {
  const bridge = deps.panel.ctx.bail('dsh-pi/builtin-plugins')
  const packages = readProfilePackages(profilePackagePath())
  const states = bridge?.list() ?? []
  const view = pluginMarketplaceView(states, packages, currentLocale() === 'zh', bridge !== undefined)
  const entries: SettingsCenterEntry[] = [...tabBarEntries('plugins')]
  for (const [index, row] of view.rows.entries()) {
    if (index === 0 && deps.openDshPluginSearch !== undefined) {
      const openSearch = deps.openDshPluginSearch
      entries.push({
        row: { text: text('Search dsh-plugin online…', '联网搜索 dsh-plugin…'), tone: 'accent' },
        activate: controller => handoff(controller, openSearch),
      })
    }
    const id = view.pluginIds[index]
    if (id === undefined || bridge === undefined || row.selectable === false) {
      entries.push({ row })
      continue
    }
    entries.push({
      row,
      activate: async () => {
        const plugin = bridge.list().find(state => state.id === id)
        if (plugin === undefined) return
        try {
          await bridge.setEnabled(id, !plugin.enabled)
        } catch (error: unknown) {
          deps.notify(text(
            `Could not save plugin state: ${messageOf(error)}`,
            `无法保存插件状态：${messageOf(error)}`,
          ), 'error')
        }
      },
    })
  }
  return entries
}

function advancedEntries(deps: SettingsCenterDeps): SettingsCenterEntry[] {
  const entries = tabBarEntries('advanced')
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
  for (const [label, open] of links) {
    if (label === undefined) continue
    entries.push({
      row: { text: label, tone: 'accent' },
      activate: controller => handoff(controller, open),
    })
  }
  return entries
}

/**
 * Open the unified configuration center.
 * @param deps - host services and the existing panel openers.
 * @param initial - optional starting tab and fullscreen mode.
 */
export function openSettingsCenter(
  deps: SettingsCenterDeps,
  initial: { readonly tab?: SettingsCenterTabId; readonly fullscreen?: boolean } = {},
): void {
  const panelDeps = deps.panel
  if (panelDeps.isDisposed()) return
  const center = {
    tab: initial.tab ?? 'settings' as SettingsCenterTabId,
    fullscreen: initial.fullscreen ?? false,
    settings: deps.readSettingsSnapshot(),
    entries: [] as SettingsCenterEntry[],
    closed: false,
  }
  let currentSession: TuiOverlaySession | undefined
  let currentPanel: PiPanel | undefined
  let modelGeneration = 0
  let pending = false
  let reopen = false

  const currentTab = (): TabSpec => TABS.find(tab => tab.id === center.tab) ?? TABS[0]!
  const title = (): string => {
    const full = center.fullscreen ? ` · ${text('full screen', '全屏')}` : ''
    return `⬢ ${text('Configuration center', '配置中心')} · ${tabLabel(currentTab())}${full}`
  }
  const layout = (): Pick<TuiOverlayOptions, 'width' | 'minWidth' | 'maxHeight' | 'margin' | 'anchor'> => (
    center.fullscreen
      ? { anchor: 'center', width: '100%', maxHeight: '100%', margin: 0 }
      : { anchor: 'center', width: '88%', minWidth: 54, maxHeight: '90%', margin: 1 }
  )

  const settingsEntries = (): SettingsCenterEntry[] => {
    const entries = tabBarEntries('settings')
    const base = settingsRows(center.settings)
    const extras = deps.hostSettings()
    const formatted = formatSettingsPanelRows(base, extras)
    const baseRows = formatted.slice(0, base.length)
    const extraRows = formatted.slice(base.length)
    for (const [index, row] of baseRows.entries()) {
      const key = base[index]!.key
      entries.push({
        row: {
          text: row!.text,
          ...row!.tone === undefined ? {} : { tone: row!.tone },
          ...row!.bold === undefined ? {} : { bold: row!.bold },
          ...row!.highlight === undefined ? {} : { highlight: row!.highlight },
        },
        activate: () => {
          const patch = toggleSetting(center.settings, key)
          deps.applySetting(key, patch, base[index]!.label)
          center.settings = { ...center.settings, ...patch } as SettingsSnapshot
        },
      })
    }
    entries.push({ row: sectionText(text('Host settings', '宿主设置')) })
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
    ...tabBarEntries(center.tab),
    { row: hintRow(text('Loading model catalog…', '正在读取模型目录…')) },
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
          ...tabBarEntries('models'),
          { row: { text: text(`Could not read models: ${messageOf(error)}`, `无法读取模型目录：${messageOf(error)}`), tone: 'error', selectable: false } },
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

  const toggleFullscreen = (): void => {
    center.fullscreen = !center.fullscreen
    const previous = currentSession
    if (previous === undefined) {
      reopen = true
      queueMicrotask(() => { if (reopen && !panelDeps.isDisposed()) openOverlay() })
      return
    }
    reopen = true
    void previous.close()
  }

  const openOverlay = (): void => {
    if (panelDeps.isDisposed()) return
    reopen = false
    center.closed = false
    modelGeneration += 1
    const initialEntries = buildForTab(center.tab)
    center.entries = initialEntries
    const options = layout()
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
              '1–5/Tab/←→ section · ↑↓ select · Enter change · f fullscreen · Esc close',
              '1–5/Tab/←→ 分区 · ↑↓ 选择 · Enter 修改 · f 全屏/窗口 · Esc 关闭',
            ),
            onInput: (data, controller) => {
              if (data === 'f' || data === 'F') {
                toggleFullscreen()
                return true
              }
              if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
                switchTab(TAB_IDS.indexOf(center.tab) + 1)
                controller.setRows(center.entries.map(entry => entry.row))
                controller.setTitle(title())
                controller.select(0)
                return true
              }
              if (matchesKey(data, Key.shift(Key.tab)) || matchesKey(data, Key.left)) {
                switchTab(TAB_IDS.indexOf(center.tab) - 1)
                controller.setRows(center.entries.map(entry => entry.row))
                controller.setTitle(title())
                controller.select(0)
                return true
              }
              const digit = /^[1-9]$/u.exec(data)?.[0]
              if (digit !== undefined) {
                const index = Number(digit) - 1
                if (index < TABS.length) {
                  switchTab(index)
                  controller.setRows(center.entries.map(entry => entry.row))
                  controller.setTitle(title())
                  controller.select(0)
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
                deps.notify(text(
                  `Configuration action failed: ${messageOf(error)}`,
                  `配置操作失败：${messageOf(error)}`,
                ), 'error')
              }).finally(() => {
                pending = false
              })
            },
          },
          options,
        )
        return currentPanel
      },
      options,
    }, 'overlay')
    currentSession = session
    void session.closed.then(() => {
      if (currentSession !== session) return
      currentSession = undefined
      currentPanel = undefined
      center.closed = true
      if (reopen && !panelDeps.isDisposed()) openOverlay()
    })
    panelDeps.requestRender()
    if (center.tab === 'models') loadModels()
  }

  openOverlay()
}
