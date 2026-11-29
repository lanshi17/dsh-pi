/**
 * Plugin configuration: every knob has a default, so a bundle installed
 * without config still degrades to a useful baseline.
 *
 * @module dsh-pi/config
 */

import z from '@deepseek-ai/schemastery'

/** Where dsh-pi stores the default rule files. */
export const DEFAULT_PROJECT_RULES = '.dsh-pi/rules.md'
export const DEFAULT_USER_RULES = '~/.dsh-pi/rules.md'

/** Raw plugin config as accepted from a Cordis row. */
export interface Config {
  /** Inject the dsh-pi working style into the system prompt. */
  persona?: boolean
  /** Override the built-in persona text. Empty keeps the packaged prompt. */
  personaText?: string
  /** Inject project and user rules into the system prompt. */
  rules?: boolean
  /** Register the bundled oh-my-pi skills. */
  skills?: boolean
  /** Register the `pi` and `pi-paper` runtime themes with dsh-TUI. */
  theme?: boolean
  /** Show the `π` footer field. */
  statusField?: boolean
  /** Register the Pi Hub side panel. */
  hubPanel?: boolean
  /** Register the `dsh-pi` page in `/settings`. */
  settingsSection?: boolean
  /** Project rules file, relative to the session directory. */
  projectRulesPath?: string
  /** User rules file; a leading `~` expands to the home directory. */
  userRulesPath?: string
}

/** Fully resolved config; all defaults applied. */
export interface ResolvedConfig {
  readonly persona: boolean
  readonly personaText: string
  readonly rules: boolean
  readonly skills: boolean
  readonly theme: boolean
  readonly statusField: boolean
  readonly hubPanel: boolean
  readonly settingsSection: boolean
  readonly projectRulesPath: string
  readonly userRulesPath: string
}

/** Schema used by the DSH settings service. */
export const Config: Schemastery<Config> = z.object({
  persona: z.boolean().default(true),
  personaText: z.string().default(''),
  rules: z.boolean().default(true),
  skills: z.boolean().default(true),
  theme: z.boolean().default(true),
  statusField: z.boolean().default(true),
  hubPanel: z.boolean().default(true),
  settingsSection: z.boolean().default(true),
  projectRulesPath: z.string().default(DEFAULT_PROJECT_RULES),
  userRulesPath: z.string().default(DEFAULT_USER_RULES),
})

/**
 * Apply every default and reject values that would silently disable a
 * feature (blank paths, non-string text).
 * @param input - raw row config; absent keys fall back to the schema defaults.
 * @returns a frozen, fully resolved config.
 */
export function resolveConfig(input: Config = {}): ResolvedConfig {
  const text = typeof input.personaText === 'string' ? input.personaText.trim() : ''
  const project = nonBlank(input.projectRulesPath, DEFAULT_PROJECT_RULES)
  const user = nonBlank(input.userRulesPath, DEFAULT_USER_RULES)
  return Object.freeze({
    persona: input.persona ?? true,
    personaText: text,
    rules: input.rules ?? true,
    skills: input.skills ?? true,
    theme: input.theme ?? true,
    statusField: input.statusField ?? true,
    hubPanel: input.hubPanel ?? true,
    settingsSection: input.settingsSection ?? true,
    projectRulesPath: project,
    userRulesPath: user,
  })
}

function nonBlank(value: string | undefined, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return trimmed === '' ? fallback : trimmed
}
