/**
 * Candidate generation: a configured external optimizer (JSON over
 * stdin/stdout) or one-shot `ctx.llm.stream()` call on the session's route.
 *
 * @module dsh-pi/evolution/proposal
 */

import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { createTwoFilesPatch } from 'diff'
import type { ResolvedConfig } from '../shared/config/config.js'
import { loadPrompt, promptOverlayDirs } from '../shared/text/prompts.js'
import { parseCommandLine, runProcess } from './process.js'
import type {
  EvolutionRoute,
  EvolutionSignalSummary,
  EvolutionScope,
  EvolutionTarget,
} from './types.js'

/** Minimal one-shot LLM seam; `ctx.llm` satisfies it. */
export interface OptimizerLlm {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

/** Input for one proposal. */
export interface ProposalInput {
  readonly config: ResolvedConfig
  readonly cwd: string
  readonly target: EvolutionTarget
  readonly scope: EvolutionScope
  readonly baseFiles: Readonly<Record<string, string>>
  readonly feedback: string
  readonly signals: EvolutionSignalSummary
  readonly route?: EvolutionRoute
  readonly llm?: OptimizerLlm
  readonly optimizerCommand?: string
  readonly signal?: AbortSignal
}

/** Validated proposal returned before candidate validation/storage. */
export interface RawProposal {
  readonly files: unknown
  readonly rationale: string
  readonly optimizer: string
}

/** External or model JSON request sent to an optimizer. */
export interface OptimizerRequestPayload {
  readonly asset_kind: 'skill' | 'prompt'
  readonly target_kind: EvolutionTarget['kind']
  readonly target_id: string
  readonly target_name: string
  readonly scope: EvolutionScope
  readonly base_files: Readonly<Record<string, string>>
  readonly feedback: string
  readonly signals: EvolutionSignalSummary
  readonly metadata: Readonly<Record<string, string>>
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/**
 * Extract one JSON object from a model answer, tolerating fences and prose.
 * @param text - model output.
 * @returns parsed object.
 */
export function parseProposalJson(text: string): Record<string, unknown> {
  const trimmed = text.trim()
  const unfenced = trimmed.replace(/^```[a-zA-Z0-9_-]*\s*/u, '').replace(/```\s*$/u, '').trim()
  const candidates = [unfenced]
  const first = unfenced.indexOf('{')
  const last = unfenced.lastIndexOf('}')
  if (first !== -1 && last > first) candidates.push(unfenced.slice(first, last + 1))
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate)
      const record = asRecord(parsed)
      if (record !== undefined) return record
    } catch {
      // Try the next slice.
    }
  }
  throw new Error(`optimizer answer is not a JSON object: ${unfenced.slice(0, 200)}`)
}

function normalizeProposal(payload: Record<string, unknown>, fallbackOptimizer: string): RawProposal {
  if (!('files' in payload)) throw new Error('optimizer proposal is missing "files"')
  const rawRationale = payload.rationale
  const rationale = typeof rawRationale === 'string' && rawRationale.trim() !== ''
    ? rawRationale.trim()
    : fallbackOptimizer === '' ? 'proposed candidate' : `proposed by ${fallbackOptimizer}`
  const rawOptimizer = payload.optimizer_id
  const optimizer = typeof rawOptimizer === 'string' && rawOptimizer.trim() !== '' ? rawOptimizer.trim() : fallbackOptimizer
  return { files: payload.files, rationale, optimizer }
}

/**
 * Build the optimizer request payload shared by external and in-process paths.
 * @param input - proposal input.
 * @returns JSON-serializable request object.
 */
export function optimizerRequestPayload(input: ProposalInput): OptimizerRequestPayload {
  return {
    asset_kind: input.target.kind === 'skill' ? 'skill' : 'prompt',
    target_kind: input.target.kind,
    target_id: input.target.id,
    target_name: input.target.name,
    scope: input.scope,
    base_files: input.baseFiles,
    feedback: input.feedback,
    signals: input.signals,
    metadata: {
      service: 'dsh-pi',
      ...(input.target.path === undefined ? {} : { path: input.target.path }),
    },
  }
}

