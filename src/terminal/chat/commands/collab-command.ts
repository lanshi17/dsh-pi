/**
 * `/collab`: a read-only viewer link for the mounted terminal session.
 *
 * The publishing snapshot and timer live here; `/join` and `/leave` reach the
 * current viewer URL through the returned controller.
 *
 * @module dsh-pi/terminal/chat/collab-command
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { CollabServer } from '../../../shared/runtime/collab.js'
import { closestMatches, joinChoices } from '../../../shared/text/suggest.js'
import { displayText } from '../../core/text.ts'
import { messages } from '../../core/i18n.ts'
import { lazyModule } from '../../core/lazy.ts'

const collabModule = lazyModule(() => import('../../../shared/runtime/collab.js'))

/** Collaborators the collab command needs from the mounted terminal. */
export interface CollabCommandsDeps {
  readonly ctx: Context
  readonly agent: Agent
  readonly cwd: string
  /** Active terminal width; the renderer keeps its dark-mode single-width cache. */
  readonly columns: () => number
  readonly planMode: () => boolean
  readonly sessionTitle: () => string | undefined
  /** Render the transcript at one width; the last 400 lines are published. */
  readonly transcriptLines: (width: number) => readonly string[]
  readonly isDisposed: () => boolean
  readonly registerCleanup: (cleanup: { readonly label: string; readonly run: () => Promise<void> | void }) => void
}

/** Collab command handlers and the current viewer URL for `/join`. */
export interface CollabCommands {
  runCollab(rawInput: string): Promise<CommandResult>
  stopCollab(): Promise<void>
  currentCollabUrl(): string | undefined
}

/**
 * Build the collab command for one mounted terminal.
 * @param deps - session state, renderer and cleanup registry.
 */
export function createCollabCommands(deps: CollabCommandsDeps): CollabCommands {
  const { ctx, agent, cwd, isDisposed, registerCleanup } = deps
  let collab: CollabServer | undefined
  let collabTimer: NodeJS.Timeout | undefined
  let collabStarting = false

  const publishCollab = (): void => {
    if (collab === undefined) return
    try {
      // Render at the active terminal width so publishing reuses each card's
      // single-width cache instead of thrashing the whole transcript every second.
      const width = Math.max(40, deps.columns() || 120)
      collab.publish({
        title: deps.sessionTitle() ?? `${displayText(cwd)} · dsh-pi`,
        status: `${agent.status}${deps.planMode() ? ' · plan mode' : ''} · ${displayText(cwd)}`,
        lines: deps.transcriptLines(width).slice(-400),
      })
    } catch (error: unknown) {
      ctx.logger.warn(`ui-tui: collab publish failed: ${errorChain(error)}`)
    }
  }

  const stopCollab = async (): Promise<void> => {
    if (collabTimer !== undefined) {
      clearInterval(collabTimer)
      collabTimer = undefined
    }
    const server = collab
    collab = undefined
    if (server !== undefined) await server.stop()
  }
  registerCleanup({ label: 'collab', run: stopCollab })

  const runCollab = async (rawInput: string): Promise<CommandResult> => {
    const verb = rawInput.trim().toLowerCase()
    const { CollabServer, isCollabEnabled } = await collabModule()
    if (!isCollabEnabled()) {
      return { kind: 'success', text: messages().notices.collabDisabled }
    }
    if (verb === '' || verb === 'status') {
      const status = collab?.status() ?? { running: false, clients: 0 }
      return {
        kind: 'success',
        text: status.running && status.url !== undefined
          ? `Collab: ${status.url} · ${String(status.clients)} viewer(s) · read-only`
          : messages().notices.collabOff,
      }
    }
    if (verb === 'view' || verb === 'start') {
      if (collab !== undefined) return { kind: 'success', text: messages().notices.collabAlready(collab.url) }
      if (collabStarting) return { kind: 'error', text: 'Collaboration server is already starting.' }
      collabStarting = true
      try {
        collab = await CollabServer.start()
      } catch (error: unknown) {
        collab = undefined
        return { kind: 'error', text: `Could not start collaboration: ${errorChain(error)}` }
      } finally {
        collabStarting = false
      }
      if (isDisposed()) {
        await stopCollab()
        return { kind: 'error', text: 'The session was replaced while collaboration started; nothing is being shared.' }
      }
      publishCollab()
      collabTimer = setInterval(publishCollab, 1_000)
      collabTimer.unref()
      return {
        kind: 'success',
        text: messages().notices.collabStarted(collab.url),
      }
    }
    if (verb === 'stop') {
      await stopCollab()
      return { kind: 'success', text: messages().notices.collabStopped }
    }
    const suggestions = closestMatches(verb, ['view', 'status', 'stop'])
    const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
    return { kind: 'error', text: `Unknown /collab subcommand "${verb}".${hint} Usage: /collab [view|status|stop]` }
  }

  return { runCollab, stopCollab, currentCollabUrl: () => collab?.url }
}
