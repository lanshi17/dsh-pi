/**
 * `/pi` — the dsh-pi control surface.
 *
 * Subcommands:
 *   /pi                     status
 *   /pi config              effective host and TUI config
 *   /pi rules               list project and user rules
 *   /pi rule <text>         append a project rule
 *   /pi rule --user <text>  append a user rule
 *   /pi rule --remove <n>   delete rule n (add --user for the user file)
 *   /pi rule --edit <n> <text>  replace rule n
 *   /pi clear [project|user|all]
 *   /pi skills              list bundled skills
 *   /pi persona             print the effective working style
 *   /pi keywords            list magic keywords and their tool gating
 *   /pi doctor              diagnose the installed profile
 *   /pi hub                 open the Pi Hub panel
 *   /pi help                usage
 *
 * @module dsh-pi/command
 */

import { readFileSync, statSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from './config.js'
import type {
  CommandDefinitionLike,
  CommandInvocationLike,
  CommandResultLike,
  CommandsLike,
  LoggerLike,
} from './contracts.js'
import { keywordAvailability } from './magic-keywords.js'
import type { ProfileProbe } from './profile.js'
import { contributionState } from './registry-state.js'
import { findPackageFile } from './package-files.js'
import { resolvePersona } from './persona.js'
import {
  addRule,
  clearRules,
  editRule,
  loadRules,
  MAX_PROMPT_BYTES,
  MAX_PROMPT_RULES,
  MAX_RULE_LENGTH,
  removeRule,
  ruleBudget,
  ruleFileUnreadable,
  ruleFilePath,
  type RuleScope,
} from './rules.js'
import { getService } from './services.js'
import { BUNDLED_SKILLS } from './skills.js'
import { pluginVersion } from './version.js'

/** Slash-command name. */
export const COMMAND_NAME = 'pi'

/** Which dsh-TUI surfaces are live at call time. */
export interface TuiProbe {
  readonly themes: boolean
  readonly hub: boolean
  readonly footer: boolean
  readonly settings: boolean
  readonly completions: boolean
}

/** Dependencies the command closes over. */
export interface PiCommandOptions {
  readonly config: ResolvedConfig
  readonly logger: LoggerLike
  /** Re-read the footer rule counter after a mutation. */
  readonly refreshStatus?: () => void
  /** Open the Pi Hub panel when the host provides one. */
  readonly openHub?: () => boolean
  /** Track the session directory for the footer counter. */
  readonly setCwd?: (cwd: string) => void
  /** Read the live TUI services for `/pi doctor`. */
  readonly probeTui?: () => TuiProbe
  /** Read the tools one agent can call, for `/pi keywords`. */
  readonly probeTools?: (agent: unknown) => readonly string[]
  /** Read the running profile for `/pi doctor`. */
  readonly probeProfile?: () => ProfileProbe | undefined
  /** Read the host-row contributions for `/pi doctor` and `/pi skills`. */
  readonly probeHost?: () => HostProbe
}

/** Host-row contributions actually registered in this activation. */
export interface HostProbe {
  /** Registered system-prompt sections (0–2), or undefined when the service is absent. */
  readonly promptSections?: number
  /** Registered bundled skills, or undefined when the skills service is absent. */
  readonly skills?: number
  /** Whether `pi_rule` is registered. */
  readonly tool: boolean
}

/**
 * Build the `/pi` definition without registering it.
 * @param options - config and logger.
 * @returns a canonical command definition.
 */
export function createPiCommand(options: PiCommandOptions): CommandDefinitionLike {
  return {
    name: COMMAND_NAME,
    description: 'dsh-pi status and diagnostics; manage project and user rules; list skills.',
    input: { hint: '[status|config|rules|rule <text>|clear|skills|persona|keywords|doctor|hub|help]' },
    recordInput: true,
    handler: invocation => runPiCommand(invocation, options),
  }
}

/**
 * Register `/pi` with the host command registry.
 * @param ctx - the plugin activation context.
 * @param options - config and logger.
 * @returns the registration disposer, or undefined when no command service exists.
 */
export function registerPiCommand(ctx: Context, options: PiCommandOptions): (() => void) | undefined {
  const commands = getService<CommandsLike>(ctx, 'commands')
  if (commands === undefined) return undefined
  try {
    return commands.register(createPiCommand(options))
  } catch (error) {
    options.logger.warn?.(`dsh-pi: /pi command could not be registered: ${messageOf(error)}`)
    return undefined
  }
}

/**
 * Execute one `/pi` invocation.
 * @param invocation - command invocation from DSH.
 * @param options - config and logger.
 * @returns a command result with transcript-visible text.
 */
export function runPiCommand(invocation: CommandInvocationLike, options: PiCommandOptions): CommandResultLike {
  const cwd = invocationCwd(invocation)
  options.setCwd?.(cwd)
  const input = invocation.rawInput.trim()
  const verb = (/^\S+/u.exec(input)?.[0] ?? '').toLowerCase()
  const rest = input.slice(verb.length).trim()
  try {
    switch (verb) {
      case '':
      case 'status':
        return success(statusText(options, cwd))
      case 'config':
        return success(configText(options))
      case 'rules':
        return success(rulesText(options, cwd))
      case 'rule':
        return ruleCommand(rest, options, cwd)
      case 'clear':
        return clearCommand(rest, options, cwd)
      case 'hub':
        return options.openHub?.() === true
          ? success('Opening Pi Hub.')
          : { kind: 'error', text: 'Pi Hub is unavailable: the dsh-TUI panels service or the Pi Hub contribution is missing.' }
      case 'skills':
        return success(skillsText(options))
      case 'persona':
        return success(personaText(options))
      case 'keywords':
        return success(keywordsText(options, invocation))
      case 'doctor':
        return success(doctorText(options, cwd))
      case 'help':
        return success(helpText())
      default:
        return { kind: 'error', text: `Unknown /pi subcommand "${verb}".\n\n${helpText()}` }
    }
  } catch (error) {
    options.logger.warn?.(`dsh-pi: /pi failed: ${messageOf(error)}`)
    return { kind: 'error', text: `dsh-pi: ${messageOf(error)}` }
  }
}

/**
 * Usage text.
 * @returns the help block.
 */
export function helpText(): string {
  return [
    'dsh-pi commands:',
    '  /pi                     status',
    '  /pi config              effective host and TUI config',
    '  /pi rules               list project and user rules',
    '  /pi rule <text>         append a project rule',
    '  /pi rule --user <text>  append a user rule',
    '  /pi rule --remove <n>   delete rule n (add --user for the user file)',
    '  /pi rule --edit <n> <text>  replace rule n (add --user for the user file)',
    '  /pi clear [project|user|all]',
    '  /pi hub                 open the Pi Hub panel',
    '  /pi skills              list bundled skills',
    '  /pi persona             print the effective working style',
    '  /pi keywords            list magic keywords and their tool gating',
    '  /pi doctor              diagnose the installed profile',
    '  /pi help                this text',
    '',
    `Rules are plain Markdown bullets; max ${String(MAX_RULE_LENGTH)} characters each.`,
    'Flags come before the text; use -- before text that starts with a dash.',
    'Magic keywords in a prompt: ultrathink, chillax (cancels ultrathink), orchestrate, workflowz.',
    'The model can manage the same rules with the pi_rule tool.',
  ].join('\n')
}

function statusText(options: PiCommandOptions, cwd: string): string {
  const rules = loadRules(options.config, cwd)
  const projectFile = ruleFilePath('project', options.config, cwd)
  const userFile = ruleFilePath('user', options.config, cwd)
  return [
    `dsh-pi ${pluginVersion()}`,
    `persona: ${onOff(options.config.persona)} · rules: ${String(rules.all.length)} (project ${String(rules.project.length)}, user ${String(rules.user.length)})`,
    `skills: ${onOff(options.config.skills)} (${String(BUNDLED_SKILLS.length)}) · tool: pi_rule`,
    `magic keywords: ${onOff(options.config.magicKeywords)} (ultrathink ${onOff(options.config.magicKeywordsUltrathink)}, chillax ${onOff(options.config.magicKeywordsChillax)}, orchestrate ${onOff(options.config.magicKeywordsOrchestrate)}, workflowz ${onOff(options.config.magicKeywordsWorkflowz)})`,
    `project rules: ${projectFile}`,
    `user rules:    ${userFile}`,
    '',
    'Add a durable rule with /pi rule <text> or /pi rule --user <text>.',
    'Run /pi doctor to check the installed profile.',
  ].join('\n')
}

function configText(options: PiCommandOptions): string {
  const config = options.config
  const tui = contributionState().config
  return [
    `dsh-pi ${pluginVersion()} config`,
    `host            persona ${onOff(config.persona)} · rules ${onOff(config.rules)} · skills ${onOff(config.skills)} · keywords ${onOff(config.magicKeywords)}`,
    `keyword toggles ultrathink ${onOff(config.magicKeywordsUltrathink)} · chillax ${onOff(config.magicKeywordsChillax)} · orchestrate ${onOff(config.magicKeywordsOrchestrate)} · workflowz ${onOff(config.magicKeywordsWorkflowz)}`,
    `paths           project ${config.projectRulesPath} · user ${config.userRulesPath}`,
    tui === undefined
      ? 'tui             not active in this process'
      : `tui             theme ${onOff(tui.theme)} · footer ${onOff(tui.statusField)} · hub ${onOff(tui.hubPanel)} · completion ${onOff(tui.commandTree)} · settings ${onOff(tui.settingsSection)} (activation snapshot)`,
    '',
    'Edit these in /settings → dsh-pi or the profile patch.',
  ].join('\n')
}

function rulesText(options: PiCommandOptions, cwd: string): string {
  const rules = loadRules(options.config, cwd)
  const projectFile = ruleFilePath('project', options.config, cwd)
  const userFile = ruleFilePath('user', options.config, cwd)
  const unreadable = [projectFile, userFile]
    .filter(file => ruleFileUnreadable(file))
    .map(file => `Note: ${file} exists but could not be read.`)
  if (rules.all.length === 0) {
    return [`No rules yet.`, `Project: ${projectFile}`, `User:    ${userFile}`, '', 'Add one with /pi rule <text>.', ...unreadable].join('\n')
  }
  const lines: string[] = []
  const budget = ruleBudget(rules)
  appendGroup(lines, 'Project', rules.project)
  appendGroup(lines, 'User', rules.user)
  lines.push('', 'Update one with /pi rule --edit <n> <text>; delete one with /pi rule --remove <n> [--user].')
  if (unreadable.length > 0) lines.push('', ...unreadable)
  if (budget.over) {
    lines.push('', `Note: ${String(budget.rules)} rules / ${String(budget.bytes)} B exceeds the prompt budget (${String(MAX_PROMPT_RULES)} rules / ${String(MAX_PROMPT_BYTES)} B); later rules are omitted from the prompt.`)
  }
  return lines.join('\n')
}

/** Rules shown per scope before the rest fold into a count. */
const MAX_RULE_DISPLAY = 50

function appendGroup(lines: string[], label: string, rules: readonly { readonly text: string; readonly file: string }[]): void {
  if (rules.length === 0) return
  if (lines.length > 0) lines.push('')
  lines.push(`${label} rules — ${rules[0]?.file ?? ''}`)
  rules.slice(0, MAX_RULE_DISPLAY).forEach((rule, index) => {
    lines.push(`  ${String(index + 1)}. ${rule.text}`)
  })
  if (rules.length > MAX_RULE_DISPLAY) {
    lines.push(`  … ${String(rules.length - MAX_RULE_DISPLAY)} more (edit the file, or use /pi rule --remove)`)
  }
}

function ruleCommand(rest: string, options: PiCommandOptions, cwd: string): CommandResultLike {
  const parsed = parseRuleArgs(rest)
  if ('error' in parsed) return { kind: 'error', text: parsed.error }
  if (parsed.remove !== undefined) {
    const result = removeRule(parsed.scope, parsed.remove, options.config, cwd)
    options.refreshStatus?.()
    return success(result.removed
      ? `Removed ${parsed.scope} rule #${String(result.index)}: ${result.rule?.text ?? ''}`
      : `No ${parsed.scope} rule #${String(parsed.remove)}.`)
  }
  if (parsed.edit !== undefined) {
    const result = editRule(parsed.scope, parsed.edit, parsed.text, options.config, cwd)
    options.refreshStatus?.()
    if (!result.updated) {
      return success(result.previous === undefined
        ? `No ${parsed.scope} rule #${String(parsed.edit)}.`
        : `${parsed.scope} rule #${String(result.index)} already says: ${result.previous.text}`)
    }
    return success(`Updated ${parsed.scope} rule #${String(result.index)}: ${result.previous?.text ?? ''} → ${result.rule?.text ?? ''}`)
  }
  const result = addRule(parsed.scope, parsed.text, options.config, cwd)
  options.refreshStatus?.()
  return success(result.added
    ? `Added ${parsed.scope} rule #${String(result.index)}: ${result.rule.text}`
    : `Already present as ${parsed.scope} rule #${String(result.index)}: ${result.rule.text}`)
}

interface ParsedRuleArgs {
  readonly scope: RuleScope
  readonly remove?: number
  readonly edit?: number
  readonly text: string
}

function parseRuleArgs(rest: string): ParsedRuleArgs | { readonly error: string } {
  const parts = rest.split(/\s+/u).filter(part => part !== '')
  let scope: RuleScope = 'project'
  let remove: number | undefined
  let edit: number | undefined
  let literal = false
  const words: string[] = []
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] ?? ''
    if (!literal && part === '--') {
      literal = true
      continue
    }
    if (!literal && (part === '--user' || part === '-u')) {
      scope = 'user'
      continue
    }
    if (!literal && (part === '--project' || part === '-p')) {
      scope = 'project'
      continue
    }
    if (!literal && (part === '--remove' || part === '-r')) {
      const next = parts[index + 1]
      if (next === undefined) return { error: 'Usage: /pi rule --remove <n>' }
      const parsed = Number(next)
      if (!Number.isInteger(parsed) || parsed < 1) return { error: 'Rule index must be a positive integer.' }
      remove = parsed
      index += 1
      continue
    }
    if (!literal && part.startsWith('--remove=')) {
      const parsed = Number(part.slice('--remove='.length))
      if (!Number.isInteger(parsed) || parsed < 1) return { error: 'Rule index must be a positive integer.' }
      remove = parsed
      continue
    }
    if (!literal && (part === '--edit' || part === '-e')) {
      const next = parts[index + 1]
      if (next === undefined) return { error: 'Usage: /pi rule --edit <n> <text>' }
      const parsed = Number(next)
      if (!Number.isInteger(parsed) || parsed < 1) return { error: 'Rule index must be a positive integer.' }
      edit = parsed
      index += 1
      continue
    }
    if (!literal && part.startsWith('--edit=')) {
      const parsed = Number(part.slice('--edit='.length))
      if (!Number.isInteger(parsed) || parsed < 1) return { error: 'Rule index must be a positive integer.' }
      edit = parsed
      continue
    }
    words.push(part)
    // Flags are read before the first word; from then on the line is rule text,
    // so a rule may contain `--remove` or `--edit` without escaping.
    literal = true
  }
  if (remove !== undefined && edit !== undefined) {
    return { error: 'Use either --remove or --edit, not both.' }
  }
  if (remove !== undefined) {
    if (words.length > 0) return { error: 'Usage: /pi rule --remove <n> [--user]' }
    return { scope, remove, text: '' }
  }
  const text = words.join(' ').trim()
  if (edit !== undefined) {
    if (text === '') return { error: 'Usage: /pi rule --edit <n> <text>' }
    return { scope, edit, text }
  }
  if (text === '') return { error: 'Usage: /pi rule [--user] <text>' }
  return { scope, text }
}

