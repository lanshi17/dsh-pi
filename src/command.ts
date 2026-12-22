/**
 * `/dsh` — the dsh-pi control surface.
 *
 * Subcommands:
 *   /dsh                     status
 *   /dsh config              effective host and TUI config
 *   /dsh rules               list project and user rules
 *   /dsh rule <text>         append a project rule
 *   /dsh rule --user <text>  append a user rule
 *   /dsh rule --remove <n>   delete rule n (add --user for the user file)
 *   /dsh rule --edit <n> <text>  replace rule n
 *   /dsh clear [project|user|all]
 *   /dsh skills              list bundled skills
 *   /dsh persona             print the effective working style
 *   /dsh keywords            list magic keywords and their tool gating
 *   /dsh doctor              diagnose the installed profile
 *   /dsh hub                 open the DSH Hub panel
 *   /dsh help                usage
 *
 * @module dsh-pi/command
 */

import { readFileSync, statSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { DEFAULT_PROMPT_COMMAND_PREFIX, type ResolvedConfig } from './config.js'
import type {
  AdvisorControlLike,
  JudgeControlLike,
  CommandDefinitionLike,
  SkillSummaryLike,
  CommandInvocationLike,
  CommandResultLike,
  CommandsLike,
  LoggerLike,
} from './contracts.js'
import { keywordAvailability } from './magic-keywords.js'
import {
  addMemory,
  clearMemory,
  editMemory,
  formatMemoryList,
  loadMemory,
  MAX_MEMORY_LENGTH,
  MAX_PROMPT_ENTRIES as MEMORY_PROMPT_ENTRIES,
  MAX_PROMPT_BYTES as MEMORY_PROMPT_BYTES,
  exportMemoryToFile,
  importMemoryFromFile,
  memoryBudget,
  memoryFileUnreadable,
  memoryFilePath,
  removeMemory,
  searchMemory,
  type MemoryScope,
} from './memory.js'
import type { EvolutionControl } from './evolution/command.js'
import type { MemoryVectorRuntime } from './memory-vectors.js'
import type { ProfileProbe } from './profile.js'
import { contributionState } from './registry-state.js'
import { closestMatches, joinChoices } from './suggest.js'
import { PI_MEMORY_SUBCOMMANDS, PI_SUBCOMMANDS, PI_SUBCOMMAND_HINT } from './pi-grammar.js'
export { PI_MEMORY_SUBCOMMANDS, PI_SUBCOMMANDS } from './pi-grammar.js'
import { findPackageFile } from './package-files.js'
import { describePersonaSource, resolvePersona } from './persona.js'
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
import {
  runOcrCommand,
  runSearchCommand,
  type CredentialStatus,
} from './provider-commands.js'
import type { OcrSettingsBridge } from './ocr.js'
import type { WebSearchSettingsBridge } from './web-search.js'
import { BUNDLED_SKILLS } from './skills.js'
import { pluginVersion } from './version.js'
import { queueWorkflow, readWorkingTree, workflowPreflight } from './workflow-commands.js'
import { messageOf } from './utils.js'

/** Slash-command name. */
export const COMMAND_NAME = 'dsh'

/** Which built-in terminal surfaces are live at call time. */
export interface TuiProbe {
  readonly themes: boolean
  readonly hub: boolean
  readonly footer: boolean
  readonly settings: boolean
  readonly completions: boolean
  readonly scenes: boolean
}

/** Dependencies the command closes over. */
export interface PiCommandOptions {
  readonly config: ResolvedConfig
  readonly logger: LoggerLike
  /** Re-read the footer rule counter after a mutation. */
  readonly refreshStatus?: () => void
  /** Open the DSH Hub panel when the host provides one. */
  readonly openHub?: () => boolean
  /** Open the DSH Stats scene when the host provides one. */
  readonly openStats?: () => boolean
  /** Track the session directory for the footer counter. */
  readonly setCwd?: (cwd: string) => void
  /** Read the live TUI services for `/dsh doctor`. */
  readonly probeTui?: () => TuiProbe
  /** Read the tools one agent can call, for `/dsh keywords`. */
  readonly probeTools?: (agent: unknown) => readonly string[]
  /** Read the running profile for `/dsh doctor`. */
  readonly probeProfile?: () => ProfileProbe | undefined
  /** Read the host-row contributions for `/dsh doctor` and `/dsh skills`. */
  readonly probeHost?: () => HostProbe
  /** Read the cached host skill catalog for `/dsh skills`. */
  readonly probeSkillsCatalog?: () => readonly SkillSummaryLike[] | undefined
  /** Re-read Markdown prompt commands for one directory; returns the count. */
  readonly reloadPromptCommands?: (cwd: string) => number
  /** Runtime advisor control, when the host row installed the reviewer. */
  readonly advisor?: AdvisorControlLike
  /** Runtime TypeSafe judge control, when the host row installed the judge. */
  readonly judge?: JudgeControlLike
  /** Live OCR settings bridge for `/dsh ocr`. */
  readonly ocrSettings?: () => OcrSettingsBridge | undefined
  /** Live Web Search settings bridge for `/dsh search`. */
  readonly webSearchSettings?: () => WebSearchSettingsBridge | undefined
  /** Credential resolver and transport for memory vector search. */
  readonly memoryVectors?: MemoryVectorRuntime
  /** Inspect credential availability without revealing secrets. */
  readonly describeCredential?: (ref: string) => Promise<CredentialStatus>
  /** Self-evolution service control when enabled by config. */
  readonly evolve?: EvolutionControl
}

/** Host-row contributions actually registered in this activation. */
export interface HostProbe {
  /** Registered system-prompt sections (0–4), or undefined when the service is absent. */
  readonly promptSections?: number
  /** Registered bundled skills, or undefined when the skills service is absent. */
  readonly skills?: number
  /** Whether `dsh_rule` is registered. */
  readonly tool: boolean
  /** Whether `dsh_memory` is registered. */
  readonly memoryTool?: boolean
  /** Whether `dsh_ocr` is registered. */
  readonly ocrTool?: boolean
  /** Registered Markdown prompt commands, or undefined when the commands service is absent. */
  readonly commands?: number
  /** Discovered host skill rows, or undefined while the catalog is unread. */
  readonly skillsCatalog?: number
}

/**
 * Build the `/dsh` definition without registering it.
 * @param options - config and logger.
 * @returns a canonical command definition.
 */
export function createPiCommand(options: PiCommandOptions): CommandDefinitionLike {
  return {
    name: COMMAND_NAME,
    description: 'dsh-pi status and diagnostics; manage project and user rules; list skills.',
    input: { hint: `[${PI_SUBCOMMAND_HINT}]` },
    recordInput: true,
    handler: invocation => {
      const input = invocation.rawInput.trim()
      const verb = (/^\S+/u.exec(input)?.[0] ?? '').toLowerCase()
      const rest = input.slice(verb.length).trim()
      if (verb === 'ocr') {
        return runOcrCommand(rest, {
          ocrSettings: options.ocrSettings,
          describeCredential: options.describeCredential,
          ocrToolRegistered: () => safeHostProbe(options.probeHost)?.ocrTool ?? options.config.ocrProvider !== 'off',
        })
      }
      if (verb === 'search') {
        return runSearchCommand(rest, {
          webSearchSettings: options.webSearchSettings,
          describeCredential: options.describeCredential,
        })
      }
      if (options.judge?.refreshCredential && verb === 'judge') {
        return options.judge.refreshCredential().then(() => runPiCommand(invocation, options))
      }
      return runPiCommand(invocation, options)
    },
  }
}

/**
 * Register `/dsh` with the host command registry.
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
    options.logger.warn?.(`dsh-pi: /dsh command could not be registered: ${messageOf(error)}`)
    return undefined
  }
}

/**
 * Execute one `/dsh` invocation.
 * @param invocation - command invocation from DSH.
 * @param options - config and logger.
 * @returns a command result with transcript-visible text.
 */
export function runPiCommand(invocation: CommandInvocationLike, options: PiCommandOptions & { readonly evolve?: undefined }): CommandResultLike
export function runPiCommand(invocation: CommandInvocationLike, options: PiCommandOptions): CommandResultLike | Promise<CommandResultLike>
export function runPiCommand(invocation: CommandInvocationLike, options: PiCommandOptions): CommandResultLike | Promise<CommandResultLike> {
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
        return success(configText(options, cwd))
      case 'context':
        return success(contextText(options, invocation, cwd))
      case 'reload': {
        if (options.reloadPromptCommands === undefined) {
          return { kind: 'error', text: 'Prompt-command reload is unavailable: the command service is not mounted.' }
        }
        const count = options.reloadPromptCommands(cwd)
        options.refreshStatus?.()
        return success(`Reloaded prompt commands from ${cwd}: ${String(count)} registered. The skill catalog was refreshed too.`)
      }
      case 'rules':
        return success(rulesText(options, cwd))
      case 'rule':
        return ruleCommand(rest, options, cwd)
      case 'memory':
        return memoryCommand(rest, options, cwd)
      case 'advisor':
        return advisorCommand(rest, options, invocation)
      case 'judge':
        return judgeCommand(rest, options)
      case 'review': {
        const refused = workflowPreflight('review', rest, readWorkingTree(cwd))
        return refused === undefined ? queueWorkflow('review', rest, invocation.agent) : { kind: 'error', text: refused }
      }
      case 'commit': {
        const refused = workflowPreflight('commit', rest, readWorkingTree(cwd))
        return refused === undefined ? queueWorkflow('commit', rest, invocation.agent) : { kind: 'error', text: refused }
      }
      case 'handoff':
        return queueWorkflow('handoff', rest, invocation.agent, cwd)
      case 'clear':
        return clearCommand(rest, options, cwd)
      case 'hub':
        return options.openHub?.() === true
          ? success('Opening DSH Hub.')
          : { kind: 'error', text: 'DSH Hub is unavailable: this terminal build does not mount the DSH Hub surface.' }
      case 'stats':
        return options.openStats?.() === true
          ? success('Opening DSH Stats.')
          : { kind: 'error', text: 'DSH Stats is unavailable: this terminal build does not mount the stats scene.' }
      case 'skills':
        return skillsCommand(rest, options)
      case 'evolve':
        if (options.evolve === undefined) {
          return {
            kind: 'error',
            text: 'The self-evolution service is not enabled. Set evolution: true and evolutionServicePath in the profile patch (cordis.patch.yml).',
          }
        }
        return options.evolve.runCommand(rest, invocation)
      case 'persona':
        return success(personaText(options, cwd))
      case 'keywords':
        return success(keywordsText(options, invocation))
      case 'doctor':
        return success(doctorText(options, cwd))
      case 'help':
        return success(helpText())
      default: {
        const suggestions = closestMatches(verb, PI_SUBCOMMANDS)
        const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
        return { kind: 'error', text: `Unknown /dsh subcommand "${verb}".${hint}\n\n${helpText(options.config.promptCommandPrefix)}` }
      }
    }
  } catch (error) {
    options.logger.warn?.(`dsh-pi: /dsh failed: ${messageOf(error)}`)
    return { kind: 'error', text: `dsh-pi: ${messageOf(error)}` }
  }
}

