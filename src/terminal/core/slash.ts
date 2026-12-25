/**
 * Slash-command ergonomics for the terminal front door: turn a command's
 * advertised `input.hint` into argument suggestions, group commands for
 * `/help`, and phrase the "did you mean" notice when a typed command misses.
 *
 * Everything here is pure text; the terminal applies its palette and the host
 * keeps ownership of command execution.
 * @module dsh-pi/terminal/chat/slash
 */

import { closestMatches, joinChoices } from '../../shared/text/suggest.ts'

/** One command as the terminal sees it through `ctx.commands.list`. */
export interface HelpCommand {
  /** Name without the leading slash. */
  readonly name: string
  /** Human-readable summary. */
  readonly description: string
  /** Free-form argument hint advertised by the command definition. */
  readonly hint?: string
}

/** One `/help` row: the typed form and what it does. */
export interface HelpEntry {
  /** Command name including the leading slash. */
  readonly name: string
  /** Argument hint, without a leading space; empty when the command takes none. */
  readonly args: string
  readonly description: string
}

/** One titled bucket of `/help` rows. */
export interface HelpSection {
  readonly title: string
  readonly entries: readonly HelpEntry[]
}

/** One accepted argument completion, shaped like pi-tui's `AutocompleteItem`. */
export interface ArgumentSuggestion {
  /** Complete replacement text for the typed argument prefix. */
  readonly value: string
  /** Menu label; the completed tokens without trailing whitespace. */
  readonly label: string
  /** Extra context when the template has more tokens than the label. */
  readonly description?: string
}

/** A pi-tui `SlashCommand` produced from a {@link HelpCommand}. */
export interface SlashCompletion {
  readonly name: string
  readonly description: string
  readonly argumentHint?: string
  readonly getArgumentCompletions: (argumentPrefix: string) => ArgumentSuggestion[] | null
}

/** Commands the terminal itself registers, listed first in `/help`. */
const TERMINAL_COMMANDS: ReadonlySet<string> = new Set([
  'changes', 'git', 'preview',
  'clear', 'cls', 'copy', 'details', 'exit', 'find', 'help', 'hist', 'history', 'keys', 'model',
  'palette', 'reload', 'resume', 'save', 'scroll', 'search', 'status', 'theme', 'title', 'tool', 'view',
])

/** Aliases hidden from listings and completion; they still resolve when invoked directly. */
const ALIAS_COMMANDS: ReadonlySet<string> = new Set(['cls', 'hist', 'keys', 'quit', 'search'])

/**
 * Whether a command is a hidden alias of a documented command.
 * @param name - command name without a slash.
 * @param owned - terminal-owned command names; when given, only those aliases are hidden.
 * @returns true for aliases that stay invocable but are not advertised.
 */
export function isAliasCommand(name: string, owned?: ReadonlySet<string>): boolean {
  if (!ALIAS_COMMANDS.has(name)) return false
  return owned === undefined ? true : owned.has(name)
}

/** The invocation the terminal intercepts before command routing. */
export const SKILL_COMMAND: HelpCommand = {
  name: 'skill:<name>',
  description: 'Load a skill into the conversation',
  hint: '[instructions]',
}

/** Section order in `/help`; most-used first. */
const SECTION_ORDER = ['Terminal', 'dsh-pi', 'Skills', 'Host'] as const

/**
 * Which `/help` section a command belongs to.
 * @param name - command name without a slash.
 * @returns the section title.
 */
export function commandGroupTitle(name: string, owned?: ReadonlySet<string>): string {
  if (owned?.has(name) === true) return 'Terminal'
  if (name === 'dsh' || name.startsWith('dsh-')) return 'dsh-pi'
  if (name === 'skills' || name.startsWith('skill:')) return 'Skills'
  if (owned === undefined && TERMINAL_COMMANDS.has(name)) return 'Terminal'
  return 'Host'
}

