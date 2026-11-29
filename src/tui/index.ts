/**
 * dsh-TUI contributions, owned by the optional `dsh-pi-tui` row.
 *
 * That row declares `inject` for the dsh-TUI services it uses, so it activates
 * only after the dsh-TUI host is mounted and its registrations come from a live
 * activation the host trusts. On a headless/Web profile the row stays pending;
 * the host row still injects persona, rules, skills and keyword notices.
 *
 * @module dsh-pi/tui
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from '../config.js'
import type {
  CommandTreesServiceLike,
  LoggerLike,
  PanelsServiceLike,
  SettingsSectionsServiceLike,
  StatusServiceLike,
  ThemeServiceLike,
} from '../contracts.js'
import '../events.js'
import { resetContributionState, setContributionState } from '../registry-state.js'
import { loadRules } from '../rules.js'
import { whenService } from '../services.js'
import { registerPiCommandTree } from './command-tree.js'
import { registerHubPanel, type HubPanelHandle } from './panel.js'
import { registerSettingsSections } from './settings.js'
import { registerStatusField, type StatusFieldHandle } from './status.js'
import { registerThemes } from './theme.js'

/**
 * Wire every dsh-TUI surface this row offers.
 * @param ctx - the TUI row activation.
 * @param config - resolved plugin config.
 * @param logger - host logger.
 */
export function registerTuiContributions(ctx: Context, config: ResolvedConfig, logger: LoggerLike): void {
  resetContributionState()
  ctx.effect(() => () => resetContributionState(), 'dsh-pi tui state')
  setContributionState({
    config: {
      theme: config.theme,
      statusField: config.statusField,
      hubPanel: config.hubPanel,
      commandTree: config.commandTree,
      settingsSection: config.settingsSection,
    },
  })
  let hub: HubPanelHandle | undefined
  let status: StatusFieldHandle | undefined
  let currentCwd = process.cwd()
  const countRules = (): number => loadRules(config, currentCwd).all.length

  ctx.on('dsh-pi/rules-changed', () => {
    status?.refresh()
  })
  ctx.on('dsh-pi/open-hub', () => {
    hub?.open()
  })
  ctx.on('dsh-pi/cwd', (cwd: unknown) => {
    if (typeof cwd === 'string' && cwd.trim() !== '') currentCwd = cwd
  })

  if (config.theme) {
    whenService<ThemeServiceLike>(ctx, 'tuiThemes', service => {
      const disposers = registerThemes(service, logger)
      setContributionState({ themes: disposers.length })
      if (disposers.length === 0) return
      ctx.effect(() => () => {
        for (const dispose of disposers) dispose()
        setContributionState({ themes: 0 })
      }, 'dsh-pi themes')
    })
  }

  if (config.hubPanel) {
    whenService<PanelsServiceLike>(ctx, 'tuiPanels', service => {
      hub = registerHubPanel(service, { countRules }, logger)
      setContributionState({ hub: hub !== undefined })
      if (hub === undefined) {
        logger.warn?.('dsh-pi: the Pi Hub panel was refused by the host')
        return
      }
      ctx.effect(() => () => {
        hub?.dispose()
        hub = undefined
        setContributionState({ hub: false })
      }, 'dsh-pi hub')
    })
  }

  if (config.statusField) {
    whenService<StatusServiceLike>(ctx, 'tuiStatus', service => {
      status = registerStatusField(service, countRules, () => hub?.open() ?? false)
      setContributionState({ footer: status !== undefined })
      if (status === undefined) {
        logger.warn?.('dsh-pi: the footer field was refused by the host')
        return
      }
      ctx.effect(() => () => {
        status?.dispose()
        status = undefined
        setContributionState({ footer: false })
      }, 'dsh-pi footer field')
    })
  }

  if (config.settingsSection) {
    whenService<SettingsSectionsServiceLike>(ctx, 'tuiSettingsSections', service => {
      try {
        const dispose = registerSettingsSections(service)
        setContributionState({ settings: 2 })
        ctx.effect(() => () => {
          dispose()
          setContributionState({ settings: 0 })
        }, 'dsh-pi settings pages')
      } catch (error) {
        logger.warn?.(`dsh-pi: settings page was refused: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  }

  if (config.commandTree) {
    whenService<CommandTreesServiceLike>(ctx, 'tuiCommandTrees', service => {
      const dispose = registerPiCommandTree(service, logger)
      setContributionState({ completion: dispose !== undefined })
      if (dispose === undefined) return
      ctx.effect(() => () => {
        dispose()
        setContributionState({ completion: false })
      }, 'dsh-pi /pi completion')
    })
  }
}