async function askModel(
  llm: OptimizerLlm,
  route: EvolutionRoute,
  system: string,
  request: OptimizerRequestPayload,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  const parts: string[] = []
  const options: GenerateOptions = {
    provider: route.provider,
    model: route.model,
    ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
    system,
    messages: [{
      role: 'user',
      content: [{ type: 'text', text: JSON.stringify(request, null, 2) }],
    }],
    signal: combined,
  }
  for await (const chunk of llm.stream(options)) {
    if (chunk.type === 'text-delta') {
      parts.push(chunk.text)
      continue
    }
    if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
      throw new Error(chunk.reason.failure.message)
    }
  }
  return parts.join('')
}

/**
 * Generate one candidate from the configured optimizer command or the model.
 * @param input - target, base snapshot, feedback, signals and route/seam.
 * @returns raw proposal plus its origin.
 */
export async function generateProposal(input: ProposalInput): Promise<RawProposal> {
  const request = optimizerRequestPayload(input)
  const optimizerCommand = input.optimizerCommand?.trim() ?? ''
  if (optimizerCommand !== '') {
    const argv = parseCommandLine(optimizerCommand)
    const result = await runProcess(argv, {
      cwd: input.cwd,
      stdin: JSON.stringify(request),
      timeoutMs: input.config.evolutionTimeoutMs,
      signal: input.signal,
    })
    if (result.code !== 0) {
      const detail = (result.stderr || result.stdout).trim().slice(0, 600)
      throw new Error(`evolution optimizer exited ${String(result.code)}: ${detail === '' ? 'no output' : detail}`)
    }
    const stdout = result.stdout.trim()
    if (stdout === '') throw new Error('evolution optimizer printed nothing')
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout)
    } catch {
      throw new Error('evolution optimizer stdout is not JSON')
    }
    const payload = asRecord(parsed)
    if (payload === undefined) throw new Error('evolution optimizer output must be a JSON object')
    return normalizeProposal(payload, argv[0] ?? 'optimizer')
  }
  if (input.llm === undefined) throw new Error('the llm service is not mounted')
  if (input.route === undefined) {
    throw new Error('no model route is available for evolution proposals; configure evolutionOptimizerCommand or run during an active session')
  }
  const overlays = promptOverlayDirs(input.config, input.cwd)
  const system = loadPrompt('evolution-propose', overlays)
  const answer = await askModel(
    input.llm,
    input.route,
    system,
    request,
    input.config.evolutionTimeoutMs,
    input.signal,
  )
  return normalizeProposal(parseProposalJson(answer), `llm:${input.route.provider}/${input.route.model}`)
}

/**
 * Render a bounded unified diff for candidate review.
 * @param baseFiles - base bundle.
 * @param files - candidate bundle.
 * @param maxChars - output cap; default 20k.
 * @returns unified diff or a note when content is unchanged.
 */
export function renderCandidateDiff(
  baseFiles: Readonly<Record<string, string>>,
  files: Readonly<Record<string, string>>,
  maxChars = 20_000,
): string {
  const paths = [...new Set([...Object.keys(baseFiles), ...Object.keys(files)])].sort()
  const sections: string[] = []
  for (const path of paths) {
    const before = baseFiles[path]
    const after = files[path]
    if (before === after) continue
    sections.push(createTwoFilesPatch(
      before === undefined ? `/dev/null` : path,
      after === undefined ? `/dev/null` : path,
      before ?? '',
      after ?? '',
      'base',
      'candidate',
    ))
  }
  if (sections.length === 0) return '(no content changes)'
  const patch = sections.join('\n')
  return patch.length <= maxChars ? patch : `${patch.slice(0, maxChars)}\n… (${String(patch.length - maxChars)} more characters)`
}