/**
 * Split text on a separator that appears outside `[…]` and `<…>` groups.
 *
 * Hints nest enumerations (`reasoning [on|off]`) and alternatives (`<name|id>`),
 * so a plain `split('|')` would cut inside a value.
 *
 * @param text - hint fragment to split.
 * @param separator - single separator character.
 * @returns the top-level segments, trimmed.
 */
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!
    if (character === '[' || character === '<') depth += 1
    else if (character === ']' || character === '>') depth = Math.max(0, depth - 1)
    else if (character === separator && depth === 0) {
      parts.push(text.slice(start, index).trim())
      start = index + 1
    }
  }
  parts.push(text.slice(start).trim())
  return parts.filter(part => part !== '')
}

/**
 * Read the first top-level `[…]` enumeration out of an argument hint.
 *
 * @param hint - advertised argument hint, for example `[off|message]`.
 * @returns the top-level alternatives, or an empty array when the hint carries
 *   no enumeration.
 */
export function hintAlternatives(hint: string | undefined): string[] {
  if (hint === undefined) return []
  const trimmed = hint.trim()
  if (!trimmed.startsWith('[')) return []
  let depth = 0
  let end = -1
  for (let index = 0; index < trimmed.length; index += 1) {
    const character = trimmed[index]!
    if (character === '[') depth += 1
    else if (character === ']') {
      depth -= 1
      if (depth === 0) {
        end = index
        break
      }
    }
  }
  if (end === -1) return []
  const alternatives = splitTopLevel(trimmed.slice(1, end), '|')
  // A lone `[arguments]` describes free input; only enumerations are completable.
  return alternatives.length > 1 ? alternatives : []
}

/**
 * Expand a nested enumeration into concrete argument templates.
 * @param template - one top-level alternative, possibly with nested brackets.
 * @returns every concrete expansion.
 */
function expandTemplate(template: string): string[] {
  const open = template.indexOf('[')
  if (open === -1) return [template]
  let depth = 0
  let close = -1
  for (let index = open; index < template.length; index += 1) {
    const character = template[index]!
    if (character === '[') depth += 1
    else if (character === ']') {
      depth -= 1
      if (depth === 0) {
        close = index
        break
      }
    }
  }
  if (close === -1) return [template]
  const before = template.slice(0, open)
  const after = template.slice(close + 1)
  const expanded: string[] = []
  for (const alternative of splitTopLevel(template.slice(open + 1, close), '|')) {
    expanded.push(...expandTemplate(`${before}${alternative}${after}`))
  }
  return expanded
}

/**
 * A `<placeholder>` or `[placeholder]` token is described, never suggested.
 * @param token - template token.
 * @returns whether the token stands for user-supplied text.
 */
function isPlaceholder(token: string): boolean {
  return (token.startsWith('<') && token.endsWith('>'))
    || (token.startsWith('[') && token.endsWith(']'))
}

/**
 * Split typed argument text into tokens and remember whether it ends in space.
 * @param text - everything after `/command `.
 * @returns the tokens and whether the caret sits on a fresh token.
 */
function argumentTokens(text: string): { tokens: string[]; freshToken: boolean } {
  const trimmed = text.trim()
  if (trimmed === '') return { tokens: [], freshToken: true }
  return { tokens: trimmed.split(/\s+/u), freshToken: /\s$/u.test(text) }
}

/**
 * Build argument completions from a command's advertised hint.
 *
 * `hintAlternatives` with nested enumerations gives every concrete template;
 * the typed tokens then either prefix-match the current token or exactly match
 * completed ones. `<placeholders>` are never suggested, and a suggestion that
 * leaves more tokens adds a trailing space so the next Tab continues.
 *
 * @param hint - the command's `input.hint`.
 * @param argumentText - text after the command name and its separating space.
 * @returns matching suggestions, deduplicated and in hint order.
 */
