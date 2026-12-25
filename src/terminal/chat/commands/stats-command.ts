/**
 * `/stats`: the session summary panel and the local stats dashboard lifecycle.
 *
 * @module dsh-pi/terminal/chat/stats-command
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { errorChain } from '@deepseek-ai/dsh-llm'
import { messages, panelName } from '../../core/i18n.ts'
import { lazyModule } from '../../core/lazy.ts'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PiPanelDeps } from '../../components/panels.ts'
import type { StatsDashboard } from '../automation/stats-server.ts'
import type { SessionTokenTotals } from '../../core/tokens.ts'

const statsModule = lazyModule(() => import('../automation/stats.ts'))
const statsServerModule = lazyModule(() => import('../automation/stats-server.ts'))

/** Collaborators the stats command needs from the mounted terminal. */
export interface StatsCommandsDeps {
  readonly agent: Agent
  readonly tokens: SessionTokenTotals
  readonly piPanelDeps: PiPanelDeps
  readonly isDisposed: () => boolean
  readonly registerCleanup: (cleanup: { readonly label: string; readonly run: () => Promise<void> | void }) => void
}

/** Stats command entry points. */
export interface StatsCommands {
  runStats(rawInput: string): Promise<CommandResult>
  stopStatsDashboard(): Promise<void>
}

/**
 * Build the stats command for one mounted terminal.
 * @param deps - session events, token totals, panel deps and cleanup registry.
 */
export function createStatsCommands(deps: StatsCommandsDeps): StatsCommands {
  const { agent, tokens, piPanelDeps, isDisposed, registerCleanup } = deps
  let statsDashboard: StatsDashboard | undefined
  let statsTimer: NodeJS.Timeout | undefined
  let statsStarting = false

  const stopStatsDashboard = async (): Promise<void> => {
    if (statsTimer !== undefined) {
      clearInterval(statsTimer)
      statsTimer = undefined
    }
    const dashboard = statsDashboard
    statsDashboard = undefined
    if (dashboard !== undefined) await dashboard.stop()
  }

  const publishStats = async (dashboard: StatsDashboard): Promise<void> => {
    const { computeStats } = await statsModule()
    dashboard.publish(computeStats(agent.session.snapshotEvents(), tokens))
  }

  const runStats = async (rawInput: string): Promise<CommandResult> => {
    const argument = rawInput.trim().toLowerCase()
    if (argument === 'stop') {
      if (statsDashboard === undefined) return { kind: 'success', text: messages().notices.statsViewNotRunning }
      await stopStatsDashboard()
      return { kind: 'success', text: messages().notices.statsViewStopped }
    }
    if (argument === 'view' || argument === 'start') {
      if (statsDashboard !== undefined) return { kind: 'success', text: messages().notices.statsViewAlready(statsDashboard.url) }
      if (statsStarting) return { kind: 'error', text: 'Stats dashboard is already starting.' }
      statsStarting = true
      try {
        const { startStatsDashboard } = await statsServerModule()
        statsDashboard = await startStatsDashboard()
      } catch (error: unknown) {
        statsDashboard = undefined
        return { kind: 'error', text: errorChain(error) }
      } finally {
        statsStarting = false
      }
      if (isDisposed()) {
        await stopStatsDashboard()
        return { kind: 'error', text: 'The session was replaced while the dashboard started.' }
      }
      await publishStats(statsDashboard)
      statsTimer = setInterval(() => {
        if (statsDashboard !== undefined) void publishStats(statsDashboard)
      }, 2_000)
      statsTimer.unref()
      return { kind: 'success', text: messages().notices.statsViewStarted(statsDashboard.url) }
    }
    if (argument !== '') return { kind: 'error', text: 'Usage: /stats [view|stop]' }
    const { computeStats, statsRows } = await statsModule()
    const stats = computeStats(agent.session.snapshotEvents(), tokens)
    openRowsPanel(piPanelDeps, `⬢ ${panelName('stats')}`, statsRows(stats), FULL_PAGE_OVERLAY)
    return { kind: 'success' }
  }

  registerCleanup({ label: 'stats dashboard', run: stopStatsDashboard })

  return { runStats, stopStatsDashboard }
}
