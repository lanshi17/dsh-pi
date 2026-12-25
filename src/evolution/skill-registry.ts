/**
 * Bridge to the external SkillRegistry (06_skill-registry) checkout.
 *
 * Skill candidates live in the SkillRegistry state (shared skills registry);
 * prompt/command candidates live in a workspace-scoped prompt registry state
 * under the evolution data directory. The CLI owns validation, version tags,
 * candidate staging, approval, materialization and rollback. dsh-pi keeps a
 * local ledger only for the mapping, evaluation result and local apply record.
 *
 * @module dsh-pi/evolution/skill-registry
 */

import { existsSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { ResolvedConfig } from '../shared/config/config.js'
import { workspaceDataPath } from '../shared/config/data-paths.js'
import { homeDirectory } from '../shared/text/utils.js'
import { parseCommandLine, runProcess, type ProcessResult } from './process.js'
import type { EvolutionUsageRow } from './types.js'

/** Parsed subset of a SkillRegistry asset record. */
export interface RegistryAssetRecord {
  readonly name: string
  readonly release: {
    readonly current?: { readonly version?: string }
    readonly history?: readonly { readonly version?: string }[]
    readonly rejections?: readonly { readonly version?: string }[]
  }
  readonly candidates?: readonly { readonly version?: string }[]
}

/** Released asset files relative to the asset root. */
export interface RegistryAssetFiles {
  readonly version: string
  readonly files: Readonly<Record<string, string>>
}

/** One staged/decided evolution experiment. */
export interface RegistryExperiment {
  readonly experiment_id: string
  readonly status: string
  readonly asset_kind?: string
  readonly asset_name?: string
  readonly base_version?: string
  readonly candidate_version?: string
  readonly summary: string
  readonly details: Readonly<Record<string, unknown>>
}

/** Materialization report from `skill-registry materialize --json`. */
export interface MaterializeReport {
  readonly materialized: readonly string[]
  readonly unchanged: readonly string[]
  readonly skipped: readonly string[]
  readonly errors: readonly string[]
}

/** Parsed `usage report --json` subset. */
export interface UsageSnapshot {
  readonly totalCalls: number
  readonly distinctSkills: number
  readonly skills: readonly EvolutionUsageRow[]
  readonly missingSkills: readonly string[]
}

/** Storage lane for one SkillRegistry invocation. */
export type RegistryStateMode = 'shared' | 'workspace'

/** Resolved SkillRegistry invocation and availability. */
export interface SkillRegistryClient {
  readonly available: boolean
  readonly reason?: string
  readonly path: string
  readonly cwd: string
  readonly commandLabel: string
  /** Probe the CLI; resolves ok plus a short diagnostic. */
  probe(signal?: AbortSignal): Promise<{ readonly ok: boolean; readonly detail: string }>
  /** Run `usage report --json`; resolves parsed usage rows or throws. */
  usage(skillsRoot: string | undefined, signal?: AbortSignal): Promise<UsageSnapshot>
  /** Read one prompt record from the workspace prompt registry; undefined when absent. */
  promptShow(assetName: string, signal?: AbortSignal): Promise<RegistryAssetRecord | undefined>
  /** Import an approved baseline prompt revision. */
  promptImport(assetName: string, directory: string, version: string, reviewer: string, signal?: AbortSignal): Promise<void>
  /** Read released prompt files (and their version). */
  promptFiles(assetName: string, version: string | undefined, signal?: AbortSignal): Promise<RegistryAssetFiles>
  /** Roll a prompt release pointer back to an older version. */
  promptRollback(assetName: string, toVersion: string, reviewer: string, reason?: string, signal?: AbortSignal): Promise<void>
  /** Read one skill record from the shared skill registry; undefined when absent. */
  skillShow(name: string, signal?: AbortSignal): Promise<RegistryAssetRecord | undefined>
  /** Read released skill files (and their version). */
  skillFiles(name: string, version: string | undefined, signal?: AbortSignal): Promise<RegistryAssetFiles>
  /** Stage an externally produced proposal; returns the experiment even when failed. */
  stageProposal(input: StageProposalInput): Promise<RegistryExperiment>
  /** Approve or reject one experiment candidate. */
  decideExperiment(input: DecideExperimentInput): Promise<RegistryExperiment>
  /** Write released active skills into the skills root. */
  materializeSkill(name: string, skillsRoot: string, signal?: AbortSignal): Promise<MaterializeReport>
  /** Roll a skill release pointer back to an older version. */
  rollbackSkill(name: string, toVersion: string, reviewer: string, reason?: string, signal?: AbortSignal): Promise<void>
}

/** Input for `evolution stage`. */
export interface StageProposalInput {
  readonly kind: 'prompt' | 'skill'
  readonly assetName: string
  readonly filesDir: string
  readonly rationale: string
  readonly optimizerId: string
  readonly proposedVersion: string
  readonly metadata?: Readonly<Record<string, string>>
  readonly signal?: AbortSignal
}

/** Input for `evolution decide`. */
export interface DecideExperimentInput {
  readonly experimentId: string
  readonly state: RegistryStateMode
  readonly reviewer: string
  readonly reject: boolean
  readonly reason?: string
  readonly signal?: AbortSignal
}

export function expandHomePath(path: string): string {
  if (path === '~') return homeDirectory()
  if (path.startsWith('~/') || path.startsWith('~\\')) return resolve(homeDirectory(), path.slice(2))
  return path
}

function resolveAbsolute(path: string, base: string): string {
  const expanded = expandHomePath(path.trim())
  return isAbsolute(expanded) ? expanded : resolve(base, expanded)
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function parseUsagePayload(text: string): UsageSnapshot {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('skill-registry usage report did not return JSON')
  }
  const record = asRecord(parsed)
  if (record === undefined) throw new Error('skill-registry usage report must be a JSON object')
  const rawSkills = record.skills
  if (!Array.isArray(rawSkills)) throw new Error('skill-registry usage report is missing skills[]')
  const skills: EvolutionUsageRow[] = []
  for (const raw of rawSkills) {
    const row = asRecord(raw)
    if (row === undefined || typeof row.skill !== 'string') continue
    const bias = row.search_bias
    skills.push({
      skill: row.skill,
      calls: asNumber(row.calls),
      usage_score: asNumber(row.usage_score),
      search_bias: typeof bias === 'number' && Number.isFinite(bias) ? bias : null,
      last_used: typeof row.last_used === 'string' ? row.last_used : null,
    })
  }
  const rawMissing = record.missing_skills
  const missingSkills = Array.isArray(rawMissing)
    ? rawMissing.filter((item): item is string => typeof item === 'string')
    : []
  return {
    totalCalls: asNumber(record.total_calls),
    distinctSkills: asNumber(record.distinct_skills, skills.length),
    skills,
    missingSkills,
  }
}

function versionList(raw: unknown): readonly { readonly version?: string }[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.map((item) => {
    const record = asRecord(item)
    const version = record?.version
    return typeof version === 'string' ? { version } : {}
  })
}

function parseAssetRecord(text: string, label: string): RegistryAssetRecord | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`${label} did not return JSON`)
  }
  const record = asRecord(parsed)
  if (record === undefined || typeof record.name !== 'string') {
    throw new Error(`${label} returned an invalid record`)
  }
  const release = asRecord(record.release) ?? {}
  const current = asRecord(release.current)
  const currentVersion = current?.version
  return {
    name: record.name,
    release: {
      ...(typeof currentVersion === 'string' ? { current: { version: currentVersion } } : {}),
      ...(versionList(release.history) === undefined ? {} : { history: versionList(release.history) }),
      ...(versionList(release.rejections) === undefined ? {} : { rejections: versionList(release.rejections) }),
    },
    ...(versionList(record.candidates) === undefined ? {} : { candidates: versionList(record.candidates) }),
  }
}