export function argumentCompletions(
  hint: string | undefined,
  argumentText: string,
): ArgumentSuggestion[] {
  const templates = hintAlternatives(hint).flatMap(expandTemplate)
  if (templates.length === 0) return []
  const { tokens, freshToken } = argumentTokens(argumentText)
  interface CandidateGroup {
    value: string
    label: string
    templates: number
    example: string
    nextTokens: string[]
    /** Whether the suggestion ends the argument (no further token to type). */
    terminal: boolean
  }
  const groups = new Map<string, CandidateGroup>()
  for (const template of templates) {
    const templateTokens = template.split(/\s+/u).filter(token => token !== '')
    if (templateTokens.length === 0) continue
    if (tokens.length > templateTokens.length) continue
    let matched = true
    for (const [index, typed] of tokens.entries()) {
      const candidate = templateTokens[index]
      if (candidate === undefined || isPlaceholder(candidate)) {
        matched = false
        break
      }
      const completeToken = index < tokens.length - 1 || freshToken
      if (completeToken) {
        if (candidate.toLowerCase() !== typed.toLowerCase()) {
          matched = false
          break
        }
      } else if (!candidate.toLowerCase().startsWith(typed.toLowerCase())) {
        matched = false
        break
      }
    }
    if (!matched) continue
    // A finished token is followed by the next one; a partial token is completed in place.
    const completeCount = freshToken ? tokens.length : Math.max(0, tokens.length - 1)
    const next = templateTokens[completeCount]
    if (next === undefined || isPlaceholder(next)) continue
    const valueTokens = templateTokens.slice(0, completeCount + 1)
    const moreTokens = completeCount + 1 < templateTokens.length
    const value = `${valueTokens.join(' ')}${moreTokens ? ' ' : ''}`
    const label = valueTokens.join(' ')
    const group = groups.get(value) ?? {
      value,
      label,
      templates: 0,
      example: template,
      nextTokens: [],
      terminal: !moreTokens,
    }
    group.templates += 1
    const after = templateTokens[completeCount + 1]
    if (after !== undefined && !isPlaceholder(after)) group.nextTokens.push(after)
    groups.set(value, group)
  }
  // A suggestion the user already typed in full, and that ends the argument,
  // has nothing left to complete: keeping it would make Enter accept a no-op
  // instead of running the command. Mid-argument matches stay, because there
  // they still lead to the next token.
  const typed = argumentText.trim()
  const actionable = [...groups.values()].filter(group => !group.terminal || group.value.trim() !== typed)
  return actionable.map((group): ArgumentSuggestion => {
    let description: string | undefined
    if (group.templates > 1) {
      // Expansions sharing a prefix (`rule` + its flags) describe the next
      // choice, not every full path; more than four choices stay unlabelled.
      const next = [...new Set(group.nextTokens)]
      description = next.length === 0 || next.length > 4 ? undefined : next.join(' | ')
    } else {
      description = group.example === group.label ? undefined : group.example
    }
    return { value: group.value, label: group.label, ...(description === undefined ? {} : { description }) }
  })
}

/**
 * Convert one host command into the terminal's completion entry.
 * @param command - command descriptor from the host registry.
 * @returns the pi-tui slash command carrying hint-derived argument completion.
 */
export function toSlashCompletion(command: HelpCommand): SlashCompletion {
  return {
    name: command.name,
    description: command.description,
    ...(command.hint === undefined ? {} : { argumentHint: command.hint }),
    getArgumentCompletions(argumentPrefix: string): ArgumentSuggestion[] | null {
      const items = argumentCompletions(command.hint, argumentPrefix)
      return items.length === 0 ? null : items
    },
  }
}

/** One invocable skill as completion sees it. */
export interface SkillCompletionSource {
  /** Command-style name (`skill:<name>`) or a bare skill name. */
  readonly name: string
  readonly description?: string
}

