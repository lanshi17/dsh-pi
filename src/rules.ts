/**
 * Project and user rules: the persistent, human-edited constraints dsh-pi
 * injects into the system prompt. The file format is intentionally plain
 * Markdown bullets so a user can edit it without the plugin.
 *
 * @module dsh-pi/rules
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { ResolvedConfig } from './config.js'

/** Which rule file a rule belongs to. */
export type RuleScope = 'project' | 'user'

/** One parsed rule. */
export interface Rule {
  readonly scope: RuleScope
  readonly text: string
  /** Absolute path of the file the rule was read from. */
  readonly file: string
}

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

/** Longest accepted rule, in characters. */
export const MAX_RULE_LENGTH = 500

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
  return parseRuleLines(content).map(text => ({ scope, text, file }))
}

/**
 * Parse Markdown bullet lines into rule texts. Comments, blank lines and
 * prose paragraphs are ignored.
 * @param content - raw rules file.
 * @returns trimmed rule texts in order.
 */
export function parseRuleLines(content: string): string[] {
  const rules: string[] = []
  for (const line of content.split(/\r?\n/u)) {
    const match = RULE_LINE.exec(line)
    if (match === null) continue
    const text = sanitizeRuleText(match[1] ?? '')
    if (text !== '') rules.push(text)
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
    return { added: false, rule: { scope, text, file }, index: index + 1 }
  }
  const next = [...existing, text]
  if (raw.trim() === '') {
    writeAtomic(file, '# dsh-pi rules\n\n' + next.map(rule => `- ${rule}`).join('\n') + '\n')
  } else {
    const separator = raw.endsWith('\n') ? '' : '\n'
    writeAtomic(file, `${raw}${separator}- ${text}\n`)
  }
  return { added: true, rule: { scope, text, file }, index: next.length }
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
  if (remaining === '' || remaining === '# dsh-pi rules') {
    try {
      rmSync(file, { force: true })
    } catch {
      // Leave the bytes in place; the caller reports only what it removed.
    }
  } else {
    writeAtomic(file, `${remaining}\n`)
  }
  return removed
}


/**
 * Compact rule list for the model-callable tool.
 * @param set - loaded rules.
 * @returns one labeled line per rule, or a no-rules sentence.
 */
export function formatRuleList(set: RuleSet): string {
  if (set.all.length === 0) return 'No rules.'
  return [...set.project.map(rule => `[project] ${rule.text}`), ...set.user.map(rule => `[user] ${rule.text}`)].join('\n')
}

/**
 * Render rules as one system-prompt section. Empty rules produce an empty
 * string so the registry contributes nothing (no token cost, no cache churn).
 * @param set - loaded rules.
 * @returns the complete `<dsh-pi-rules>` block or `''`.
 */
export function formatRulesSection(set: RuleSet): string {
  if (set.all.length === 0) return ''
  const lines: string[] = [
    `<${RULES_TAG}>`,
    'These local rules are authoritative. Apply them before general guidance.',
  ]
  if (set.project.length > 0) {
    lines.push('', 'Project rules (this workspace):')
    for (const rule of set.project) lines.push(`- ${escapeClosingTag(rule.text)}`)
  }
  if (set.user.length > 0) {
    lines.push('', 'User rules (everywhere):')
    for (const rule of set.user) lines.push(`- ${escapeClosingTag(rule.text)}`)
  }
  lines.push(`</${RULES_TAG}>`)
  return lines.join('\n')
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
