/**
 * Self-evolution orchestration on top of SkillRegistry: signals, proposals,
 * staging, evaluation, independent approval, apply and rollback for prompt
 * and skill library targets.
 *
 * @module dsh-pi/evolution/service
 */

import { createHash } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { ResolvedConfig } from '../shared/config/config.js'
import type { LoggerLike } from '../shared/contracts/contracts.js'
import { writeAtomic } from '../shared/config/data-paths.js'
import { promptOverlayDirs, resolvePromptAsset } from '../shared/text/prompts.js'
import { messageOf } from '../shared/text/utils.js'
import {
  ensureDir,
  ledgerPath,
  loadLedger,
  nextCandidateId,
  replaceCandidate,
  saveLedger,
  validationRoot,
} from './ledger.js'
import { parseCommandLine, runProcess } from './process.js'
import { generateProposal, type OptimizerLlm } from './proposal.js'
import {
  createSkillRegistryClient,
  expandHomePath,
  type RegistryAssetRecord,
  type SkillRegistryClient,
} from './skill-registry.js'
import {
  assertRealSkillDirectory,
  fileLimits,
  hashFileMap,
  hashText,
  listEvolutionTargets,
  promptApplyPath,
  readSkillFiles,
  readTargetBaseFiles,
  readTextFileIfPresent,
  removeTextFile,
  resolveEvolutionTarget,
  skillFilePath,
  validateCandidateFiles,
  writeTextFile,
} from './targets.js'
import {
  PROMPT_CANDIDATE_FILE,
  type EvolutionApplyRecord,
  type EvolutionCandidate,
  type EvolutionCycleReport,
  type EvolutionEvaluation,
  type EvolutionLedger,
  type EvolutionRegistryRef,
  type EvolutionRoute,
  type EvolutionScope,
  type EvolutionSignalSummary,
  type EvolutionSignals,
  type EvolutionTarget,
} from './types.js'

/** Runtime dependencies of the evolution service. */
export interface EvolutionServiceOptions {
  readonly config: ResolvedConfig
  readonly logger: LoggerLike
  /** Current session workspace; defaults to process.cwd(). */
  readonly workspace?: () => string
  /** One-shot LLM seam provider; absent when unconfigured. */
  readonly llm?: () => OptimizerLlm | undefined
  /** Most recent session route seen by the plugin. */
  readonly lastRoute?: () => EvolutionRoute | undefined
}

/** Input to {@link EvolutionService.propose}. */
export interface ProposeInput {
  readonly targetId: string
  readonly scope?: EvolutionScope
  readonly feedback?: string
  readonly route?: EvolutionRoute
  readonly signal?: AbortSignal
}

function nowIso(): string {
  return new Date().toISOString()
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function findCandidate(ledger: EvolutionLedger, id: string): EvolutionCandidate | undefined {
  return ledger.candidates.find(candidate => candidate.id === id)
}

function requireCandidate(ledger: EvolutionLedger, id: string): EvolutionCandidate {
  const candidate = findCandidate(ledger, id)
  if (candidate === undefined) throw new Error(`unknown evolution candidate ${JSON.stringify(id)}`)
  return candidate
}

function uniqueName(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function slugAssetName(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '') || 'asset'
  if (slug.length <= 56) return slug
  const hash = createHash('sha256').update(value).digest('hex').slice(0, 8)
  return `${slug.slice(0, 55)}-${hash}`
}

/** Map one dsh-pi target to its SkillRegistry prompt/skill asset name. */
export function registryAssetName(target: EvolutionTarget): string {
  if (target.kind === 'skill') return target.name
  if (target.kind === 'prompt') return `dsh-pi-${slugAssetName(target.name)}`
  return `dsh-pi-command-${target.scope}-${slugAssetName(target.name)}`
}

function recordVersions(record: RegistryAssetRecord | undefined): string[] {
  if (record === undefined) return []
  const versions: string[] = []
  const current = record.release.current?.version
  if (current !== undefined) versions.push(current)
  for (const entry of record.release.history ?? []) {
    if (entry.version !== undefined) versions.push(entry.version)
  }
  for (const entry of record.release.rejections ?? []) {
    if (entry.version !== undefined) versions.push(entry.version)
  }
  for (const entry of record.candidates ?? []) {
    if (entry.version !== undefined) versions.push(entry.version)
  }
  return versions
}

function semverCore(version: string): readonly [number, number, number] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)/u.exec(version.trim())
  if (match === null) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** Next patch version above every known version. */