/** One `/skills` verb as completion sees it. */
export interface SkillSubcommandSuggestion {
  readonly name: string
  readonly description: string
  /** Text appended after the name; `search` needs a space so the query follows. */
  readonly tail?: string
}

/**
 * `/skills` verbs, mirroring omp's subcommand shape against the local registry.
 *
 * `install`/`update`/`learned`/`forget` are registry-only verbs and are absent:
 * DSH has no remote skill registry, so only the two local verbs are offered.
 */
export const SKILL_SUBCOMMANDS: readonly SkillSubcommandSuggestion[] = [
  { name: 'search', description: 'Search local skills by name, description or source', tail: ' ' },
  { name: 'installed', description: 'List installed skills with their source' },
]

/**
 * Complete the argument of the host `/dsh skills` command. That command looks
 * a skill up by exact name, so it gets names only: the `/skills` verbs belong
 * to the terminal command. Keeping the call here makes the verb list
 * unreachable from the host call site.
 *
 * @param skills - invocable skills from the live catalog.
 * @param argumentPrefix - text after `skills `.
 * @returns suggestions replacing the whole argument; empty when nothing matches.
 */
export function piSkillsArgumentCompletions(
  skills: readonly SkillCompletionSource[],
  argumentPrefix: string,
): ArgumentSuggestion[] {
  return skillArgumentCompletions(skills, argumentPrefix, 'skills ')
}

/**
 * Complete a skill name after `/dsh skills `.
 *
 * @param skills - invocable skills from the live catalog.
 * @param argumentPrefix - text after the command.
 * @param valuePrefix - text prepended to the completed name; `/dsh skills `
 *   needs `skills ` so the suggestion replaces its whole argument, while
 *   `/skills ` already owns that token.
 * @param subcommands - verbs offered alongside skill names (see
 *   {@link SKILL_SUBCOMMANDS}); omitted by callers that only complete names.
 * @returns suggestions replacing the argument with the completed name.
 */
export function skillArgumentCompletions(
  skills: readonly SkillCompletionSource[],
  argumentPrefix: string,
  valuePrefix = 'skills ',
  subcommands: readonly SkillSubcommandSuggestion[] = [],
): ArgumentSuggestion[] {
  // Once the name is followed by anything, the user is no longer choosing one.
  const trimmed = argumentPrefix.trim()
  if (trimmed !== argumentPrefix || trimmed.includes(' ')) return []
  const needle = trimmed.toLowerCase()
  const seen = new Set<string>()
  const items: ArgumentSuggestion[] = []
  for (const subcommand of subcommands) {
    if (needle !== '' && !subcommand.name.startsWith(needle)) continue
    items.push({
      value: `${valuePrefix}${subcommand.name}${subcommand.tail ?? ''}`,
      label: subcommand.name,
      description: subcommand.description,
    })
  }
  for (const skill of skills) {
    const name = skill.name.replace(/^skill:/u, '')
    if (name === '' || seen.has(name)) continue
    if (needle !== '' && !name.toLowerCase().startsWith(needle)) continue
    seen.add(name)
    items.push({
      value: `${valuePrefix}${name}`,
      label: name,
      ...(skill.description === undefined || skill.description === '' ? {} : { description: skill.description }),
    })
  }
  return items.sort((left, right) => left.label < right.label ? -1 : left.label > right.label ? 1 : 0)
}

/**
 * Complete the command name after `/help `.
 *
 * Only the first token completes: `/help dsh` narrows the list, while
 * `/help dsh memory` is argument text for the detail view.
 *
 * @param commands - effective command descriptors.
 * @param argumentPrefix - text after `/help `.
 * @returns matching command names, aliases omitted.
 */
export function helpCommandCompletions(
  commands: readonly HelpCommand[],
  argumentPrefix: string,
  owned?: ReadonlySet<string>,
): ArgumentSuggestion[] {
  if (/\s/u.test(argumentPrefix)) return []
  const needle = argumentPrefix.trim().replace(/^\/+/u, '').toLowerCase()
  return commands
    .filter(command => !isAliasCommand(command.name, owned))
    .filter(command => command.name.toLowerCase().startsWith(needle))
    .map(command => ({
      value: command.name,
      label: `/${command.name}`,
      description: command.description,
    }))
}

