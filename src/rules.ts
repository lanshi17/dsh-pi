/**
 * Project and user rules: the persistent, human-edited constraints dsh-pi
 * injects into the system prompt. The file format is intentionally plain
 * Markdown bullets so a user can edit it without the plugin.
 *
 * @module dsh-pi/rules
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { ResolvedConfig } from './config.js'

/** Which rule file a rule belongs to. */
export type RuleScope = 'project' | 'user'

/** One parsed rule. */
export interface Rule {
  readonly scope: RuleScope
  /** Full text as written, including a leading `[when: …]` marker. */
  readonly text: string
  /** Text injected when the rule is unconditional; marker removed. */
  readonly body: string
  /** Case-insensitive prose terms that gate a conditional rule. */
  readonly when?: readonly string[]
  /** Absolute path of the file the rule was read from. */
  readonly file: string
}

/** One parsed rules-file line. */
export interface ParsedRuleLine {
  /** Full sanitized text, marker included. */
  readonly text: string
  /** Injection body (marker stripped for a valid conditional rule). */
  readonly body: string
  /** Conditional terms; absent for an unconditional rule. */
  readonly when?: readonly string[]
}

/** Optional `[when: term|term]` prefix. */
const WHEN_PREFIX = /^\s*\[when:\s*([^\]]+)\]\s*/iu

/** Rules grouped by file plus a stable combined list. */
export interface RuleSet {
  readonly project: readonly Rule[]
  readonly user: readonly Rule[]
  readonly all: readonly Rule[]
}

/** Result of appending one rule. */
export interface AddRuleResult {
  readonly added: boolean
  readonly rule: Rule
  readonly index: number
}

/** Result of deleting one rule by its 1-based index. */
export interface RemoveRuleResult {
  readonly removed: boolean
  /** The deleted rule; absent when the index matched nothing. */
  readonly rule?: Rule
  readonly index: number
}

/** Result of replacing one rule by its 1-based index. */
export interface EditRuleResult {
  readonly updated: boolean
  /** The rule text before the edit; absent when the index matched nothing. */
  readonly previous?: Rule
  /** The new rule; absent when nothing changed. */
  readonly rule?: Rule
  readonly index: number
}

/** Longest accepted rule, in characters. */
export const MAX_RULE_LENGTH = 500

/**
 * Rules injected into one system prompt. A file edited by hand can grow
 * without bound; the prompt must not. The section reports what it omitted.
 */
export const MAX_PROMPT_RULES = 200
/** Byte budget for the rule text of one prompt section. */
export const MAX_PROMPT_BYTES = 24_000

/** Prompt-budget facts for one loaded rule set. */
export interface RuleBudget {
  readonly rules: number
  /** Bytes the injected bullets would occupy, including the leading `- `. */
  readonly bytes: number
  /** Whether the prompt section will omit rules. */
  readonly over: boolean
}

/** Prompt tag wrapping the rules block. */
const RULES_TAG = 'dsh-pi-rules'

/** One Markdown bullet line, the only line that counts as a rule. */
const RULE_LINE = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/u

/**
 * Resolve the file backing one scope.
 * @param scope - project or user.
 * @param config - resolved plugin config.
 * @param cwd - session directory used for a relative project path.
 * @returns an absolute path.
 */
export function ruleFilePath(scope: RuleScope, config: ResolvedConfig, cwd: string): string {
  const configured = scope === 'project' ? config.projectRulesPath : config.userRulesPath
  const expanded = expandHome(configured)
  return isAbsolute(expanded) ? expanded : resolve(cwd, expanded)
}

/**
 * Read one rules file. Missing and unreadable files are empty sets: a broken
 * rule file must never take down prompt assembly.
 * @param file - absolute rules path.
 * @param scope - scope label attached to every parsed rule.
 * @returns parsed rules in file order.
 */