function parseAssetFiles(text: string, description: string): RegistryAssetFiles {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`${description} did not return JSON`)
  }
  const record = asRecord(parsed)
  const files = asRecord(record?.files)
  const version = record?.version
  if (record === undefined || typeof version !== 'string' || files === undefined) {
    throw new Error(`${description} returned an invalid files payload`)
  }
  const output: Record<string, string> = {}
  for (const [path, value] of Object.entries(files)) {
    if (typeof value !== 'string') throw new Error(`${description}: file ${path} is not text`)
    output[path] = value
  }
  return { version, files: output }
}

function parseExperiment(text: string, description: string): RegistryExperiment {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`${description} did not return JSON`)
  }
  const record = asRecord(parsed)
  if (record === undefined || typeof record.experiment_id !== 'string' || typeof record.status !== 'string') {
    throw new Error(`${description} returned an invalid experiment`)
  }
  const details = asRecord(record.details) ?? {}
  const experiment: RegistryExperiment = {
    experiment_id: record.experiment_id,
    status: record.status,
    summary: typeof record.summary === 'string' ? record.summary : '',
    details,
    ...(typeof record.asset_kind === 'string' ? { asset_kind: record.asset_kind } : {}),
    ...(typeof record.asset_name === 'string' ? { asset_name: record.asset_name } : {}),
    ...(typeof record.base_version === 'string' ? { base_version: record.base_version } : {}),
    ...(typeof record.candidate_version === 'string' ? { candidate_version: record.candidate_version } : {}),
  }
  return experiment
}