function clearCommand(rest: string, options: PiCommandOptions, cwd: string): CommandResultLike {
  const target = rest.trim().toLowerCase()
  if (target !== '' && target !== 'project' && target !== 'user' && target !== 'all') {
    return { kind: 'error', text: 'Usage: /pi clear [project|user|all]' }
  }
  const scopes: RuleScope[] = target === '' || target === 'all'
    ? ['project', 'user']
    : [target]
  const removed = scopes.reduce((total, scope) => total + clearRules(scope, options.config, cwd), 0)
  options.refreshStatus?.()
  return success(`Cleared ${String(removed)} rule${removed === 1 ? '' : 's'} (${scopes.join(', ')}).`)
}

function skillsText(options: PiCommandOptions): string {
  const registered = safeHostProbe(options.probeHost)?.skills
  const status = !options.config.skills
    ? 'registration disabled'
    : registered === undefined
      ? 'skills service not mounted'
      : `${String(registered)} registered`
  return [
    `Bundled skills (${String(BUNDLED_SKILLS.length)}, ${status}):`,
    ...BUNDLED_SKILLS.map(skill => `  ${skill.name} — ${skill.description}`),
  ].join('\n')
}

function keywordsText(options: PiCommandOptions, invocation: CommandInvocationLike): string {
  const config = options.config
  if (!config.magicKeywords) {
    return 'Magic keywords are off (config magicKeywords: false).\nEnable them in /settings → dsh-pi.'
  }
  let names: readonly string[] = []
  try {
    names = options.probeTools?.(invocation.agent) ?? []
  } catch {
    names = []
  }
  const availability = keywordAvailability(names)
  const rows: readonly [string, boolean, string][] = [
    ['ultrathink', config.magicKeywordsUltrathink, 'always available'],
    ['chillax', config.magicKeywordsChillax, 'always available'],
    ['orchestrate', config.magicKeywordsOrchestrate, availability.orchestrate === true ? 'available (subagent/workflow/task tool visible)' : 'needs a subagent/workflow/task tool'],
    ['workflowz', config.magicKeywordsWorkflowz, availability.workflowz === true ? 'available (workflow tool visible)' : 'needs the workflow tool'],
  ]
  return [
    `Magic keywords (${onOff(config.magicKeywords)}):`,
    ...rows.map(([keyword, enabled, note]) => `  ${keyword.padEnd(12)} ${onOff(enabled).padEnd(3)}  ${enabled ? note : 'disabled'}`),
    '',
    'Use them as standalone lowercase words in a prompt.',
  ].join('\n')
}

