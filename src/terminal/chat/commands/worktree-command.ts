/**
 * `/wt` (worktree) command execution extracted from the interactive terminal controller.
 * @module dsh-pi/terminal/chat/worktree-command
 */

import { errorChain } from '@deepseek-ai/dsh-llm'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import type { PanelRow } from '../../../shared/contracts/contracts.js'
import { closestMatches, joinChoices } from '../../../shared/text/suggest.js'
import { panelName, messages } from '../../core/i18n.ts'
import { GitError, type GitRunner } from '../git/git.ts'
import {
  addWorktree,
  defaultWorktreeBranch,
  isValidWorktreeBranch,
  listWorktrees,
  removeWorktree,
  repositoryRoot,
  resolveWorktreeTarget,
  worktreePathFor,
  worktreeRows,
  worktreesHome,
} from '../git/worktree.ts'

export interface WorktreeCommandDeps {
  readonly cwd: string
  readonly agentStatus: string
  readonly gitRunner: GitRunner
  readonly switchTo: (path: string) => Promise<void>
  readonly openPanel: (
    title: string,
    rows: readonly PanelRow[],
    action: { readonly actionLabel: string, readonly onSelect: (index: number) => void },
  ) => void
  readonly openConfirm: (title: string, detail: string, onConfirm: () => void, onCancel: () => void) => void
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
}

async function handleList(deps: WorktreeCommandDeps): Promise<CommandResult> {
  const entries = await listWorktrees(deps.gitRunner, deps.cwd)
  if (entries.length === 0) return { kind: 'error', text: 'git reported no worktrees for this repository.' }
  deps.openPanel(
    `⬢ ${panelName('worktrees')} · ${String(entries.length)}`,
    worktreeRows(entries, deps.cwd),
    {
      actionLabel: 'open',
      onSelect: index => {
        const entry = entries[index]
        if (entry === undefined) return
        if (entry.path === deps.cwd) {
          deps.appendNotice(messages().notices.alreadyInWorktree)
          return
        }
        void deps.switchTo(entry.path)
      },
    },
  )
  return { kind: 'success' }
}

async function handleAdd(rest: string, deps: WorktreeCommandDeps): Promise<CommandResult> {
  if (deps.agentStatus !== 'idle') {
    return { kind: 'error', text: `Worktree creation requires an idle agent (status: ${deps.agentStatus}).` }
  }
  const branch = rest.trim() === '' ? defaultWorktreeBranch() : rest.trim()
  if (!isValidWorktreeBranch(branch)) return { kind: 'error', text: `Invalid branch name "${branch}".` }
  const root = await repositoryRoot(deps.gitRunner, deps.cwd)
  const path = worktreePathFor(worktreesHome(), root, branch)
  await addWorktree(deps.gitRunner, deps.cwd, branch, path)
  deps.appendNotice(`Created worktree ${path} on ${branch}.`)
  await deps.switchTo(path)
  return { kind: 'success' }
}

async function handleSwitch(rest: string, deps: WorktreeCommandDeps): Promise<CommandResult> {
  if (rest.trim() === '') return { kind: 'error', text: 'Usage: /wt switch <path|branch>' }
  const entries = await listWorktrees(deps.gitRunner, deps.cwd)
  const entry = resolveWorktreeTarget(entries, rest)
  if (entry === undefined) return { kind: 'error', text: `No worktree matches "${rest}".` }
  if (entry.path === deps.cwd) return { kind: 'success', text: messages().notices.alreadyInWorktree }
  await deps.switchTo(entry.path)
  return { kind: 'success' }
}

async function handleRemove(rest: string, deps: WorktreeCommandDeps): Promise<CommandResult> {
  if (rest.trim() === '') return { kind: 'error', text: 'Usage: /wt remove <path|branch>' }
  const entries = await listWorktrees(deps.gitRunner, deps.cwd)
  const entry = resolveWorktreeTarget(entries, rest)
  if (entry === undefined) return { kind: 'error', text: `No worktree matches "${rest}".` }
  if (entry.path === deps.cwd) return { kind: 'error', text: 'Cannot remove the worktree this session runs in.' }
  deps.openConfirm('Remove this worktree?', entry.path, () => {
    void (async () => {
      try {
        await removeWorktree(deps.gitRunner, deps.cwd, entry.path)
        deps.appendNotice(`Removed worktree ${entry.path}.`)
      } catch (error: unknown) {
        deps.appendNotice(error instanceof GitError ? error.message : `Could not remove the worktree: ${errorChain(error)}`, 'error')
      }
    })()
  }, () => deps.appendNotice(messages().notices.worktreeRemovalCancelled))
  return { kind: 'success' }
}

/** Execute `/wt` with injected git and terminal collaborators. */
export async function executeWorktreeCommand(rawInput: string, deps: WorktreeCommandDeps): Promise<CommandResult> {
  const tokens = rawInput.trim().split(/\s+/u).filter(token => token !== '')
  const verb = (tokens[0] ?? '').toLowerCase()
  const rest = tokens.slice(1).join(' ')
  try {
    if (verb === '' || verb === 'list') return await handleList(deps)
    if (verb === 'add') return await handleAdd(rest, deps)
    if (verb === 'switch' || verb === 'open') return await handleSwitch(rest, deps)
    if (verb === 'remove' || verb === 'rm') return await handleRemove(rest, deps)
  } catch (error: unknown) {
    return {
      kind: 'error',
      text: error instanceof GitError ? error.message : `Worktree command failed: ${errorChain(error)}`,
    }
  }
  const suggestions = closestMatches(verb, ['list', 'add', 'switch', 'remove'])
  const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
  return { kind: 'error', text: `Unknown /wt subcommand "${verb}".${hint} Usage: /wt [list|add [branch]|switch <target>|remove <target>]` }
}
