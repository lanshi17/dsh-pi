/**
 * Read-only host status views: MCP servers, Loader plugins, agent
 * presets and terminal-setup guidance. Pure row builders so the commands stay
 * one call each and the formatting is testable.
 * @module dsh-pi/terminal/chat/host-views
 */

import type { PanelRow } from '../pi.ts'

/** One managed MCP server as the manager lists it. */
export interface McpLike {
  readonly name: string
  readonly configured: boolean
  readonly status: { readonly state?: string; readonly lastError?: string }
}

/** One Loader entry as the plugin inventory reports it. */
export interface PluginLike {
  readonly moduleName: string
  readonly enabled: boolean
  readonly fiberPhase?: string
  readonly diagnostic?: string
}

/** One declared agent preset. */
export interface PresetLike {
  readonly id: string
  readonly name?: string
  readonly description?: string
  readonly broken?: string
}

/**
 * MCP server rows: name, lifecycle state and any failure detail.
 * @param servers - managed servers.
 * @returns panel rows.
 */
export function mcpRows(servers: readonly McpLike[]): PanelRow[] {
  return servers.map(server => {
    const state = server.status.state ?? 'unknown'
    const tone = state === 'failed' ? 'error' : state === 'connected' ? 'success' : state === 'disabled' ? 'dim' : 'accent'
    return {
      text: `${server.name} · ${state}${state === 'failed' && server.status.lastError !== undefined ? ` · ${server.status.lastError}` : ''}${server.configured ? '' : ' · retained (removed)'}`,
      tone,
      selectable: false,
    }
  })
}

/**
 * Loader entry rows, enabled state and fiber phase.
 * @param entries - inventory entries.
 * @returns panel rows.
 */
export function pluginRows(entries: readonly PluginLike[]): PanelRow[] {
  return entries.map(entry => ({
    text: `${entry.enabled ? 'on ' : 'off'} ${entry.moduleName}${entry.fiberPhase === undefined ? '' : ` · ${entry.fiberPhase}`}${entry.diagnostic === undefined ? '' : ` · ${entry.diagnostic}`}`,
    tone: entry.diagnostic !== undefined ? 'error' : entry.enabled ? 'dim' : 'warning',
    selectable: false,
  }))
}

/**
 * Preset rows, marking the default and broken declarations.
 * @param presets - declared presets.
 * @param current - selected/default preset id, when known.
 * @returns panel rows.
 */
export function presetRows(presets: readonly PresetLike[], current?: string): PanelRow[] {
  return presets.map(preset => ({
    text: `${preset.id === current ? '●' : ' '} ${preset.name ?? preset.id}${preset.description === undefined ? '' : ` · ${preset.description}`}${preset.broken === undefined ? '' : ` · broken: ${preset.broken}`}`,
    tone: preset.broken !== undefined ? 'error' : preset.id === current ? 'accent' : 'dim',
    selectable: false,
  }))
}

/** One workspace group with its session count. */
export interface WorkspaceGroup {
  readonly cwd: string
  readonly count: number
}

/**
 * Workspace rows, current workspace first, then by session count.
 * @param groups - workspace groups.
 * @param currentCwd - the session's own workspace.
 * @returns panel rows.
 */
export function workspaceRows(groups: readonly WorkspaceGroup[], currentCwd: string | undefined): PanelRow[] {
  const sorted = [...groups].sort((left, right) =>
    (left.cwd === currentCwd ? -1 : 0) - (right.cwd === currentCwd ? -1 : 0) || right.count - left.count)
  return sorted.map(group => ({
    text: `${group.cwd === currentCwd ? '●' : ' '} ${group.cwd} · ${String(group.count)} session${group.count === 1 ? '' : 's'}`,
    tone: group.cwd === currentCwd ? 'accent' : 'dim',
    selectable: false,
  }))
}

/** Sandbox facts `/dirs` lists beside the session workspace. */
export interface WorkspaceScope {
  /** Resolved sandbox mode for this session. */
  readonly mode?: string
  /** The sandbox's workspace root. */
  readonly root?: string
  /** Additional writable roots granted by the deployment. */
  readonly extras?: readonly string[]
}

/**
 * `/dirs` lines: the session workspace plus the sandbox's own roots.
 * @param cwd - the session's workspace.
 * @param scope - resolved sandbox facts, absent when no policy is mounted.
 * @returns one labelled line per directory fact.
 */
export function directoryLines(cwd: string, scope?: WorkspaceScope): string[] {
  const lines = [`Workspace  ${cwd}`]
  if (scope === undefined) {
    lines.push('Sandbox    no sandbox policy is mounted in this profile')
    return lines
  }
  if (scope.mode !== undefined) lines.push(`Mode       ${scope.mode}`)
  if (scope.root !== undefined && scope.root !== cwd) lines.push(`Root       ${scope.root}`)
  lines.push(`Extra      ${scope.extras === undefined || scope.extras.length === 0 ? 'none' : scope.extras.join(', ')}`)
  return lines
}

/**
 * Terminal-setup guidance: what this front door needs from the terminal.
 * @returns one bullet per requirement.
 */
export function terminalSetupLines(): string[] {
  return [
    '- TERM=xterm-256color (or a truecolor terminal); COLORTERM=truecolor for the brand gradient.',
    '- In full screen, drag to select text anywhere, including headers and dialogs. Press Ctrl+C to copy. To select across pages, hold the left button in the transcript and scroll.',
    '- For native terminal scrollback and selection, turn off Full screen in /settings and restart.',
    '- Clipboard writes for /copy: OSC 52 through the terminal, plus the first installed host writer (`wl-copy`, `xclip`, `xsel`, `gpaste-client`, `pbcopy`, `clip`). VTE terminals (GNOME Terminal, Terminator) ignore OSC 52 and rely on that writer.',
    '- A terminal with a hardware cursor; enable it with /settings → Hardware cursor (next launch).',
  ]
}
