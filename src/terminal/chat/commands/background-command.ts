/**
 * `/bg`: background shell job registry and command handler.
 *
 * @module dsh-pi/terminal/chat/background-command
 */

import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { errorChain } from '@deepseek-ai/dsh-llm'
import { join } from 'node:path'
import { homeDirectory } from '../../../shared/text/utils.js'
import { messages } from '../../core/i18n.ts'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PiPanelDeps } from '../../components/panels.ts'
import { BackgroundJobs } from '../automation/background.ts'

/** Collaborators the background command needs from the mounted terminal. */
export interface BackgroundCommandsDeps {
  /** Whether the profile enables background shell commands. */
  readonly enabled: boolean
  readonly cwd: string
  readonly piPanelDeps: PiPanelDeps
  readonly isDisposed: () => boolean
  readonly appendTranscript: (message: string) => void
  readonly requestRender: () => void
  readonly registerCleanup: (cleanup: { readonly label: string; readonly run: () => Promise<void> | void }) => void
}

/** Background command handler and shutdown helpers. */
export interface BackgroundCommands {
  runBg(rawInput: string): CommandResult
  hasRunningJobs(): boolean
  dispose(): void
}

/**
 * Build the background command for one mounted terminal.
 * @param deps - profile flag, cwd, notice sinks and cleanup registry.
 */
export function createBackgroundCommands(deps: BackgroundCommandsDeps): BackgroundCommands {
  const { enabled, cwd, piPanelDeps, isDisposed, appendTranscript, requestRender, registerCleanup } = deps
  let background: BackgroundJobs | undefined

  const runBg = (rawInput: string): CommandResult => {
    if (!enabled) return { kind: 'success', text: messages().notices.bgDisabled }
    const argument = rawInput.trim()
    background ??= new BackgroundJobs({
      dir: join(homeDirectory(), '.dsh-pi', 'bg'),
      cwd,
      onExit: (task) => {
        if (isDisposed()) return
        appendTranscript(messages().notices.bgExited(task.id, task.exitCode ?? 1))
        requestRender()
      },
    })
    if (argument === '' || argument === 'list') {
      const tasks = background.list()
      if (tasks.length === 0) return { kind: 'success', text: messages().notices.bgNone }
      return {
        kind: 'success',
        text: tasks.map(task => `${task.id}  ${task.status}${task.exitCode === undefined ? '' : ` (${String(task.exitCode)})`}  ${task.command}`).join('\n'),
      }
    }
    if (argument.startsWith('stop ')) {
      const id = argument.slice('stop '.length).trim()
      if (!background.stop(id)) {
        const existing = background.list().find(task => task.id === id)
        if (existing !== undefined) {
          return { kind: 'success', text: messages().notices.bgAlreadyExited(existing.id, existing.exitCode) }
        }
        return { kind: 'error', text: messages().notices.bgNoSuchTask(id) }
      }
      return { kind: 'success', text: messages().notices.bgStopped(id) }
    }
    if (argument === 'stop') return { kind: 'error', text: messages().notices.bgUsage }
    if (argument.startsWith('restart ')) {
      const id = argument.slice('restart '.length).trim()
      try {
        const task = background.restart(id)
        return { kind: 'success', text: messages().notices.bgRestarted(id, task.id) }
      } catch (error: unknown) {
        return { kind: 'error', text: errorChain(error) }
      }
    }
    if (argument.startsWith('tail ')) {
      const id = argument.slice('tail '.length).trim()
      try {
        const lines = background.tail(id)
        if (lines.length === 0) return { kind: 'success', text: messages().notices.bgEmptyLog(id) }
        openRowsPanel(piPanelDeps, `⬢ ${id} · ${messages().notices.bgTail}`, lines.map(text => ({
          text: text === '' ? ' ' : text,
          selectable: false,
        })), FULL_PAGE_OVERLAY)
        return { kind: 'success' }
      } catch (error: unknown) {
        return { kind: 'error', text: errorChain(error) }
      }
    }
    try {
      const task = background.start(argument)
      return { kind: 'success', text: messages().notices.bgStarted(task.id, task.command, task.logPath) }
    } catch (error: unknown) {
      return { kind: 'error', text: errorChain(error) }
    }
  }

  const dispose = (): void => {
    background?.dispose()
    background = undefined
  }
  registerCleanup({ label: 'background', run: dispose })

  return {
    runBg,
    hasRunningJobs: () => background?.list().some(job => job.status === 'running') ?? false,
    dispose,
  }
}
