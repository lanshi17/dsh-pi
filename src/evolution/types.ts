import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm'

/**
 * Shared contracts for the self-evolution service: targets, signals,
 * candidates, evaluation and the persisted ledger.
 *
 * @module dsh-pi/evolution/types
 */

/** Which asset family a target belongs to. */
export type EvolutionTargetKind = 'prompt' | 'command' | 'skill'

/** Where an applied prompt override or command file lives. */
export type EvolutionScope = 'project' | 'user'

/** Candidate lifecycle; approval and apply are distinct gates. */
export type EvolutionCandidateStatus = 'pending' | 'approved' | 'rejected' | 'applied' | 'rolled-back'

/** One discoverable evolution target. */
export interface EvolutionTarget {
  readonly id: string
  readonly kind: EvolutionTargetKind
  readonly name: string
  readonly scope: EvolutionScope
  /** Absolute file or directory backing the target when it exists on disk. */
  readonly path?: string
  readonly description: string
}

/** One usage row mirrored from SkillRegistry's `usage report --json`. */
export interface EvolutionUsageRow {
  readonly skill: string
  readonly calls: number
  readonly usage_score: number
  readonly search_bias: number | null
  readonly last_used: string | null
}

/** Signals collected from the SkillRegistry service for optimizer context. */
export interface EvolutionSignals {
  readonly generatedAt: string
  readonly service: {
    readonly available: boolean
    readonly path: string
    readonly command: string
    readonly error?: string
  }
  readonly usage?: {
    readonly totalCalls: number
    readonly distinctSkills: number
    readonly skills: readonly EvolutionUsageRow[]
    readonly missingSkills: readonly string[]
  }
  readonly errors: readonly string[]
}

/** Compact signal snapshot stored on a candidate and sent to optimizers. */
export interface EvolutionSignalSummary {
  readonly generatedAt: string
  readonly service: { readonly available: boolean; readonly path: string; readonly error?: string }
  readonly totalCalls?: number
  readonly distinctSkills?: number
  readonly targetUsage?: EvolutionUsageRow
  readonly topSkills: readonly EvolutionUsageRow[]
  readonly errors: readonly string[]
}

/** External or model evaluation result for a candidate. */
export interface EvolutionEvaluation {
  readonly evaluator: string
  readonly approved: boolean
  readonly reason?: string
  readonly quality?: number
  readonly at: string
}

/** Independent approval decision. */
export interface EvolutionDecision {
  readonly approved: boolean
  readonly reviewer: string
  readonly reason?: string
  readonly at: string
}

/** SkillRegistry experiment and asset identity backing one candidate. */
export interface EvolutionRegistryRef {
  readonly experimentId: string
  readonly assetName: string
  readonly assetKind: 'prompt' | 'skill'
  readonly baseVersion: string
  readonly candidateVersion: string
  /** `workspace` uses the workspace prompt registry; `shared` uses the skills registry. */
  readonly state: 'shared' | 'workspace'
}

/** Bookkeeping needed to rollback one applied candidate. */
export interface EvolutionApplyRecord {
  readonly at: string
  readonly path: string
  readonly appliedHash: string
  /** Prompt/command previous content; null means the file did not exist. */
  readonly previous?: string | null
  readonly rolledBackAt?: string
}

/** One pending or decided evolution candidate. */
export interface EvolutionCandidate {
  readonly id: string
  readonly targetKind: EvolutionTargetKind
  readonly targetId: string
  readonly targetName: string
  readonly scope: EvolutionScope
  readonly status: EvolutionCandidateStatus
  readonly createdAt: string
  readonly updatedAt: string
  readonly baseFiles: Readonly<Record<string, string>>
  readonly files: Readonly<Record<string, string>>
  readonly rationale: string
  readonly optimizer: string
  readonly feedback: string
  readonly signals: EvolutionSignalSummary
  /** SkillRegistry experiment backing this candidate (staged before ledger write). */
  readonly registry: EvolutionRegistryRef
  readonly evaluation?: EvolutionEvaluation
  readonly evaluationError?: string
  readonly decision?: EvolutionDecision
  readonly apply?: EvolutionApplyRecord
}

/** On-disk ledger format. */
export interface EvolutionLedger {
  readonly version: 1
  readonly sequence: number
  readonly candidates: readonly EvolutionCandidate[]
}

/** A model route used for one-shot optimizer calls. */
export interface EvolutionRoute {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: ReasoningEffortId
}

/** Result of one background or manual evolution cycle. */
export interface EvolutionCycleReport {
  readonly proposed: readonly string[]
  readonly evaluated: readonly string[]
  readonly applied: readonly string[]
  readonly skipped: readonly string[]
  readonly errors: readonly string[]
}

/** Prompt target asset file key on disk and in candidates. */
export const PROMPT_CANDIDATE_FILE = 'PROMPT.md'
