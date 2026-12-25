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

import type { ResolvedConfig } from '../shared/config/config.js'
import type { AssembleContextLike, PromptSectionLike, SystemPromptLike } from '../shared/contracts/contracts.js'
import { loadPrompt, promptOverlayDirs, resolvePromptAsset } from '../shared/text/prompts.js'
import { formatMemorySection, loadMemory } from '../storage/memory/memory-store.js'
import { formatRulesSection, loadRules } from './rules.js'
import { formatSessionSecretVariables } from '../shared/runtime/session-secrets.js'

/** Stable section name for the working style. */
export const PERSONA_SECTION = 'dsh-pi:persona'
/** Stable section name for rules. */
export const RULES_SECTION = 'dsh-pi:rules'
/** Stable section name for curated memory. */
export const MEMORY_SECTION = 'dsh-pi:memory'
/** Stable section name for web-search guidance. */
export const WEB_SEARCH_SECTION = 'dsh-pi:web-search'
/** Stable section name for named session secret variables. */
export const SESSION_SECRETS_SECTION = 'dsh-pi:session-secrets'

/** Section order: after identity/persona, before plan and tool guidance. */
const PERSONA_ORDER = 60
const RULES_ORDER = 61
const MEMORY_ORDER = 62
const WEB_SEARCH_ORDER = 63
const SESSION_SECRETS_ORDER = 64

/**
 * Read the packaged persona prompt. The prompt loader caches the file, so
 * prompt assembly never touches the disk repeatedly.
 * @returns the Markdown body.
 */
export function loadBundledPersona(): string {
  return loadPrompt('persona')
}

/**
 * Effective persona text: config override, else the packaged prompt.
 * @param config - resolved plugin config.
 * @param cwd - session workspace when resolving workspace prompt overlays.
 * @returns prompt text.
 */
export function resolvePersona(config: ResolvedConfig, cwd?: string): string {
  if (config.personaText !== '') return config.personaText
  return cwd === undefined ? loadPrompt('persona') : loadPrompt('persona', promptOverlayDirs(config, cwd))
}

/** Human-readable source of the effective persona for `/dsh persona` and diagnostics. */
export function describePersonaSource(config: ResolvedConfig, cwd: string = process.cwd()): string {
  if (config.personaText !== '') return 'config personaText'
  const asset = resolvePromptAsset('persona', promptOverlayDirs(config, cwd))
  if (asset?.source === 'project') return 'project prompt override'
  if (asset?.source === 'user') return 'user prompt override'
  return 'packaged prompts/persona.md'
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
    text: (context: AssembleContextLike) => (config.persona ? resolvePersona(config, sessionCwd(context)) : ''),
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
  const webSearch: PromptSectionLike = {
    name: WEB_SEARCH_SECTION,
    order: WEB_SEARCH_ORDER,
    text: (context: AssembleContextLike) => (
      config.webSearchGuidance
        ? loadPrompt('web-search', promptOverlayDirs(config, sessionCwd(context)))
        : ''
    ),
    interpolate: false,
  }
  const sessionSecrets: PromptSectionLike = {
    name: SESSION_SECRETS_SECTION,
    order: SESSION_SECRETS_ORDER,
    text: (context: AssembleContextLike) => formatSessionSecretVariables(sessionId(context)),
    interpolate: false,
  }
  const disposers: (() => void)[] = []
  try {
    // Register all or none: a registry that refuses a later section must not
    // leave the earlier ones active for the rest of the session.
    for (const section of [persona, rules, memory, webSearch, sessionSecrets]) disposers.push(prompt.section(section))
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

function sessionId(context: AssembleContextLike | undefined): string | undefined {
  try {
    const id = context?.session?.id
    if (typeof id === 'string' && id !== '') return id
    if (typeof id === 'number' && Number.isFinite(id)) return String(id)
  } catch {
    // A malformed or foreign Session object must not break prompt assembly.
  }
  return undefined
}
