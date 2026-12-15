/**
 * Prompt workflows behind `/pi review`, `/pi commit` and `/pi handoff`.
 *
 * These commands do not implement review, commits or handoff themselves —
 * they queue one explicit, structured user turn on the calling agent. That is
 * the same contract oh-my-pi's bundled slash commands use: the command owns
 * the instructions, the agent keeps its normal tool surface, and the
 * transcript shows what was asked.
 *
 * @module dsh-pi/workflow-commands
 */

import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import type { CommandResultLike } from './contracts.js'
import { workspaceDataPath } from './data-paths.js'

/** Workflow commands accepted by `/pi`. */
export const WORKFLOW_COMMANDS = ['review', 'commit', 'handoff'] as const
/** One workflow command name. */
export type WorkflowCommand = (typeof WORKFLOW_COMMANDS)[number]

/** Longest accepted user-supplied target/note. */
export const MAX_WORKFLOW_INPUT = 240

/**
 * Whether a string names a workflow command.
 * @param value - candidate.
 * @returns true for review, commit, or handoff.
 */
export function isWorkflowCommand(value: string): value is WorkflowCommand {
  return (WORKFLOW_COMMANDS as readonly string[]).includes(value)
}

/**
 * Build the user turn for one workflow command.
 * @param command - review, commit, or handoff.
 * @param rawInput - the rest of the command line.
 * @returns the complete prompt text.
 */
export function workflowPrompt(command: WorkflowCommand, rawInput: string, cwd = process.cwd()): string {
  const input = oneLine(rawInput)
  switch (command) {
    case 'review':
      return reviewPrompt(input)
    case 'commit':
      return commitPrompt(input)
    case 'handoff':
      return handoffPrompt(input, workspaceDataPath(cwd, 'handoff.md'))
  }
}

/** Working-tree state as far as a workflow preflight needs it. */
export type WorkingTreeState = 'dirty' | 'clean' | 'unknown' | 'not-repo'

/**
 * Read the working-tree state for a session directory.
 *
 * A missing `git` or a timeout yields `unknown`, which never blocks a
 * workflow. A directory that git reports as outside any repository yields
 * `not-repo`, so commit can refuse before spending a turn. The command is
 * read-only and bounded.
 * @param cwd - session directory.
 * @returns `dirty`, `clean`, `not-repo`, or `unknown`.
 */