/**
 * `/dsh advisor`: the second-model reviewer's runtime control.
 * @param rest - text after `advisor`.
 * @param options - command options carrying the controller.
 * @param invocation - the calling agent, for per-session status.
 * @returns a status line, or a usage error.
 */
function advisorCommand(rest: string, options: PiCommandOptions, invocation: CommandInvocationLike): CommandResultLike {
  const advisor = options.advisor
  if (advisor === undefined) {
    return { kind: 'error', text: 'The advisor is not mounted in this host row.' }
  }
  const verb = rest.trim().toLowerCase()
  if (verb === '' || verb === 'status') {
    return { kind: 'success', text: advisor.statusText(invocation.agent) }
  }
  if (verb === 'on' || verb === 'off') {
    advisor.setEnabled(verb === 'on')
    return {
      kind: 'success',
      text: verb === 'on'
        ? 'Advisor: on. The next finished turn is reviewed and the review is injected at the following step.'
        : 'Advisor: off. Pending reviews are dropped; nothing else changes.',
    }
  }
  const suggestions = closestMatches(verb, ['on', 'off', 'status'])
  const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
  return { kind: 'error', text: `Unknown /dsh advisor subcommand "${rest.trim()}".${hint} Usage: /dsh advisor [on|off|status]` }
}