export function nextPatchVersion(versions: readonly string[]): string {
  let best: readonly [number, number, number] = [0, 0, 0]
  for (const version of versions) {
    const core = semverCore(version)
    if (core === undefined) continue
    if (core[0] > best[0] || (core[0] === best[0] && (core[1] > best[1] || (core[1] === best[1] && core[2] > best[2])))) {
      best = core
    }
  }
  return `${String(best[0])}.${String(best[1])}.${String(best[2] + 1)}`
}

/**
 * Stateful self-evolution service bound to one activation and workspace provider.
 */
export class EvolutionService {
  readonly config: ResolvedConfig
  readonly logger: LoggerLike
  private readonly workspace: () => string
  private readonly llm: () => OptimizerLlm | undefined
  private lastRoute: EvolutionRoute | undefined

  constructor(options: EvolutionServiceOptions) {
    this.config = options.config
    this.logger = options.logger
    this.workspace = options.workspace ?? (() => process.cwd())
    this.llm = options.llm ?? (() => undefined)
    this.lastRoute = options.lastRoute?.()
  }

  /** Record the active session route for later background cycles. */
  recordRoute(route: EvolutionRoute | undefined): void {
    if (route !== undefined && route.provider.trim() !== '' && route.model.trim() !== '') this.lastRoute = route
  }

  /** Current or last known route. */
  route(): EvolutionRoute | undefined {
    return this.lastRoute
  }

  /** Current session workspace. */
  workspacePath(): string {
    return this.workspace()
  }

  /** Ledger file path for the current workspace. */
  ledgerPath(): string {
    return ledgerPath(this.workspace())
  }

  /** Build the SkillRegistry client for the current workspace. */
  client(): SkillRegistryClient {
    return createSkillRegistryClient(this.config, this.workspace())
  }

  /** List targets in the current workspace. */
  targets(): readonly EvolutionTarget[] {
    return listEvolutionTargets(this.config, this.workspace())
  }

  /** Read ledger state for the current workspace. */
  ledger(): EvolutionLedger {
    return loadLedger(this.workspace())
  }

  private save(ledger: EvolutionLedger, candidate: EvolutionCandidate): void {
    saveLedger(this.workspace(), replaceCandidate(ledger, candidate))
  }

  /**
   * Collect usage signals from SkillRegistry, degrading to an unavailable note.
   * @param target - optional target for target-specific usage emphasis.
   * @returns signals snapshot.
   */
  async collectSignals(target?: EvolutionTarget): Promise<EvolutionSignals> {
    const client = this.client()
    const errors: string[] = []
    let available = client.available
    let serviceError = client.reason
    let usage: EvolutionSignals['usage']
    if (!available) {
      errors.push(serviceError ?? 'SkillRegistry is unavailable')
    } else {
      const probe = await client.probe()
      if (!probe.ok) {
        available = false
        serviceError = probe.detail
        errors.push(`SkillRegistry probe failed: ${probe.detail}`)
      } else {
        try {
          const snapshot = await client.usage(this.skillRootForSignals())
          const sorted = [...snapshot.skills].sort((left, right) => {
            if (right.usage_score !== left.usage_score) return right.usage_score - left.usage_score
            return right.calls - left.calls
          }).slice(0, 50)
          usage = {
            totalCalls: snapshot.totalCalls,
            distinctSkills: snapshot.distinctSkills,
            skills: sorted,
            missingSkills: snapshot.missingSkills.slice(0, 50),
          }
        } catch (error) {
          errors.push(`SkillRegistry usage report failed: ${messageOf(error)}`)
        }
      }
    }
    void target
    return {
      generatedAt: nowIso(),
      service: {
        available,
        path: client.path,
        command: client.commandLabel,
        ...(serviceError === undefined ? {} : { error: serviceError }),
      },
      ...(usage === undefined ? {} : { usage }),
      errors,
    }
  }

