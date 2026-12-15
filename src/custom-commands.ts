/**
 * Markdown prompt commands: `/pi-<name>` from the project and user command
 * directories.
 *
 * oh-my-pi discovers slash commands from `commands/*.md`; dsh-pi ports the
 * safe half of that idea. A command file is prompt text, never code: running
 * one expands its template and queues the result as the next user turn on the
 * calling agent. The prefix keeps the dsh-pi surface disjoint from host
 * commands, and a plain Markdown file cannot bypass tool approval.
 *
 * @module dsh-pi/custom-commands
 */

import { readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { loadCapability, type CapabilityResult, type Provider, type Sourced } from './capability/index.js'
import type { ResolvedConfig } from './config.js'
import type { CommandInvocationLike, CommandResultLike, CommandsLike, LoggerLike } from './contracts.js'
import { expandHome } from './rules.js'
import { createFollowup } from './workflow-commands.js'

/** Longest command file accepted, in bytes. */
export const MAX_COMMAND_FILE_BYTES = 64_000
/** Longest prompt body accepted, in characters. */
export const MAX_COMMAND_BODY_CHARS = 32_000
/** Longest argument string substituted into a template, in characters. */
export const MAX_COMMAND_ARG_CHARS = 2_000
/** Most files registered from both roots. */
export const MAX_COMMAND_FILES = 32

/** One discovered prompt command. */
export interface PromptCommand {
  /** Bare name used after the `pi-` prefix. */
  readonly name: string
  /** Full DSH command name, e.g. `pi-review-pr`. */
  readonly command: string
  readonly description: string
  readonly body: string
  /** Absolute path of the Markdown file. */
  readonly path: string
  readonly scope: 'project' | 'user'
}

/**
 * Resolve the project and user command directories, project first.
 * @param config - resolved plugin config.
 * @param cwd - boot directory for the relative project path.
 * @returns absolute directories in precedence order.
 */
export function commandRoots(
  config: ResolvedConfig,
  cwd: string = process.cwd(),
): readonly { readonly scope: 'project' | 'user'; readonly dir: string }[] {
  const user = expandHome(config.userCommandsDir)
  return [
    { scope: 'project' as const, dir: resolve(cwd, expandHome(config.projectCommandsDir)) },
    { scope: 'user' as const, dir: isAbsolute(user) ? user : resolve(homedir(), user) },
  ]
}

/**
 * The prompt-commands capability: `/pi-<name>` files keyed by command name,
 * so a project file shadows a same-named user file.
 */
const PROMPT_COMMAND_CAPABILITY = Object.freeze({
  id: 'prompt-commands',
  key: (command: PromptCommand) => command.command,
})

/** One command root as a capability provider. */
function commandProvider(
  root: { readonly scope: 'project' | 'user'; readonly dir: string },
  logger: LoggerLike,
  options: { readonly prefix?: string; readonly maxBytes?: number; readonly maxBodyChars?: number } = {},
): Provider<PromptCommand> {
  return {
    id: root.scope,
    level: root.scope,
    priority: root.scope === 'project' ? 100 : 50,
    load: () => {
      let entries: string[]
      try {
        entries = readdirSync(root.dir).sort()
      } catch {
        return { items: [] }
      }
      const items: PromptCommand[] = []
      for (const entry of entries) {
        if (!entry.toLowerCase().endsWith('.md') || entry.startsWith('.')) continue
        const parsed = readCommandFile(resolve(root.dir, entry), root.scope, logger, options)
        if (parsed === undefined) continue
        items.push(parsed)
      }
      return { items }
    },
  }
}

/**
 * Discover prompt-command files from both roots with full provenance. A
 * missing or unreadable directory contributes nothing; a duplicate name
 * keeps the project file and the loser stays visible in `all` as shadowed.
 * The historical file cap applies across the merged survivors, preserving
 * the pre-capability registration order exactly.
 * @param config - resolved plugin config.
 * @param logger - host logger for skip warnings.
 * @param cwd - boot directory for the relative project path.
 * @returns the capability merge result; `items` are the surviving commands.
 */
export function loadPromptCommandsDetailed(
  config: ResolvedConfig,
  logger: LoggerLike,
  cwd: string = process.cwd(),
): CapabilityResult<PromptCommand> {
  const limits = {
    prefix: config.promptCommandPrefix,
    maxBytes: config.customCommandMaxBytes,
    maxBodyChars: config.customCommandMaxBodyChars,
  }
  const providers = commandRoots(config, cwd).map(root => commandProvider(root, logger, limits))
  const merged = loadCapability(PROMPT_COMMAND_CAPABILITY, providers, { cwd })
  const maxFiles = config.customCommandMaxFiles
  if (merged.items.length <= maxFiles) return merged
  // The cap must not resurrect shadowed rows: trim survivors, keep shadowed
  // rows in `all` for diagnostics. A capped-out survivor is simply absent,
  // exactly as before the capability migration.
  const kept = new Set<Sourced<PromptCommand>>(merged.items.slice(0, maxFiles))
  return Object.freeze({
    items: Object.freeze(merged.items.slice(0, maxFiles)),
    all: Object.freeze(merged.all.filter(row => kept.has(row) || row.shadowed)),
    warnings: merged.warnings,
    providers: merged.providers,
  })
}

/**
 * Discover prompt-command files from both roots. A missing or unreadable
 * directory contributes nothing; a duplicate name keeps the project file.
 * @param config - resolved plugin config.
 * @param logger - host logger for skip warnings.
 * @param cwd - boot directory for the relative project path.
 * @returns the commands in registration order.
 */
export function loadPromptCommands(
  config: ResolvedConfig,
  logger: LoggerLike,
  cwd: string = process.cwd(),
): PromptCommand[] {
  return [...loadPromptCommandsDetailed(config, logger, cwd).items]
}

/**
 * Read one Markdown command file.
 * @param file - absolute path.
 * @param scope - source root.
 * @param logger - host logger for skip warnings.
 * @returns the parsed command, or undefined when the file is not a usable command.
 */
export function readCommandFile(
  file: string,
  scope: 'project' | 'user',
  logger: LoggerLike,
  options: { readonly prefix?: string; readonly maxBytes?: number; readonly maxBodyChars?: number } = {},
): PromptCommand | undefined {
  const maxBytes = options.maxBytes ?? MAX_COMMAND_FILE_BYTES
  const maxBodyChars = options.maxBodyChars ?? MAX_COMMAND_BODY_CHARS
  let content: string
  try {
    content = readFileSync(file, 'utf8')
  } catch (error) {
    logger.warn?.(`dsh-pi: could not read prompt command ${file}: ${messageOf(error)}`)
    return undefined
  }
  if (Buffer.byteLength(content, 'utf8') > maxBytes) {
    logger.warn?.(`dsh-pi: prompt command ${file} exceeds ${String(maxBytes)} bytes; skipped`)
    return undefined
  }
  const { meta, body } = splitFrontmatter(content)
  const base = file.split(/[\\/]/u).pop()?.replace(/\.md$/iu, '') ?? ''
  const rawName = (meta.name ?? base).trim().toLowerCase()
  if (rawName.length > 48 || !/^[a-z0-9][a-z0-9_-]*$/u.test(rawName)) {
    logger.warn?.(`dsh-pi: prompt command ${file} has an invalid name; expected up to 48 lowercase letters, digits, - or _`)
    return undefined
  }
  const trimmed = body.trim()
  if (trimmed === '') {
    logger.warn?.(`dsh-pi: prompt command ${file} has an empty body; skipped`)
    return undefined
  }
  if (trimmed.length > maxBodyChars) {
    logger.warn?.(`dsh-pi: prompt command ${file} body exceeds ${String(maxBodyChars)} characters; skipped`)
    return undefined
  }
  const firstLine = trimmed.split(/\r?\n/u).map(line => line.trim()).find(line => line !== '' && !line.startsWith('```')) ?? ''
  const described = meta.description?.trim()
  const description = (described === undefined || described === ''
    ? firstLine.replace(/^#+\s*/u, '').trim()
    : described).slice(0, 160)
  return Object.freeze({
    name: rawName,
    command: `${options.prefix ?? 'pi-'}${rawName}`,
    description: description === '' ? `Run the ${rawName} prompt.` : description,
    body: trimmed,
    path: file,
    scope,
  })
}

/**
 * Expand one template for the arguments after the command name.
 *
 * `$ARGUMENTS`, `{{args}}` and `{{arguments}}` receive the whole string;
 * `$1`…`$9` receive whitespace-separated positions. Without any placeholder
 * the arguments are appended as a trailing line so a plain prompt file still
 * receives them.
 * @param body - template text.
 * @param rawInput - text after the command name.
 * @returns the prompt to queue.
 */
export function expandCommandBody(
  body: string,
  rawInput: string,
  limits: { readonly maxArgChars?: number; readonly maxBodyChars?: number } = {},
): string {
  const maxArgChars = limits.maxArgChars ?? MAX_COMMAND_ARG_CHARS
  const maxBodyChars = limits.maxBodyChars ?? MAX_COMMAND_BODY_CHARS
  const args = rawInput.trim().slice(0, maxArgChars)
  const positions = args === '' ? [] : args.split(/\s+/u)
  const hasPlaceholder = /\$ARGUMENTS|\$[1-9]|\{\{\s*(?:args|arguments)\s*\}\}/u.test(body)
  // Positional placeholders first: argument text inserted by the whole-args
  // placeholders below must never be rescanned as template syntax.
  let text = body.replace(/\$([1-9])/gu, (_match, index: string) => positions[Number(index) - 1] ?? '')
  text = text
    .replace(/\$ARGUMENTS/gu, args)
    .replace(/\{\{\s*(?:args|arguments)\s*\}\}/gu, args)
  if (!hasPlaceholder && args !== '') text = `${text}\n\nArguments: ${args}`
  return text.trim().slice(0, maxBodyChars)
}

/**
 * Register every discovered command; one refused command does not stop the rest.
 * @param commands - `ctx.commands`.
 * @param files - discovered prompt commands.
 * @param logger - host logger.
 * @returns one disposer per registered command.
 */
export function registerPromptCommands(
  commands: CommandsLike,
  files: readonly PromptCommand[],
  logger: LoggerLike,
  config?: ResolvedConfig,
): (() => void)[] {
  const limits = {
    maxArgChars: config?.customCommandMaxArgChars ?? MAX_COMMAND_ARG_CHARS,
    maxBodyChars: config?.customCommandMaxBodyChars ?? MAX_COMMAND_BODY_CHARS,
  }
  const disposers: (() => void)[] = []
  for (const file of files) {
    try {
      disposers.push(commands.register({
        name: file.command,
        description: file.description,
        input: { hint: '[arguments]' },
        recordInput: true,
        handler: invocation => queuePromptCommand(file, invocation, limits),
      }))
    } catch (error) {
      logger.warn?.(`dsh-pi: prompt command ${file.command} could not be registered: ${messageOf(error)}`)
    }
  }
  return disposers
}

/**
 * Queue one prompt-command turn.
 * @param file - the discovered command.
 * @param invocation - command invocation.
 * @returns a result describing what was queued, or why it could not be.
 */
export function queuePromptCommand(
  file: PromptCommand,
  invocation: CommandInvocationLike,
  limits: { readonly maxArgChars?: number; readonly maxBodyChars?: number } = {},
): CommandResultLike {
  const followup = invocation.agent?.followup
  if (typeof followup !== 'function') {
    return {
      kind: 'error',
      text: `Cannot queue /${file.command}: this host does not expose agent.followup (a headless or read-only client).`,
    }
  }
  try {
    followup.call(invocation.agent, createFollowup(expandCommandBody(file.body, invocation.rawInput, limits)))
  } catch (error) {
    return { kind: 'error', text: `Could not queue /${file.command}: ${messageOf(error)}` }
  }
  return {
    kind: 'success',
    text: `Queued /${file.command} for this session.\n\nThe expanded prompt appears as the next user turn.`,
  }
}

/** Split optional `---` frontmatter from the body. */
function splitFrontmatter(content: string): { meta: Record<string, string>; body: string } {
  const normalized = content.replace(/^\uFEFF/u, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/u.exec(normalized)
  if (match === null) return { meta: {}, body: normalized }
  const meta: Record<string, string> = {}
  for (const line of (match[1] ?? '').split(/\r?\n/u)) {
    const pair = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/u.exec(line.trim())
    if (pair === null) continue
    const value = (pair[2] ?? '').trim().replace(/^["']|["']$/gu, '')
    meta[(pair[1] ?? '').toLowerCase()] = value
  }
  return { meta, body: normalized.slice(match[0].length) }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