/**
 * `/dsh judge`: the TypeSafe approval gate and question answerer.
 * @param rest - text after `judge`.
 * @param options - command options carrying the controller.
 * @returns a status block, or a usage error.
 */
function judgeCommand(rest: string, options: PiCommandOptions): CommandResultLike {
  const judge = options.judge
  if (judge === undefined) {
    return { kind: 'error', text: 'The TypeSafe judge is not mounted in this host row.' }
  }
  const verb = rest.trim().toLowerCase()
  if (verb === '' || verb === 'status') return success(judge.statusText())
  if (verb === 'on' || verb === 'off') {
    judge.setEnabled(verb === 'on')
    return success(judge.statusText())
  }
  const suggestions = closestMatches(verb, ['on', 'off', 'status'])
  const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
  return { kind: 'error', text: `Unknown /dsh judge subcommand "${rest.trim()}".${hint} Usage: /dsh judge [on|off|status]` }
}

/**
 * Usage text.
 * @param promptCommandPrefix - configured prefix for Markdown commands.
 * @returns the help block.
 */
export function helpText(promptCommandPrefix = DEFAULT_PROMPT_COMMAND_PREFIX): string {
  return [
    'dsh-pi commands:',
    '',
    'Status and diagnostics',
    '  /dsh                     status (files, counts, enabled surfaces)',
    '  /dsh config              effective host and TUI config',
    '  /dsh context             injected prompt budget and gated keywords',
    '  /dsh advisor [on|off|status]  second-model reviewer for finished turns',
    '  /dsh judge [on|off|status]  TypeSafe answerer for approvals and choice questions',
    '  /dsh ocr [status|auto|native|mineru|paddle|off]  configure OCR providers and media modes',
    '  /dsh search [status|on|off|provider|engines|mode]  configure web search providers and engines',
    `  /dsh reload              re-read /${promptCommandPrefix}<name> commands and the skill catalog`,
    '  /dsh doctor              diagnose the installed profile',
    '  /dsh hub                 open the DSH Hub panel',
    '  /dsh stats               open the DSH Stats scene',
    '  /dsh help                this text',
    '',
    'Rules',
    '  /dsh rules               list project and user rules',
    '  /dsh rule <text>         append a project rule',
    '  /dsh rule --user <text>  append a user rule',
    '  /dsh rule --remove <n>   delete rule n (add --user for the user file)',
    '  /dsh rule --edit <n> <text>  replace rule n (add --user for the user file)',
    '  /dsh clear [project|user|all]',
    '',
    'Memory',
    '  /dsh memory              status, counts, paths and prompt budget',
    '  /dsh memory list [project|user]',
    '  /dsh memory add [--user] <text>',
    '  /dsh memory search <query>   all whitespace-separated terms must match',
    '  /dsh memory remove <n> [--user]',
    '  /dsh memory edit <n> [--user] <text>',
    '  /dsh memory clear [project|user|all]',
    '  /dsh memory export [project|user|all] [path]',
    '  /dsh memory import <path> [--user]',
    '',
    'Workflows',
    '  /dsh review [target]     prioritized code review of the working tree or target',
    '  /dsh commit [--execute]  draft atomic commits; --execute applies the plan',
    '  /dsh handoff [note]      write handoff.md in workspace data for the next agent',
    '',
    'Skills and persona',
    '  /dsh skills [name]       list bundled/discovered skills; name for detail',
    '  /dsh persona             print the effective working style',
    '  /dsh keywords            list magic keywords and their tool gating',
    '',
    'Self-evolution',
    '  /dsh evolve status       service probe, targets, candidates and auto loop',
    '  /dsh evolve propose <target> [feedback]   stage a pending candidate',
    '  /dsh evolve approve <id> / reject <id>    independent approval gate',
    '  /dsh evolve apply <id> / rollback <id>    write or restore approved candidates',
    '  /dsh evolve help         full subcommand reference',
    '',
    'Subagents',
    '  /dsh-agents list|show|send|interrupt   human controls for the subagent tree',
    '',
    'In the terminal, Tab completes these subcommands and their arguments; /help <command> describes one command.',
    '',
    `Rules are plain Markdown bullets; max ${String(MAX_RULE_LENGTH)} characters each.`,
    `Memory entries are one-line facts; max ${String(MAX_MEMORY_LENGTH)} characters each, all search terms required.`,
    'Flags come before the text; use -- before text that starts with a dash.',
    'Magic keywords in a prompt: ultrathink, chillax (cancels ultrathink), orchestrate, workflowz, jevify.',
    'Conditional rule: - [when: deploy|release] <text> (injected only when the prompt contains a term).',
    'The model can manage the same rules and memory with the dsh_rule and dsh_memory tools.',
    'Ask the model to use dsh_ocr to upload a workspace document for text recognition. See /dsh config for OCR settings.',
  ].join('\n')
}

function statusText(options: PiCommandOptions, cwd: string): string {
  const rules = loadRules(options.config, cwd)
  const memory = loadMemory(options.config, cwd)
  const projectFile = ruleFilePath('project', options.config, cwd)
  const userFile = ruleFilePath('user', options.config, cwd)
  return [
    `dsh-pi ${pluginVersion()}`,
    `persona: ${onOff(options.config.persona)} · rules: ${String(rules.all.length)} (project ${String(rules.project.length)}, user ${String(rules.user.length)})`,
    `memory: ${onOff(options.config.memory)} · ${String(memory.all.length)} (project ${String(memory.project.length)}, user ${String(memory.user.length)}) · tools: dsh_rule, dsh_memory`,
    `OCR: ${options.config.ocrProvider} · /dsh ocr`,
    `web search: ${onOff(options.config.webSearch)} · engines ${String(options.config.webSearchEngines.length)} · /dsh search`,
    `commands: ${onOff(options.config.commands)} · ${String(safeHostProbe(options.probeHost)?.commands ?? 0)} registered · /${options.config.promptCommandPrefix}<name> prompt files`,
    `skills: ${onOff(options.config.skills)} (${String(BUNDLED_SKILLS.length)})`,
    `advisor: ${onOff(options.advisor?.enabled ?? options.config.advisor)} (reviews the finished turn at the next step)`,
    `judge: ${onOff(options.judge?.enabled ?? (options.config.typesafe === true))} · TypeSafe · /dsh judge for provider, model and counters`,
    `magic keywords: ${onOff(options.config.magicKeywords)} (ultrathink ${onOff(options.config.magicKeywordsUltrathink)}, chillax ${onOff(options.config.magicKeywordsChillax)}, orchestrate ${onOff(options.config.magicKeywordsOrchestrate)}, workflowz ${onOff(options.config.magicKeywordsWorkflowz)}, jevify ${onOff(options.config.magicKeywordsJevify)})`,
    `project rules: ${projectFile}`,
    `user rules:    ${userFile}`,
    '',
    'Workflows: /dsh review (prioritized review), /dsh commit (atomic commit plan), /dsh handoff (next-agent notes).',
    'Add a durable rule with /dsh rule <text> or /dsh rule --user <text>.',
    'Run /dsh doctor to check the installed profile.',
  ].join('\n')
}

