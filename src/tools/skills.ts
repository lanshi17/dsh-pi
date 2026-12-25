/**
 * Bundled skill registration. The Markdown bodies ship in `skills/` and are
 * registered through DSH's skill registry, so users never copy files by hand.
 *
 * @module dsh-pi/skills
 */

import { readFileSync } from 'node:fs'
import type { LoggerLike, SkillsLike } from '../shared/contracts/contracts.js'
import { findPackageFile } from '../shared/config/package-files.js'

/** One packaged skill. */
export interface BundledSkill {
  readonly name: string
  readonly description: string
  /** Path relative to the package's `skills/` directory. */
  readonly file: string
}

/** Skills shipped with dsh-pi. */
export const BUNDLED_SKILLS: readonly BundledSkill[] = Object.freeze([
  {
    name: 'dsh-workflow',
    description: 'Use the DSH coding workflow: scope, plan, edit, verify, report. Manage rules and memory, run prompt commands, and choose magic keywords for the task.',
    file: 'dsh-workflow/SKILL.md',
  },
  {
    name: 'context-management',
    description: 'Outcome-oriented context compaction for long-running, interrupted, and multi-session coding tasks and agent handoffs: preserve engineering state and verified outcomes, maintain TASK_STATE.md and TASK_HISTORY.md, protect Git state, and report evidence-based status.',
    file: 'context-management/SKILL.md',
  },
  {
    name: 'system-prompts',
    description: 'Write system prompts, tool docs, and agent definitions. Project tag conventions, RFC 2119 keywords, dense compression. Use when authoring or editing any prompt the model reads.',
    file: 'system-prompts/SKILL.md',
  },
  {
    name: 'semantic-compression',
    description: 'Re-encode verbose prose into a dense telegraphic register without losing normativity or precision. Use when compressing prompts, tool descriptions, skill bodies, or agent instructions.',
    file: 'semantic-compression/SKILL.md',
  },
  {
    name: 'tool-prompt-optimization',
    description: 'Audit and trim the description prompts an agent reads to learn its tools. Measure schema/prose overlap, keep defaults and failure modes, cut restatements. Use when writing or reviewing tool docs.',
    file: 'tool-prompt-optimization/SKILL.md',
  },
])

/** Runtime skill definition built from a packaged file. */
export interface LoadedSkill {
  readonly name: string
  readonly description: string
  readonly content: string
  readonly path: string
}

/**
 * Load one packaged skill, stripping its YAML frontmatter from the model-facing
 * body. A missing file is skipped by the caller, never fatal.
 * @param skill - packaged skill descriptor.
 * @returns the loaded skill, or undefined when the file is unreadable.
 */
export function loadBundledSkill(skill: BundledSkill): LoadedSkill | undefined {
  const path = findPackageFile(`skills/${skill.file}`)
  if (path === undefined) return undefined
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
  const content = stripFrontmatter(raw).trim()
  if (content === '') return undefined
  return Object.freeze({
    name: skill.name,
    description: skill.description,
    content,
    path,
  })
}

/**
 * Register every packaged skill. Duplicate or invalid registrations are
 * logged and skipped: one bad skill must not block the others or the host.
 * @param skills - `ctx.skills` surface.
 * @param logger - host logger for soft warnings.
 * @returns one disposer per accepted skill.
 */
export function registerBundledSkills(skills: SkillsLike, logger: LoggerLike): (() => void)[] {
  const disposers: (() => void)[] = []
  for (const descriptor of BUNDLED_SKILLS) {
    const loaded = loadBundledSkill(descriptor)
    if (loaded === undefined) {
      logger.warn?.(`dsh-pi: bundled skill "${descriptor.name}" is missing or empty`)
      continue
    }
    try {
      disposers.push(skills.register({
        name: loaded.name,
        description: loaded.description,
        content: loaded.content,
        path: loaded.path,
        provider: 'dsh-pi',
        source: 'bundled',
      }))
    } catch (error) {
      logger.warn?.(`dsh-pi: skill "${descriptor.name}" was refused: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return disposers
}

/**
 * Remove a leading `---` frontmatter block. The DSH skill registry accepts
 * the body as instructions; frontmatter is packaging metadata.
 * @param raw - complete SKILL.md source.
 * @returns the body.
 */
export function stripFrontmatter(raw: string): string {
  if (!/^---\r?\n/u.test(raw)) return raw
  const end = raw.indexOf('\n---', 3)
  if (end === -1) return raw
  const after = raw.indexOf('\n', end + 4)
  return after === -1 ? '' : raw.slice(after + 1)
}