function personaText(options: PiCommandOptions): string {
  if (!options.config.persona) {
    return 'The dsh-pi working style is off (config persona: false).\nEnable it in /settings → dsh-pi.'
  }
  const source = options.config.personaText !== '' ? 'config personaText' : 'packaged prompts/persona.md'
  return [`Working style — ${source}`, '', resolvePersona(options.config)].join('\n')
}

function doctorText(options: PiCommandOptions, cwd: string): string {
  const config = options.config
  const rules = loadRules(config, cwd)
  const projectFile = ruleFilePath('project', config, cwd)
  const userFile = ruleFilePath('user', config, cwd)
  const probe = safeProbe(options.probeTui)
  const profile = safeProfile(options.probeProfile)
  const node = process.versions.node
  const missingSkills = BUNDLED_SKILLS.filter(skill => findPackageFile(`skills/${skill.file}`) === undefined)
  const skillNote = missingSkills.length === 0
    ? `${String(BUNDLED_SKILLS.length)} bundled`
    : `${String(BUNDLED_SKILLS.length)} bundled (missing: ${missingSkills.map(skill => skill.name).join(', ')})`
  const host = safeHostProbe(options.probeHost)
  const registeredSkills = host?.skills
  const skillStatus = !config.skills
    ? 'registration disabled'
    : registeredSkills === undefined
      ? 'not mounted'
      : `${String(registeredSkills)} registered`
  const sectionStatus = host?.promptSections === undefined
    ? 'not mounted'
    : `${String(host.promptSections)} registered (persona + rules)`
  return [
    `dsh-pi ${pluginVersion()} doctor`,
    `node            v${node}${nodeSupported(node) ? '' : ' (UNSUPPORTED: need ^22.19 or >=24)'}`,
    ...profile,
    `persona         ${onOff(config.persona)}${config.personaText === '' ? ' (packaged)' : ' (override)'}`,
    `rules           ${onOff(config.rules)} — ${String(rules.all.length)} (project ${String(rules.project.length)}, user ${String(rules.user.length)})${ruleBudget(rules).over ? ' · over prompt budget' : ''}`,
    `magic keywords  ${onOff(config.magicKeywords)} — ultrathink ${onOff(config.magicKeywordsUltrathink)}, chillax ${onOff(config.magicKeywordsChillax)}, orchestrate ${onOff(config.magicKeywordsOrchestrate)}, workflowz ${onOff(config.magicKeywordsWorkflowz)}`,
    `prompt sections ${sectionStatus}`,
    `skills          ${onOff(config.skills)} — ${skillNote} · ${skillStatus}`,
    `tool            ${host?.tool === true ? 'pi_rule registered' : 'pi_rule not registered'}`,
    `TUI services    ${probe}`,
    `contributions   ${contributionsText()}`,
    `project rules   ${projectFile} (${fileState(projectFile, rules.project.length)})`,
    `user rules      ${userFile} (${fileState(userFile, rules.user.length)})`,
  ].join('\n')
}