function contextText(options: PiCommandOptions, invocation: CommandInvocationLike, cwd: string): string {
  const config = options.config
  const host = safeHostProbe(options.probeHost)
  const persona = config.persona ? resolvePersona(config, cwd) : ''
  const rules = loadRules(config, cwd)
  const memory = loadMemory(config, cwd)
  const ruleB = ruleBudget(rules)
  const memoryB = memoryBudget(memory)
  const catalog = safeSkillCatalog(options)
  const availability = keywordAvailability(safeToolNames(options, invocation))
  const keywordRows: [string, boolean][] = [
    ['ultrathink', config.magicKeywordsUltrathink],
    ['chillax', config.magicKeywordsChillax],
    ['orchestrate', config.magicKeywordsOrchestrate && availability.orchestrate === true],
    ['workflowz', config.magicKeywordsWorkflowz && availability.workflowz === true],
    ['jevify', config.magicKeywordsJevify && availability.jevify === true],
  ]
  const enabled = config.magicKeywords ? keywordRows.filter(([, on]) => on).length : 0
  const gated = config.magicKeywords
    ? keywordRows
      .filter(([name]) => name === 'orchestrate' || name === 'workflowz' || name === 'jevify')
      .map(([name, on]) => `${name} ${on ? 'ready' : 'gated'}`)
      .join(' · ')
    : 'disabled'
  return [
    'dsh-pi context injection',
    `persona   ${onOff(config.persona)} · ${formatBytes(Buffer.byteLength(persona, 'utf8'))} (${config.personaText !== '' ? 'override' : describePersonaSource(config, cwd) === 'packaged prompts/persona.md' ? 'packaged' : describePersonaSource(config, cwd)})`,
    `rules     ${onOff(config.rules)} · ${String(rules.all.length)} entries · ${formatBytes(ruleB.bytes)} / ${formatBytes(MAX_PROMPT_BYTES)} · project ${String(rules.project.length)}, user ${String(rules.user.length)} · conditional ${String(rules.all.filter(rule => rule.when !== undefined).length)}${ruleB.over ? ` · over budget (${String(MAX_PROMPT_RULES)} entries / ${formatBytes(MAX_PROMPT_BYTES)})` : ''}`,
    `memory    ${onOff(config.memory)} · ${String(memory.all.length)} entries · ${formatBytes(memoryB.bytes)} / ${formatBytes(MEMORY_PROMPT_BYTES)} · project ${String(memory.project.length)}, user ${String(memory.user.length)}${memoryB.over ? ` · over budget (${String(MEMORY_PROMPT_ENTRIES)} entries / ${formatBytes(MEMORY_PROMPT_BYTES)})` : ''}`,
    `skills    ${onOff(config.skills)} · ${String(BUNDLED_SKILLS.length)} bundled · ${host?.skills === undefined ? 'not registered' : `${String(host.skills)} registered`} · ${catalog === undefined ? 'catalog not read' : `${String(catalog.length)} discovered`}`,
    `keywords  ${onOff(config.magicKeywords)} · ${String(enabled)}/${String(keywordRows.length)} enabled · ${gated}`,
    `prompt    ${host?.promptSections === undefined ? 'sections not mounted' : `${String(host.promptSections)} sections registered`} · ${String(host?.commands ?? 0)} /${config.promptCommandPrefix}<name> commands`,
    '',
    `Limits: persona full text; rules ${String(MAX_PROMPT_RULES)} / ${formatBytes(MAX_PROMPT_BYTES)}; memory ${String(MEMORY_PROMPT_ENTRIES)} / ${formatBytes(MEMORY_PROMPT_BYTES)}; skills all registered bodies.`,
  ].join('\n')
}

function safeToolNames(options: PiCommandOptions, invocation: CommandInvocationLike): readonly string[] {
  try {
    return options.probeTools?.(invocation.agent) ?? []
  } catch {
    return []
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1_000) return `${String(Math.round(bytes))} B`
  return `${(bytes / 1_000).toFixed(1)} KB`
}

