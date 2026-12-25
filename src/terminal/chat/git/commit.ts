/**
 * `/commit`: collect successful DSH file mutations while a chat is open.
 * History and presentation metadata lack the full, authoritative before-image;
 * never infer ownership from a tool name, argument path or repository status.
 *
 * @module dsh-pi/terminal/chat/commit
 */

import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import { loadPrompt } from '../../../shared/text/prompts.ts'
import { CommitError, toolChanges, type FileChange } from './commit-edits.ts'
import { previewChanges } from './commit-git.ts'

export { CommitError }

/** One parsed `/commit` invocation. */
export interface CommitRequest {
  /** Message typed after the command, when any. */
  readonly message?: string
}

/** Parse outcome. */
export type CommitParse = { readonly request: CommitRequest } | { readonly error: string }

/** Usage line shared by parse failures. */
export const COMMIT_USAGE = '/commit [message]'

/** Instructions for the one-shot message draft. */
export const COMMIT_SYSTEM = loadPrompt('commit')

/** The streaming seam, injected so tests do not need the LLM service. */
export interface CommitStreamer {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** The route the draft runs on. */
export interface CommitRoute {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: GenerateOptions['reasoningEffort']
}

/**
 * Parse `/commit` arguments.
 * @param raw - text after the command.
 * @returns the request, or a usage error.
 */
export function parseCommitRequest(raw: string): CommitParse {
  const message = raw.trim()
  if (message.startsWith('-')) return { error: `Unknown flag. Usage: ${COMMIT_USAGE}` }
  return { request: message === '' ? {} : { message } }
}

/**
 * Ask the route for one commit subject, bounded and sanitized.
 * @param streamer - LLM seam.
 * @param route - provider/model/effort.
 * @param diff - bounded diff text.
 * @param timeoutMs - abort bound.
 * @returns a single-line subject, or empty when the model produced nothing.
 */
export async function draftCommitMessage(
  streamer: CommitStreamer,
  route: CommitRoute,
  diff: string,
  timeoutMs = 30_000,
): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let text = ''
  try {
    const stream = streamer.stream({
      provider: route.provider,
      model: route.model,
      ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort },
      system: loadPrompt('commit'),
      messages: [{
        role: 'user',
        content: [{ type: 'text', text: `Diff:\n\n${diff}` }],
      }],
      maxTokens: 200,
      signal: controller.signal,
    })
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') text += chunk.text
    }
  } catch {
    return ''
  } finally {
    clearTimeout(timer)
  }
  return text.split('\n').map(line => line.trim()).find(line => line !== '') ?? ''
}

/** What one successful commit produced. */
export interface CommitOutcome {
  readonly hash: string
  readonly subject: string
}

/** Both displays and the eventual commit refer to the same immutable tree. */
export interface CommitPreview {
  readonly stat: string
  readonly diff: string
  commit(message: string): Promise<CommitOutcome>
}

export interface CommitRecorder {
  preview(cwd: string): Promise<CommitPreview>
  dispose(): void
}

/** A fork also has a parentSession; only actual delegations inherit ownership. */
function belongsTo(ctx: Context, actor: Session, root: Session): boolean {
  const visited = new Set<string>()
  while (actor.id !== root.id) {
    const { origin, parentSession } = actor.header
    if (origin !== 'subagent' || parentSession === undefined || visited.has(parentSession)) return false
    if (parentSession === root.id) return true
    visited.add(parentSession)
    const parent = ctx.get('agents', false)?.get(parentSession)
    if (parent === undefined) return false
    actor = parent.session
  }
  return true
}

/** Upper bound on retained full-file edit snapshots per chat journal (32 MiB). */
export const MAX_COMMIT_JOURNAL_BYTES = 32 * 1024 * 1024
/** Upper bound on retained edit entries per chat journal. */
export const MAX_COMMIT_JOURNAL_ENTRIES = 1_000

interface Journal {
  readonly changes: FileChange[]
  /** Only entries after the latest preview may still be coalesced in place. */
  readonly pending: Map<string, number>
  bytes: number
}

function changeBytes(change: FileChange): number {
  return (change.path.length + (change.before?.length ?? 0) + (change.after?.length ?? 0)) * 2
}

function evictOverflow(journal: Journal): void {
  let dropped = 0
  while (
    journal.changes.length - dropped > 1
    && (journal.bytes > MAX_COMMIT_JOURNAL_BYTES || journal.changes.length - dropped > MAX_COMMIT_JOURNAL_ENTRIES)
  ) {
    const oldest = journal.changes[dropped]
    if (oldest !== undefined) journal.bytes = Math.max(0, journal.bytes - changeBytes(oldest))
    dropped += 1
  }
  if (dropped === 0) return
  journal.changes.splice(0, dropped)
  for (const [path, idx] of journal.pending) {
    if (idx < dropped) journal.pending.delete(path)
    else journal.pending.set(path, idx - dropped)
  }
}

/** Observe the final live execution, including native calls inside a PTC dispatch. */
export function registerCommitRecorder(ctx: Context, current: () => Session): CommitRecorder {
  const journals = new Map<string, Journal>()
  const off = ctx.on('tools/result', (exec, result): undefined => {
    if (result.isError !== false || exec.agent === undefined) return
    const changes = toolChanges(exec.name, result.value)
    if (changes.length === 0) return
    const root = current()
    if (!belongsTo(ctx, exec.agent.session, root)) return
    let journal = journals.get(root.id)
    if (journal === undefined) {
      journal = { changes: [], pending: new Map(), bytes: 0 }
      journals.set(root.id, journal)
    }
    for (const change of changes) {
      const index = journal.pending.get(change.path)
      const prior = index === undefined ? undefined : journal.changes[index]
      if (index !== undefined && prior && prior.after === change.before) {
        const merged: FileChange = { path: change.path, before: prior.before, after: change.after }
        journal.bytes = Math.max(0, journal.bytes - changeBytes(prior)) + changeBytes(merged)
        journal.changes[index] = merged
      } else {
        journal.pending.set(change.path, journal.changes.length)
        journal.changes.push(change)
        journal.bytes += changeBytes(change)
      }
    }
    evictOverflow(journal)
  })
  return {
    async preview(cwd) {
      const { id } = current()
      const journal = journals.get(id)
      if (!journal?.changes.length) {
        throw new CommitError('Nothing to commit: no verified edit, write or apply_patch changes from this chat or its subagents. Shell changes and replayed history are not attributed.')
      }
      const count = journal.changes.length
      journal.pending.clear()
      return previewChanges(cwd, journal.changes, () => {
        if (current().id !== id || journals.get(id) !== journal || journal.changes.length !== count) {
          throw new CommitError('Chat or edits changed since preview. Run /commit again.')
        }
      }, () => {
        const removed = journal.changes.splice(0, count)
        for (const item of removed) journal.bytes = Math.max(0, journal.bytes - changeBytes(item))
        journal.pending.clear()
      })
    },
    dispose() {
      off()
      journals.clear()
    },
  }
}
