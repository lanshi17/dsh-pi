/**
 * System-prompt contributions: the dsh-pi working style, the dynamic
 * project/user rules block, and agent-curated memory.
 *
 * Every section is optional and reads the live config. The rules and memory
 * sections use provider functions so a mutation takes effect on the next
 * assembly without re-registering the section or restarting the session.
 *
 * @module dsh-pi/persona
 */

import { readFileSync } from 'node:fs'
import type { ResolvedConfig } from './config.js'
import type { AssembleContextLike, PromptSectionLike, SystemPromptLike } from './contracts.js'
import { findPackageFile } from './package-files.js'
import { formatMemorySection, loadMemory } from './memory.js'
import { formatRulesSection, loadRules } from './rules.js'

/** Stable section name for the working style. */
export const PERSONA_SECTION = 'dsh-pi:persona'
/** Stable section name for rules. */
export const RULES_SECTION = 'dsh-pi:rules'
/** Stable section name for curated memory. */
export const MEMORY_SECTION = 'dsh-pi:memory'

/** Section order: after identity/persona, before plan and tool guidance. */
const PERSONA_ORDER = 60
const RULES_ORDER = 61
const MEMORY_ORDER = 62

/** Fallback if the packaged prompt file cannot be read. */
const FALLBACK_PERSONA = [
  'You are dsh-pi, a coding agent tuned in oh-my-pi style: evidence-first, terse, and biased toward finishing the job.',
  '',
  '- Correctness first, then six-month maintainability. Delete dead weight; prefer boring design.',
  '- No sycophancy and no emojis. State uncertainty at the claim; name the tradeoff.',
  '- User-reported errors are ground truth. Reproduce once when the cause is not visible; NEVER rerun a check to confirm a reported failure.',
  '- Direct entry: a named file is read on turn 1; a named symbol is searched for, not guessed.',
  '- Single-pass edits: batch every known edit into one call.',
  '- Verify once after the last edit with the narrowest check that covers the change; name the check and its result.',
  '- NEVER narrate token budgets, session limits, or effort estimates. NEVER fabricate output.',
].join('\n')

/** Read once; prompt assembly runs on every turn. */
let cachedPersona: string | undefined

/**
 * Read the packaged persona prompt. The file is read once: prompt assembly
 * runs on every turn and must not touch the disk repeatedly.
 * @returns the Markdown body, or the built-in fallback if the file is absent.
 */
export function loadBundledPersona(): string {
  if (cachedPersona !== undefined) return cachedPersona
  const path = findPackageFile('prompts/persona.md')
  if (path === undefined) {
    cachedPersona = FALLBACK_PERSONA
    return cachedPersona
  }
  try {
    const content = readFileSync(path, 'utf8').trim()
    cachedPersona = content === '' ? FALLBACK_PERSONA : content
  } catch {
    cachedPersona = FALLBACK_PERSONA
  }
  return cachedPersona
}

/**
 * Effective persona text: config override, else the packaged prompt.
 * @param config - resolved plugin config.
 * @returns prompt text.
 */
export function resolvePersona(config: ResolvedConfig): string {
  return config.personaText !== '' ? config.personaText : loadBundledPersona()
}

/**
 * Register the persona and rules sections.
 *
 * Both providers read the live config on every assembly, so a `/settings`
 * toggle or a rule edit takes effect on the next turn without re-registering.
 * A disabled surface contributes `''`, which the registry drops.
 * @param prompt - `ctx.systemPrompt` surface.
 * @param config - resolved plugin config.
 * @returns one disposer per registered section.
 */
export function registerPromptSections(
  prompt: SystemPromptLike,
  config: ResolvedConfig,
): (() => void)[] {
  const persona: PromptSectionLike = {
    name: PERSONA_SECTION,
    order: PERSONA_ORDER,
    text: () => (config.persona ? resolvePersona(config) : ''),
    // Dense prose, no template variables.
    interpolate: false,
  }
  const rules: PromptSectionLike = {
    name: RULES_SECTION,
    order: RULES_ORDER,
    text: (context: AssembleContextLike) => (config.rules ? formatRulesSection(loadRules(config, sessionCwd(context))) : ''),
    interpolate: false,
  }
  const memory: PromptSectionLike = {
    name: MEMORY_SECTION,
    order: MEMORY_ORDER,
    text: (context: AssembleContextLike) => (config.memory ? formatMemorySection(loadMemory(config, sessionCwd(context))) : ''),
    interpolate: false,
  }
  const disposers: (() => void)[] = []
  try {
    // Register all or none: a registry that refuses a later section must not
    // leave the earlier ones active for the rest of the session.
    for (const section of [persona, rules, memory]) disposers.push(prompt.section(section))
  } catch (error) {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        // Keep the original registration failure as the reported cause.
      }
    }
    throw error
  }
  return disposers
}

/**
 * Resolve the directory rules are read from for one assembly.
 * @param context - prompt assembly context; a Session header carries its cwd.
 * @returns the session directory, else the process directory.
 */
export function sessionCwd(context: AssembleContextLike | undefined): string {
  try {
    const cwd = context?.session?.header?.cwd
    if (typeof cwd === 'string' && cwd.trim() !== '') return cwd
  } catch {
    // A malformed or foreign Session object must not break prompt assembly.
  }
  return process.cwd()
}