function configText(options: PiCommandOptions, cwd: string): string {
  const config = options.config
  const judgeEnabled = options.judge?.enabled ?? (config.typesafe === true)
  const terminal = contributionState()
  return [
    `dsh-pi ${pluginVersion()} config`,
    `host            persona ${onOff(config.persona)} · rules ${onOff(config.rules)} · memory ${onOff(config.memory)} · commands ${onOff(config.commands)} · skills ${onOff(config.skills)} · keywords ${onOff(config.magicKeywords)}`,
    `OCR             ${config.ocrProvider} · MinerU ${onOff(config.ocrMineruPreset !== 'custom' || !!config.ocrMineruEndpoint)}${config.ocrMineruPreset === 'custom' ? '' : ` (${config.ocrMineruPreset}${config.ocrMineruEndpoint ? ' · custom endpoint' : ''})`} · PaddleOCR ${onOff(config.ocrPaddlePreset !== 'custom' || !!config.ocrPaddleEndpoint)}${config.ocrPaddlePreset === 'custom' ? '' : ` (${config.ocrPaddlePreset}${config.ocrPaddleEndpoint ? ' · custom endpoint' : ''})`}`,
    `web search      dsh-pi-public ${onOff(config.webSearch)} · guidance ${onOff(config.webSearchGuidance)} · responses ${config.responsesWebSearch} · anthropic ${config.anthropicWebSearch} · engines ${String(config.webSearchEngines.length)} · /dsh search`,
    `advisor         ${onOff(options.advisor?.enabled ?? config.advisor)} · runtime toggle: /dsh advisor on|off`,
    `judge           ${onOff(judgeEnabled)} · TypeSafe · approvals ${onOff(judgeEnabled && config.typesafeApprovals)} @ ${config.typesafeApprovalThreshold.toFixed(2)} · questions ${onOff(judgeEnabled && config.typesafeQuestions)} @ ${config.typesafeQuestionThreshold.toFixed(2)} · model ${config.typesafeModel === '' ? 'TYPESAFE_DEFAULT_MODEL or jev-latest' : config.typesafeModel} · key ${config.typesafeApiKeyEnv} · toggle: /dsh judge on|off`,
    `swarm           ${onOff(config.swarm.enabled)} · concurrency ${String(config.swarm.initialConcurrency)}–${String(config.swarm.maxActiveAgents)} · queue ${String(config.swarm.readyQueueSize)} · memory ${String(config.swarm.memoryBudgetMiB)} MiB (headroom ${String(config.swarm.headroomMiB)} MiB) · model ${String(config.swarm.pools.modelRequests)} · delegated budget ${String(config.delegationBudget)}`,
    `webhook         ${onOff(config.webhook)} · http://127.0.0.1:${String(config.webhookPort)}${config.webhookPath} · secret ${config.webhookSecret !== '' || (process.env['DSH_PI_WEBHOOK_SECRET'] ?? '').trim() !== '' ? 'configured' : 'missing'} · token ${config.webhookToken !== '' || (process.env['DSH_PI_WEBHOOK_TOKEN'] ?? '').trim() !== '' ? 'configured' : 'missing'} · host ${config.webhookRequireLoopbackHost ? 'loopback' : 'any'}`,
    `notify webhook  ${config.notifyWebhookUrl === '' ? 'not configured' : `${config.notifyWebhookUrl} · token ref ${config.notifyWebhookTokenEnv} · timeout ${String(config.notifyWebhookTimeoutMs)}ms`} · /settings webhook`,
    `notify ws       ${onOff(config.notifyWebsocket)} · ${config.notifyWebsocketUrl} · channel ${config.notifyWebsocketChannel === '' ? 'all' : config.notifyWebsocketChannel} · token ref ${config.notifyWebhookTokenEnv}`,
    `feishu events   ${onOff(config.feishuEvents)} · ${config.feishuEventsTransport}${config.feishuEventsTransport === 'webhook' ? ` http://127.0.0.1:${String(config.feishuEventsPort)}${config.feishuEventsPath} · encrypt key ${config.feishuEncryptKey !== '' || (process.env['DSH_PI_FEISHU_ENCRYPT_KEY'] ?? '').trim() !== '' ? 'configured' : 'missing'}` : ` · app ${config.feishuAppId !== '' || (process.env['DSH_PI_FEISHU_APP_ID'] ?? '').trim() !== '' ? 'configured' : 'missing'} · secret ref ${config.feishuAppSecretEnv}`} · allowed chats ${String(config.feishuAllowedChats.length)}`,
    `triggers        ${String(config.triggers.length)} rule${config.triggers.length === 1 ? '' : 's'} · default ${config.triggersDefaultAction} · templates ${config.projectPromptsDir}/${config.userPromptsDir}`,
    `keyword toggles ultrathink ${onOff(config.magicKeywordsUltrathink)} · chillax ${onOff(config.magicKeywordsChillax)} · orchestrate ${onOff(config.magicKeywordsOrchestrate)} · workflowz ${onOff(config.magicKeywordsWorkflowz)} · jevify ${onOff(config.magicKeywordsJevify)}`,
    `paths           project ${ruleFilePath('project', config, cwd)} · user ${ruleFilePath('user', config, cwd)}`,
    `memory paths    project ${memoryFilePath('project', config, cwd)} · user ${memoryFilePath('user', config, cwd)}`,
    `command dirs    project ${config.projectCommandsDir} · user ${config.userCommandsDir} · custom ${onOff(config.commands)}`,
    terminal.active
      ? `terminal        themes ${String(terminal.themes)} · footer ${onOff(terminal.footer)} · hub ${onOff(terminal.hub)} · completion ${onOff(terminal.completion)} · settings ${String(terminal.settings)} · scene ${onOff(terminal.scene)}`
      : 'terminal        not active in this process',
    '',
    'Edit these in the profile patch (cordis.patch.yml).',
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
    return [`No rules yet.`, `Project: ${projectFile}`, `User:    ${userFile}`, '', 'Add one with /dsh rule <text>.', ...unreadable].join('\n')
  }
  const lines: string[] = []
  const budget = ruleBudget(rules)
  appendGroup(lines, 'Project', rules.project)
  appendGroup(lines, 'User', rules.user)
  lines.push('', 'Update one with /dsh rule --edit <n> <text>; delete one with /dsh rule --remove <n> [--user].')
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
    lines.push(`  … ${String(rules.length - MAX_RULE_DISPLAY)} more (edit the file, or use /dsh rule --remove)`)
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
      if (next === undefined) return { error: 'Usage: /dsh rule --remove <n>' }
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
      if (next === undefined) return { error: 'Usage: /dsh rule --edit <n> <text>' }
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
    if (words.length > 0) return { error: 'Usage: /dsh rule --remove <n> [--user]' }
    return { scope, remove, text: '' }
  }
  const text = words.join(' ').trim()
  if (edit !== undefined) {
    if (text === '') return { error: 'Usage: /dsh rule --edit <n> <text>' }
    return { scope, edit, text }
  }
  if (text === '') return { error: 'Usage: /dsh rule [--user] <text>' }
  return { scope, text }
}

