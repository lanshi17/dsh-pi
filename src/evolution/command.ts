/**
 * `/dsh evolve` command surface and shared text formatting.
 *
 * Approval, rejection, apply and rollback are operator commands only; the
 * model tool exposes inspection, proposal and evaluation.
 *
 * @module dsh-pi/evolution/command
 */

import type { CommandInvocationLike, CommandResultLike } from '../shared/contracts/contracts.js'
import { messageOf } from '../shared/text/utils.js'
import { renderCandidateDiff } from './proposal.js'
import type { EvolutionService } from './service.js'
import type {
  EvolutionCandidate,
  EvolutionCycleReport,
  EvolutionRoute,
  EvolutionScope,
  EvolutionSignals,
  EvolutionTarget,
} from './types.js'

/** Runtime toggle exposed by the activation for `/dsh evolve auto`. */
export interface EvolutionAutoControl {
  readonly intervalMs: number
  enabled(): boolean
  setEnabled(enabled: boolean): void
  statusText(): string
}

/** Control handed to `/dsh` for the evolution subcommand. */
export interface EvolutionControl {
  readonly auto: EvolutionAutoControl
  runCommand(rest: string, invocation: CommandInvocationLike): Promise<CommandResultLike>
}

export const EVOLUTION_USAGE = [
  'Usage: /dsh evolve <subcommand>',
  '  status                          service, SkillRegistry probe, ledger and auto loop',
  '  targets                         discoverable prompt/command/skill targets',
  '  signals [target]                SkillRegistry usage signals (optionally target-specific)',
  '  list                            candidates in this workspace ledger',
  '  show <id>                       rationale, diff, evaluation and decision',
  '  propose <target> [feedback]     stage a pending candidate [--scope project|user]',
  '  evaluate <id>                   run the configured evaluator command',
  '  approve <id> [--reviewer NAME] [--reason TEXT]',
  '  reject <id> [--reason TEXT] [--reviewer NAME]',
  '  apply <id>                      write the approved candidate',
  '  rollback <id>                   restore the pre-apply files',
  '  cycle                           run one automatic evolution cycle now',
  '  auto [on|off|status]            background loop control',
  '  help',
].join('\n')

/** Parse a plain flag plus the remaining free text. */
function takeFlag(rest: string, name: string): { readonly value?: string; readonly rest: string } | string {
  const pattern = new RegExp(`(?:^|\\s)--${name}(?:\\s+|=)(?:"([^"]*)"|'([^']*)'|(\\S+))`, 'u')
  const match = pattern.exec(` ${rest}`)
  if (match === null) return { rest }
  const value = match[1] ?? match[2] ?? match[3] ?? ''
  return {
    value,
    rest: (` ${rest}`).replace(pattern, ' ').trim(),
  }
}

/** Format the target list. */
export function formatTargets(targets: readonly EvolutionTarget[]): string {
  if (targets.length === 0) return 'No evolution targets discovered.'
  const lines = ['Evolution targets:']
  for (const target of targets) {
    const path = target.path === undefined ? '' : ` · ${target.path}`
    lines.push(`  ${target.id} [${target.kind}/${target.scope}] — ${target.description}${path}`)
  }
  return lines.join('\n')
}

/** Format one signals snapshot. */
export function formatSignals(signals: EvolutionSignals): string {
  const lines = [
    `SkillRegistry: ${signals.service.available ? 'available' : 'unavailable'}`,
    `  path: ${signals.service.path === '' ? '(unset)' : signals.service.path}`,
    `  command: ${signals.service.command}`,
  ]
  if (signals.service.error !== undefined) lines.push(`  error: ${signals.service.error}`)
  if (signals.usage !== undefined) {
    lines.push(
      `  usage: ${String(signals.usage.totalCalls)} calls across ${String(signals.usage.distinctSkills)} skills`,
      `  missing: ${signals.usage.missingSkills.length === 0 ? '(none)' : signals.usage.missingSkills.slice(0, 10).join(', ')}`,
    )
    for (const row of signals.usage.skills.slice(0, 10)) {
      lines.push(`    ${row.skill}: calls ${String(row.calls)} · score ${row.usage_score.toFixed(2)}${row.last_used === null ? '' : ` · last ${row.last_used}`}`)
    }
  } else {
    lines.push('  usage: unavailable')
  }
  for (const error of signals.errors) lines.push(`  note: ${error}`)
  return lines.join('\n')
}

