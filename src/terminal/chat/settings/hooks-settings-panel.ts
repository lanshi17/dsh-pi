/**
 * `/settings hooks` TUI panel: hooks switch, per-event filters and hook trust.
 * @module dsh-pi/terminal/chat/hooks-settings-panel
 */

import type {} from '../../../shared/contracts/events.js'
import { HOOK_EVENT_NAMES } from '../../../shared/contracts/hook-events.js'
import type { HooksFileStateInfo } from '../../../shared/contracts/bridges.js'
import { messageOf } from '../../../shared/text/utils.js'
import { displayInlineText } from '../../core/text.js'
import { currentLocale, messages } from '../../core/i18n.js'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PanelRow, type PiPanelDeps } from '../../components/panels.js'

type Confirm = (title: string, detail: string, accept: () => void, cancel: () => void, label: string) => void
type Notice = (text: string, tone?: 'info' | 'warning' | 'error') => void

interface Entry {
  readonly row: PanelRow
  readonly activate?: () => void
}

function hookFileSummary(
  label: string,
  state: HooksFileStateInfo,
  trusted: boolean,
  zh: boolean,
): Entry {
  const t = (en: string, cn: string): string => zh ? cn : en
  if (!state.exists) return { row: { text: `${label}  ${displayInlineText(state.path)} · ${t('missing', '缺失')}`, tone: 'dim', selectable: false } }
  const count = Object.values(state.hooks).reduce((sum, items) => sum + (items?.length ?? 0), 0)
  const errors = state.errors.length === 0 ? '' : ` · ${String(state.errors.length)} ${t('problem(s)', '个问题')}: ${displayInlineText(state.errors[0] ?? '')}`
  return {
    row: {
      text: `${label}  ${trusted ? t('trusted', '已信任') : t('untrusted', '未信任')} · ${String(count)} ${t('hook(s)', '个 hook')} · ${displayInlineText(state.path)}${errors}`,
      tone: state.errors.length > 0 ? 'warning' : trusted ? 'success' : 'warning',
      selectable: false,
    },
  }
}

/** Open the hooks settings panel. */
export async function openHooksSettings(
  deps: PiPanelDeps,
  confirm: Confirm,
  notice: Notice,
  selected = 0,
): Promise<void> {
  const { ctx } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string): string => zh ? cn : en
  const bridge = ctx.bail('dsh-pi/hooks-settings')
  if (bridge === undefined) {
    notice(t('Hook settings are unavailable in this profile.', '当前配置未加载 Hooks 设置。'), 'error')
    return
  }
  const { values } = bridge
  const entries: Entry[] = []
  const reopen = (index = selected): void => { void openHooksSettings(deps, confirm, notice, index) }
  const persist = async (operation: () => Promise<void>, message: string, index = selected): Promise<void> => {
    try {
      await operation()
      notice(message, 'info')
    } catch (error: unknown) {
      notice(t(`Could not save hook settings: ${messageOf(error)}`, `无法保存 Hooks 设置：${messageOf(error)}`), 'error')
    }
    reopen(index)
  }
  entries.push({
    row: { text: `Hooks enabled  ${values.hooks ? messages().values.on : messages().values.off}`, tone: values.hooks ? undefined : 'dim' },
    activate() {
      void persist(
        () => bridge.save({ hooks: !values.hooks }),
        t('Hooks switch saved; restart dsh-pi to apply.', 'Hooks 开关已保存；重启 dsh-pi 后生效。'),
      )
    },
  })
  const active = new Set(values.hookEvents)
  for (const event of HOOK_EVENT_NAMES) {
    entries.push({
      row: { text: `Hook · ${event}  ${active.has(event) ? messages().values.on : messages().values.off}`, tone: active.has(event) ? undefined : 'dim' },
      activate() {
        if (active.has(event)) active.delete(event)
        else active.add(event)
        const ordered = HOOK_EVENT_NAMES.filter(item => active.has(item))
        void persist(
          () => bridge.save({ hookEvents: ordered }),
          t('Hook event filters saved; restart dsh-pi to apply.', 'Hook 事件过滤已保存；重启 dsh-pi 后生效。'),
        )
      },
    })
  }
  const status = bridge.status(deps.cwd)
  entries.push(hookFileSummary(t('Project hooks', '项目 Hooks'), status.project, status.projectTrusted, zh))
  entries.push(hookFileSummary(t('User hooks', '用户 Hooks'), status.user, status.userTrusted, zh))
  entries.push({
    row: { text: `${t('Trust hook files', '信任 Hook 文件')}  ${t('record current hashes · live', '记录当前哈希 · 立即生效')}  ›` },
    activate() {
      confirm(
        t('Trust hook files?', '信任 Hook 文件？'),
        t('Records the current project and user hooks.json hashes. Trusted hook commands run as shell processes on agent events.', '记录当前项目与用户 hooks.json 的哈希。受信任的 hook 命令会在代理事件触发时以 shell 进程执行。'),
        () => {
          void (async () => {
            try {
              const result = bridge.trust(deps.cwd)
              const parts = [
                result.trusted.length === 0
                  ? t('No hooks file to trust.', '没有可信任的 hooks 文件。')
                  : t(`Trusted ${String(result.trusted.length)} hook file(s).`, `已信任 ${String(result.trusted.length)} 个 hooks 文件。`),
                ...result.missing.length === 0 ? [] : [t(`Missing: ${String(result.missing.length)}.`, `缺失：${String(result.missing.length)} 个。`)],
              ]
              notice(parts.join(' '), 'info')
            } catch (error: unknown) {
              notice(t(`Could not record hook trust: ${messageOf(error)}`, `无法记录 hook 信任：${messageOf(error)}`), 'error')
            }
            reopen(selected)
          })()
        },
        () => reopen(selected),
        t('trust', '信任'),
      )
    },
  })
  entries.push({
    row: { text: `${t('Clear hook trust', '清除 Hook 信任')}  ${t('hooks stop running until trusted again · live', '再次信任前 hooks 不会运行 · 立即生效')}  ›`, tone: 'warning' },
    activate() {
      confirm(
        t('Clear hook trust?', '清除 Hook 信任？'),
        t('Removes every recorded trust hash. Hooks will not run until trusted again.', '移除所有已记录的信任哈希。再次信任前 hooks 不会运行。'),
        () => {
          try {
            bridge.untrust()
            notice(t('Cleared hook trust; hooks will not run until trusted again.', '已清除 hook 信任；再次信任前 hooks 不会运行。'), 'info')
          } catch (error: unknown) {
            notice(t(`Could not clear hook trust: ${messageOf(error)}`, `无法清除 Hook 信任：${messageOf(error)}`), 'error')
          }
          reopen(selected)
        },
        () => reopen(selected),
        t('clear', '清除'),
      )
    },
  })
  entries.push({
    row: { text: `${t('Refresh', '刷新')}  ›` },
    activate() { reopen(0) },
  })
  const rows = entries.map(entry => entry.row)
  openRowsPanel(
    deps,
    `⬢ ${t('Hooks', 'Hooks')}`,
    rows,
    FULL_PAGE_OVERLAY,
    {
      actionLabel: t('edit', '编辑'),
      initialIndex: Math.min(selected, Math.max(0, rows.length - 1)),
      activate(controller) {
        const entry = entries[controller.index]
        if (entry?.activate === undefined) return
        controller.close()
        entry.activate()
      },
    },
  )
}