  private skillRootForSignals(): string | undefined {
    const configured = this.config.evolutionSkillsRoot.trim()
    if (configured === '') return undefined
    return resolve(this.workspace(), expandHomePath(configured))
  }

  /** Compact signals sent to optimizers and stored on candidates. */
  summarizeSignals(signals: EvolutionSignals, target?: EvolutionTarget): EvolutionSignalSummary {
    const topSkills = signals.usage?.skills.slice(0, 5) ?? []
    const targetUsage = target?.kind === 'skill'
      ? signals.usage?.skills.find(row => row.skill === target.name)
      : undefined
    return {
      generatedAt: signals.generatedAt,
      service: {
        available: signals.service.available,
        path: signals.service.path,
        ...(signals.service.error === undefined ? {} : { error: signals.service.error }),
      },
      ...(signals.usage === undefined ? {} : {
        totalCalls: signals.usage.totalCalls,
        distinctSkills: signals.usage.distinctSkills,
      }),
      ...(targetUsage === undefined ? {} : { targetUsage }),
      topSkills,
      errors: signals.errors.slice(0, 10),
    }
  }

  private writeFilesDirectory(
    prefix: string,
    files: Readonly<Record<string, string>>,
  ): { readonly directory: string; readonly cleanup: () => void } {
    const workspace = this.workspace()
    const sandbox = join(validationRoot(workspace), uniqueName(prefix))
    ensureDir(sandbox)
    try {
      for (const [relativePath, content] of Object.entries(files)) {
        const path = skillFilePath(sandbox, relativePath)
        mkdirSync(dirname(path), { recursive: true })
        writeAtomic(path, content)
      }
      return { directory: sandbox, cleanup: () => rmSync(sandbox, { recursive: true, force: true }) }
    } catch (error) {
      rmSync(sandbox, { recursive: true, force: true })
      throw error
    }
  }

  private async seedPromptBaseline(
    client: SkillRegistryClient,
    assetName: string,
    content: string,
    version: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const workspace = this.workspace()
    const sandbox = join(validationRoot(workspace), uniqueName('seed'))
    const directory = join(sandbox, assetName)
    ensureDir(directory)
    try {
      writeAtomic(join(directory, PROMPT_CANDIDATE_FILE), content)
      await client.promptImport(assetName, directory, version, this.config.evolutionReviewer, signal)
    } finally {
      rmSync(sandbox, { recursive: true, force: true })
    }
  }

  private requireClient(): SkillRegistryClient {
    const client = this.client()
    if (!client.available) {
      throw new Error(`SkillRegistry is unavailable: ${client.reason ?? 'check evolutionServicePath or evolutionCommand'}`)
    }
    return client
  }

