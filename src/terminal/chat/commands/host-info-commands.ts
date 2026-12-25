/**
 * Read-only host inspection commands: `/team`, `/balance`, `/mcp`, `/plugin`,
 * `/preset`, `/home`, `/dirs`, `/add-dir`, `/jobs` and `/trace`.
 *
 * These panels only read host services and render rows; mutations stay behind
 * the host bridges or dedicated panels.
 *
 * @module dsh-pi/terminal/chat/host-info-commands
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { SessionQueryEngine } from '@deepseek-ai/dsh-session-query'
import { getService } from '../../../shared/contracts/services.js'
import { currentLocale, messages, panelName } from '../../core/i18n.ts'
import { lazyModule } from '../../core/lazy.ts'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PanelRow, type PiPanelDeps } from '../../components/panels.ts'
import {
  directoryLines,
  mcpRows,
  pluginRows,
  presetRows,
  workspaceRows,
  type McpLike,
  type PluginLike,
  type PresetLike,
  type WorkspaceScope,
} from '../settings/host-views.ts'
import { clockLabel, jobRows, traceEntries, traceRows } from '../session/session-views.ts'
import type { AccountStateLike, WalletLike } from '../host/team-account.ts'

const teamAccountModule = lazyModule(() => import('../host/team-account.ts'))

/** Collaborators the host inspection commands need. */
export interface HostInfoCommandsDeps {
  readonly ctx: Context
  readonly agent: Agent
  readonly cwd: string
  readonly piPanelDeps: PiPanelDeps
  readonly isDisposed: () => boolean
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
  readonly sessionQueryService: () => SessionQueryEngine | undefined
}

/** Host inspection command handlers. */
export interface HostInfoCommands {
  showTeam(rawInput: string): Promise<CommandResult>
  showBalance(): Promise<void>
  showMcp(): CommandResult
  showPlugins(): Promise<CommandResult>
  showPresets(): Promise<CommandResult>
  showWorkspaces(): Promise<CommandResult>
  readSandbox(): SandboxRead
  showSandbox(): CommandResult
  showDirs(): CommandResult
  showJobs(): CommandResult
  showTrace(): CommandResult
}

/** Result of resolving the mounted sandbox policy for this session. */
export type SandboxRead =
  | { readonly kind: 'mounted', readonly scope: WorkspaceScope, readonly defaultMode: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'error', readonly message: string }

/** Minimal structural views of optional host services not depended on at build time. */
interface McpManagerLike { list(): readonly McpLike[] }
interface PluginInventoryLike { list(): Promise<{ readonly entries: readonly PluginLike[] }> }
interface PresetRegistryLike { list(): Promise<readonly PresetLike[]> }

/**
 * Build the host inspection command handlers for one mounted terminal.
 * @param deps - host services, session state and panel collaborators.
 */
