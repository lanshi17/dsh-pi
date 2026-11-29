/**
 * Pi session stats: a read-only full-screen dashboard over dsh-TUI's live
 * session channel (model, tokens, context, roster, goal, todos).
 *
 * The data belongs to the host; this scene only formats it in the Pi voice.
 * It subscribes to the channel's version so a running turn updates live, and
 * closes on Esc or `q`.
 *
 * @module dsh-pi/tui/stats
 */

import type * as ReactNamespace from 'react'
import type {
  LoggerLike,
  SceneChannelLike,
  SceneDescriptorLike,
  ScenePropsLike,
  ScenesServiceLike,
} from '../contracts.js'
import { formatDuration, truncate } from './panel.js'

/** Registered scene id. */
export const SCENE_ID = 'pi-stats'
/** Scene title used in host logs. */
export const SCENE_TITLE = 'Pi Session'

/** One rendered row. */
export interface StatsLine {
  readonly text: string
  readonly tone?: 'accent' | 'success' | 'warning' | 'error' | 'subtle'
  readonly bold?: boolean
}

/**
 * Format a token count for a narrow dashboard.
 * @param value - token count.
 * @returns `123`, `1.2k`, or `3.4M`.
 */
export function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1_000) return String(Math.round(value))
  if (value < 1_000_000) return `${(value / 1_000).toFixed(1)}k`
  return `${(value / 1_000_000).toFixed(1)}M`
}

/**
 * Build the scene body from a live channel snapshot.
 * @param channel - narrow session view.
 * @param columns - terminal width.
 * @returns rows ready for `Text`.
 */