function clearCommand(rest: string, options: PiCommandOptions, cwd: string): CommandResultLike {
  const target = rest.trim().toLowerCase()
  if (target !== '' && target !== 'project' && target !== 'user' && target !== 'all') {
    return { kind: 'error', text: 'Usage: /dsh clear [project|user|all]' }
  }
  const scopes: RuleScope[] = target === '' || target === 'all'
    ? ['project', 'user']
    : [target]
  const removed = scopes.reduce((total, scope) => total + clearRules(scope, options.config, cwd), 0)
  options.refreshStatus?.()
  return success(`Cleared ${String(removed)} rule${removed === 1 ? '' : 's'} (${scopes.join(', ')}).`)
}

function memoryText(options: PiCommandOptions, cwd: string): string {
  const config = options.config
  const set = loadMemory(config, cwd)
  const projectFile = memoryFilePath('project', config, cwd)
  const userFile = memoryFilePath('user', config, cwd)
  const unreadable = [projectFile, userFile]
    .filter(file => memoryFileUnreadable(file))
    .map(file => `Note: ${file} exists but could not be read.`)
  const budget = memoryBudget(set)
  return [
    `Memory ${onOff(config.memory)} — ${String(set.all.length)} entries (project ${String(set.project.length)}, user ${String(set.user.length)})${budget.over ? ' · over prompt budget' : ''}`,
    `project: ${projectFile}`,
    `user:    ${userFile}`,
    `vectors: ${config.memoryEmbeddingProvider}${config.memoryEmbeddingProvider === 'remote' ? ` · ${config.memoryEmbeddingModel || '(model unset)'}` : ''}`,
    '',
    config.memory
      ? 'Entries are injected into the system prompt newest first and capped at 100 entries / 12 KB; current repo state wins over memory.'
      : 'Memory is off (config memory: false); entries can still be managed but are not injected.',
    'Add: /dsh memory add [--user] <text> · search: /dsh memory search <query> (all terms must match) · list: /dsh memory list.',
    ...unreadable,
  ].join('\n')
}

function memoryCommand(rest: string, options: PiCommandOptions, cwd: string): CommandResultLike | Promise<CommandResultLike> {
  const verbMatch = /^(\S+)/u.exec(rest)
  const verb = (verbMatch?.[0] ?? '').toLowerCase()
  const tail = rest.slice(verb.length).trim()
  switch (verb) {
    case '':
    case 'status':
      return success(memoryText(options, cwd))
    case 'list': {
      const scope = parseMemoryScope(tail)
      if ('error' in scope) return { kind: 'error', text: scope.error }
      return success(formatMemoryList(loadMemory(options.config, cwd), scope.scope === undefined ? {} : { scope: scope.scope }))
    }
    case 'search': {
      const parsed = parseMemorySearchArgs(tail)
      if ('error' in parsed) return { kind: 'error', text: parsed.error }
      const result = searchMemory(loadMemory(options.config, cwd), parsed.query, options.config, {
        ...(parsed.scope === undefined ? {} : { scope: parsed.scope }),
        runtime: options.memoryVectors,
      })
      if (typeof result === 'string') return success(result)
      return result.then(text => success(text))
    }
    case 'add': {
      const parsed = parseMemoryTextArgs(tail, 'Usage: /dsh memory add [--user] <text>')
      if ('error' in parsed) return { kind: 'error', text: parsed.error }
      const result = addMemory(parsed.scope, parsed.text, options.config, cwd)
      options.refreshStatus?.()
      return success(result.added
        ? `Added ${parsed.scope} memory #${String(result.index)}: ${result.entry.text}`
        : `${parsed.scope} memory #${String(result.index)} already says: ${result.entry.text}`)
    }
    case 'remove': {
      const parsed = parseMemoryIndexArgs(tail, 'Usage: /dsh memory remove [--user] <n>')
      if ('error' in parsed) return { kind: 'error', text: parsed.error }
      if (parsed.text !== '') return { kind: 'error', text: 'Usage: /dsh memory remove [--user] <n>' }
      const result = removeMemory(parsed.scope, parsed.index, options.config, cwd)
      options.refreshStatus?.()
      return success(result.removed
        ? `Removed ${parsed.scope} memory #${String(result.index)}: ${result.entry?.text ?? ''}`
        : `No ${parsed.scope} memory #${String(parsed.index)}.`)
    }
    case 'edit': {
      const parsed = parseMemoryIndexArgs(tail, 'Usage: /dsh memory edit [--user] <n> <text>')
      if ('error' in parsed) return { kind: 'error', text: parsed.error }
      if (parsed.text === '') return { kind: 'error', text: 'Usage: /dsh memory edit [--user] <n> <text>' }
      const result = editMemory(parsed.scope, parsed.index, parsed.text, options.config, cwd)
      options.refreshStatus?.()
      if (!result.updated) {
        return success(result.previous === undefined
          ? `No ${parsed.scope} memory #${String(parsed.index)}.`
          : `${parsed.scope} memory #${String(result.index)} already says: ${result.previous.text}`)
      }
      return success(`Updated ${parsed.scope} memory #${String(result.index)}: ${result.previous?.text ?? ''} → ${result.entry?.text ?? ''}`)
    }
    case 'clear': {
      const target = tail.toLowerCase()
      if (target !== '' && target !== 'project' && target !== 'user' && target !== 'all') {
        return { kind: 'error', text: 'Usage: /dsh memory clear [project|user|all]' }
      }
      const scopes: MemoryScope[] = target === '' || target === 'all' ? ['project', 'user'] : [target]
      const removed = scopes.reduce((total, scope) => total + clearMemory(scope, options.config, cwd), 0)
      options.refreshStatus?.()
      return success(`Cleared ${String(removed)} ${removed === 1 ? 'memory' : 'memories'} (${scopes.join(', ')}).`)
    }
    case 'export': {
      const parsed = parseMemoryExportArgs(tail)
      if ('error' in parsed) return { kind: 'error', text: parsed.error }
      const result = exportMemoryToFile(options.config, cwd, parsed.scope, parsed.path)
      return success(`Exported ${String(result.entries)} ${result.entries === 1 ? 'memory' : 'memories'} to ${result.path}.`)
    }
    case 'import': {
      const parsed = parseMemoryImportArgs(tail)
      if ('error' in parsed) return { kind: 'error', text: parsed.error }
      const result = importMemoryFromFile(options.config, cwd, parsed.path, parsed.scope)
      options.refreshStatus?.()
      return success(`Imported ${String(result.added)} ${result.added === 1 ? 'memory' : 'memories'} into ${parsed.scope ?? 'their sections'} from ${result.path} (${String(result.skipped)} skipped).`)
    }
    default: {
      const suggestions = closestMatches(verb, PI_MEMORY_SUBCOMMANDS)
      const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
      return { kind: 'error', text: `Unknown /dsh memory subcommand "${verb}".${hint}\n\n${memoryText(options, cwd)}` }
    }
  }
}

