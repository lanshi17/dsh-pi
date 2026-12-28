/**
 * `/queue`: queue a follow-up turn instead of steering the current one, and
 * inspect/edit/remove queued inbox entries.
 *
 * @module dsh-pi/terminal/chat/queue-command
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { displayInlineText } from '../../core/text.ts'
import { messages, panelName } from '../../core/i18n.ts'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PanelRow, type PiPanelDeps } from '../../components/panels.ts'
import { queuedPreviewText, queuedUserMessages, type QueuedUserMessage } from '../session/queue.ts'

/** Collaborators the queue command needs from the mounted terminal. */
export interface QueueCommandsDeps {
  readonly agent: Agent
  readonly piPanelDeps: PiPanelDeps
  readonly isDisposed: () => boolean
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
  /** Move one queued entry back into the editor. */
  readonly recallQueuedMessage: (entry: QueuedUserMessage) => boolean
}

export type QueueCommandHandler = (rawInput: string) => CommandResult

/** Build the queue command for one mounted terminal; deps supplies agent inbox, panel deps and recall hook. */
export function createQueueCommands(deps: QueueCommandsDeps): QueueCommandHandler {
  const { agent, piPanelDeps, isDisposed, appendNotice, recallQueuedMessage } = deps

  return (rawInput: string): CommandResult => {
    if (isDisposed()) return { kind: 'error', text: messages().notices.queueDisposed(agent.id) }
    const text = rawInput.trim()
    if (text !== '') {
      agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      return { kind: 'success', text: messages().notices.queueQueued }
    }
    const initial = queuedUserMessages(agent.inbox)
    if (initial.length === 0) return { kind: 'error', text: messages().notices.queueEmpty }
    let entries = initial
    const rows = (): PanelRow[] => entries.map(entry => {
      const label = entry.target === 'next-step' ? messages().composer.queueSteering : messages().composer.queueNext
      const preview = displayInlineText(queuedPreviewText(entry.text, 200)) || messages().composer.queueAttachment
      return { text: `${label} · ${preview}` }
    })
    const title = (): string => `⬢ ${panelName('queue')} · ${String(entries.length)}`
    openRowsPanel(piPanelDeps, title(), rows(), FULL_PAGE_OVERLAY, {
      actionLabel: 'edit',
      activate: (controller) => {
        const entry = entries[controller.index]
        controller.close()
        if (entry !== undefined) recallQueuedMessage(entry)
      },
      remove: (controller) => {
        const entry = entries[controller.index]
        if (entry === undefined) return
        if (agent.inbox.remove(entry.id)) {
          appendNotice(messages().notices.queueRemoved)
          controller.notify(messages().notices.queueRemoved, 'success')
        } else {
          appendNotice(messages().notices.queueGone, 'warning')
          controller.notify(messages().notices.queueGone, 'warning')
        }
        entries = queuedUserMessages(agent.inbox)
        if (entries.length === 0) {
          controller.close()
          return
        }
        controller.setTitle(title())
        controller.setRows(rows())
      },
    })
    return { kind: 'success' }
  }
}
