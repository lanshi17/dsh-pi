/**
 * `/events` and `/settings events` TUI panels:
 * - source status, declarative trigger routing and persisted task list;
 * - configuration for inbound sources, trigger default action, hooks toggle,
 *   per-event hook filters and hook-file trust.
 * @module dsh-pi/terminal/chat/events-panel
 */

import type {} from '../../hooks.js'
import { HOOK_EVENTS, hooksStatus, trustHooks, untrustHooks } from '../../hooks.js'
import type {} from '../../inbound-service.js'
import { getActiveInboundTaskService } from '../../inbound-service.js'
import { isValidNotifyWebsocketUrl } from '../../notify-websocket.js'
import type { TaskQueueSnapshot } from '../../tasks.js'
import type { TriggerRuleDescription } from '../../triggers.js'
import { messageOf } from '../../utils.js'
import { FindPrompt } from '../components/dialogs.js'
import { displayInlineText, displayText } from '../components/text.js'
import { currentLocale, messages, panelName } from '../i18n.js'
import { openRowsPanel, type PanelRow, type PiPanelDeps } from '../pi.js'
import {
  compactText,
  formatSourceStatus,
  formatTaskRow,
  formatTriggerConditions,
  formatTriggerRule,
  padColumn,
  taskDetailLines,
} from './events-format.js'

type Confirm = (title: string, detail: string, accept: () => void, cancel: () => void, label: string) => void
type Notice = (text: string, tone?: 'info' | 'warning' | 'error') => void

interface Entry {
  readonly row: PanelRow
  readonly activate?: () => void
}

function section(title: string, detail: string): Entry {
  return {
    row: { text: `── ${title} · ${detail} ──`, tone: 'dim', selectable: false },
  }
}

function infoLine(label: string, value: string, tone?: PanelRow['tone']): Entry {
  return {
    row: { text: `${padColumn(label)}${value}`, ...tone === undefined ? {} : { tone }, selectable: false },
  }
}

function actionLine(label: string, value: string, tone: PanelRow['tone'], activate: () => void): Entry {
  return {
    row: { text: `${padColumn(label)}${value}  ›`, tone },
    activate,
  }
}

/** Open the read-only trigger rule detail panel. */
function openTriggerDetail(deps: PiPanelDeps, rule: TriggerRuleDescription, zh: boolean): void {
  const t = (en: string, cn: string): string => zh ? cn : en
  const template = rule.promptTemplate === undefined
    ? t('not set', '未设置')
    : `${rule.promptTemplate} · ${rule.template?.source ?? 'unknown'}${rule.template?.path === undefined ? '' : ` · ${rule.template.path}`}`
  const rows: PanelRow[] = [
    { text: `Rule      #${String(rule.index + 1)} ${rule.id}`, selectable: false },
    { text: `State     ${rule.enabled ? t('enabled', '启用') : t('disabled', '停用')}`, selectable: false },
    { text: `Action    ${rule.action}`, selectable: false },
    { text: `Reply     ${rule.reply ?? t('origin (default)', 'origin（默认）')}`, selectable: false },
    { text: `Template  ${template}`, selectable: false },
    { text: `When      ${formatTriggerConditions(rule.when, zh)}`, selectable: false },
  ]
  openRowsPanel(deps, `⬢ ${panelName('events')} · ${rule.id}`, rows, {
    anchor: 'center', width: '82%', minWidth: 48, maxHeight: '86%', margin: 1,
  })
}

/** Open the read-only task detail panel. */
function openTaskDetail(deps: PiPanelDeps, snapshot: TaskQueueSnapshot, zh: boolean, now: number): void {
  const rows: PanelRow[] = taskDetailLines(snapshot, now, zh).map(text => ({ text, selectable: false }))
  openRowsPanel(deps, `⬢ ${panelName('events')} · ${snapshot.task.id}`, rows, {
    anchor: 'center', width: '86%', minWidth: 50, maxHeight: '90%', margin: 1,
  })
}

/**
 * Open the events dashboard: sources, trigger routing, task queue and quick
 * links to configuration.
 */