function parseMemoryExportArgs(value: string): { scope?: MemoryScope; path?: string } | { error: string } {
  const trimmed = value.trim()
  if (trimmed === '') return {}
  const [head, ...rest] = trimmed.split(/\s+/u)
  if (head === 'project' || head === 'user' || head === 'all') {
    const path = rest.join(' ').trim()
    return path === ''
      ? head === 'all' ? {} : { scope: head }
      : head === 'all' ? { path } : { scope: head, path }
  }
  return { path: trimmed }
}

function parseMemoryImportArgs(value: string): { scope?: MemoryScope; path?: string } | { error: string } {
  let trimmed = value.trim()
  let scope: MemoryScope | undefined
  if (trimmed.startsWith('--user ')) {
    scope = 'user'
    trimmed = trimmed.slice('--user '.length).trim()
  } else if (trimmed.endsWith(' --user')) {
    scope = 'user'
    trimmed = trimmed.slice(0, -' --user'.length).trim()
  }
  return trimmed === '' ? { error: 'Usage: /dsh memory import <path> [--user]' } : { scope, path: trimmed }
}

function parseMemoryScope(value: string): { scope?: MemoryScope } | { error: string } {
  const target = value.trim().toLowerCase()
  if (target === '') return {}
  if (target === 'project' || target === 'user') return { scope: target }
  return { error: 'Usage: /dsh memory list [project|user]' }
}

function parseMemoryTextArgs(value: string, usage: string): { scope: MemoryScope; text: string } | { error: string } {
  const parts = value.split(/\s+/u).filter(part => part !== '')
  let scope: MemoryScope = 'project'
  let literal = false
  const words: string[] = []
  for (const part of parts) {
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
    words.push(part)
    literal = true
  }
  const text = words.join(' ').trim()
  if (text === '') return { error: usage }
  return { scope, text }
}

function parseMemoryIndexArgs(value: string, usage: string): { scope: MemoryScope; index: number; text: string } | { error: string } {
  const parts = value.split(/\s+/u).filter(part => part !== '')
  let scope: MemoryScope = 'project'
  let index: number | undefined
  let literal = false
  const words: string[] = []
  for (const part of parts) {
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
    if (index === undefined) {
      const parsed = Number(part)
      if (!Number.isInteger(parsed) || parsed < 1) return { error: `Memory index must be a positive integer.\n${usage}` }
      index = parsed
      continue
    }
    words.push(part)
    literal = true
  }
  if (index === undefined) return { error: usage }
  return { scope, index, text: words.join(' ').trim() }
}

function parseMemorySearchArgs(value: string): { scope?: MemoryScope; query: string } | { error: string } {
  const parts = value.split(/\s+/u).filter(part => part !== '')
  let scope: MemoryScope | undefined
  let literal = false
  const words: string[] = []
  for (const part of parts) {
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
    words.push(part)
    literal = true
  }
  const query = words.join(' ').trim()
  if (query === '') return { error: 'Usage: /dsh memory search [--user] <query>' }
  return { query, ...(scope === undefined ? {} : { scope }) }
}

function skillsCommand(rest: string, options: PiCommandOptions): CommandResultLike {
  const name = rest.trim()
  if (name === '') return success(skillsText(options))
  return skillDetail(name.toLowerCase(), options)
}

function skillDetail(name: string, options: PiCommandOptions): CommandResultLike {
  const catalog = safeSkillCatalog(options)
  const catalogMatch = catalog?.find(skill => skill.name.toLowerCase() === name)
  const bundled = BUNDLED_SKILLS.find(skill => skill.name === name)
  if (catalogMatch === undefined && bundled === undefined) {
    const names = new Set<string>(BUNDLED_SKILLS.map(skill => skill.name))
    for (const skill of catalog ?? []) names.add(skill.name)
    const suggestions = [...names]
      .filter(candidate => candidate.includes(name) || name.includes(candidate))
      .slice(0, 8)
    return {
      kind: 'error',
      text: [
        `No skill named "${name}".`,
        suggestions.length === 0 ? '' : `Close matches: ${suggestions.join(', ')}`,
        '',
        'Use /dsh skills for the full inventory.',
      ].filter(line => line !== '').join('\n'),
    }
  }
  const description = catalogMatch?.description ?? bundled?.description ?? ''
  const lines = [name, description]
  const provider = catalogMatch?.provider
  const source = catalogMatch?.source
  if (provider !== undefined || source !== undefined) {
    lines.push(`source: ${[provider, source].filter(value => value !== undefined && value !== '').join(' · ')}`)
  }
  const path = catalogMatch?.path ?? (bundled === undefined ? undefined : bundledSkillPath(bundled.file))
  if (path !== undefined) lines.push(`path: ${path}`)
  const invocation = catalogMatch?.invocation
  if (invocation !== undefined) {
    lines.push(`invocation: model ${onOff(invocation.modelInvocable !== false)} · user ${onOff(invocation.userInvocable !== false)}`)
  }
  if (bundled !== undefined) lines.push('bundled with dsh-pi')
  return success(lines.join('\n'))
}

function bundledSkillPath(file: string): string | undefined {
  return findPackageFile(`skills/${file}`)
}