  /**
   * Propose a candidate for one target and stage it in SkillRegistry.
   * @param input - target, optional scope/feedback/route/signal.
   * @returns the stored pending candidate.
   */
  async propose(input: ProposeInput): Promise<EvolutionCandidate> {
    const workspace = this.workspace()
    const target = resolveEvolutionTarget(this.config, workspace, input.targetId)
    let scope: EvolutionScope = input.scope ?? target.scope
    if (target.kind === 'command') {
      if (input.scope !== undefined && input.scope !== target.scope) {
        throw new Error(`prompt command target ${target.id} belongs to the ${target.scope} scope`)
      }
      scope = target.scope
    }
    if (target.kind === 'prompt' && scope === 'user') {
      const current = resolvePromptAsset(target.name, promptOverlayDirs(this.config, workspace))
      if (current?.source === 'project') {
        throw new Error(`project prompt override already shadows the user override for ${target.name}; propose without --scope user`)
      }
    }
    const baseFiles = readTargetBaseFiles(target, this.config, workspace)
    const signalsFull = await this.collectSignals(target)
    const signalSummary = this.summarizeSignals(signalsFull, target)
    const feedback = (input.feedback ?? '').trim()
    const route = input.route ?? this.lastRoute
    const proposal = await generateProposal({
      config: this.config,
      cwd: workspace,
      target,
      scope,
      baseFiles,
      feedback,
      signals: signalSummary,
      route,
      llm: this.llm(),
      optimizerCommand: this.config.evolutionOptimizerCommand,
      signal: input.signal,
    })
    const files = validateCandidateFiles(target.kind, proposal.files, fileLimits(this.config))
    if (hashFileMap(files) === hashFileMap(baseFiles)) {
      throw new Error(`optimizer proposed no changes for ${target.id}`)
    }
    const client = this.requireClient()
    const assetName = registryAssetName(target)
    let baseVersion: string
    let candidateVersion: string
    let state: 'shared' | 'workspace'
    if (target.kind === 'skill') {
      const record = await client.skillShow(assetName, input.signal)
      if (record === undefined) {
        throw new Error(`skill ${assetName} is not registered in SkillRegistry; sync and approve it there before evolving`)
      }
      const current = record.release.current?.version
      if (current === undefined) {
        throw new Error(`skill ${assetName} has no released version in SkillRegistry; approve a release before evolving`)
      }
      const released = await client.skillFiles(assetName, current, input.signal)
      if (released.version !== current) {
        throw new Error(`SkillRegistry returned skill ${assetName}@${released.version}, expected ${current}`)
      }
      if (hashFileMap(released.files) !== hashFileMap(baseFiles)) {
        throw new Error(`skill ${assetName} differs from SkillRegistry release ${current}; sync and approve it there before evolving`)
      }
      baseVersion = current
      candidateVersion = nextPatchVersion(recordVersions(record))
      state = 'shared'
    } else {
      const content = baseFiles[PROMPT_CANDIDATE_FILE]
      if (content === undefined) throw new Error(`prompt target ${target.id} has no prompt content`)
      const record = await client.promptShow(assetName, input.signal)
      const versions = recordVersions(record)
      if (record === undefined) {
        baseVersion = '0.1.0'
        await this.seedPromptBaseline(client, assetName, content, baseVersion, input.signal)
      } else {
        const current = record.release.current?.version
        if (current === undefined) {
          baseVersion = nextPatchVersion(versions)
          await this.seedPromptBaseline(client, assetName, content, baseVersion, input.signal)
        } else {
          const released = await client.promptFiles(assetName, current, input.signal)
          if (released.version !== current) {
            throw new Error(`SkillRegistry returned prompt ${assetName}@${released.version}, expected ${current}`)
          }
          if (released.files[PROMPT_CANDIDATE_FILE] !== content) {
            baseVersion = nextPatchVersion(versions)
            await this.seedPromptBaseline(client, assetName, content, baseVersion, input.signal)
          } else {
            baseVersion = current
          }
        }
      }
      candidateVersion = nextPatchVersion([...versions, baseVersion])
      state = 'workspace'
    }
    const stagedFiles = this.writeFilesDirectory('stage', files)
    let experiment
    try {
      experiment = await client.stageProposal({
        kind: target.kind === 'skill' ? 'skill' : 'prompt',
        assetName,
        filesDir: stagedFiles.directory,
        rationale: proposal.rationale,
        optimizerId: proposal.optimizer,
        proposedVersion: candidateVersion,
        metadata: { source: 'dsh-pi', scope },
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      })
    } finally {
      stagedFiles.cleanup()
    }
    if (experiment.status !== 'pending') {
      const errorDetail = asRecord(experiment.details)?.error
      const detail = typeof errorDetail === 'string' ? errorDetail : experiment.summary
      throw new Error(`SkillRegistry failed to stage ${target.id}: ${detail}`)
    }
    const registry: EvolutionRegistryRef = {
      experimentId: experiment.experiment_id,
      assetName,
      assetKind: target.kind === 'skill' ? 'skill' : 'prompt',
      baseVersion: experiment.base_version ?? baseVersion,
      candidateVersion: experiment.candidate_version ?? candidateVersion,
      state,
    }
    const ledger = loadLedger(workspace)
    const { id, sequence } = nextCandidateId(ledger)
    const timestamp = nowIso()
    const candidate: EvolutionCandidate = {
      id,
      targetKind: target.kind,
      targetId: target.id,
      targetName: target.name,
      scope,
      status: 'pending',
      createdAt: timestamp,
      updatedAt: timestamp,
      baseFiles,
      files,
      rationale: proposal.rationale,
      optimizer: proposal.optimizer,
      feedback,
      signals: signalSummary,
      registry,
    }
    const next: EvolutionLedger = { version: 1, sequence, candidates: [...ledger.candidates, candidate] }
    saveLedger(workspace, next)
    return candidate
  }

