/**
 * System-prompt contributions: the dsh-pi working style and the dynamic
 * project/user rules block.
 *
 * Both sections are optional. The rules section uses a provider function so
 * `/pi rule` takes effect on the next assembly without re-registering the
 * section or restarting the session.
 *
 * @module dsh-pi/persona
 */

import { readFileSync } from 'node:fs'
import type { ResolvedConfig } from './config.js'
import type { AssembleContextLike, PromptSectionLike, SystemPromptLike } from './contracts.js'
import { findPackageFile } from './package-files.js'
import { formatRulesSection, loadRules } from './rules.js'

/** Stable section name for the working style. */
export const PERSONA_SECTION = 'dsh-pi:persona'
/** Stable section name for rules. */
export const RULES_SECTION = 'dsh-pi:rules'

/** Section order: after identity/persona, before plan and tool guidance. */
const PERSONA_ORDER = 60
const RULES_ORDER = 61

/** Fallback if the packaged prompt file cannot be read. */
const FALLBACK_PERSONA = [
  'You are dsh-pi, a coding agent tuned in oh-my-pi style: evidence-first, terse, and biased toward finishing the job.',
  '',
  '- Correctness first, then six-month maintainability. Delete dead weight; prefer boring design.',
  '- User-reported errors are ground truth. Reproduce once when the cause is not visible; NEVER rerun a check to confirm a reported failure.',
  '- Direct entry: a named file is read on turn 1; a named symbol is searched for, not guessed.',
  '- Single-pass edits: batch every known edit into one call.',
  '- Verify once after the last edit with the narrowest check that covers the change; name the check and its result.',
  '- NEVER narrate token budgets, session limits, or effort estimates. NEVER fabricate output.',
].join('\n')

/**
 * Read the packaged persona prompt.
 * @returns the Markdown body, or the built-in fallback if the file is absent.
 */
export function loadBundledPersona(): string {
  const path = findPackageFile('prompts/persona.md')
  if (path === undefined) return FALLBACK_PERSONA
  try {
    const content = readFileSync(path, 'utf8').trim()
    return content === '' ? FALLBACK_PERSONA : content
  } catch {
    return FALLBACK_PERSONA
  }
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
 * @param prompt - `ctx.systemPrompt` surface.
 * @param config - resolved plugin config.
 * @returns one disposer per registered section.
 */
export function registerPromptSections(
  prompt: SystemPromptLike,
  config: ResolvedConfig,
): (() => void)[] {
  const disposers: (() => void)[] = []
  if (config.persona) {
    disposers.push(prompt.section({
      name: PERSONA_SECTION,
      order: PERSONA_ORDER,
      text: resolvePersona(config),
      // Static text with no variables.
      interpolate: false,
    }))
  }
  if (config.rules) {
    const section: PromptSectionLike = {
      name: RULES_SECTION,
      order: RULES_ORDER,
      text: (context: AssembleContextLike) => formatRulesSection(loadRules(config, sessionCwd(context))),
      interpolate: false,
    }
    disposers.push(prompt.section(section))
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