/** One-line ledger row. */
export function formatCandidateSummary(candidate: EvolutionCandidate): string {
  const evaluation = candidate.evaluation === undefined
    ? ''
    : ` · eval ${candidate.evaluation.approved ? 'pass' : 'fail'}`
  return `${candidate.id} [${candidate.status}] ${candidate.targetKind}:${candidate.targetId.replace(/^[^:]+:/u, '')} · ${candidate.rationale.split('\n')[0]?.slice(0, 100) ?? ''}${evaluation}`
}

/** Candidate list. */
export function formatCandidateList(candidates: readonly EvolutionCandidate[]): string {
  if (candidates.length === 0) return 'No evolution candidates in this workspace.'
  return ['Evolution candidates:', ...candidates.map(candidate => `  ${formatCandidateSummary(candidate)}`)].join('\n')
}

/** Detailed candidate view. */
export function formatCandidateDetails(candidate: EvolutionCandidate, includeDiff = true): string {
  const lines = [
    `Candidate ${candidate.id} [${candidate.status}]`,
    `  target: ${candidate.targetId} (${candidate.targetKind}/${candidate.scope})`,
    `  optimizer: ${candidate.optimizer}`,
    `  created: ${candidate.createdAt}`,
    `  rationale: ${candidate.rationale}`,
  ]
  if (candidate.feedback !== '') lines.push(`  feedback: ${candidate.feedback}`)
  if (candidate.evaluation !== undefined) {
    lines.push(`  evaluation: ${candidate.evaluation.approved ? 'approved' : 'rejected'} by ${candidate.evaluation.evaluator}${candidate.evaluation.quality === undefined ? '' : ` (quality ${String(candidate.evaluation.quality)})`}${candidate.evaluation.reason === undefined ? '' : ` — ${candidate.evaluation.reason}`}`)
  }
  if (candidate.evaluationError !== undefined) lines.push(`  evaluation error: ${candidate.evaluationError}`)
  if (candidate.decision !== undefined) {
    lines.push(`  decision: ${candidate.decision.approved ? 'approved' : 'rejected'} by ${candidate.decision.reviewer}${candidate.decision.reason === undefined ? '' : ` — ${candidate.decision.reason}`}`)
  }
  if (candidate.apply !== undefined) {
    lines.push(`  applied: ${candidate.apply.at} at ${candidate.apply.path}${candidate.apply.rolledBackAt === undefined ? '' : ` · rolled back ${candidate.apply.rolledBackAt}`}`)
  }
  lines.push(`  signals: SkillRegistry ${candidate.signals.service.available ? 'available' : 'unavailable'} · top skills ${candidate.signals.topSkills.map(row => row.skill).join(', ') || '(none)'}`)
  lines.push(`  registry: experiment ${candidate.registry.experimentId} · ${candidate.registry.assetKind}/${candidate.registry.assetName} ${candidate.registry.baseVersion} -> ${candidate.registry.candidateVersion} (${candidate.registry.state})`)
  if (includeDiff) {
    lines.push('', 'Diff:', renderCandidateDiff(candidate.baseFiles, candidate.files))
  }
  return lines.join('\n')
}

/** Auto-loop status. */
export function formatAutoStatus(control: EvolutionAutoControl): string {
  return control.statusText()
}

/** Cycle report. */
export function formatCycleReport(report: EvolutionCycleReport): string {
  const lines = [
    `Evolution cycle: proposed ${report.proposed.length}, evaluated ${report.evaluated.length}, applied ${report.applied.length}, skipped ${report.skipped.length}`,
  ]
  if (report.proposed.length > 0) lines.push(`  proposed: ${report.proposed.join(', ')}`)
  if (report.evaluated.length > 0) lines.push(`  evaluated: ${report.evaluated.join(', ')}`)
  if (report.applied.length > 0) lines.push(`  applied: ${report.applied.join(', ')}`)
  if (report.skipped.length > 0) lines.push(`  skipped: ${report.skipped.slice(0, 10).join(', ')}`)
  for (const error of report.errors) lines.push(`  error: ${error}`)
  return lines.join('\n')
}