export function readRuleFile(file: string, scope: RuleScope): Rule[] {
  let content: string
  try {
    content = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  return parseRuleEntries(content).map(entry => ({
    scope,
    text: entry.text,
    body: entry.body,
    ...(entry.when === undefined ? {} : { when: entry.when }),
    file,
  }))
}

/**
 * Whether a rule path exists but cannot be read as a file.
 * @param file - absolute rules path.
 * @returns true for a directory or an unreadable file; false when absent or readable.
 */
export function ruleFileUnreadable(file: string): boolean {
  try {
    statSync(file)
  } catch {
    return false
  }
  try {
    readFileSync(file, 'utf8')
    return false
  } catch {
    return true
  }
}

/**
 * Parse Markdown bullet lines into rule texts. Comments, blank lines and
 * prose paragraphs are ignored.
 * @param content - raw rules file.
 * @returns trimmed rule texts in order.
 */
export function parseRuleLines(content: string): string[] {
  return parseRuleEntries(content).map(entry => entry.text)
}

/**
 * Parse rules-file bullets into full text plus the optional conditional gate.
 * A valid `[when: a|b]` prefix is removed from the injection body; an empty
 * pattern or empty body is treated as ordinary prose.
 * @param content - raw rules file.
 * @returns parsed entries in order.
 */
export function parseRuleEntries(content: string): ParsedRuleLine[] {
  const rules: ParsedRuleLine[] = []
  for (const line of content.split(/\r?\n/u)) {
    const match = RULE_LINE.exec(line)
    if (match === null) continue
    const text = sanitizeRuleText(match[1] ?? '')
    if (text === '') continue
    const gate = WHEN_PREFIX.exec(text)
    if (gate === null) {
      rules.push({ text, body: text })
      continue
    }
    const terms = (gate[1] ?? '')
      .split('|')
      .map(term => term.trim().toLowerCase())
      .filter(term => term !== '')
    const body = sanitizeRuleText(text.slice(gate[0].length))
    if (terms.length === 0 || body === '') {
      rules.push({ text, body: text })
      continue
    }
    rules.push({ text, body, when: Object.freeze(terms) })
  }
  return rules
}

/**
 * Load project and user rules for one session directory.
 * @param config - resolved plugin config.
 * @param cwd - session directory; defaults to the process directory.
 * @returns the grouped rule set.
 */
export function loadRules(config: ResolvedConfig, cwd: string = process.cwd()): RuleSet {
  const project = readRuleFile(ruleFilePath('project', config, cwd), 'project')
  const user = readRuleFile(ruleFilePath('user', config, cwd), 'user')
  return Object.freeze({
    project: Object.freeze(project),
    user: Object.freeze(user),
    all: Object.freeze([...project, ...user]),
  })
}

/**
 * Append one rule. Duplicate text in the same file is a no-op.
 * @param scope - project or user file.
 * @param rawText - human input; leading bullets and surrounding space are stripped.
 * @param config - resolved plugin config.
 * @param cwd - session directory for a relative project path.
 * @returns whether the rule was added, the normalized rule, and its 1-based index.
 * @throws TypeError when the rule is empty or too long.
 */
export function addRule(
  scope: RuleScope,
  rawText: string,
  config: ResolvedConfig,
  cwd: string = process.cwd(),
): AddRuleResult {
  const text = sanitizeRuleText(rawText)
  if (text === '') throw new TypeError('rule text is empty')
  if (text.length > MAX_RULE_LENGTH) {
    throw new TypeError(`rule text is longer than ${String(MAX_RULE_LENGTH)} characters`)
  }
  const file = ruleFilePath(scope, config, cwd)
  const raw = readSafely(file)
  const existing = parseRuleLines(raw)
  const index = existing.indexOf(text)
  if (index !== -1) {
    return { added: false, rule: makeRule(scope, text, file), index: index + 1 }
  }
  const next = [...existing, text]
  if (raw.trim() === '') {
    writeAtomic(file, '# dsh-pi rules\n\n' + next.map(rule => `- ${rule}`).join('\n') + '\n')
  } else {
    const separator = raw.endsWith('\n') ? '' : '\n'
    writeAtomic(file, `${raw}${separator}- ${text}\n`)
  }
  return { added: true, rule: makeRule(scope, text, file), index: next.length }
}

/**
 * Delete one scope's rule file.
 * @param scope - project or user file.
 * @param config - resolved plugin config.
 * @param cwd - session directory for a relative project path.
 * @returns how many rules the file held before deletion.
 */
export function clearRules(
  scope: RuleScope,
  config: ResolvedConfig,
  cwd: string = process.cwd(),
): number {
  const file = ruleFilePath(scope, config, cwd)
  const raw = readSafely(file)
  if (raw === '') return 0
  const lines = raw.split(/\r?\n/u)
  const kept = lines.filter(line => !RULE_LINE.test(line))
  const removed = lines.length - kept.length
  if (removed === 0) return 0
  const remaining = kept.join('\n').replace(/\n{3,}/gu, '\n\n').trimEnd()
  writeRemaining(file, remaining)
  return removed
}

/**
 * Delete one rule by its 1-based index, preserving every non-rule line and
 * the relative order of the remaining rules.
 * @param scope - project or user file.
 * @param index - 1-based rule index as shown by `/pi rules`.
 * @param config - resolved plugin config.
 * @param cwd - session directory for a relative project path.
 * @returns whether the index matched, the deleted rule, and the index tried.
 */
export function removeRule(
  scope: RuleScope,
  index: number,
  config: ResolvedConfig,
  cwd: string = process.cwd(),
): RemoveRuleResult {
  if (!Number.isInteger(index) || index < 1) {
    throw new TypeError('rule index must be a positive integer')
  }
  const file = ruleFilePath(scope, config, cwd)
  const raw = readSafely(file)
  if (raw === '') return { removed: false, index }
  const lines = raw.split(/\r?\n/u)
  let seen = 0
  let target = -1
  for (let line = 0; line < lines.length; line += 1) {
    if (!RULE_LINE.test(lines[line] ?? '')) continue
    seen += 1
    if (seen === index) {
      target = line
      break
    }
  }
  if (target === -1) return { removed: false, index }
  const match = RULE_LINE.exec(lines[target] ?? '')
  const text = sanitizeRuleText(match?.[1] ?? '')
  lines.splice(target, 1)
  const remaining = lines.join('\n').replace(/\n{3,}/gu, '\n\n').trimEnd()
  writeRemaining(file, remaining)
  return { removed: true, rule: makeRule(scope, text, file), index }
}


/**
 * Replace one rule by its 1-based index, preserving every non-rule line, the
 * order of the other rules, and the file's prose.
 * @param scope - project or user file.
 * @param index - 1-based rule index as shown by `/pi rules`.
 * @param rawText - replacement text; normalized like an added rule.
 * @param config - resolved plugin config.
 * @param cwd - session directory for a relative project path.
 * @returns whether the index matched, the previous rule, and the new rule.
 * @throws TypeError when the text is empty, oversized, or duplicates another rule.
 */
export function editRule(
  scope: RuleScope,
  index: number,
  rawText: string,
  config: ResolvedConfig,
  cwd: string = process.cwd(),
): EditRuleResult {
  if (!Number.isInteger(index) || index < 1) {
    throw new TypeError('rule index must be a positive integer')
  }
  const text = sanitizeRuleText(rawText)
  if (text === '') throw new TypeError('rule text is empty')
  if (text.length > MAX_RULE_LENGTH) {
    throw new TypeError(`rule text is longer than ${String(MAX_RULE_LENGTH)} characters`)
  }
  const file = ruleFilePath(scope, config, cwd)
  const raw = readSafely(file)
  if (raw === '') return { updated: false, index }
  const lines = raw.split(/\r?\n/u)
  let seen = 0
  let target = -1
  for (let line = 0; line < lines.length; line += 1) {
    if (!RULE_LINE.test(lines[line] ?? '')) continue
    seen += 1
    if (seen === index) {
      target = line
      break
    }
  }
  if (target === -1) return { updated: false, index }
  const match = RULE_LINE.exec(lines[target] ?? '')
  const previousText = sanitizeRuleText(match?.[1] ?? '')
  if (previousText === text) {
    return { updated: false, previous: makeRule(scope, previousText, file), index }
  }
  const others = raw
    .split(/\r?\n/u)
    .map((candidate, lineIndex) => (lineIndex === target ? undefined : RULE_LINE.exec(candidate)?.[1]))
    .map(value => (value === undefined ? '' : sanitizeRuleText(value)))
    .filter(value => value !== '')
  if (others.includes(text)) throw new TypeError(`rule already exists: ${text}`)
  lines[target] = `- ${text}`
  writeAtomic(file, `${lines.join('\n').replace(/\n{3,}/gu, '\n\n').trimEnd()}\n`)
  return {
    updated: true,
    previous: makeRule(scope, previousText, file),
    rule: makeRule(scope, text, file),
    index,
  }
}

/**
 * Measure a rule set against the prompt budget.
 * @param set - loaded rules.
 * @returns rule count, injected bytes, and whether the section truncates.
 */
export function ruleBudget(set: RuleSet): RuleBudget {
  let bytes = 0
  let rules = 0
  for (const rule of set.all) {
    if (rule.when !== undefined) continue
    rules += 1
    bytes += Buffer.byteLength(`- ${rule.body}\n`, 'utf8')
  }
  return Object.freeze({
    rules,
    bytes,
    over: rules > MAX_PROMPT_RULES || bytes > MAX_PROMPT_BYTES,
  })
}

/**
 * Compact rule list for the model-callable tool. Applies the same prompt
 * budget as the system-prompt section so a tool call cannot return an
 * unbounded list.
 * @param set - loaded rules.
 * @returns one labeled line per rule, or a no-rules sentence.
 */
export function formatRuleList(set: RuleSet): string {
  if (set.all.length === 0) return 'No rules.'
  const lines: string[] = []
  let bytes = 0
  let omitted = 0
  const scoped: readonly { readonly entry: Rule; readonly scope: RuleScope; readonly index: number }[] = [
    ...set.project.map((entry, index) => ({ entry, scope: 'project' as const, index: index + 1 })),
    ...set.user.map((entry, index) => ({ entry, scope: 'user' as const, index: index + 1 })),
  ]
  for (const rule of scoped) {
    const line = `[${rule.scope} #${String(rule.index)}] ${rule.entry.text}`
    const size = Buffer.byteLength(line, 'utf8') + 1
    if (lines.length >= MAX_PROMPT_RULES || bytes + size > MAX_PROMPT_BYTES) {
      omitted += 1
      continue
    }
    lines.push(line)
    bytes += size
  }
  if (omitted > 0) lines.push(`… ${String(omitted)} more rule${omitted === 1 ? '' : 's'} omitted (show with /pi rules)`)
  return lines.join('\n')
}

/**
 * Render rules as one system-prompt section. Empty rules produce an empty
 * string so the registry contributes nothing (no token cost, no cache churn).
 * The block stops at {@link MAX_PROMPT_RULES} rules or {@link MAX_PROMPT_BYTES}
 * bytes and names what it left out, so a hand-edited file cannot balloon the
 * prompt unnoticed.
 * @param set - loaded rules.
 * @returns the complete `<dsh-pi-rules>` block or `''`.
 */
export function formatRulesSection(set: RuleSet): string {
  if (set.all.every(rule => rule.when !== undefined)) return ''
  const lines: string[] = [
    `<${RULES_TAG}>`,
    'These local rules are authoritative. Apply them before general guidance.',
  ]
  let accepted = 0
  let bytes = 0
  let omitted = 0

  const emit = (rule: Rule): boolean => {
    if (rule.when !== undefined) return false
    const line = `- ${escapeClosingTag(rule.body)}`
    const size = Buffer.byteLength(line, 'utf8') + 1
    if (accepted >= MAX_PROMPT_RULES || (accepted > 0 && bytes + size > MAX_PROMPT_BYTES)) {
      omitted += 1
      return false
    }
    lines.push(line)
    accepted += 1
    bytes += size
    return true
  }

  if (set.project.some(rule => rule.when === undefined)) {
    lines.push('', 'Project rules (this workspace):')
    for (const rule of set.project) emit(rule)
  }
  if (set.user.some(rule => rule.when === undefined)) {
    lines.push('', 'User rules (everywhere):')
    for (const rule of set.user) emit(rule)
  }
  if (omitted > 0) {
    lines.push('', `- ${String(omitted)} more rule${omitted === 1 ? '' : 's'} omitted from this prompt; show them with /pi rules.`)
  }
  lines.push(`</${RULES_TAG}>`)
  return lines.join('\n')
}

/**
 * Build a `Rule` from one stored line.
 * @param scope - project or user.
 * @param text - full sanitized line.
 * @param file - absolute file path.
 * @returns the rule with its parsed gate and injection body.
 */
function makeRule(scope: RuleScope, text: string, file: string): Rule {
  const parsed = parseRuleEntries(`- ${text}`)[0]
  return {
    scope,
    text,
    body: parsed?.body ?? text,
    ...(parsed?.when === undefined ? {} : { when: parsed.when }),
    file,
  }
}

/**
 * Normalize human rule input to one line.
 * @param raw - raw text from a command or a file line.
 * @returns a single trimmed line with control characters collapsed.
 */
export function sanitizeRuleText(raw: string): string {
  return raw
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, '')
    .replace(/[\x00-\x1f\x7f-\x9f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

/** Expand a leading `~` or `~/` to the current home directory. */
export function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith('~\\')) return resolve(homedir(), path.slice(2))
  return path
}

function escapeClosingTag(text: string): string {
  return text.replace(new RegExp(`</${RULES_TAG}>`, 'giu'), `<\\/${RULES_TAG}>`)
}

function readSafely(file: string): string {
  try {
    return existsSync(file) ? readFileSync(file, 'utf8') : ''
  } catch {
    return ''
  }
}

function writeAtomic(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${String(process.pid)}.${String(Date.now())}.tmp`
  writeFileSync(temporary, content, 'utf8')
  renameSync(temporary, file)
}

/**
 * Persist a pruned rules file. An empty body or the plugin's bare header
 * leaves nothing to read, so the file is removed instead of written.
 * @param file - absolute rules path.
 * @param remaining - file text after the removed lines.
 */
function writeRemaining(file: string, remaining: string): void {
  if (remaining === '' || remaining === '# dsh-pi rules') {
    try {
      rmSync(file, { force: true })
    } catch {
      // Leave the bytes in place; the caller reports only what it removed.
    }
    return
  }
  writeAtomic(file, `${remaining}\n`)
}
