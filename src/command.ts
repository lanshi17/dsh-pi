/**
 * `/pi` — the dsh-pi control surface.
 *
 * Subcommands:
 *   /pi                     status
 *   /pi rules               list project and user rules
 *   /pi rule <text>         append a project rule
 *   /pi rule --user <text>  append a user rule
 *   /pi clear [project|user|all]
 *   /pi skills              list bundled skills
 *   /pi help                usage
 *
 * @module dsh-pi/command
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from './config.js'
import type {
  CommandDefinitionLike,
  CommandInvocationLike,
  CommandResultLike,
  CommandsLike,
  LoggerLike,
} from './contracts.js'
import { addRule, clearRules, loadRules, MAX_RULE_LENGTH, ruleFilePath, type RuleScope } from './rules.js'
import { getService } from './services.js'
import { BUNDLED_SKILLS } from './skills.js'
import { pluginVersion } from './version.js'

/** Slash-command name. */
export const COMMAND_NAME = 'pi'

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
}

/**
 * Build the `/pi` definition without registering it.
 * @param options - config and logger.
 * @returns a canonical command definition.
 */
export function createPiCommand(options: PiCommandOptions): CommandDefinitionLike {
  return {
    name: COMMAND_NAME,
    description: 'dsh-pi status; manage project and user rules; list bundled skills.',
    input: { hint: '[status|rules|rule <text>|clear|skills|help]' },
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
      case 'rules':
        return success(rulesText(options, cwd))
      case 'rule':
        return addRuleCommand(rest, options, cwd)
      case 'clear':
        return clearCommand(rest, options, cwd)
      case 'hub':
        return options.openHub?.() === true
          ? success('Opening Pi Hub.')
          : { kind: 'error', text: 'Pi Hub is unavailable: the dsh-TUI panels service or the Pi Hub contribution is missing.' }
      case 'skills':
        return success(skillsText())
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
    '  /pi rules               list project and user rules',
    '  /pi rule <text>         append a project rule',
    '  /pi rule --user <text>  append a user rule',
    '  /pi clear [project|user|all]',
    '  /pi hub                 open the Pi Hub panel',
    '  /pi skills              list bundled skills',
    '  /pi help                this text',
    '',
    `Rules are plain Markdown bullets; max ${String(MAX_RULE_LENGTH)} characters each.`,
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
    `project rules: ${projectFile}`,
    `user rules:    ${userFile}`,
    '',
    'Add a durable rule with /pi rule <text> or /pi rule --user <text>.',
  ].join('\n')
}

function rulesText(options: PiCommandOptions, cwd: string): string {
  const rules = loadRules(options.config, cwd)
  if (rules.all.length === 0) {
    return `No rules yet.\nProject: ${ruleFilePath('project', options.config, cwd)}\nUser:    ${ruleFilePath('user', options.config, cwd)}\n\nAdd one with /pi rule <text>.`
  }
  const lines: string[] = []
  appendGroup(lines, 'Project', rules.project)
  appendGroup(lines, 'User', rules.user)
  return lines.join('\n')
}

function appendGroup(lines: string[], label: string, rules: readonly { readonly text: string; readonly file: string }[]): void {
  if (rules.length === 0) return
  if (lines.length > 0) lines.push('')
  lines.push(`${label} rules — ${rules[0]?.file ?? ''}`)
  rules.forEach((rule, index) => {
    lines.push(`  ${String(index + 1)}. ${rule.text}`)
  })
}

function addRuleCommand(rest: string, options: PiCommandOptions, cwd: string): CommandResultLike {
  let scope: RuleScope = 'project'
  let text = rest
  if (text === '' || text === '--user' || text === '--project') {
    return { kind: 'error', text: 'Usage: /pi rule [--user] <text>' }
  }
  if (text.startsWith('--user ')) {
    scope = 'user'
    text = text.slice('--user '.length).trim()
  } else if (text.startsWith('--project ')) {
    scope = 'project'
    text = text.slice('--project '.length).trim()
  }
  const result = addRule(scope, text, options.config, cwd)
  options.refreshStatus?.()
  return success(result.added
    ? `Added ${scope} rule #${String(result.index)}: ${result.rule.text}`
    : `Already present as ${scope} rule #${String(result.index)}: ${result.rule.text}`)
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

function skillsText(): string {
  return [
    `Bundled skills (${String(BUNDLED_SKILLS.length)}):`,
    ...BUNDLED_SKILLS.map(skill => `  ${skill.name} — ${skill.description}`),
  ].join('\n')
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
