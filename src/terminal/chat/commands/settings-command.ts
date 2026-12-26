/**
 * `/settings` and `/activity`: presentation preferences, live side effects and
 * host settings sub-panels. Shared with the configuration center.
 *
 * @module dsh-pi/terminal/chat/settings-command
 */

import type { Context } from '@deepseek-ai/cordis'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { errorChain } from '@deepseek-ai/dsh-llm'
import { currentLocale, messages, type Locale } from '../../core/i18n.ts'
import { lazyModule } from '../../core/lazy.ts'
import { FULL_PAGE_OVERLAY, type PiPanelDeps } from '../../components/panels.ts'
import { SettingsPrefsDialog, type SettingsPrefsEntry, type SettingsPrefsStrings } from '../../components/dialogs/settings-prefs.ts'
import {
  settingsFilePath,
  settingsRows,
  settingsSnapshot,
  toggleSetting,
  writeTuiSettings,
  type SettingsExtraRow,
  type SettingsSnapshot,
  type TuiSettings,
} from '../../core/settings-file.ts'
import type { PaletteFlavor } from '../../core/theme.ts'
import type { ResolvedTuiConfig } from '../../core/config.ts'
import { ACTIVITY_FLAVORS, type ActivityFlavor } from '../../core/timing.ts'
import type { CenterHostSettingsEntry } from '../settings/settings-center.ts'
import { openOcrSettings, formatOcrSummary } from '../settings/ocr-settings.ts'
import { openWebSearchSettings, formatWebSearchSummary } from '../settings/web-search-settings.ts'
import { openJudgeSettings } from '../settings/judge-settings.ts'

const hooksPanelModule = lazyModule(() => import('../settings/hooks-settings-panel.ts'))

/** Open a yes/no confirmation overlay. */
export type ConfirmPromptOpener = (
  title: string,
  detail: string,
  confirm: () => void,
  cancel: () => void,
  confirmLabel?: string,
) => void

/** Collaborators the settings command needs from the mounted terminal. */
export interface SettingsCommandsDeps {
  readonly ctx: Context
  readonly resolved: ResolvedTuiConfig
  readonly piPanelDeps: PiPanelDeps
  readonly openConfirm: ConfirmPromptOpener
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
  readonly requestRender: () => void
  readonly promptPredictor: { readonly enabled: boolean; setEnabled(enabled: boolean): void }
  readonly getAutoPreview: () => boolean
  readonly setAutoPreview: (value: boolean) => void
  readonly getNotificationMode: () => 'off' | 'osc9' | 'bell'
  readonly setNotificationMode: (value: 'off' | 'osc9' | 'bell') => void
  readonly getActivityFlavor: () => ActivityFlavor
  readonly setActivityFlavor: (value: ActivityFlavor) => void
  readonly getShowReasoning: () => boolean
  readonly setShowReasoning: (value: boolean) => void
  readonly getVimEnabled: () => boolean
  readonly setVimEnabled: (value: boolean) => void
  readonly currentFlavor: () => PaletteFlavor
  readonly applyThemeFlavor: (flavor: PaletteFlavor) => void
  readonly switchLanguage: (language: Locale) => CommandResult
}

/** Settings command handlers and helpers shared with the settings center. */
export interface SettingsCommands {
  readTuiSettingsSnapshot(): SettingsSnapshot
  applyTuiSetting(key: keyof SettingsSnapshot, patch: TuiSettings, label: string): boolean
  hostSettingsEntries(): readonly CenterHostSettingsEntry[]
  runSettings(rawInput?: string): CommandResult
  runActivity(rawInput: string): CommandResult
}

/**
 * Build the settings command family for one mounted terminal.
 * @param deps - terminal state accessors, panel deps and language switch.
 */