function skillsText(options: PiCommandOptions): string {
  const registered = safeHostProbe(options.probeHost)?.skills
  const status = !options.config.skills
    ? 'registration disabled'
    : registered === undefined
      ? 'skills service not mounted'
      : `${String(registered)} registered`
  const catalog = safeSkillCatalog(options)
  const lines = [
    `Bundled skills (${String(BUNDLED_SKILLS.length)}, ${status}):`,
    ...BUNDLED_SKILLS.map(skill => `  ${skill.name} — ${skill.description}`),
  ]
  if (catalog === undefined) {
    lines.push('', 'Discovered skills: the host catalog is not available (the skills service does not expose list()).')
    return lines.join('\n')
  }
  const bundled = new Set(BUNDLED_SKILLS.map(skill => skill.name))
  lines.push('', `Discovered skills (${String(catalog.length)}):`)
  if (catalog.length === 0) {
    lines.push('  (none)')
  } else {
    const shown = catalog.slice(0, MAX_SKILL_DISPLAY)
    for (const skill of shown) {
      const description = skill.description.length > 100 ? `${skill.description.slice(0, 99)}…` : skill.description
      const provider = typeof skill.provider === 'string' && skill.provider !== '' ? skill.provider : ''
      const source = typeof skill.source === 'string' && skill.source !== '' && skill.source !== provider ? `/${skill.source}` : ''
      const meta = provider === '' ? '' : ` · ${provider}${source}`
      const marker = bundled.has(skill.name) ? ' [bundled]' : ''
      lines.push(`  ${skill.name} — ${description}${meta}${marker}`)
    }
    if (catalog.length > shown.length) {
      lines.push(`  … ${String(catalog.length - shown.length)} more`)
    }
  }
  return lines.join('\n')
}

/** Skills shown by `/dsh skills` before folding. */
const MAX_SKILL_DISPLAY = 50

function safeSkillCatalog(options: PiCommandOptions): readonly SkillSummaryLike[] | undefined {
  try {
    return options.probeSkillsCatalog?.()
  } catch {
    return undefined
  }
}

function keywordsText(options: PiCommandOptions, invocation: CommandInvocationLike): string {
  const config = options.config
  if (!config.magicKeywords) {
    return 'Magic keywords are off (config magicKeywords: false).\nEnable them in the profile patch (cordis.patch.yml).'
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
    ['jevify', config.magicKeywordsJevify, availability.jevify === true ? 'available (batch/delegation tool visible)' : 'needs run_code, subagent or workflow'],
  ]
  return [
    `Magic keywords (${onOff(config.magicKeywords)}):`,
    ...rows.map(([keyword, enabled, note]) => `  ${keyword.padEnd(12)} ${onOff(enabled).padEnd(3)}  ${enabled ? note : 'disabled'}`),
    '',
    'Use them as standalone lowercase words in a prompt.',
  ].join('\n')
}

function personaText(options: PiCommandOptions, cwd: string = process.cwd()): string {
  if (!options.config.persona) {
    return 'The dsh-pi working style is off (config persona: false).\nEnable it in the profile patch (cordis.patch.yml).'
  }
  const source = describePersonaSource(options.config, cwd)
  return [`Working style — ${source}`, '', resolvePersona(options.config, cwd)].join('\n')
}

function doctorText(options: PiCommandOptions, cwd: string): string {
  const config = options.config
  const rules = loadRules(config, cwd)
  const memory = loadMemory(config, cwd)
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
    : `${String(host.promptSections)} registered (persona + rules + memory + web-search + session secrets)`
  return [
    `dsh-pi ${pluginVersion()} doctor`,
    `node            v${node}${nodeSupported(node) ? '' : ' (UNSUPPORTED: need ^22.19 or >=24)'}`,
    ...profile,
    `persona         ${onOff(config.persona)}${config.personaText === '' ? ' (packaged)' : ' (override)'}`,
    `rules           ${onOff(config.rules)} — ${String(rules.all.length)} (project ${String(rules.project.length)}, user ${String(rules.user.length)})${ruleBudget(rules).over ? ' · over prompt budget' : ''}`,
    `memory          ${onOff(config.memory)} — ${String(memory.all.length)} (project ${String(memory.project.length)}, user ${String(memory.user.length)})${memoryBudget(memory).over ? ' · over prompt budget' : ''}`,
    `magic keywords  ${onOff(config.magicKeywords)} — ultrathink ${onOff(config.magicKeywordsUltrathink)}, chillax ${onOff(config.magicKeywordsChillax)}, orchestrate ${onOff(config.magicKeywordsOrchestrate)}, workflowz ${onOff(config.magicKeywordsWorkflowz)}, jevify ${onOff(config.magicKeywordsJevify)}`,
    `prompt sections ${sectionStatus}`,
    `skills          ${onOff(config.skills)} — ${skillNote} · ${skillStatus} · catalog ${host?.skillsCatalog === undefined ? 'not read' : `${String(host.skillsCatalog)} discovered`}`,
    `tools           ${host?.tool === true ? 'dsh_rule' : 'dsh_rule missing'}${host?.memoryTool === true ? ' + dsh_memory' : config.memory ? ' (dsh_memory missing)' : ' (dsh_memory off)'}${host?.ocrTool ? ' + dsh_ocr' : config.ocrProvider === 'off' ? ' (dsh_ocr off)' : ' (dsh_ocr missing)'}`,
    `prompt commands ${host?.commands === undefined ? 'not mounted' : `${String(host.commands)} registered from .dsh-pi/commands`}`,
    `terminal        ${probe}`,
    `contributions   ${contributionsText()}`,
    `project rules   ${projectFile} (${fileState(projectFile, rules.project.length)})`,
    `user rules      ${userFile} (${fileState(userFile, rules.user.length)})`,
    `project memory  ${memoryFilePath('project', config, cwd)} (${fileState(memoryFilePath('project', config, cwd), memory.project.length)})`,
    `user memory     ${memoryFilePath('user', config, cwd)} (${fileState(memoryFilePath('user', config, cwd), memory.user.length)})`,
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
  const version = value.dshPiVersion === undefined
    ? 'dsh-pi          version not readable'
    : `dsh-pi          ${value.dshPiVersion}`
  return [`profile         ${value.dir}`, `profile bundles ${bundles}`, version]
}

function contributionsText(): string {
  const state = contributionState()
  return [
    `themes ${String(state.themes)}`,
    `hub ${onOff(state.hub)}`,
    `footer ${onOff(state.footer)}`,
    `settings ${String(state.settings)}`,
    `completions ${onOff(state.completion)}`,
    `scene ${onOff(state.scene)}`,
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
      `scenes ${onOff(value.scenes)}`,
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