export function buildStatsLines(channel: SceneChannelLike, columns: number): StatsLine[] {
  const width = Math.max(24, columns - 2)
  const lines: StatsLine[] = []
  const push = (text: string, tone?: StatsLine['tone'], bold?: boolean): void => {
    lines.push({ text: truncate(text, width), tone, bold })
  }
  const state = channel.working === true ? 'working' : 'idle'
  const tools = typeof channel.activeToolCount === 'number' && channel.activeToolCount > 0
    ? ` · ${String(channel.activeToolCount)} tool${channel.activeToolCount === 1 ? '' : 's'}`
    : ''
  const tps = typeof channel.tps === 'number' && Number.isFinite(channel.tps) && channel.tps > 0
    ? ` · ${channel.tps.toFixed(1)} tps`
    : ''
  push('π Pi Session', 'accent', true)
  push(`${state}${tools}${tps}`, channel.working === true ? 'warning' : 'subtle')
  if (channel.mode !== undefined) {
    const mode = channel.mode
    const name = mode.label ?? mode.id
    const parts = [name ?? 'mode']
    if (mode.plan === true) parts.push('plan')
    if (mode.sandbox !== undefined && mode.sandbox !== '') parts.push(mode.sandbox)
    if (mode.approval !== undefined && mode.approval !== '') parts.push(`approval ${mode.approval}`)
    push(`mode ${parts.join(' · ')}`, mode.plan === true ? 'warning' : 'subtle')
  }
  if (channel.compaction !== undefined) {
    push(`compacting ${channel.compaction.phase ?? 'active'} · ${formatTokens(channel.compaction.outputChars ?? 0)} chars`, 'warning')
  }

  const model = channel.modelDisplay !== undefined && channel.modelDisplay !== ''
    ? channel.modelDisplay
    : '(default route)'
  const effort = channel.reasoningEffort !== undefined && channel.reasoningEffort !== ''
    ? ` · effort ${channel.reasoningEffort}`
    : ''
  push('', undefined)
  push('Model', 'accent', true)
  push(`  ${model}${effort}`)

  const cwd = channel.displayCwd ?? channel.cwd ?? '(unknown)'
  const branch = channel.gitBranch !== undefined && channel.gitBranch !== '' ? ` · ${channel.gitBranch}` : ''
  push('', undefined)
  push('Workspace', 'accent', true)
  push(`  ${cwd}${branch}`)
  if (channel.workingDirectory !== undefined && channel.workingDirectory !== channel.cwd) {
    push(`  moved: ${channel.workingDirectory}`, 'subtle')
  }

  const tokens = channel.tokens
  if (tokens !== undefined) {
    push('', undefined)
    push('Tokens', 'accent', true)
    push(`  in ${formatTokens(tokens.input ?? 0)} · out ${formatTokens(tokens.output ?? 0)} · cache ${formatTokens(tokens.cacheRead ?? 0)}r/${formatTokens(tokens.cacheWrite ?? 0)}w`)
  }

  const occupancy = channel.contextOccupancy
  if (occupancy !== undefined && (occupancy.usedTokens ?? 0) > 0) {
    push('', undefined)
    push('Context', 'accent', true)
    const used = occupancy.usedTokens ?? 0
    const window = occupancy.contextWindow
    if (window !== undefined && window > 0) {
      push(`  ${formatTokens(used)} / ${formatTokens(window)} (${((used / window) * 100).toFixed(1)}%)`)
    } else {
      push(`  ${formatTokens(used)} used (window unknown)`)
    }
  }
  const breakdown = channel.contextBreakdown
  if (breakdown !== undefined) {
    const system = breakdown.systemTokens ?? 0
    const toolSchemas = breakdown.toolsTokens ?? 0
    const messages = breakdown.messageTokens ?? 0
    if (system + toolSchemas + messages > 0) {
      push(`  system ${formatTokens(system)} · tools ${formatTokens(toolSchemas)} · messages ${formatTokens(messages)}`, 'subtle')
    }
  }

  const usage = channel.lastUsage
  const turnUsage = channel.turnUsage
  const outcome = channel.turnOutcome
  if (usage !== undefined || turnUsage !== undefined || outcome !== undefined) {
    push('', undefined)
    push('Last turn', 'accent', true)
    if (outcome !== undefined && outcome !== '') {
      push(
        `  outcome ${outcome}`,
        outcome === 'completed' ? 'success' : outcome === 'error' ? 'error' : outcome === 'interrupted' || outcome === 'stopped' ? 'warning' : undefined,
      )
    }
    if (turnUsage !== undefined) {
      const retries = typeof turnUsage.retries === 'number' && turnUsage.retries > 0 ? ` · ${String(turnUsage.retries)} retries` : ''
      const duration = typeof turnUsage.durationMs === 'number' && turnUsage.durationMs > 0 ? ` · ${formatDuration(turnUsage.durationMs)}` : ''
      const model = turnUsage.model !== undefined && turnUsage.model !== '' ? ` · ${turnUsage.model}` : ''
      push(
        `  in ${formatTokens(turnUsage.input)} · out ${formatTokens(turnUsage.output)} · cache ${formatTokens(turnUsage.cacheRead)}r/${formatTokens(turnUsage.cacheWrite)}w${duration}${retries}${model}`,
      )
    } else if (usage !== undefined) {
      push(`  in ${formatTokens(usage.input)} · out ${formatTokens(usage.output)} · cache ${formatTokens(usage.cacheRead)}r/${formatTokens(usage.cacheWrite)}w`)
    }
  }

  const agents = channel.subagents ?? []
  const jobs = channel.backgroundJobs ?? []
  const liveAgents = agents.filter(agent => isLive(agent.status)).length
  const liveJobs = jobs.filter(job => isLive(job.status)).length
  if (channel.costReport !== undefined) {
    push('', undefined)
    push('Cost', 'accent', true)
    const report = channel.costReport
    const amount = typeof report.amount === 'number' && Number.isFinite(report.amount) ? report.amount.toFixed(4) : '?'
    const currency = typeof report.currency === 'string' && report.currency !== '' ? report.currency : '?'
    const source = typeof report.source === 'string' && report.source !== '' ? report.source : '?'
    push(`  ${amount} ${currency} · ${source}`)
  }

  push('', undefined)
  push('Session', 'accent', true)
  push(`  agents ${String(agents.length)}${liveAgents > 0 ? ` (${String(liveAgents)} live)` : ''} · jobs ${String(jobs.length)}${liveJobs > 0 ? ` (${String(liveJobs)} live)` : ''}`)
  if (channel.goal !== undefined) {
    const goal = channel.goal
    const phase = goal.phase ?? 'active'
    const rounds = typeof goal.roundsStarted === 'number' && typeof goal.maxGoalRounds === 'number'
      ? ` · ${String(goal.roundsStarted)}/${String(goal.maxGoalRounds)}`
      : ''
    push(`  goal ${phase}${rounds}`, phase === 'blocked' ? 'warning' : undefined)
    if (goal.objective !== undefined && goal.objective !== '') push(`  ${goal.objective}`, 'subtle')
    if (goal.budget !== undefined) {
      const used = goal.budget.tokensUsed ?? 0
      const cap = goal.budget.tokenBudget === null || goal.budget.tokenBudget === undefined ? '∞' : formatTokens(goal.budget.tokenBudget)
      push(`  budget ${formatTokens(used)}/${cap} tokens · ${String(Math.round(goal.budget.timeUsedSeconds ?? 0))}s`, 'subtle')
    }
  }
  const todos = channel.todos ?? []
  if (todos.length > 0) {
    const done = todos.filter(todo => todo.status === 'completed').length
    push(`  todos ${String(done)}/${String(todos.length)} done`)
  }

  push('', undefined)
  push('Esc / q close', 'subtle')
  return lines
}