export function createSettingsCommands(deps: SettingsCommandsDeps): SettingsCommands {
  const {
    ctx,
    resolved,
    piPanelDeps,
    openConfirm,
    appendNotice,
    requestRender,
    promptPredictor,
    currentFlavor,
    applyThemeFlavor,
    switchLanguage,
  } = deps

  /** Snapshot of the terminal preferences for `/settings` and the configuration center. */
  const readTuiSettingsSnapshot = (): SettingsSnapshot => settingsSnapshot({
    fullscreen: resolved.fullscreen,
    mouseTracking: resolved.mouseTracking,
    fullscreenExitTranscript: resolved.fullscreenExitTranscript,
    showReasoning: deps.getShowReasoning(),
    showHardwareCursor: resolved.showHardwareCursor,
    vim: deps.getVimEnabled(),
    promptPrediction: promptPredictor.enabled,
    autoPreview: deps.getAutoPreview(),
    notify: deps.getNotificationMode(),
    activity: deps.getActivityFlavor(),
    theme: { palette: currentFlavor() },
  })

  /** Apply one terminal preference toggle and its live side effects. */
  const applyTuiSetting = (key: keyof SettingsSnapshot, patch: TuiSettings, label: string): boolean => {
    if (patch.lang !== undefined) {
      const result = switchLanguage(patch.lang)
      if (result.text) appendNotice(result.text, result.kind === 'error' ? 'error' : 'info')
      return result.kind !== 'error'
    }
    try {
      writeTuiSettings(settingsFilePath(), patch)
    } catch (error: unknown) {
      appendNotice(`Could not save settings: ${errorChain(error)}`, 'error')
      return false
    }
    if (key === 'palette' && patch.palette !== undefined) {
      applyThemeFlavor(patch.palette)
    } else if (key === 'showReasoning' && patch.showReasoning !== undefined) {
      deps.setShowReasoning(patch.showReasoning)
    } else if (key === 'vim' && patch.vim !== undefined) {
      deps.setVimEnabled(patch.vim)
    } else if (key === 'promptPrediction' && patch.promptPrediction !== undefined) {
      promptPredictor.setEnabled(patch.promptPrediction)
      appendNotice(currentLocale() === 'zh'
        ? `输入预测补全：${patch.promptPrediction ? '开' : '关'}。`
        : `Prompt prediction: ${patch.promptPrediction ? 'on' : 'off'}.`)
    } else if (key === 'autoPreview' && patch.autoPreview !== undefined) {
      deps.setAutoPreview(patch.autoPreview)
      appendNotice(currentLocale() === 'zh'
        ? `任务完成后自动打开改动预览：${patch.autoPreview ? '开' : '关'}。`
        : `Auto-open changed files after tasks: ${patch.autoPreview ? 'on' : 'off'}.`)
    } else if (key === 'notify' && patch.notify !== undefined) {
      deps.setNotificationMode(patch.notify)
      appendNotice(`Task notifications: ${patch.notify}.`)
    } else if (key === 'activity' && patch.activity !== undefined) {
      deps.setActivityFlavor(patch.activity)
      appendNotice(`Working indicator: ${patch.activity}.`)
      requestRender()
    } else {
      appendNotice(`${label}: ${patch[key] === true ? 'on' : patch[key] === false ? 'off' : String(patch[key])}. Applies on the next launch.`)
    }
    return true
  }

  /** Host settings bridges shown under Settings in `/settings` and the configuration center. */
  const hostSettingsEntries = (): readonly CenterHostSettingsEntry[] => {
    const zh = currentLocale() === 'zh'
    const entries: CenterHostSettingsEntry[] = []
    const judge = ctx.bail('dsh-pi/judge-settings')
    if (judge) {
      entries.push({
        label: 'TypeSafe',
        value: `${judge.values.typesafe ? messages().values.on : messages().values.off}  ›`,
        open: () => { void openJudgeSettings(piPanelDeps, openConfirm, appendNotice) },
      })
    }
    const ocr = ctx.bail('dsh-pi/ocr-settings')
    if (ocr) {
      entries.push({
        label: zh ? 'OCR 供应商' : 'OCR providers',
        value: `${formatOcrSummary(ocr.values, zh)}  ›`,
        open: () => { void openOcrSettings(piPanelDeps, openConfirm, appendNotice) },
      })
    }
    const search = ctx.bail('dsh-pi/web-search-settings')
    if (search) {
      entries.push({
        label: zh ? 'Web Search 供应商' : 'Web Search providers',
        value: `${formatWebSearchSummary(search.values, zh)}  ›`,
        open: () => { void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice) },
      })
    }
    const hooks = ctx.bail('dsh-pi/hooks-settings')
    if (hooks) {
      entries.push({
        label: zh ? 'Hooks' : 'Hooks',
        value: `${hooks.values.hooks ? messages().values.on : messages().values.off} · ${String(hooks.values.hookEvents.length)} ${zh ? '事件' : 'events'}  ›`,
        open: () => {
          void hooksPanelModule().then(panel => panel.openHooksSettings(piPanelDeps, openConfirm, appendNotice))
        },
      })
    }
    return entries
  }

  /** Presentation preferences and host settings (TypeSafe, OCR, Web Search). */
  const runSettings = (rawInput = ''): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument === 'typesafe') {
      void openJudgeSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (argument === 'ocr') {
      void openOcrSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (argument === 'search' || argument === 'web-search') {
      void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (argument === 'hooks' || argument === 'hook') {
      void hooksPanelModule().then(panel => panel.openHooksSettings(piPanelDeps, openConfirm, appendNotice))
      return { kind: 'success' }
    }
    if (argument) return { kind: 'error', text: 'Usage: /settings [typesafe|ocr|search|hooks]' }
    let state = readTuiSettingsSnapshot()
    let dialog: SettingsPrefsDialog | undefined
    let closeSettings: (() => void) | undefined
    const buildExtras = (): readonly { readonly entry: SettingsExtraRow, readonly open: () => void }[] => {
      return hostSettingsEntries().map(entry => ({
        entry: {
          label: entry.label,
          value: entry.value,
          ...entry.tone === undefined ? {} : { tone: entry.tone },
        },
        open: entry.open,
      }))
    }
    const prefsStrings = (): SettingsPrefsStrings => {
      const zh = currentLocale() === 'zh'
      const t = (en: string, cn: string): string => zh ? cn : en
      return {
        title: `⬢ ${messages().settings.title}`,
        searchPlaceholder: t('Search settings…', '搜索设置…'),
        count: (shown, total) => t(`${String(shown)} of ${String(total)} settings`, `${String(shown)}/${String(total)} 项设置`),
        noMatch: t('No matching settings', '没有匹配的设置'),
        footer: t(
          '↑/↓ select · Enter change · Tab section · / search · Esc close',
          '↑/↓ 选择 · Enter 修改 · Tab 分区 · / 搜索 · Esc 关闭',
        ),
        footerSearch: t(
          'Enter change · Esc clear search · Esc close',
          'Enter 修改 · Esc 清除搜索 · Esc 关闭',
        ),
      }
    }
    const hints = (): Record<keyof SettingsSnapshot, string> => {
      const zh = currentLocale() === 'zh'
      const t = (en: string, cn: string): string => zh ? cn : en
      return {
        fullscreen: t('Use the alternate screen buffer (next launch).', '使用备用屏幕缓冲区（下次启动生效）。'),
        mouseTracking: t('Capture mouse input in full screen (next launch).', '全屏时接管鼠标输入（下次启动生效）。'),
        fullscreenExitTranscript: t('Replay the transcript on exit (next launch).', '退出全屏时重放对话记录（下次启动生效）。'),
        showReasoning: t('Show the reasoning phase indicator.', '显示推理阶段指示。'),
        showHardwareCursor: t('Use the terminal hardware cursor (next launch).', '使用终端硬件光标（下次启动生效）。'),
        vim: t('Enable Vim keybindings in the editor.', '在编辑器中启用 Vim 键位。'),
        promptPrediction: t('Predict the next prompt from history.', '根据历史预测下一段输入。'),
        autoPreview: t('Open changed files after a task completes.', '任务完成后自动打开改动文件。'),
        notify: t('Choose how task notifications are delivered.', '选择任务通知方式。'),
        activity: t('Choose the working-indicator animation.', '选择运行中指示动画。'),
        lang: t('Interface language, applied immediately.', '界面语言，立即生效。'),
        palette: t('Terminal color palette flavor.', '终端配色主题。'),
      }
    }
    const appearanceKeys = new Set<keyof SettingsSnapshot>([
      'fullscreen', 'fullscreenExitTranscript', 'showReasoning', 'lang', 'palette', 'showHardwareCursor',
    ])
    const buildEntries = (): SettingsPrefsEntry[] => {
      const zh = currentLocale() === 'zh'
      const t = (en: string, cn: string): string => zh ? cn : en
      const descriptions = hints()
      const entries: SettingsPrefsEntry[] = settingsRows(state).map((row) => ({
        id: `setting:${row.key}`,
        section: appearanceKeys.has(row.key) ? t('Appearance', '外观') : t('Interaction', '交互'),
        label: row.label,
        value: `${row.value}${row.live ? '' : `  (${messages().settings.nextLaunch})`}`,
        hint: descriptions[row.key],
        activate: () => {
          const patch = toggleSetting(state, row.key)
          if (applyTuiSetting(row.key, patch, row.label) === false) return
          state = { ...state, ...patch } as typeof state
          dialog?.setStrings(prefsStrings())
          dialog?.setEntries(buildEntries())
        },
      }))
      for (const extra of buildExtras()) {
        entries.push({
          id: `extra:${extra.entry.label}`,
          section: t('Host settings', '宿主设置'),
          label: extra.entry.label,
          value: extra.entry.value.replace(/\s*›\s*$/u, ''),
          hint: t(`Open ${extra.entry.label} settings.`, `打开 ${extra.entry.label} 设置。`),
          activate: () => {
            closeSettings?.()
            extra.open()
          },
        })
      }
      return entries
    }
    piPanelDeps.overlayManager.open({
      create: host => {
        closeSettings = () => { host.close() }
        dialog = new SettingsPrefsDialog({
          palette: piPanelDeps.palette,
          strings: prefsStrings(),
          entries: buildEntries(),
          activate: entry => entry.activate(),
          cancel: () => { host.close() },
          availableRows: () => host.viewport.rows,
        })
        return dialog
      },
      options: FULL_PAGE_OVERLAY,
    })
    requestRender()
    return { kind: 'success' }
  }

  /** `/activity`: switch the working-indicator glyph preset. */
  const runActivity = (rawInput: string): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument === '') {
      return { kind: 'success', text: `Working indicator: ${deps.getActivityFlavor()}. Usage: /activity ${ACTIVITY_FLAVORS.join('|')}` }
    }
    if (!(ACTIVITY_FLAVORS as readonly string[]).includes(argument)) {
      return { kind: 'error', text: `Unknown activity preset "${argument}". Usage: /activity ${ACTIVITY_FLAVORS.join('|')}` }
    }
    const flavor = argument as ActivityFlavor
    deps.setActivityFlavor(flavor)
    try {
      writeTuiSettings(settingsFilePath(), { activity: flavor })
    } catch (error: unknown) {
      appendNotice(`Could not save the activity preset: ${errorChain(error)}`, 'warning')
      return { kind: 'success' }
    }
    appendNotice(`Working indicator: ${flavor}.`)
    requestRender()
    return { kind: 'success' }
  }

  return {
    readTuiSettingsSnapshot,
    applyTuiSetting,
    hostSettingsEntries,
    runSettings,
    runActivity,
  }
}
