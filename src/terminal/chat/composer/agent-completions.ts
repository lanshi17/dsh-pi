/**
 * `/dsh-agents send|show|interrupt <target>` completion over the live subagent
 * roster. The host command resolves the same `path`/`name`/`label`/id order, so
 * a completed target is accepted without a second lookup rule.
 * @module dsh-pi/terminal/chat/agent-completions
 */

import type { ArgumentSuggestion } from '../../core/slash.ts'

/** Roster fields completion reads; structural so it accepts the host rows. */
export interface SubagentCompletionRow {
  readonly id: string | number
  readonly kind?: string
  readonly path?: string
  readonly name?: string
  readonly label?: string
  readonly activity?: string
  readonly mode?: string
}

/** Short id fallback when a row carries no name, label or path. */
function shortId(id: string | number): string {
  const value = String(id)
  return value.length <= 12 ? value : value.slice(0, 12)
}

/** The address `/dsh-agents` accepts for one roster row. */
function targetName(row: SubagentCompletionRow): string {
  return row.path ?? row.name ?? row.label ?? shortId(row.id)
}

/**
 * Complete a subagent target after `send`, `show` or `interrupt`.
 *
 * @param rows - live descendant rows, diagnostics included.
 * @param verb - the command verb already typed.
 * @param partial - the partial target typed after the verb.
 * @returns suggestions whose value replaces the whole `verb <target>` argument;
 *   no rows once the user has moved on to the message text.
 */
export function subagentTargetCompletions(
  rows: readonly SubagentCompletionRow[],
  verb: string,
  partial: string,
): ArgumentSuggestion[] {
  // A trailing space (or any further word) means the target is settled and the
  // rest of the line is message text, not another name.
  if (partial !== partial.trim() || partial.trim().includes(' ')) return []
  const needle = partial.trim().toLowerCase()
  const seen = new Set<string>()
  const names: { name: string; row: SubagentCompletionRow }[] = []
  for (const row of rows) {
    if (row.kind !== undefined && row.kind !== 'child') continue
    const name = targetName(row)
    if (name === '' || seen.has(name)) continue
    if (needle !== '' && !name.toLowerCase().startsWith(needle)) continue
    seen.add(name)
    names.push({ name, row })
  }
  names.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
  return names.slice(0, 20).map(({ name, row }) => {
    const activity = row.activity ?? 'unknown'
    const mode = row.mode === undefined ? '' : ` · ${row.mode}`
    return {
      value: `${verb} ${name} `,
      label: name,
      description: `${activity}${mode} · ${shortId(row.id)}`,
    }
  })
}
