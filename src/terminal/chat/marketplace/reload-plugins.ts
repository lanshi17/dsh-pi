/** Live profile reconciliation and plugin-owned catalog refresh for /reload-plugins. */
import type { Context } from '@deepseek-ai/cordis'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { getService } from '../../../shared/contracts/services.ts'
import { messages } from '../../core/i18n.ts'
import type { McpLike, PresetLike } from '../settings/host-views.ts'

interface ProfileHmr {
  runExclusive<T>(job: () => Promise<T>): Promise<T>
  reconcileProfile(): Promise<{ warnings: string[]; pending: unknown[]; restartReason?: string }>
}

interface McpManager {
  list(): readonly McpLike[]
  restart(name: string): Promise<void>
}

/** Re-resolve services after HMR, since a profile edit can replace their owners. */
export async function reloadPlugins(ctx: Context, cwd: string, signal: AbortSignal): Promise<CommandResult> {
  const t = messages().plugins
  const hmr = getService<ProfileHmr>(ctx, 'hmr')
  const refresh = async (): Promise<CommandResult> => {
    signal.throwIfAborted()
    if (ctx.agents.list().some(agent => agent.status !== 'idle')) return { kind: 'error', text: t.busy }
    const report: string[] = []
    const errors: string[] = []
    if (hmr && getService(ctx, 'profileContext')) {
      const result = await hmr.reconcileProfile()
      report.push(...result.warnings)
      if (result.restartReason || result.pending.length) report.push(t.restart(result.pending.length, result.restartReason))
    } else {
      const loader = getService<{ entries(): Iterable<{ subtree?: { refresh?(): Promise<void> } }> }>(ctx, 'loader')
      let refreshed = false
      if (loader) {
        for (const { subtree } of loader.entries()) {
          if (!subtree?.refresh) continue
          await subtree.refresh()
          refreshed = true
        }
      }
      if (!refreshed) report.push(t.noProfile)
    }
    signal.throwIfAborted()
    const local = ctx.bail('dsh-pi/reload-plugins', cwd)
    if (!local) errors.push(t.noHost)
    else report.unshift(t.commands(local.commands, local.bundled))
    const presets = getService<{ list(): Promise<readonly PresetLike[]> }>(ctx, 'agentPresets')
    if (presets) {
      const rows = await presets.list()
      report.push(t.presets(rows.length))
      for (const preset of rows) if (preset.broken) errors.push(`${preset.id} · ${preset.broken}`)
    } else report.push(t.noPresets)
    const manager = getService<McpManager>(ctx, 'mcpManager')
    if (manager) {
      let restarted = 0
      for (const server of manager.list()) {
        if (!server.configured || server.status.state === 'disabled') continue
        signal.throwIfAborted()
        try {
          await manager.restart(server.name)
          const current = manager.list().find(row => row.name === server.name)
          if (current?.status.state === 'failed') errors.push(`MCP ${server.name} · ${current.status.lastError ?? 'failed'}`)
          else if (current?.configured && current.status.state !== 'disabled') restarted++
        } catch (error) {
          errors.push(`MCP ${server.name} · ${errorChain(error)}`)
        }
      }
      report.push(t.mcp(restarted))
    } else report.push(t.noMcp)
    report.push(...errors, t.hooks)
    return { kind: errors.length ? 'error' : 'success', text: report.join('\n') }
  }
  return hmr ? hmr.runExclusive(refresh) : refresh()
}