export function createHostInfoCommands(deps: HostInfoCommandsDeps): HostInfoCommands {
  const { ctx, agent, cwd, piPanelDeps, isDisposed, appendNotice, sessionQueryService } = deps

  /** `/team`: the root session's durable task board and Team mode. */
  const showTeam = async (rawInput: string): Promise<CommandResult> => {
    const { teamRows } = await teamAccountModule()
    const teams = getService<{
      isEnabled(agent: unknown): boolean
      setEnabled(agent: unknown, enabled: boolean): Promise<void>
      listTasks(agent: unknown): { id: string, subject: string, status: 'pending' | 'in_progress' | 'completed' | 'deleted', ownerName?: string }[]
    }>(ctx, 'agentTeams')
    if (teams === undefined) return { kind: 'success', text: messages().notices.teamNotMounted }
    const argument = rawInput.trim().toLowerCase()
    if (argument === 'on' || argument === 'off') {
      void (async () => {
        try {
          await teams.setEnabled(agent, argument === 'on')
          if (!isDisposed()) appendNotice(argument === 'on' ? messages().notices.teamModeOn : messages().notices.teamModeOff)
        } catch (error: unknown) {
          if (!isDisposed()) appendNotice(errorChain(error), 'error')
        }
      })()
      return { kind: 'success' }
    }
    try {
      openRowsPanel(piPanelDeps, `⬢ Team`, teamRows(teams.isEnabled(agent), teams.listTasks(agent)), FULL_PAGE_OVERLAY)
      return { kind: 'success' }
    } catch (error: unknown) {
      const message = errorChain(error)
      return { kind: 'error', text: message.includes('enable Agent Teams') ? messages().notices.teamDisabled : message }
    }
  }

  /** `/balance`: account state and, when signed in, the wallet balances. */
  const showBalance = async (): Promise<void> => {
    const account = getService<{
      getState(): Promise<AccountStateLike>
      getBalance(client: { version: string, locale: string, timezoneOffsetSeconds: number }): Promise<{ value: readonly WalletLike[], bonusWallets: readonly WalletLike[] } | null>
    }>(ctx, 'deepseekAccount')
    if (account === undefined) {
      appendNotice(messages().notices.balanceNotMounted)
      return
    }
    try {
      const state = await account.getState()
      if (isDisposed()) return
      if (state.status !== 'credential-stored') {
        appendNotice(messages().notices.balanceSignedOut)
        return
      }
      let balanceTimer: NodeJS.Timeout | undefined
      const timeout = Promise.withResolvers<undefined>()
      balanceTimer = setTimeout(() => timeout.resolve(undefined), 5_000)
      balanceTimer.unref()
      const balance = await Promise.race([
        account.getBalance({ version: '0', locale: currentLocale(), timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 }),
        timeout.promise,
      ]).finally(() => {
        clearTimeout(balanceTimer)
      })
      if (isDisposed()) return
      const { balanceRows } = await teamAccountModule()
      const rows = balance === undefined
        ? balanceRows(state, undefined, [], 'query timed out')
        : balance === null
          ? balanceRows(state, undefined, [], 'not available for this credential')
          : balanceRows(state, balance.value, balance.bonusWallets)
      openRowsPanel(piPanelDeps, `⬢ Balance`, rows, FULL_PAGE_OVERLAY)
    } catch (error: unknown) {
      if (!isDisposed()) appendNotice(messages().notices.balanceFailed(errorChain(error)), 'error')
    }
  }

  /** `/mcp`: managed Model Context Protocol servers and their state. */
  const showMcp = (): CommandResult => {
    const manager = getService<McpManagerLike>(ctx, 'mcpManager')
    if (manager === undefined) return { kind: 'success', text: 'The MCP manager is not mounted in this profile.' }
    const servers = manager.list()
    const rows: PanelRow[] = servers.length === 0
      ? [{ text: 'No MCP servers are configured or registered.', tone: 'dim', selectable: false }]
      : mcpRows(servers)
    openRowsPanel(piPanelDeps, `⬢ ${panelName('mcp')} · ${String(servers.length)}`, rows, FULL_PAGE_OVERLAY)
    return { kind: 'success' }
  }

  /** `/plugin`: Loader entries in this profile with their effective state. */
  const showPlugins = async (): Promise<CommandResult> => {
    const inventory = getService<PluginInventoryLike>(ctx, 'pluginInventory')
    if (inventory === undefined) return { kind: 'success', text: 'The plugin inventory is not mounted in this profile.' }
    try {
      const snapshot = await inventory.list()
      const rows: PanelRow[] = snapshot.entries.length === 0
        ? [{ text: 'No Loader entries in this profile.', tone: 'dim', selectable: false }]
        : pluginRows(snapshot.entries)
      openRowsPanel(piPanelDeps, `⬢ ${panelName('plugins')} · ${String(snapshot.entries.length)}`, rows, FULL_PAGE_OVERLAY)
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read the plugin inventory: ${errorChain(error)}` }
    }
  }

  /** `/preset`: agent presets declared by this profile (read-only). */
  const showPresets = async (): Promise<CommandResult> => {
    const registry = getService<PresetRegistryLike>(ctx, 'agentPresets')
    if (registry === undefined) return { kind: 'success', text: 'No agent-preset registry is mounted in this profile.' }
    try {
      const presets = await registry.list()
      const rows: PanelRow[] = presets.length === 0
        ? [{ text: 'No agent presets are declared.', tone: 'dim', selectable: false }]
        : presetRows(presets)
      rows.push({ text: 'Presets compose at session creation; this profile uses its configured default.', tone: 'dim', selectable: false })
      openRowsPanel(piPanelDeps, `⬢ ${panelName('presets')} · ${String(presets.length)}`, rows, FULL_PAGE_OVERLAY)
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read the presets: ${errorChain(error)}` }
    }
  }

  /** `/home`, `/workspace`: sessions grouped by workspace and how switching works. */
  const showWorkspaces = async (): Promise<CommandResult> => {
    const query = sessionQueryService()
    if (query === undefined) return { kind: 'error', text: 'Workspaces are unavailable: session query is not mounted.' }
    try {
      const records = await query.listSessions(new AbortController().signal)
      const counts = new Map<string, number>()
      for (const record of records) {
        const key = record.header.cwd ?? '(no workspace)'
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      const groups = [...counts].map(([cwd, count]) => ({ cwd, count }))
      const rows: PanelRow[] = groups.length === 0
        ? [{ text: 'No sessions are stored yet.', tone: 'dim', selectable: false }]
        : workspaceRows(groups, agent.session.header.cwd)
      rows.push({ text: 'Resuming a session in another workspace restarts the terminal there (/resume, Tab = all).', tone: 'dim', selectable: false })
      openRowsPanel(piPanelDeps, `⬢ ${panelName('workspaces')} · ${String(groups.length)}`, rows, FULL_PAGE_OVERLAY)
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read workspaces: ${errorChain(error)}` }
    }
  }

  /** The mounted sandbox policy, resolved for this session. */
  const readSandbox = (): SandboxRead => {
    const policy = getService<{
      defaultMode: string
      workspaceRoot: string
      additionalWritableRoots?: readonly string[]
      resolve(request?: { session?: unknown }): { mode: string; workspaceRoot: string }
    }>(ctx, 'sandboxPolicy')
    if (policy === undefined) return { kind: 'missing' }
    try {
      const resolved = policy.resolve({ session: agent.session })
      return {
        kind: 'mounted',
        defaultMode: policy.defaultMode,
        scope: {
          mode: resolved.mode,
          root: resolved.workspaceRoot,
          extras: policy.additionalWritableRoots ?? [],
        },
      }
    } catch (error: unknown) {
      return { kind: 'error', message: `Could not resolve the sandbox policy: ${errorChain(error)}` }
    }
  }

  /** `/add-dir`: the sandbox policy this session's tools run under. */
  const showSandbox = (): CommandResult => {
    const sandbox = readSandbox()
    if (sandbox.kind === 'missing') return { kind: 'success', text: 'No sandbox policy is mounted in this profile.' }
    if (sandbox.kind === 'error') return { kind: 'error', text: sandbox.message }
    const extras = sandbox.scope.extras ?? []
    return {
      kind: 'success',
      text: [
        `Sandbox mode: ${sandbox.scope.mode ?? 'unknown'} (deployment default: ${sandbox.defaultMode})`,
        `Workspace root: ${sandbox.scope.root ?? cwd}`,
        `Extra writable roots: ${extras.length === 0 ? 'none' : extras.join(', ')}`,
        'Directory grants belong to the host sandbox policy; this terminal only displays them.',
      ].join('\n'),
    }
  }

  /** `/dirs`: the session workspace and the sandbox's own roots, as a list. */
  const showDirs = (): CommandResult => {
    const sandbox = readSandbox()
    if (sandbox.kind === 'error') return { kind: 'error', text: sandbox.message }
    return {
      kind: 'success',
      text: directoryLines(cwd, sandbox.kind === 'mounted' ? sandbox.scope : undefined).join('\n'),
    }
  }

  /** `/jobs`: this session's background jobs, as the registry projects them. */
  const showJobs = (): CommandResult => {
    const jobs = ctx.jobs.list(agent.session.id)
    const rows = jobs.length === 0
      ? [{ text: 'No background jobs in this session.', tone: 'dim' as const, selectable: false }]
      : jobRows(jobs, clockLabel)
    openRowsPanel(piPanelDeps, `⬢ ${panelName('jobs')} · ${String(jobs.length)}`, rows, FULL_PAGE_OVERLAY)
    return { kind: 'success' }
  }

  /** `/trace`: the tail of this session's event log in a scrollable panel. */
  const showTrace = (): CommandResult => {
    const rows = traceRows(traceEntries(agent.session.snapshotEvents()))
    openRowsPanel(
      piPanelDeps,
      `⬢ Session trace · ${rows.length} events`,
      rows.length === 0 ? [{ text: 'No events in this session yet.', tone: 'dim', selectable: false }] : rows, FULL_PAGE_OVERLAY,
    )
    return { kind: 'success' }
  }

  return {
    showTeam,
    showBalance,
    showMcp,
    showPlugins,
    showPresets,
    showWorkspaces,
    readSandbox,
    showSandbox,
    showDirs,
    showJobs,
    showTrace,
  }
}