  /**
   * Evaluate one pending candidate with the configured evaluator command.
   * @param candidateId - candidate id.
   * @returns updated candidate.
   */
  async evaluate(candidateId: string, signal?: AbortSignal): Promise<EvolutionCandidate> {
    const workspace = this.workspace()
    const ledger = loadLedger(workspace)
    const candidate = requireCandidate(ledger, candidateId)
    if (candidate.status === 'applied' || candidate.status === 'rolled-back' || candidate.status === 'rejected') {
      throw new Error(`candidate ${candidateId} is ${candidate.status} and cannot be evaluated`)
    }
    const command = this.config.evolutionEvaluatorCommand.trim()
    if (command === '') throw new Error('evolutionEvaluatorCommand is not configured')
    const argv = parseCommandLine(command)
    const request = {
      asset_kind: candidate.targetKind === 'skill' ? 'skill' : 'prompt',
      target_kind: candidate.targetKind,
      target_id: candidate.targetId,
      target_name: candidate.targetName,
      scope: candidate.scope,
      base_files: candidate.baseFiles,
      candidate_files: candidate.files,
      feedback: candidate.feedback,
      signals: candidate.signals,
      metadata: { candidate_id: candidate.id, experiment_id: candidate.registry.experimentId },
    }
    const at = nowIso()
    try {
      const result = await runProcess(argv, {
        cwd: workspace,
        stdin: JSON.stringify(request),
        timeoutMs: this.config.evolutionTimeoutMs,
        signal,
      })
      if (result.code !== 0) {
        const detail = (result.stderr || result.stdout).trim().slice(0, 600)
        throw new Error(`evaluator exited ${String(result.code)}: ${detail === '' ? 'no output' : detail}`)
      }
      const stdout = result.stdout.trim()
      if (stdout === '') throw new Error('evaluator printed nothing')
      let parsed: unknown
      try {
        parsed = JSON.parse(stdout)
      } catch {
        throw new Error('evaluator stdout is not JSON')
      }
      const payload = asRecord(parsed)
      if (payload === undefined || typeof payload.approved !== 'boolean') {
        throw new Error('evaluator output must be a JSON object with boolean "approved"')
      }
      const quality = typeof payload.quality === 'number' && Number.isFinite(payload.quality) ? payload.quality : undefined
      const reason = typeof payload.reason === 'string' && payload.reason.trim() !== '' ? payload.reason.trim() : undefined
      const evaluation: EvolutionEvaluation = {
        evaluator: typeof payload.evaluator_id === 'string' && payload.evaluator_id.trim() !== '' ? payload.evaluator_id.trim() : argv[0] ?? 'evaluator',
        approved: payload.approved,
        ...(reason === undefined ? {} : { reason }),
        ...(quality === undefined ? {} : { quality }),
        at,
      }
      const updated: EvolutionCandidate = { ...candidate, evaluation, evaluationError: undefined, updatedAt: at } as EvolutionCandidate
      this.save(ledger, updated)
      return updated
    } catch (error) {
      const updated = { ...candidate, evaluationError: messageOf(error), updatedAt: at } as EvolutionCandidate
      this.save(ledger, updated)
      throw error
    }
  }