function safeProfile(probe: (() => ProfileProbe | undefined) | undefined): string[] {
  if (probe === undefined) return ['profile         not running from a dsh profile']
  let value: ProfileProbe | undefined
  try {
    value = probe()
  } catch {
    return ['profile         probe failed']
  }
  if (value === undefined) return ['profile         not running from a dsh profile']
  const bundles = value.bundles.length === 0 ? 'none' : value.bundles.join(', ')
  const tui = value.tuiVersion === undefined
    ? 'dsh-tui         not installed'
    : `dsh-tui         ${value.tuiVersion} · ${value.patchApplied === true ? 'Pi patch applied' : value.patchApplied === false ? 'Pi patch missing (run scripts/patch-dsh-tui.mjs)' : 'patch not checked'}`
  return [`profile         ${value.dir}`, `profile bundles ${bundles}`, tui]
}

function contributionsText(): string {
  const state = contributionState()
  return [
    `themes ${String(state.themes)}`,
    `hub ${onOff(state.hub)}`,
    `footer ${onOff(state.footer)}`,
    `settings ${String(state.settings)}`,
    `completions ${onOff(state.completion)}`,
  ].join(' · ')
}

function safeProbe(probe: (() => TuiProbe) | undefined): string {
  if (probe === undefined) return 'not probed'
  try {
    const value = probe()
    return [
      `themes ${onOff(value.themes)}`,
      `hub ${onOff(value.hub)}`,
      `footer ${onOff(value.footer)}`,
      `settings ${onOff(value.settings)}`,
      `completions ${onOff(value.completions)}`,
    ].join(' · ')
  } catch {
    return 'probe failed'
  }
}

function safeHostProbe(probe: (() => HostProbe) | undefined): HostProbe | undefined {
  if (probe === undefined) return undefined
  try {
    return probe()
  } catch {
    return undefined
  }
}

function fileState(file: string, count: number): string {
  try {
    const size = statSync(file).size
    try {
      readFileSync(file, 'utf8')
    } catch {
      return 'exists but unreadable'
    }
    return `${String(count)} rule${count === 1 ? '' : 's'}, ${String(size)} B`
  } catch {
    return 'missing'
  }
}

function nodeSupported(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map(part => Number.parseInt(part, 10))
  if (major === 22) return minor >= 19
  return major >= 24
}

function invocationCwd(invocation: CommandInvocationLike): string {
  try {
    const cwd = invocation.agent?.session?.header?.cwd
    if (typeof cwd === 'string' && cwd.trim() !== '') return cwd
  } catch {
    // Fall through to the process directory.
  }
  return process.cwd()
}

function onOff(value: boolean): string {
  return value ? 'on' : 'off'
}

function success(text: string): CommandResultLike {
  return { kind: 'success', text }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