/**
 * Create the scene component.
 * @returns a dsh-TUI scene component.
 */
export function makeStatsScene(): ReactNamespace.ComponentType<ScenePropsLike> {
  return function PiStatsScene(props: ScenePropsLike): ReactNamespace.ReactNode {
    const { React, ui, channel, close } = props
    React.useSyncExternalStore(channel.subscribe, () => channel.version)
    const size = ui.useTerminalSize?.()
    ui.useInput((input, key) => {
      if (key['escape'] === true || input === 'q') close()
    })
    const create = React.createElement as unknown as (
      type: unknown,
      config: Record<string, unknown> | null,
      ...children: unknown[]
    ) => unknown
    const lines = buildStatsLines(channel, size?.columns ?? 80)
    const rows = lines.map((line, index) => line.text === ''
      ? create(ui.Text, { key: String(index) }, '')
      : create(ui.Text, { key: String(index), color: line.tone, bold: line.bold === true }, line.text))
    return create(ui.Box, { flexDirection: 'column', paddingX: 1 }, ...rows) as ReactNamespace.ReactNode
  }
}

/** Live handle for the registered scene. */
export interface StatsSceneHandle {
  open(): boolean
  dispose(): void
}

/**
 * Register the Pi stats scene.
 * @param service - `ctx.tuiScenes`.
 * @param logger - host logger.
 * @returns the live handle, or undefined when the host refuses the scene.
 */
export function registerStatsScene(service: ScenesServiceLike, logger: LoggerLike): StatsSceneHandle | undefined {
  let dispose: (() => void) | undefined
  try {
    const descriptor: SceneDescriptorLike = {
      id: SCENE_ID,
      title: SCENE_TITLE,
      component: makeStatsScene(),
    }
    dispose = service.register(descriptor)
  } catch (error) {
    logger.warn?.(`dsh-pi: the Pi stats scene was refused: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
  if (dispose === undefined) return undefined
  let disposed = false
  return {
    open: () => {
      if (disposed) return false
      try {
        return service.open(SCENE_ID)
      } catch (error) {
        logger.warn?.(`dsh-pi: could not open the Pi stats scene: ${error instanceof Error ? error.message : String(error)}`)
        return false
      }
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      dispose?.()
    },
  }
}

function isLive(status: string | undefined): boolean {
  return status === 'running' || status === 'working' || status === 'active' || status === 'starting' || status === 'stopping'
}