function parseMaterializePayload(text: string): MaterializeReport {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('skill-registry materialize did not return JSON')
  }
  const record = asRecord(parsed)
  if (record === undefined) throw new Error('skill-registry materialize returned an invalid report')
  const list = (key: string): string[] => {
    const raw = record[key]
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []
  }
  return {
    materialized: list('materialized'),
    unchanged: list('unchanged'),
    skipped: list('skipped'),
    errors: list('errors'),
  }
}

function detailOf(result: ProcessResult): string {
  return (result.stderr || result.stdout).trim().slice(0, 600)
}

/**
 * Build the SkillRegistry client from config and environment.
 *
 * Resolution order: `evolutionCommand`, then
 * `evolutionServicePath` / `DSH_PI_SKILL_REGISTRY_HOME` / `SKILL_REGISTRY_HOME`
 * with a project virtualenv or `uv run --directory`.
 * @param config - resolved plugin config.
 * @param workspace - session workspace for defaults and prompt registry state.
 * @returns a client; unavailable clients report a diagnostic instead of throwing.
 */
export function createSkillRegistryClient(config: ResolvedConfig, workspace: string): SkillRegistryClient {
  const configuredPath = config.evolutionServicePath.trim()
    || process.env['DSH_PI_SKILL_REGISTRY_HOME']?.trim()
    || process.env['SKILL_REGISTRY_HOME']?.trim()
    || ''
  const path = configuredPath === '' ? '' : resolveAbsolute(configuredPath, homeDirectory())
  const workspaceCwd = isDirectory(path) ? path : workspace
  const customCommand = config.evolutionCommand.trim()
  const timeoutMs = config.evolutionTimeoutMs

  let argv: readonly string[] | undefined
  let reason: string | undefined
  if (customCommand !== '') {
    try {
      argv = Object.freeze(parseCommandLine(customCommand))
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
    }
  } else if (path === '') {
    reason = 'evolutionServicePath / DSH_PI_SKILL_REGISTRY_HOME is not configured'
  } else if (!isDirectory(path)) {
    reason = `SkillRegistry checkout not found: ${path}`
  } else {
    const venv = process.platform === 'win32'
      ? join(path, '.venv', 'Scripts', 'skill-registry.exe')
      : join(path, '.venv', 'bin', 'skill-registry')
    argv = existsSync(venv)
      ? Object.freeze([venv])
      : Object.freeze(['uv', 'run', '--directory', path, 'skill-registry'])
  }
  const resolvedArgv = argv
  const commandLabel = resolvedArgv === undefined
    ? customCommand !== '' ? customCommand : path === '' ? 'skill-registry' : 'uv run --directory <path> skill-registry'
    : resolvedArgv.map(part => /\s/u.test(part) ? JSON.stringify(part) : part).join(' ')

  const promptState = (): { readonly repo: string; readonly database: string; readonly experiments: string } => {
    const root = workspaceDataPath(workspace, 'evolution/prompt-registry')
    return {
      repo: join(root, 'repo'),
      database: join(root, 'registry.db'),
      experiments: join(root, 'experiments.db'),
    }
  }
  const storageFlags = (mode: RegistryStateMode): string[] => {
    if (mode === 'shared') return []
    const state = promptState()
    return ['--repo', state.repo, '--database', state.database, '--experiments-db', state.experiments]
  }

  const run = async (
    args: readonly string[],
    options: { readonly stdin?: string; readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
  ): Promise<ProcessResult> => {
    if (resolvedArgv === undefined) throw new Error(reason ?? 'SkillRegistry is unavailable')
    return runProcess([...resolvedArgv, ...args], {
      cwd: workspaceCwd,
      stdin: options.stdin,
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? timeoutMs,
    })
  }
  const runJson = async (
    args: readonly string[],
    options: { readonly signal?: AbortSignal; readonly description: string; readonly allowFailureJson?: boolean },
  ): Promise<{ readonly result: ProcessResult; readonly text: string }> => {
    const result = await run(args, options.signal === undefined ? {} : { signal: options.signal })
    if (result.code !== 0 && options.allowFailureJson !== true) {
      const detail = detailOf(result)
      throw new Error(`${options.description} exited ${String(result.code)}${detail === '' ? '' : `: ${detail}`}`)
    }
    if (result.code !== 0 && options.allowFailureJson === true) {
      if (result.stdout.trim() === '') {
        const detail = detailOf(result)
        throw new Error(`${options.description} exited ${String(result.code)}${detail === '' ? '' : `: ${detail}`}`)
      }
    }
    return { result, text: result.stdout.trim() }
  }

  return {
    available: resolvedArgv !== undefined,
    ...(reason === undefined ? {} : { reason }),
    path: path === '' ? configuredPath : path,
    cwd: workspaceCwd,
    commandLabel,
    async probe(signal) {
      if (resolvedArgv === undefined) return { ok: false, detail: reason ?? 'SkillRegistry is unavailable' }
      try {
        const result = await run(['agentopt', 'list', '--json'], {
          signal,
          timeoutMs: Math.min(timeoutMs, 30_000),
        })
        if (result.code !== 0) {
          const detail = detailOf(result)
          return { ok: false, detail: detail === '' ? `exit ${String(result.code)}` : detail }
        }
        const parsed: unknown = JSON.parse(result.stdout)
        const count = Array.isArray(parsed) ? parsed.length : 0
        return { ok: true, detail: `${String(count)} AgentOpt component${count === 1 ? '' : 's'}` }
      } catch (error) {
        return { ok: false, detail: error instanceof Error ? error.message : String(error) }
      }
    },
    async usage(skillsRoot, signal) {
      const args = ['usage', 'report', '--json']
      if (skillsRoot !== undefined && skillsRoot !== '') args.push('--skills-root', skillsRoot)
      const result = await run(args, signal === undefined ? {} : { signal })
      if (result.code !== 0) {
        const detail = detailOf(result)
        throw new Error(`skill-registry usage report exited ${String(result.code)}${detail === '' ? '' : `: ${detail}`}`)
      }
      return parseUsagePayload(result.stdout)
    },
    async promptShow(assetName, signal) {
      const flags = promptState()
      const result = await run(['prompt', 'show', assetName, '--database', flags.database], signal === undefined ? {} : { signal })
      if (result.code !== 0) {
        const detail = detailOf(result)
        if (/not registered/iu.test(detail)) return undefined
        throw new Error(`skill-registry prompt show exited ${String(result.code)}: ${detail || 'no output'}`)
      }
      return parseAssetRecord(result.stdout, 'skill-registry prompt show')
    },
    async promptImport(assetName, directory, version, reviewer, signal) {
      const flags = promptState()
      const result = await run([
        'prompt', 'import', directory,
        '--version', version,
        '--approve', '--reviewer', reviewer,
        '--proposed-by', 'dsh-pi-evolution',
        '--repo', flags.repo,
        '--database', flags.database,
        '--message', `dsh-pi baseline prompt ${assetName}@${version}`,
      ], signal === undefined ? {} : { signal })
      if (result.code !== 0) {
        const detail = detailOf(result)
        throw new Error(`skill-registry prompt import exited ${String(result.code)}${detail === '' ? '' : `: ${detail}`}`)
      }
    },
    async promptFiles(assetName, version, signal) {
      const flags = promptState()
      const args = ['prompt', 'files', assetName, '--repo', flags.repo, '--database', flags.database, '--json']
      if (version !== undefined) args.push('--version', version)
      const { text } = await runJson(args, { description: 'skill-registry prompt files', ...(signal === undefined ? {} : { signal }) })
      return parseAssetFiles(text, 'skill-registry prompt files')
    },
    async promptRollback(assetName, toVersion, reviewer, reason, signal) {
      const flags = promptState()
      const args = ['prompt', 'rollback', assetName, '--to', toVersion, '--reviewer', reviewer, '--repo', flags.repo, '--database', flags.database]
      if (reason !== undefined && reason.trim() !== '') args.push('--reason', reason.trim())
      const result = await run(args, signal === undefined ? {} : { signal })
      if (result.code !== 0) {
        const detail = detailOf(result)
        throw new Error(`skill-registry prompt rollback exited ${String(result.code)}${detail === '' ? '' : `: ${detail}`}`)
      }
    },
    async skillShow(name, signal) {
      const result = await run(['show', name], signal === undefined ? {} : { signal })
      if (result.code !== 0) {
        const detail = detailOf(result)
        if (/not registered/iu.test(detail)) return undefined
        throw new Error(`skill-registry show exited ${String(result.code)}: ${detail || 'no output'}`)
      }
      return parseAssetRecord(result.stdout, 'skill-registry show')
    },
    async skillFiles(name, version, signal) {
      const args = ['files', name, '--kind', 'skill', '--json']
      if (version !== undefined) args.push('--version', version)
      const { text } = await runJson(args, { description: 'skill-registry files', ...(signal === undefined ? {} : { signal }) })
      return parseAssetFiles(text, 'skill-registry files')
    },
    async stageProposal(input) {
      const args = [
        'evolution', 'stage', input.assetName,
        '--kind', input.kind,
        '--files-dir', input.filesDir,
        '--rationale', input.rationale,
        '--optimizer-id', input.optimizerId,
        '--proposed-version', input.proposedVersion,
        '--json',
        ...storageFlags(input.kind === 'prompt' ? 'workspace' : 'shared'),
      ]
      for (const [key, value] of Object.entries(input.metadata ?? {})) args.push('--metadata', `${key}=${value}`)
      const { text } = await runJson(args, {
        description: 'skill-registry evolution stage',
        allowFailureJson: true,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      })
      return parseExperiment(text, 'skill-registry evolution stage')
    },
    async decideExperiment(input) {
      const args = [
        'evolution', 'decide', input.experimentId,
        '--reviewer', input.reviewer,
        ...(input.reject ? ['--reject'] : []),
        ...(input.reason === undefined || input.reason.trim() === '' ? [] : ['--reason', input.reason.trim()]),
        '--json',
        ...storageFlags(input.state),
      ]
      const { text } = await runJson(args, {
        description: 'skill-registry evolution decide',
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      })
      return parseExperiment(text, 'skill-registry evolution decide')
    },
    async materializeSkill(name, skillsRoot, signal) {
      const result = await run(['materialize', name, '--skills-root', skillsRoot, '--json'], signal === undefined ? {} : { signal })
      const { text } = result.code === 0
        ? { text: result.stdout.trim() }
        : (() => {
            if (result.stdout.trim() === '') {
              const detail = detailOf(result)
              throw new Error(`skill-registry materialize exited ${String(result.code)}${detail === '' ? '' : `: ${detail}`}`)
            }
            return { text: result.stdout.trim() }
          })()
      return parseMaterializePayload(text)
    },
    async rollbackSkill(name, toVersion, reviewer, reason, signal) {
      const args = ['rollback', name, '--to', toVersion, '--reviewer', reviewer]
      if (reason !== undefined && reason.trim() !== '') args.push('--reason', reason.trim())
      const result = await run(args, signal === undefined ? {} : { signal })
      if (result.code !== 0) {
        const detail = detailOf(result)
        throw new Error(`skill-registry rollback exited ${String(result.code)}${detail === '' ? '' : `: ${detail}`}`)
      }
    },
  }
}