/**
 * Turn a command descriptor into a `/help` row.
 * @param command - command descriptor.
 * @returns the row with its leading slash and argument hint attached.
 */
export function helpEntry(command: HelpCommand): HelpEntry {
  return {
    name: `/${command.name}`,
    args: command.hint ?? '',
    description: command.description,
  }
}

/**
 * Group commands into the sections `/help` renders.
 *
 * `quit` stays invocable but is hidden because `/exit` is the documented name.
 * Concrete `/skill:<name>` rows come from the discovered catalog; the generic
 * `/skill:<name>` placeholder is only added when discovery supplied none, so
 * the section never advertises both a list of skills and an empty pattern.
 *
 * @param commands - effective command descriptors.
 * @param options - whether the skill registry is mounted.
 * @returns sections in display order; empty sections are omitted.
 */
export function groupCommands(
  commands: readonly HelpCommand[],
  options: { readonly skills?: boolean, readonly owned?: ReadonlySet<string> } = {},
): HelpSection[] {
  const buckets = new Map<string, HelpEntry[]>()
  for (const command of commands) {
    if (isAliasCommand(command.name, options.owned)) continue
    const title = commandGroupTitle(command.name, options.owned)
    const entries = buckets.get(title) ?? []
    entries.push(helpEntry(command))
    buckets.set(title, entries)
  }
  const skillEntries = buckets.get('Skills')
  if (options.skills !== false && skillEntries === undefined) {
    buckets.set('Skills', [helpEntry(SKILL_COMMAND)])
  }
  const sections: HelpSection[] = []
  for (const title of SECTION_ORDER) {
    const entries = buckets.get(title)
    if (entries === undefined || entries.length === 0) continue
    entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
    sections.push({ title, entries })
  }
  return sections
}

/**
 * Search commands by name, description and advertised hint.
 *
 * Exact-name lookup happens first in `/help`; this is the fallback that lets
 * `/help search` find `/find` by what it does, not just by its name.
 *
 * @param commands - effective command descriptors.
 * @param query - typed text; empty returns no matches.
 * @returns commands containing the query, in registry order.
 */
export function searchHelpCommands(
  commands: readonly HelpCommand[],
  query: string,
): HelpCommand[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return []
  return commands.filter(command =>
    command.name.toLowerCase().includes(needle)
    || command.description.toLowerCase().includes(needle)
    || (command.hint ?? '').toLowerCase().includes(needle))
}

/**
 * Find one command for `/help <name>`.
 * @param commands - effective command descriptors.
 * @param query - typed name, with or without a leading slash and spaces.
 * @returns the matching command, or `undefined`.
 */
export function findHelpCommand(
  commands: readonly HelpCommand[],
  query: string,
): HelpCommand | undefined {
  const name = query.trim().replace(/^\/+/u, '')
  return commands.find(command => command.name === name)
}

/**
 * Phrase the notice for a slash line whose command name is not registered.
 * @param commandLine - the submitted line, starting with `/`.
 * @param commands - effective command descriptors.
 * @returns a one-line notice naming the closest commands when there are any.
 */
export function unknownCommandNotice(
  commandLine: string,
  commands: readonly HelpCommand[],
): string {
  const first = commandLine.trim().split(/\s+/u)[0] ?? ''
  const typed = first.replace(/^\/+/u, '')
  const suggestions = closestMatches(typed, commands.map(command => command.name))
  const hint = suggestions.length === 0
    ? ' Run /help to list commands.'
    : ` Did you mean ${joinChoices(suggestions.map(name => `/${name}`))}?`
  return `Unknown command "/${typed}".${hint}`
}