export async function openEventsPanel(
  deps: PiPanelDeps,
  confirm: Confirm,
  notice: Notice,
  selected = 0,
): Promise<void> {
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string): string => zh ? cn : en
  const service = getActiveInboundTaskService()
  if (service === undefined) {
    notice(t('Inbound events are unavailable in this profile.', '当前配置未加载入站事件服务。'), 'error')
    return
  }
  const rebuild = (index = selected): void => {
    void openEventsPanel(deps, confirm, notice, index)
  }
  const sources = service.status()
  const triggers = service.triggerStatus()
  const tasks = service.listTasks(60)
  const now = Date.now()
  const entries: Entry[] = []

  entries.push(section(t('Sources', '事件源'), String(sources.length)))
  if (sources.length === 0) {
    entries.push(infoLine(t('Status', '状态'), t('no inbound source enabled', '未启用入站来源'), 'dim'))
  }
  for (const status of sources) {
    const formatted = formatSourceStatus(status, zh)
    entries.push(infoLine(status.kind, formatted.text, formatted.tone))
  }

  const enabledRules = triggers.rules.filter(rule => rule.enabled).length
  entries.push(section(
    t('Trigger routing', '触发器路由'),
    `${String(enabledRules)}/${String(triggers.rules.length)} ${t('enabled', '启用')} · ${t('default', '默认')} ${triggers.defaultAction}`,
  ))
  if (triggers.rules.length === 0) {
    entries.push(infoLine(
      t('Rules', '规则'),
      triggers.defaultAction === 'enqueue'
        ? t('none · raw prompts are queued', '无规则 · 原始提示直接入队')
        : t('none · unmatched events are ignored', '无规则 · 未命中事件被忽略'),
      'dim',
    ))
  }
  for (const rule of triggers.rules) {
    const formatted = formatTriggerRule(rule, zh)
    entries.push(actionLine(`#${String(rule.index + 1)} ${rule.id}`, formatted.text, formatted.tone ?? 'accent', () => {
      openTriggerDetail(deps, rule, zh)
    }))
  }

  const queuedCount = tasks.filter(task => task.state === 'queued').length
  entries.push(section(
    t('Task queue', '任务队列'),
    `${String(tasks.length)} ${t('shown', '显示')} · ${String(queuedCount)} ${t('queued', '排队')}`,
  ))
  if (tasks.length === 0) {
    entries.push(infoLine(t('Tasks', '任务'), t('no queued or accepted tasks', '暂无排队或已接收任务'), 'dim'))
  }
  for (const snapshot of tasks) {
    const formatted = formatTaskRow(snapshot, now, zh)
    entries.push(actionLine('', formatted.text, formatted.tone ?? 'accent', () => {
      openTaskDetail(deps, snapshot, zh, Date.now())
    }))
  }

  entries.push(actionLine(t('Refresh', '刷新'), '', 'accent', () => { rebuild(0) }))
  entries.push(actionLine(t('Configure sources & hooks', '配置事件源与 Hooks'), '', 'accent', () => {
    void openEventSettings(deps, confirm, notice, 0)
  }))

  const rows = entries.map(entry => entry.row)
  openRowsPanel(
    deps,
    `⬢ ${panelName('events')} · ${String(sources.length)} ${t('sources', '源')} · ${String(triggers.rules.length)} ${t('rules', '规则')} · ${String(tasks.length)} ${t('tasks', '任务')}`,
    rows,
    { anchor: 'center', width: '88%', minWidth: 54, maxHeight: '92%', margin: 1 },
    {
      actionLabel: t('open', '打开'),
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

function hookFileSummary(
  label: string,
  state: ReturnType<typeof hooksStatus>['project'],
  trusted: boolean,
  zh: boolean,
): Entry {
  const t = (en: string, cn: string): string => zh ? cn : en
  if (!state.exists) return infoLine(label, `${displayInlineText(state.path)} · ${t('missing', '缺失')}`, 'dim')
  const count = Object.values(state.hooks).reduce((sum, items) => sum + (items?.length ?? 0), 0)
  const errors = state.errors.length === 0 ? '' : ` · ${String(state.errors.length)} ${t('problem(s)', '个问题')}: ${compactText(state.errors[0] ?? '', 48)}`
  return infoLine(
    label,
    `${trusted ? t('trusted', '已信任') : t('untrusted', '未信任')} · ${String(count)} ${t('hook(s)', '个 hook')} · ${displayInlineText(state.path)}${errors}`,
    state.errors.length > 0 ? 'warning' : trusted ? 'success' : 'warning',
  )
}

/**
 * Open the event-driven settings panel for inbound sources, trigger default
 * action and hooks configuration. Profile mutations take effect for source
 * switches on the next host restart; trigger default action is live.
 */
export async function openEventSettings(
  deps: PiPanelDeps,
  confirm: Confirm,
  notice: Notice,
  selected = 0,
): Promise<void> {
  const { ctx, palette, overlayManager } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string): string => zh ? cn : en
  const inboundBridge = ctx.bail('dsh-pi/inbound-settings')
  if (inboundBridge === undefined) {
    notice(t('Event settings are unavailable in this profile.', '当前配置未加载事件设置。'), 'error')
    return
  }
  const hooksBridge = ctx.bail('dsh-pi/hooks-settings')
  const values = inboundBridge.values
  const hookValues = hooksBridge?.values
  const entries: Entry[] = []
  const reopen = (index = selected): void => { void openEventSettings(deps, confirm, notice, index) }
  const persist = async (operation: () => Promise<void>, message?: string, index = selected): Promise<void> => {
    try {
      await operation()
      if (message !== undefined) notice(message, 'info')
    } catch (error: unknown) {
      notice(t(`Could not save event settings: ${messageOf(error)}`, `无法保存事件设置：${messageOf(error)}`), 'error')
    }
    reopen(index)
  }
  const promptRow = (
    label: string,
    current: string,
    hint: string,
    validate: (text: string) => string | undefined,
    apply: (text: string) => Promise<void>,
    restart: boolean,
  ): Entry => ({
    row: { text: `${padColumn(label)}${current === '' ? t('not set', '未配置') : displayInlineText(current)}  ›`, tone: 'accent' },
    activate() {
      const currentIndex = selected
      const overlay = overlayManager.open({
        create: () => new FindPrompt(palette, text => {
          void overlay.close()
          const trimmed = text.trim()
          if (trimmed === current) return reopen(currentIndex)
          const invalid = validate(trimmed)
          if (invalid !== undefined) {
            notice(invalid, 'error')
            return reopen(currentIndex)
          }
          void persist(() => apply(trimmed), restart ? t('Saved; restart dsh-pi to apply.', '已保存；重启 dsh-pi 后生效。') : undefined, currentIndex)
        }, () => { void overlay.close(); reopen(currentIndex) }, current, label, t('Enter save · Esc cancel', 'Enter 保存 · Esc 取消')),
        options: { anchor: 'center', width: '78%', minWidth: 44, maxHeight: 12, margin: 1 },
      })
    },
  })
  const toggleLine = (
    label: string,
    value: boolean,
    apply: (next: boolean) => Promise<void>,
    message: string,
  ): Entry => ({
    row: {
      text: `${padColumn(label)}${value ? messages().values.on : messages().values.off}`,
      tone: value ? 'success' : 'dim',
    },
    activate() { void persist(() => apply(!value), message) },
  })

  entries.push(section(t('Inbound sources', '入站事件源'), t('profile · restart to apply switches', 'profile 配置 · 开关需重启生效')))
  entries.push(toggleLine(
    t('Webhook receiver', 'Webhook 接收端'),
    values.webhook,
    next => inboundBridge.save({ webhook: next }),
    t('Webhook receiver switch saved; restart dsh-pi to apply.', 'Webhook 接收端开关已保存；重启 dsh-pi 后生效。'),
  ))
  entries.push(promptRow(
    t('Webhook path', 'Webhook 路径'),
    values.webhookPath,
    '/hooks/notify',
    text => text === ''
      ? undefined
      : !text.startsWith('/') || text.length > 256 || /[?#\s]/u.test(text)
        ? t('Use a path that starts with / and has no query or whitespace.', '请输入以 / 开头且不含查询参数或空白的路径。')
        : undefined,
    async text => { await inboundBridge.save({ webhookPath: text }) },
    true,
  ))
  entries.push(toggleLine(
    t('Feishu events', '飞书事件'),
    values.feishuEvents,
    next => inboundBridge.save({ feishuEvents: next }),
    t('Feishu events switch saved; restart dsh-pi to apply.', '飞书事件开关已保存；重启 dsh-pi 后生效。'),
  ))
  entries.push({
    row: {
      text: `${padColumn(t('Feishu transport', '飞书传输方式'))}${values.feishuEventsTransport}  ›`,
      tone: 'accent',
    },
    activate() {
      const next = values.feishuEventsTransport === 'webhook' ? 'long-connection' : 'webhook'
      void persist(
        () => inboundBridge.save({ feishuEventsTransport: next }),
        t(`Feishu transport: ${next}; restart dsh-pi to apply.`, `飞书传输方式：${next}；重启 dsh-pi 后生效。`),
      )
    },
  })
  entries.push(toggleLine(
    t('Notify WebSocket', 'Notify WebSocket'),
    values.notifyWebsocket,
    next => inboundBridge.save({ notifyWebsocket: next }),
    t('Notify WebSocket switch saved; restart dsh-pi to apply.', 'Notify WebSocket 开关已保存；重启 dsh-pi 后生效。'),
  ))
  entries.push(promptRow(
    t('Notify WS URL', 'Notify WS 地址'),
    values.notifyWebsocketUrl,
    'wss://notify.lanshi.dev/ws',
    text => text === '' || isValidNotifyWebsocketUrl(text)
      ? undefined
      : t('Use wss:// (or loopback ws://) without credentials or a fragment.', '请使用 wss://（或回环 ws://），且不含凭据或锚点。'),
    async text => { await inboundBridge.save({ notifyWebsocketUrl: text }) },
    true,
  ))
  entries.push(promptRow(
    t('Notify WS channel', 'Notify WS 渠道'),
    values.notifyWebsocketChannel,
    t('empty = all channels', '留空 = 全部渠道'),
    text => text !== '' && (/[\s\p{Cc}]/u.test(text) || text.length > 100)
      ? t('Channel filter must be one channel name or empty.', '渠道过滤只能是一个渠道名或留空。')
      : undefined,
    async text => { await inboundBridge.save({ notifyWebsocketChannel: text }) },
    true,
  ))
  entries.push({
    row: {
      text: `${padColumn(t('Trigger default', '触发器默认动作'))}${values.triggersDefaultAction}  ›`,
      tone: 'accent',
    },
    activate() {
      const next = values.triggersDefaultAction === 'enqueue' ? 'ignore' : 'enqueue'
      void persist(
        () => inboundBridge.save({ triggersDefaultAction: next }),
        t(`Trigger default action: ${next} (live).`, `触发器默认动作：${next}（立即生效）。`),
      )
    },
  })
  entries.push(actionLine(
    t('Trigger rules & tasks', '触发器规则与任务'),
    `${String(values.triggerCount)} ${t('configured', '条已配置')}`,
    'accent',
    () => { void openEventsPanel(deps, confirm, notice, 0) },
  ))

  if (hooksBridge !== undefined && hookValues !== undefined) {
    entries.push(section(t('Hooks', 'Hooks'), t('profile · restart for listener changes', 'profile 配置 · 监听变更需重启')))
    entries.push(toggleLine(
      t('Hooks enabled', 'Hooks 开关'),
      hookValues.hooks,
      next => hooksBridge.save({ hooks: next }),
      t('Hooks switch saved; restart dsh-pi to install or remove hook listeners.', 'Hooks 开关已保存；重启 dsh-pi 后安装或移除 hook 监听。'),
    ))
    const active = new Set(hookValues.hookEvents)
    for (const event of HOOK_EVENTS) {
      entries.push(toggleLine(
        `Hook · ${event}`,
        active.has(event),
        next => {
          if (next) active.add(event)
          else active.delete(event)
          const ordered = HOOK_EVENTS.filter(item => active.has(item))
          return hooksBridge.save({ hookEvents: ordered })
        },
        t('Hook event filters saved; restart dsh-pi to apply.', 'Hook 事件过滤已保存；重启 dsh-pi 后生效。'),
      ))
    }
    const status = hooksStatus(deps.cwd)
    entries.push(hookFileSummary(t('Project hooks', '项目 Hooks'), status.project, status.projectTrusted, zh))
    entries.push(hookFileSummary(t('User hooks', '用户 Hooks'), status.user, status.userTrusted, zh))
    entries.push(actionLine(
      t('Trust hook files', '信任 Hook 文件'),
      t('record current hashes · live', '记录当前哈希 · 立即生效'),
      'accent',
      () => {
        confirm(
          t('Trust hook files?', '信任 Hook 文件？'),
          t('Records the current project and user hooks.json hashes. Trusted hook commands run as shell processes on agent events.', '记录当前项目与用户 hooks.json 的哈希。受信任的 hook 命令会在代理事件触发时以 shell 进程执行。'),
          () => {
            void (async () => {
              try {
                const result = trustHooks(deps.cwd)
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
    ))
    entries.push(actionLine(
      t('Clear hook trust', '清除 Hook 信任'),
      t('hooks stop running until trusted again · live', '再次信任前 hooks 不会运行 · 立即生效'),
      'warning',
      () => {
        confirm(
          t('Clear hook trust?', '清除 Hook 信任？'),
          t('Removes every recorded trust hash. Hooks will not run until trusted again.', '移除所有已记录的信任哈希。再次信任前 hooks 不会运行。'),
          () => {
            try {
              untrustHooks()
              notice(t('Cleared hook trust; hooks will not run until trusted again.', '已清除 hook 信任；再次信任前 hooks 不会运行。'), 'info')
            } catch (error: unknown) {
              notice(t(`Could not clear hook trust: ${messageOf(error)}`, `无法清除 hook 信任：${messageOf(error)}`), 'error')
            }
            reopen(selected)
          },
          () => reopen(selected),
          t('clear', '清除'),
        )
      },
    ))
  }

  entries.push(actionLine(t('Open events overview', '打开事件概览'), '', 'accent', () => {
    void openEventsPanel(deps, confirm, notice, 0)
  }))
  entries.push(actionLine(t('Refresh', '刷新'), '', 'accent', () => { reopen(0) }))

  const rows = entries.map(entry => entry.row)
  openRowsPanel(
    deps,
    `⬢ ${panelName('events')} · ${t('events & hooks', '事件与 Hooks')}`,
    rows,
    { anchor: 'center', width: '86%', minWidth: 52, maxHeight: '94%', margin: 1 },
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
