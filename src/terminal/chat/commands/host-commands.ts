/**
 * Host-backed terminal commands: `/hooks`, `/tools` and `/security`.
 *
 * These handlers read host bridges instead of importing host feature modules.
 * Keeping them beside the other `chat/*` feature controllers leaves the TUI
 * composition root focused on app lifecycle and rendering.
 *
 * @module dsh-pi/terminal/chat/host-commands
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { PanelRow } from '../../../shared/contracts/contracts.js'
import type {} from '../../../shared/contracts/events.js'
import type {
  CustomToolsBridge,
  HooksBridge,
  SecurityBridge,
} from '../../../shared/contracts/bridges.js'
import { getService } from '../../../shared/contracts/services.js'
import { closestMatches, joinChoices } from '../../../shared/text/suggest.js'
import { panelName } from '../../core/i18n.ts'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PiPanelDeps } from '../../components/panels.ts'
import { executeSecurityCommand } from './security-command.js'

/** Collaborators the host-backed terminal commands need. */
export interface HostCommandsDeps {
  readonly ctx: Context
  readonly cwd: string
  readonly agent: Agent
  readonly piPanelDeps: PiPanelDeps
  readonly hooks: HooksBridge | undefined
  readonly customTools: CustomToolsBridge | undefined
  readonly security: SecurityBridge | undefined
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
}

/** Host-backed terminal command entry points. */
export interface HostCommands {
  runHooks(rawInput: string): Promise<CommandResult>
  runCustomTools(rawInput: string): Promise<CommandResult>
  runSecurity(rawInput: string): Promise<CommandResult>
}

/**
 * Build the host-backed command handlers for one mounted terminal.
 * @param deps - terminal context, host bridges and panel collaborators.
 * @returns command handlers registered as `/hooks`, `/tools` and `/security`.
 */
export function createHostCommands(deps: HostCommandsDeps): HostCommands {
  const { ctx, cwd, agent, piPanelDeps, hooks: hooksBridge, customTools: customToolsBridge, security: securityBridge, appendNotice } = deps

  /** `/hooks`: status, trust and revocation for `.dsh-pi/hooks.json`. */
  const runHooks = async (rawInput: string): Promise<CommandResult> => {
    const verb = rawInput.trim().toLowerCase()
    if (hooksBridge === undefined) return { kind: 'error', text: 'Hook settings are unavailable in this profile.' }
    if (verb === '' || verb === 'status') {
      return { kind: 'success', text: hooksBridge.statusText(hooksBridge.status(cwd)) }
    }
    if (verb === 'trust') {
      try {
        const result = hooksBridge.trust(cwd)
        const parts = [
          result.trusted.length === 0 ? 'No hooks file to trust.' : `Trusted ${result.trusted.join(', ')}.`,
          ...result.missing.length === 0 ? [] : [`Missing: ${result.missing.join(', ')}.`],
          'Editing a hooks file requires trusting it again.',
        ]
        return { kind: 'success', text: parts.join(' ') }
      } catch (error: unknown) {
        return { kind: 'error', text: `Could not record hook trust: ${errorChain(error)}` }
      }
    }
    if (verb === 'untrust') {
      try {
        hooksBridge.untrust()
        return { kind: 'success', text: 'Cleared hook trust; hooks will not run until trusted again.' }
      } catch (error: unknown) {
        return { kind: 'error', text: `Could not clear hook trust: ${errorChain(error)}` }
      }
    }
    const suggestions = closestMatches(verb, ['status', 'trust', 'untrust'])
    const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
    return { kind: 'error', text: `Unknown /hooks subcommand "${verb}".${hint} Usage: /hooks [status|trust|untrust]` }
  }

  /** `/tools`: status, trust, revocation and reload for `.dsh-pi/tools/*.js`. */
  const runCustomTools = async (rawInput: string): Promise<CommandResult> => {
    const verb = rawInput.trim().toLowerCase()
    if (customToolsBridge === undefined) return { kind: 'error', text: 'Custom tools are unavailable in this profile.' }
    if (verb === 'list') {
      const catalog = getService<{
        getAll(scope?: unknown): readonly { readonly name?: string, readonly description?: string }[]
      }>(ctx, 'tools')
      if (catalog === undefined) return { kind: 'error', text: 'The tools service is not mounted in this profile.' }
      const custom = new Set(customToolsBridge.status(cwd).registered)
      const rows = catalog.getAll(agent).flatMap((schema) => {
        if (typeof schema.name !== 'string' || schema.name === '') return []
        const description = typeof schema.description === 'string' ? schema.description.split('\n')[0]!.trim() : ''
        const isCustom = custom.has(schema.name)
        return [{ text: `${isCustom ? '✚' : ' '} ${schema.name.padEnd(18)} ${description}`, tone: isCustom ? 'accent' as const : undefined, selectable: false }]
      })
      openRowsPanel(piPanelDeps, `⬢ ${panelName('tools')} · ${String(rows.length)}`, rows, FULL_PAGE_OVERLAY)
      return { kind: 'success' }
    }
    if (verb === '' || verb === 'status') {
      return { kind: 'success', text: customToolsBridge.statusText(customToolsBridge.status(cwd)) }
    }
    if (verb === 'trust') {
      try {
        const result = customToolsBridge.trust(cwd)
        const status = await customToolsBridge.reload(cwd)
        return {
          kind: 'success',
          text: [
            result.trusted.length === 0
              ? 'No tool modules to trust.'
              : `Trusted ${String(result.trusted.length)} file(s).`,
            ...result.missing.length === 0 ? [] : [`Missing: ${result.missing.join(', ')}.`],
            customToolsBridge.statusText(status),
          ].join('\n\n'),
        }
      } catch (error: unknown) {
        return { kind: 'error', text: `Could not record tool trust: ${errorChain(error)}` }
      }
    }
    if (verb === 'untrust') {
      try {
        customToolsBridge.untrust()
        const status = await customToolsBridge.reload(cwd)
        return { kind: 'success', text: `Cleared tool trust.\n\n${customToolsBridge.statusText(status)}` }
      } catch (error: unknown) {
        return { kind: 'error', text: `Could not clear tool trust: ${errorChain(error)}` }
      }
    }
    if (verb === 'reload') {
      return { kind: 'success', text: customToolsBridge.statusText(await customToolsBridge.reload(cwd)) }
    }
    const suggestions = closestMatches(verb, ['status', 'trust', 'untrust', 'reload'])
    const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
    return { kind: 'error', text: `Unknown /tools subcommand "${verb}".${hint} Usage: /tools [status|trust|untrust|reload]` }
  }

  /** `/security`: plan, run, list or show local scanner runs. */
  const runSecurity = (rawInput: string): Promise<CommandResult> => securityBridge === undefined
    ? Promise.resolve({ kind: 'error', text: 'Security scanning is unavailable in this profile.' })
    : executeSecurityCommand(rawInput, {
      cwd,
      bridge: securityBridge,
      openScanPanel: (title: string, rows: readonly PanelRow[]) => {
        openRowsPanel(piPanelDeps, title, rows, FULL_PAGE_OVERLAY)
      },
      openScanListPanel: (title, rows, onSelect) => {
        openRowsPanel(piPanelDeps, title, rows, FULL_PAGE_OVERLAY, {
          actionLabel: 'show',
          activate: controller => {
            const index = controller.index
            controller.close()
            onSelect(index)
          },
        })
      },
      appendNotice,
    })

  return { runHooks, runCustomTools, runSecurity }
}