export function readWorkingTree(cwd: string): WorkingTreeState {
  try {
    const result = spawnSync('git', ['status', '--porcelain'], {
      cwd,
      encoding: 'utf8',
      timeout: 2_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (result.error !== undefined) return 'unknown'
    if (result.status !== 0) {
      // stderr is localized, so classify by a language-neutral probe instead.
      const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd,
        encoding: 'utf8',
        timeout: 2_000,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      return inside.error === undefined && inside.status === 128 ? 'not-repo' : 'unknown'
    }
    return (result.stdout ?? '').trim() === '' ? 'clean' : 'dirty'
  } catch {
    return 'unknown'
  }
}

/**
 * Refuse a workflow that cannot do useful work.
 *
 * `/pi review` with no target reviews the working tree; `/pi commit` always
 * works from it. A clean tree makes both a wasted model turn. `unknown` never
 * blocks: a non-git directory may still be reviewable by other means.
 * @param command - workflow name.
 * @param rawInput - arguments after the command.
 * @param state - working-tree state.
 * @returns a user-facing refusal, or undefined to proceed.
 */
export function workflowPreflight(
  command: WorkflowCommand,
  rawInput: string,
  state: WorkingTreeState,
): string | undefined {
  const target = rawInput.trim()
  if (state === 'not-repo') {
    if (command === 'commit') return 'Not a git repository: /pi commit needs one.'
    if (command === 'review' && target === '') {
      return 'Not a git repository: /pi review needs one, or pass a path to review files directly.'
    }
    return undefined
  }
  if (state !== 'clean') return undefined
  if (command === 'commit') return 'Nothing to commit: the working tree is clean.'
  if (command === 'review' && target === '') {
    return 'Nothing to review: the working tree is clean. Pass a target (a revision, range, or path) or make a change first.'
  }
  return undefined
}

/**
 * Queue one workflow prompt on the calling agent.
 * @param command - workflow to run.
 * @param rawInput - the rest of the command line.
 * @param agent - the invocation's agent; only `followup` is required.
 * @returns a command result describing what was queued, or why it could not be.
 */
export function queueWorkflow(command: WorkflowCommand, rawInput: string, agent: unknown, cwd = process.cwd()): CommandResultLike {
  const target = recordOf(agent)
  const followup = target?.followup
  if (typeof followup !== 'function') {
    return {
      kind: 'error',
      text: `Cannot queue /pi ${command}: this host does not expose agent.followup (a headless or read-only client).`,
    }
  }
  try {
    const prompt = workflowPrompt(command, rawInput, cwd)
    followup.call(agent, createFollowup(prompt))
  } catch (error) {
    return { kind: 'error', text: `Could not queue /pi ${command}: ${messageOf(error)}` }
  }
  const note = oneLine(rawInput)
  return {
    kind: 'success',
    text: [
      `Queued /pi ${command} for this session.`,
      note === '' ? '' : `Target/note: ${note}`,
      '',
      'The expanded instructions appear as the next user turn.',
    ].filter(line => line !== '').join('\n'),
  }
}

/**
 * Build the frozen user message handed to `agent.followup`.
 * @param text - complete prompt text.
 * @returns a model-facing user message.
 */
export function createFollowup(text: string): unknown {
  return Object.freeze({
    id: randomUUID(),
    role: 'user' as const,
    content: Object.freeze([Object.freeze({ type: 'text' as const, text })]),
    source: Object.freeze({ kind: 'user' as const }),
  })
}

function reviewPrompt(target: string): string {
  const scope = target === ''
    ? 'the uncommitted working tree (staged and unstaged)'
    : `"${target}" (interpret it as a git revision, range, path, or flag)`
  return [
    'Run a prioritized code review.',
    '',
    `Review ${scope}. Start from git: \`git status --short\`, \`git diff\`, \`git diff --staged\`; scope the diff to the target when one was given. Read the touched files for context instead of reviewing the diff alone.`,
    '',
    'Report only findings you verified in the code, ordered by severity:',
    '- P0: breaks correctness, data, security, or the build for users.',
    '- P1: likely bug or regression that must be fixed before shipping.',
    '- P2: maintainability or performance risk worth fixing soon.',
    '- P3: polish only.',
    '',
    'For each finding: severity, `file:line`, what is wrong, why it matters, and your confidence. Do not pad the list; an empty finding list is a valid result.',
    '',
    'End with a verdict: `ship`, `ship after P0/P1 fixes`, or `do not ship`. If a subagent tool is visible, you may fan out independent reviewers and merge their findings; otherwise review directly. Do not edit files.',
  ].join('\n')
}

function commitPrompt(note: string): string {
  const execute = /(^|\s)--execute(\s|$)/u.test(note)
  const cleaned = oneLine(note.replace(/(^|\s)--execute(\s|$)/gu, ' '))
  return [
    'Prepare atomic commits for the current working tree.',
    '',
    'Inspect `git status --short`, `git diff`, `git diff --staged`, and `git log -5 --oneline`. Split unrelated changes into separate commits ordered by dependency, and reject a split with a cycle before writing anything. For each commit, state the message, the exact files/hunks it contains, and why it stands alone. Keep source before tests before docs, and leave lockfile noise out unless it belongs to the change.',
    '',
    execute
      ? 'The user explicitly asked to execute: after presenting the plan, run the commits with `git add`/`git commit` (never `--amend`, never push). Stop and report if a hook or conflict fails.'
      : 'Do not run `git commit` yet. Present the plan and ask the user to confirm; they can rerun `/pi commit --execute` to apply it.',
    note === '' ? '' : `\nAdditional note: ${cleaned}`,
  ].filter(line => line !== '').join('\n')
}

function handoffPrompt(note: string, file: string): string {
  return [
    'Write a handoff document for the next agent.',
    '',
    `Write only to ${JSON.stringify(file)} (create the directory if needed; do not substitute a project path). Include:`,
    '- the objective and its current status;',
    '- decisions made and why;',
    '- files changed and the checks already run, with their results;',
    '- remaining work in priority order;',
    '- open questions, risks, and the exact next file or command to start from.',
    '',
    'Use the session context; verify every path you name exists before writing it. Keep the document under 120 lines and do not paste large diffs. Finish by printing the path and a five-line summary.',
    note === '' ? '' : `\nAdditional note: ${oneLine(note)}`,
  ].filter(line => line !== '').join('\n')
}

/** Collapse caller input to one bounded line. */
function oneLine(text: string): string {
  const collapsed = text.replace(/[\x00-\x1f\x7f-\x9f]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  return collapsed.length <= MAX_WORKFLOW_INPUT ? collapsed : `${collapsed.slice(0, MAX_WORKFLOW_INPUT - 1)}…`
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
