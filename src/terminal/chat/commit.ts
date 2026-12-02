/**
 * `/commit`: stage the working tree and create one commit.
 *
 * oh-my-pi's commit flow is agentic: it reads the diff, writes a message,
 * updates the changelog and can push. dsh-pi keeps the part that belongs to a
 * terminal command: it drafts a one-line message from the diff with the
 * current route (the user can also pass one), shows the stat, and commits
 * after confirmation. Pushing and changelog edits stay manual.
 *
 * @module dsh-pi/terminal/chat/commit
 */

import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { GitRunner } from './git.ts'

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
export const COMMIT_SYSTEM = [
  'You write git commit messages for a coding session.',
  'Reply with exactly one line: a Conventional Commit subject (type(scope): summary).',
  'No body, no quotes, no markdown, at most 72 characters.',
].join('\n')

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

/** A repository problem `/commit` refuses to paper over. */
export class CommitError extends Error {}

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
      system: COMMIT_SYSTEM,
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

/**
 * Stage everything and create one commit.
 * @param runner - git runner (real git in the terminal, a fake in tests).
 * @param cwd - repository working directory.
 * @param message - non-empty commit message.
 * @returns the new commit's hash and subject.
 * @throws CommitError for a non-repository, a clean tree, unresolved conflicts,
 *   or any git refusal (the stderr is carried through).
 */
export async function commitChanges(runner: GitRunner, cwd: string, message: string): Promise<CommitOutcome> {
  const status = await runner(['status', '--porcelain'], cwd)
  if (status.code !== 0) throw new CommitError(status.stderr.trim() || 'git status failed')
  if (status.stdout.trim() === '') throw new CommitError('Nothing to commit.')
  const unmerged = await runner(['diff', '--name-only', '--diff-filter=U'], cwd)
  if (unmerged.code === 0 && unmerged.stdout.trim() !== '') {
    throw new CommitError('Resolve the merge conflicts before committing.')
  }
  const added = await runner(['add', '-A'], cwd)
  if (added.code !== 0) throw new CommitError(added.stderr.trim() || 'git add failed')
  const commit = await runner(['commit', '-m', message], cwd)
  if (commit.code !== 0) throw new CommitError(commit.stderr.trim() || commit.stdout.trim() || 'git commit failed')
  const log = await runner(['log', '-1', '--format=%h%x00%s'], cwd)
  const [hash = '', subject = message] = log.stdout.trim().split('\u0000')
  return { hash, subject }
}