  /**
   * Independent approval through SkillRegistry's `evolution decide`.
   * @param candidateId - candidate id.
   * @param reviewer - approver recorded for audit.
   * @param reason - optional rationale.
   * @returns updated candidate.
   */
  async approve(candidateId: string, reviewer: string, reason?: string, signal?: AbortSignal): Promise<EvolutionCandidate> {
    const reviewerName = reviewer.trim()
    if (reviewerName === '') throw new Error('reviewer must not be blank')
    const workspace = this.workspace()
    const ledger = loadLedger(workspace)
    const candidate = requireCandidate(ledger, candidateId)
    if (candidate.status !== 'pending') throw new Error(`candidate ${candidateId} is ${candidate.status}; only pending candidates can be approved`)
    const client = this.requireClient()
    const experiment = await client.decideExperiment({
      experimentId: candidate.registry.experimentId,
      state: candidate.registry.state,
      reviewer: reviewerName,
      reject: false,
      ...(reason === undefined || reason.trim() === '' ? {} : { reason: reason.trim() }),
      ...(signal === undefined ? {} : { signal }),
    })
    if (experiment.status !== 'approved') {
      throw new Error(`SkillRegistry did not approve candidate ${candidateId}: experiment is ${experiment.status}`)
    }
    const at = nowIso()
    const updated: EvolutionCandidate = {
      ...candidate,
      status: 'approved',
      updatedAt: at,
      decision: {
        approved: true,
        reviewer: reviewerName,
        ...(reason === undefined || reason.trim() === '' ? {} : { reason: reason.trim() }),
        at,
      },
    }
    this.save(ledger, updated)
    return updated
  }

  /** Reject one pending candidate through SkillRegistry's `evolution decide`. */
  async reject(candidateId: string, reviewer: string, reason?: string, signal?: AbortSignal): Promise<EvolutionCandidate> {
    const reviewerName = reviewer.trim()
    if (reviewerName === '') throw new Error('reviewer must not be blank')
    const workspace = this.workspace()
    const ledger = loadLedger(workspace)
    const candidate = requireCandidate(ledger, candidateId)
    if (candidate.status !== 'pending') throw new Error(`candidate ${candidateId} is ${candidate.status}; only pending candidates can be rejected`)
    const client = this.requireClient()
    const experiment = await client.decideExperiment({
      experimentId: candidate.registry.experimentId,
      state: candidate.registry.state,
      reviewer: reviewerName,
      reject: true,
      ...(reason === undefined || reason.trim() === '' ? {} : { reason: reason.trim() }),
      ...(signal === undefined ? {} : { signal }),
    })
    if (experiment.status === 'approved') {
      throw new Error(`SkillRegistry approved candidate ${candidateId} despite reject request`)
    }
    const at = nowIso()
    const updated: EvolutionCandidate = {
      ...candidate,
      status: 'rejected',
      updatedAt: at,
      decision: {
        approved: false,
        reviewer: reviewerName,
        ...(reason === undefined || reason.trim() === '' ? {} : { reason: reason.trim() }),
        at,
      },
    }
    this.save(ledger, updated)
    return updated
  }

