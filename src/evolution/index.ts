/**
 * Self-evolution service activation.
 *
 * @module dsh-pi/evolution
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from '../shared/config/config.js'
import type { CommandInvocationLike, CommandResultLike, LoggerLike, ToolsLike } from '../shared/contracts/contracts.js'
import { getService, whenService } from '../shared/contracts/services.js'
import { messageOf } from '../shared/text/utils.js'
import {
  runEvolutionCommand,
  type EvolutionAutoControl,
  type EvolutionControl,
} from './command.js'
import type { OptimizerLlm } from './proposal.js'
import { EvolutionService } from './service.js'
import { registerEvolutionTool, routeFromAgent } from './tool.js'
import type { EvolutionCycleReport, EvolutionRoute } from './types.js'

function workspaceFromAgent(agent: unknown): string | undefined {
  if (typeof agent !== 'object' || agent === null) return undefined
  const session = (agent as { readonly session?: unknown }).session
  if (typeof session !== 'object' || session === null) return undefined
  const header = (session as { readonly header?: unknown }).header
  if (typeof header !== 'object' || header === null) return undefined
  const cwd = (header as { readonly cwd?: unknown }).cwd
  return typeof cwd === 'string' && cwd.trim() !== '' ? cwd : undefined
}

function invocationWorkspace(invocation: CommandInvocationLike): string {
  return invocation.agent?.session?.header?.cwd ?? process.cwd()
}

/**
 * Activate the self-evolution service when enabled by config.
 * @param ctx - plugin activation context.
 * @param config - resolved plugin config.
 * @param logger - host logger.
 * @returns command/auto control, or undefined when `evolution` is false.
 */
export function registerEvolution(
  ctx: Context,
  config: ResolvedConfig,
  logger: LoggerLike,
): EvolutionControl | undefined {
  if (!config.evolution) return undefined
  const routeBox: { route?: EvolutionRoute } = {}
  let activeCwd = process.cwd()
  let lastCycle: EvolutionCycleReport | undefined
  let lastError: string | undefined
  let running = false
  let disposed = false

  const serviceFor = (workspace: string): EvolutionService => new EvolutionService({
    config,
    logger,
    workspace: () => workspace,
    llm: () => getService<OptimizerLlm>(ctx, 'llm'),
    lastRoute: () => routeBox.route,
  })
  const recordRoute = (route: EvolutionRoute | undefined): void => {
    if (route !== undefined && route.provider.trim() !== '' && route.model.trim() !== '') routeBox.route = route
  }

  ctx.on('agent/created', (payload: { readonly agent?: unknown }): undefined => {
    recordRoute(routeFromAgent(payload.agent))
    const cwd = workspaceFromAgent(payload.agent)
    if (cwd !== undefined) activeCwd = cwd
    return undefined
  })

  whenService<ToolsLike>(ctx, 'tools', tools => {
    try {
      const dispose = registerEvolutionTool(tools, {
        serviceFor,
        recordRoute,
        logger,
      })
      if (dispose !== undefined) {
        ctx.effect(() => () => { dispose() }, 'dsh-pi dsh_evolve tool')
      }
    } catch (error) {
      logger.warn?.(`dsh-pi: dsh_evolve tool could not be registered: ${messageOf(error)}`)
    }
  })

  let autoEnabled = config.evolutionAuto
  let timer: ReturnType<typeof setInterval> | undefined
  const stopTimer = (): void => {
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
  }
  const tick = (): void => {
    if (!autoEnabled || running || disposed) return
    running = true
    const service = serviceFor(activeCwd)
    void service.runCycle().then((report) => {
      lastCycle = report
      lastError = undefined
      if (report.proposed.length > 0 || report.errors.length > 0) {
        logger.info?.(`dsh-pi: evolution cycle proposed ${String(report.proposed.length)}, applied ${String(report.applied.length)}${report.errors.length === 0 ? '' : `, errors ${report.errors.join('; ')}`}`)
      }
    }, (error: unknown) => {
      lastError = messageOf(error)
      logger.warn?.(`dsh-pi: evolution cycle failed: ${lastError}`)
    }).finally(() => {
      running = false
    })
  }
  const startTimer = (): void => {
    if (timer !== undefined || disposed) return
    timer = setInterval(tick, config.evolutionIntervalMs)
    if (typeof timer === 'object' && 'unref' in timer) timer.unref()
  }
  const auto: EvolutionAutoControl = {
    intervalMs: config.evolutionIntervalMs,
    enabled: () => autoEnabled,
    setEnabled(enabled: boolean): void {
      if (enabled === autoEnabled) return
      autoEnabled = enabled
      if (enabled) startTimer()
      else {
        stopTimer()
        if (running) lastError = undefined
      }
    },
    statusText(): string {
      const state = autoEnabled ? `on · every ${String(config.evolutionIntervalMs)} ms` : 'off'
      const runningText = running ? ' · cycle running' : ''
      const cycleText = lastCycle === undefined
        ? ''
        : ` · last cycle proposed ${String(lastCycle.proposed.length)}, applied ${String(lastCycle.applied.length)}`
      const errorText = lastError === undefined ? '' : ` · last error: ${lastError}`
      return `${state}${runningText}${cycleText}${errorText}`
    },
  }
  if (autoEnabled || getService<unknown>(ctx, 'tools') !== undefined || getService<unknown>(ctx, 'llm') !== undefined) {
    ctx.effect(() => {
      if (autoEnabled) startTimer()
      return () => {
        disposed = true
        stopTimer()
      }
    }, 'dsh-pi evolution auto loop')
  }

  const control: EvolutionControl = {
    auto,
    async runCommand(rest: string, invocation: CommandInvocationLike): Promise<CommandResultLike> {
      const workspace = invocationWorkspace(invocation)
      activeCwd = workspace
      const route = routeFromAgent(invocation.agent)
      recordRoute(route)
      return runEvolutionCommand(serviceFor(workspace), control, rest, invocation, route)
    },
  }
  return control
}