/** Service status report. */
export async function formatEvolutionStatus(service: EvolutionService, auto: EvolutionAutoControl): Promise<string> {
  const client = service.client()
  const probe = await client.probe()
  const ledger = service.ledger()
  const counts = new Map<string, number>()
  for (const candidate of ledger.candidates) counts.set(candidate.status, (counts.get(candidate.status) ?? 0) + 1)
  const summary = [...counts.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([status, count]) => `${status} ${String(count)}`).join(' · ')
  return [
    'dsh-pi self-evolution',
    `  workspace: ${service.workspacePath()}`,
    `  ledger: ${service.ledgerPath()}`,
    `  SkillRegistry: ${probe.ok ? 'available' : 'unavailable'} — ${probe.detail}`,
    `  service path: ${client.path === '' ? '(unset)' : client.path}`,
    `  command: ${client.commandLabel}`,
    `  optimizer: ${service.config.evolutionOptimizerCommand.trim() === '' ? 'in-session model route' : service.config.evolutionOptimizerCommand.trim()}`,
    `  evaluator: ${service.config.evolutionEvaluatorCommand.trim() === '' ? '(not configured)' : service.config.evolutionEvaluatorCommand.trim()}`,
    `  candidates: ${ledger.candidates.length}${summary === '' ? '' : ` (${summary})`}`,
    `  auto: ${formatAutoStatus(auto)}`,
  ].join('\n')
}

/** Split positional words and flags for the subcommands that use both. */
function words(value: string): string[] {
  return value.split(/\s+/u).filter(word => word !== '')
}

/**
 * Run one `/dsh evolve` invocation.
 * @param service - service bound to the invocation workspace.
 * @param control - auto-loop control.
 * @param rest - text after `evolve`.
 * @param invocation - calling command invocation.
 * @param route - active route for model-backed proposals.
 * @returns command result.
 */