  /**
   * Apply an approved candidate: materialize the released skill or write the
   * released prompt override.
   * @param candidateId - candidate id.
   * @returns updated applied candidate.
   */
  async apply(candidateId: string, signal?: AbortSignal): Promise<EvolutionCandidate> {
    const workspace = this.workspace()
    const ledger = loadLedger(workspace)
    const candidate = requireCandidate(ledger, candidateId)
    if (candidate.status !== 'approved') {
      throw new Error(`candidate ${candidateId} is ${candidate.status}; only approved candidates can be applied`)
    }
    const target = resolveEvolutionTarget(this.config, workspace, candidate.targetId)
    const client = this.requireClient()
    let record: EvolutionApplyRecord
    if (candidate.targetKind === 'skill') {
      if (target.path === undefined) throw new Error(`skill target ${target.id} has no directory`)
      const directory = target.path
      assertRealSkillDirectory(directory)
      const current = readSkillFiles(directory, fileLimits(this.config))
      if (hashFileMap(current) !== hashFileMap(candidate.baseFiles)) {
        throw new Error(`skill target ${target.id} changed since the candidate was proposed; propose a fresh candidate`)
      }
      const skillsRoot = dirname(directory)
      const report = await client.materializeSkill(candidate.registry.assetName, skillsRoot, signal)
      if (report.errors.length > 0) {
        throw new Error(`SkillRegistry materialize failed: ${report.errors.join('; ')}`)
      }
      const applied = readSkillFiles(directory, fileLimits(this.config))
      if (hashFileMap(applied) !== hashFileMap(candidate.files)) {
        throw new Error(`materialized skill ${target.id} does not match the approved candidate bundle`)
      }
      record = {
        at: nowIso(),
        path: directory,
        appliedHash: hashFileMap(candidate.files),
      }
    } else {
      const currentBase = readTargetBaseFiles(target, this.config, workspace)[PROMPT_CANDIDATE_FILE]
      if (currentBase !== candidate.baseFiles[PROMPT_CANDIDATE_FILE]) {
        throw new Error(`target ${target.id} changed since the candidate was proposed; propose a fresh candidate`)
      }
      const released = await client.promptFiles(candidate.registry.assetName, candidate.registry.candidateVersion, signal)
      if (released.version !== candidate.registry.candidateVersion) {
        throw new Error(`SkillRegistry returned prompt version ${released.version}, expected ${candidate.registry.candidateVersion}`)
      }
      const proposed = released.files[PROMPT_CANDIDATE_FILE]
      if (proposed === undefined) throw new Error(`released prompt ${candidate.registry.assetName} has no PROMPT.md`)
      if (proposed !== candidate.files[PROMPT_CANDIDATE_FILE]) {
        throw new Error(`released prompt content does not match the approved candidate bundle`)
      }
      const path = promptApplyPath(this.config, workspace, target, candidate.scope)
      const previous = readTextFileIfPresent(path) ?? null
      writeTextFile(path, proposed)
      record = {
        at: nowIso(),
        path,
        appliedHash: hashText(proposed),
        previous,
      }
    }
    const updated: EvolutionCandidate = {
      ...candidate,
      status: 'applied',
      updatedAt: nowIso(),
      apply: record,
    }
    this.save(ledger, updated)
    return updated
  }

