/**
 * Plugin marketplace page: built-in plugins (installed, enabled by default)
 * and the profile's external bundles. Enter toggles the selected built-in;
 * changes persist in DSH settings and apply on the next dsh-pi start because
 * the shipped profile disables HMR.
 *
 * @module dsh-pi/terminal/chat/plugin-marketplace
 */

import type {} from '../../../shared/contracts/events.js'
import type { BuiltinPluginId, BuiltinPluginState } from '../../../shared/contracts/bridges.js'
import { messageOf } from '../../../shared/text/utils.js'
import { currentLocale, panelName } from '../../core/i18n.ts'
import { FULL_PAGE_OVERLAY, openRowsPanel, sectionRow, type PanelRow, type PiPanelDeps } from '../../components/panels.ts'
import { profilePackagePath, readProfilePackages, type ProfilePackages } from './marketplace.ts'

/** Rows plus the plugin id each selectable row toggles. */
export interface PluginMarketplaceView {
  readonly rows: readonly PanelRow[]
  readonly pluginIds: readonly (BuiltinPluginId | undefined)[]
}

/** Optional online marketplace hooks for the page. */
export interface PluginMarketplaceActions {
  /** Open the online dsh-plugin search prompt. */
  readonly searchOnline?: () => void
}

/**
 * Build the plugin marketplace rows.
 * @param states - built-in plugin states from the host bridge.
 * @param packages - profile package facts.
 * @param zh - whether to render Chinese labels.
 * @param bridgeAvailable - whether the host bridge is mounted.
 * @returns rows and the plugin id mapped to every row index.
 */
export function pluginMarketplaceView(
  states: readonly BuiltinPluginState[],
  packages: ProfilePackages,
  zh: boolean,
  bridgeAvailable: boolean,
): PluginMarketplaceView {
  const t = (en: string, cn: string): string => zh ? cn : en
  const rows: PanelRow[] = []
  const pluginIds: (BuiltinPluginId | undefined)[] = []
  const push = (row: PanelRow, id?: BuiltinPluginId): void => {
    rows.push(row)
    pluginIds.push(id)
  }
  push(sectionRow(t('Built-in plugins · installed · enabled by default', '内置插件 · 已安装 · 默认启用')))
  if (!bridgeAvailable) {
    push({
      text: t('  Built-in plugin controls are unavailable in this profile.', '  当前配置无法读取内置插件状态。'),
      tone: 'warning',
      selectable: false,
    })
  }
  for (const state of states) {
    const title = zh ? state.title.zh : state.title.en
    const description = zh ? state.description.zh : state.description.en
    const status = state.enabled
      ? t('enabled', '已启用')
      : t('disabled', '未启用')
    const pending = state.enabled === state.active ? '' : ` · ${t('restart to apply', '重启后生效')}`
    push({
      text: `${state.enabled ? '●' : '○'} ${title} · ${t('installed', '已安装')} · ${status}${pending}`,
      tone: state.enabled !== state.active ? 'warning' : state.enabled ? undefined : 'dim',
      selectable: bridgeAvailable,
    }, state.id)
    push({ text: `    ${description}`, tone: 'dim', selectable: false })
  }
  push({ text: '', selectable: false })
  push(sectionRow(t('Profile bundles', '配置包')))
  if (packages.dependencies.length === 0) {
    push({ text: t('  none declared', '  未声明'), tone: 'dim', selectable: false })
  } else {
    for (const dependency of packages.dependencies) {
      push({ text: `  ${dependency.name}  ${dependency.version}`, selectable: false })
    }
  }
  push({
    text: t(
      'Use /marketplace search|install|remove for external packages; Enter toggles a built-in plugin.',
      '外部包使用 /marketplace search|install|remove；Enter 切换内置插件。',
    ),
    tone: 'dim',
    selectable: false,
  })
  return { rows, pluginIds }
}

/**
 * Open the interactive plugin marketplace panel.
 * @param deps - live terminal collaborators.
 * @param notify - append a transcript notice on save failures.
 */
export function openPluginMarketplace(
  deps: PiPanelDeps,
  notify?: (text: string, tone?: 'info' | 'warning' | 'error') => void,
  actions: PluginMarketplaceActions = {},
): void {
  if (deps.isDisposed()) return
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string): string => zh ? cn : en
  const bridge = deps.ctx.bail('dsh-pi/builtin-plugins')
  const packages = readProfilePackages(profilePackagePath())
  let onlineIndex = -1
  const build = (): PluginMarketplaceView => {
    const view = pluginMarketplaceView(bridge?.list() ?? [], packages, zh, bridge !== undefined)
    onlineIndex = -1
    if (actions.searchOnline === undefined) return view
    onlineIndex = 1
    return {
      rows: [view.rows[0]!, { text: t('Search dsh-plugin online…', '联网搜索 dsh-plugin…'), tone: 'accent' }, ...view.rows.slice(1)],
      pluginIds: [view.pluginIds[0], undefined, ...view.pluginIds.slice(1)],
    }
  }
  let view = build()
  let busy = false
  const title = (): string => {
    const states = bridge?.list() ?? []
    const enabled = states.filter(state => state.enabled).length
    return `⬢ ${panelName('marketplace')} · ${String(enabled)}/${String(states.length)}`
  }
  openRowsPanel(
    deps,
    title(),
    view.rows,
    FULL_PAGE_OVERLAY,
    {
      actionLabel: t('toggle', '切换'),
      initialStatus: t(
        'Enter toggles the selected built-in plugin; restart dsh-pi to apply pending changes.',
        'Enter 切换所选内置插件；待生效的改动需重启 dsh-pi。',
      ),
      activate(controller) {
        const id = view.pluginIds[controller.index]
        if (id === undefined) {
          if (actions.searchOnline !== undefined && controller.index === onlineIndex) {
            controller.close()
            actions.searchOnline()
          }
          return
        }
        if (bridge === undefined || busy) return
        const state = bridge.list().find(item => item.id === id)
        if (state === undefined) return
        busy = true
        const label = zh ? state.title.zh : state.title.en
        const enabled = !state.enabled
        controller.notify(t(`Saving ${label}…`, `正在保存 ${label}…`), 'accent')
        void bridge.setEnabled(id, !state.enabled).then(() => {
          busy = false
          view = build()
          controller.setRows(view.rows)
          controller.setTitle(title())
          controller.notify(t(
            `${label}: ${enabled ? 'enabled' : 'disabled'} · restart dsh-pi to apply.`,
            `${label}：${enabled ? '已启用' : '未启用'} · 重启 dsh-pi 后生效。`,
          ), 'success')
        }, (error: unknown) => {
          busy = false
          const message = t(
            `Could not save plugin state: ${messageOf(error)}`,
            `无法保存插件状态：${messageOf(error)}`,
          )
          notify?.(message, 'error')
          controller.notify(message, 'error')
        })
      },
    },
  )
}