export async function runEvolutionCommand(
  service: EvolutionService,
  control: EvolutionControl,
  rest: string,
  invocation: CommandInvocationLike,
  route?: EvolutionRoute,
): Promise<CommandResultLike> {
  const input = rest.trim()
  const verb = (/^\S+/u.exec(input)?.[0] ?? '').toLowerCase()
  const tail = input.slice((/^\S+/u.exec(input)?.[0] ?? '').length).trim()
  try {
    void invocation
    switch (verb) {
      case '':
      case 'status':
        return { kind: 'success', text: await formatEvolutionStatus(service, control.auto) }
      case 'targets':
        return { kind: 'success', text: formatTargets(service.targets()) }
      case 'signals': {
        const targetId = tail === '' ? undefined : tail.split(/\s+/u)[0]
        const target = targetId === undefined ? undefined : service.targets().find(item => item.id === targetId)
        if (targetId !== undefined && target === undefined) throw new Error(`unknown evolution target ${JSON.stringify(targetId)}`)
        const signals = await service.collectSignals(target)
        return { kind: 'success', text: formatSignals(signals) }
      }
      case 'list':
        return { kind: 'success', text: formatCandidateList(service.ledger().candidates) }
      case 'show': {
        const id = words(tail)[0]
        if (id === undefined) throw new Error('usage: /dsh evolve show <id>')
        const candidate = service.ledger().candidates.find(item => item.id === id)
        if (candidate === undefined) throw new Error(`unknown evolution candidate ${JSON.stringify(id)}`)
        return { kind: 'success', text: formatCandidateDetails(candidate) }
      }
      case 'propose': {
        let remaining = tail
        const scopeFlag = takeFlag(remaining, 'scope')
        if (typeof scopeFlag === 'string') throw new Error(scopeFlag)
        remaining = scopeFlag.rest
        const positional = words(remaining)
        const targetId = positional[0]
        if (targetId === undefined) throw new Error('usage: /dsh evolve propose <target> [feedback] [--scope project|user]')
        const feedback = remaining.slice(remaining.indexOf(targetId) + targetId.length).trim()
        let scope: EvolutionScope | undefined
        if (scopeFlag.value !== undefined) {
          if (scopeFlag.value !== 'project' && scopeFlag.value !== 'user') throw new Error('--scope must be project or user')
          scope = scopeFlag.value
        }
        const candidate = await service.propose({ targetId, ...(scope === undefined ? {} : { scope }), ...(feedback === '' ? {} : { feedback }), ...(route === undefined ? {} : { route }) })
        return { kind: 'success', text: `Staged ${candidate.id} [pending] for ${candidate.targetId}.\n\n${formatCandidateDetails(candidate)}` }
      }
      case 'evaluate': {
        const id = words(tail)[0]
        if (id === undefined) throw new Error('usage: /dsh evolve evaluate <id>')
        const candidate = await service.evaluate(id)
        return { kind: 'success', text: `Evaluated ${candidate.id}: ${candidate.evaluation?.approved === true ? 'approved' : 'not approved'}${candidate.evaluation?.reason === undefined ? '' : ` — ${candidate.evaluation.reason}`}` }
      }
      case 'approve': {
        let remaining = tail
        const reviewerFlag = takeFlag(remaining, 'reviewer')
        if (typeof reviewerFlag === 'string') throw new Error(reviewerFlag)
        remaining = reviewerFlag.rest
        const reasonFlag = takeFlag(remaining, 'reason')
        if (typeof reasonFlag === 'string') throw new Error(reasonFlag)
        remaining = reasonFlag.rest
        const id = words(remaining)[0]
        if (id === undefined) throw new Error('usage: /dsh evolve approve <id> [--reviewer NAME] [--reason TEXT]')
        const reviewer = reviewerFlag.value?.trim() || service.config.evolutionReviewer
        const candidate = await service.approve(id, reviewer, reasonFlag.value)
        return { kind: 'success', text: `Approved ${candidate.id} by ${reviewer}. Run /dsh evolve apply ${candidate.id} to write it.` }
      }
      case 'reject': {
        let remaining = tail
        const reviewerFlag = takeFlag(remaining, 'reviewer')
        if (typeof reviewerFlag === 'string') throw new Error(reviewerFlag)
        remaining = reviewerFlag.rest
        const reasonFlag = takeFlag(remaining, 'reason')
        if (typeof reasonFlag === 'string') throw new Error(reasonFlag)
        remaining = reasonFlag.rest
        const id = words(remaining)[0]
        if (id === undefined) throw new Error('usage: /dsh evolve reject <id> [--reason TEXT] [--reviewer NAME]')
        const reviewer = reviewerFlag.value?.trim() || service.config.evolutionReviewer
        const candidate = await service.reject(id, reviewer, reasonFlag.value)
        return { kind: 'success', text: `Rejected ${candidate.id} by ${reviewer}.` }
      }
      case 'apply': {
        const id = words(tail)[0]
        if (id === undefined) throw new Error('usage: /dsh evolve apply <id>')
        const candidate = await service.apply(id)
        return { kind: 'success', text: `Applied ${candidate.id} [applied] at ${candidate.apply?.path ?? ''}. Use /dsh evolve rollback ${candidate.id} to restore.` }
      }
      case 'rollback': {
        const id = words(tail)[0]
        if (id === undefined) throw new Error('usage: /dsh evolve rollback <id>')
        const candidate = await service.rollback(id)
        return { kind: 'success', text: `Rolled back ${candidate.id}; restored pre-apply files.` }
      }
      case 'cycle':
        return { kind: 'success', text: formatCycleReport(await service.runCycle()) }
      case 'auto': {
        const mode = (words(tail)[0] ?? 'status').toLowerCase()
        if (mode === 'on' || mode === 'off') {
          control.auto.setEnabled(mode === 'on')
          return { kind: 'success', text: `Evolution auto loop: ${mode}. ${control.auto.statusText()}` }
        }
        if (mode === 'status') return { kind: 'success', text: control.auto.statusText() }
        throw new Error('usage: /dsh evolve auto [on|off|status]')
      }
      case 'help':
        return { kind: 'success', text: EVOLUTION_USAGE }
      default:
        throw new Error(`unknown /dsh evolve subcommand ${JSON.stringify(verb)}\n\n${EVOLUTION_USAGE}`)
    }
  } catch (error) {
    return { kind: 'error', text: `dsh-pi evolution: ${messageOf(error)}` }
  }
}