  /**
   * Roll back one applied candidate through SkillRegistry and restore local files.
   * @param candidateId - candidate id.
   * @returns updated rolled-back candidate.
   */
  async rollback(candidateId: string, signal?: AbortSignal): Promise<EvolutionCandidate> {
    const workspace = this.workspace()
    const ledger = loadLedger(workspace)
    const candidate = requireCandidate(ledger, candidateId)
    if (candidate.status !== 'applied' || candidate.apply === undefined) {
      throw new Error(`candidate ${candidateId} is ${candidate.status}; only applied candidates can be rolled back`)
    }
    if (candidate.apply.rolledBackAt !== undefined) throw new Error(`candidate ${candidateId} was already rolled back`)
    const target = resolveEvolutionTarget(this.config, workspace, candidate.targetId)
    const client = this.requireClient()
    if (candidate.targetKind === 'skill') {
      if (target.path === undefined) throw new Error(`skill target ${target.id} has no directory`)
      const directory = target.path
      assertRealSkillDirectory(directory)
      const current = readSkillFiles(directory, fileLimits(this.config))
      if (hashFileMap(current) !== candidate.apply.appliedHash) {
        throw new Error(`refusing rollback: ${directory} was edited after apply`)
      }
      await client.rollbackSkill(candidate.registry.assetName, candidate.registry.baseVersion, this.config.evolutionReviewer, undefined, signal)
      const report = await client.materializeSkill(candidate.registry.assetName, dirname(directory), signal)
      if (report.errors.length > 0) {
        throw new Error(`SkillRegistry materialize failed after rollback: ${report.errors.join('; ')}`)
      }
      const restored = readSkillFiles(directory, fileLimits(this.config))
      if (hashFileMap(restored) !== hashFileMap(candidate.baseFiles)) {
        throw new Error(`rolled back skill ${target.id} does not match the pre-candidate base bundle`)
      }
    } else {
      const apply = candidate.apply
      const current = readTextFileIfPresent(apply.path)
      if (current === undefined || hashText(current) !== apply.appliedHash) {
        throw new Error(`refusing rollback: ${apply.path} was edited after apply`)
      }
      await client.promptRollback(candidate.registry.assetName, candidate.registry.baseVersion, this.config.evolutionReviewer, undefined, signal)
      if (apply.previous === undefined || apply.previous === null) removeTextFile(apply.path)
      else writeTextFile(apply.path, apply.previous)
    }
    const at = nowIso()
    const updated: EvolutionCandidate = {
      ...candidate,
      status: 'rolled-back',
      updatedAt: at,
      apply: { ...candidate.apply, rolledBackAt: at },
    }
    this.save(ledger, updated)
    return updated
  }

  /**
   * Run one automatic cycle: propose (and evaluate/auto-apply when configured)
   * for eligible targets not currently holding a pending/approved candidate.
   * @returns cycle report.
   */
  async runCycle(): Promise<EvolutionCycleReport> {
    const workspace = this.workspace()
    const ledger = loadLedger(workspace)
    const blocked = new Set(
      ledger.candidates
        .filter(candidate => candidate.status === 'pending' || candidate.status === 'approved')
        .map(candidate => candidate.targetId),
    )
    const patterns = this.config.evolutionAutoTargets
    const matches = (id: string): boolean => patterns.length === 0 || patterns.some(pattern => (
      pattern.endsWith(':*') ? id.startsWith(pattern.slice(0, -1)) : pattern === id
    ))
    const targets = listEvolutionTargets(this.config, workspace).filter(target => matches(target.id))
    const skipped: string[] = []
    const eligible: EvolutionTarget[] = []
    for (const target of targets) {
      if (blocked.has(target.id)) skipped.push(target.id)
      else eligible.push(target)
    }
    const proposed: string[] = []
    const evaluated: string[] = []
    const applied: string[] = []
    const errors: string[] = []
    for (const target of eligible.slice(0, this.config.evolutionAutoBatch)) {
      try {
        const candidate = await this.propose({ targetId: target.id })
        proposed.push(candidate.id)
        if (this.config.evolutionEvaluatorCommand.trim() === '') continue
        const evaluatedCandidate = await this.evaluate(candidate.id)
        evaluated.push(candidate.id)
        if (this.config.evolutionAutoApprove && evaluatedCandidate.evaluation?.approved === true) {
          await this.approve(candidate.id, this.config.evolutionReviewer, 'auto-approved by configured evaluator gate')
          await this.apply(candidate.id)
          applied.push(candidate.id)
        }
      } catch (error) {
        errors.push(`${target.id}: ${messageOf(error)}`)
      }
    }
    return { proposed, evaluated, applied, skipped, errors }
  }
}
