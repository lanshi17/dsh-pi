/**
 * Skill catalog filtering and rendering for `/skills`, `/skills search <query>`
 * and `/skills installed`.
 *
 * The subcommand shape mirrors omp's `/skills`, but every verb resolves against
 * the local DSH registry: there is no remote registry to install from, so a
 * query narrows the discovered catalog instead of hitting a network index.
 * @module dsh-pi/terminal/chat/skill-search
 */

/** The columns `/skills` renders from a registry summary. */
export interface SkillListEntry {
  readonly name: string
  readonly description: string
  readonly source: string
}

export interface SkillListingOptions {
  /** Blank when listing everything; otherwise every term must occur in the row. */
  readonly query?: string
  /** False when discovery stopped early, so the count is a lower bound. */
  readonly complete: boolean
}

/** What `/skills …` asked for; the caller owns the registry round trip. */
export type SkillRequest =
  | { readonly kind: 'list' }
  | { readonly kind: 'search'; readonly query: string }
  | { readonly kind: 'usage' }
  | { readonly kind: 'unsupported'; readonly verb: string }
  | { readonly kind: 'load'; readonly name: string; readonly instructions: string }

/**
 * omp verbs that need its remote registry (skills.omp.sh) or its managed
 * learned-skill store; DSH resolves skills from local roots only.
 */
export const SKILL_UNSUPPORTED_VERBS: readonly string[] = ['install', 'update', 'learned', 'forget']

/**
 * Split `/skills` arguments into a verb or a skill name.
 *
 * `search` and `installed` are verbs, so a skill that happens to be named
 * either one is unreachable by name; omp's registry-only verbs are reported as
 * unsupported instead of being looked up as skills; every other first token
 * stays a name, which keeps `/skills <name> [instructions]` working unchanged.
 */
export function parseSkillRequest(raw: string): SkillRequest {
  const trimmed = raw.trim()
  const separator = /[\s\[]/u.exec(trimmed)
  const first = separator === null ? trimmed : trimmed.slice(0, separator.index)
  const rest = separator === null ? '' : trimmed.slice(separator.index).trim()
  const verb = first.toLowerCase()
  switch (verb) {
    case '':
      return { kind: 'list' }
    case 'search':
      return rest === '' ? { kind: 'usage' } : { kind: 'search', query: rest }
    case 'installed':
      return { kind: 'list' }
    default:
      if (SKILL_UNSUPPORTED_VERBS.includes(verb)) return { kind: 'unsupported', verb }
      return { kind: 'load', name: first, instructions: rest }
  }
}

/** Split a `/skills search` query into lowercased terms; blank query means no filter. */
export function skillSearchTerms(query: string | undefined): string[] {
  if (query === undefined) return []
  return query.toLowerCase().split(/\s+/u).filter(term => term !== '')
}

/**
 * Keep rows whose name, description or source contains every term.
 *
 * Terms are ANDed so `search docker build` narrows instead of widening; an
 * empty term list keeps every row.
 */
export function searchSkills(
  rows: readonly SkillListEntry[],
  query: string | undefined,
): SkillListEntry[] {
  const terms = skillSearchTerms(query)
  if (terms.length === 0) return [...rows]
  return rows.filter((row) => {
    const haystack = `${row.name}\n${row.description}\n${row.source}`.toLowerCase()
    return terms.every(term => haystack.includes(term))
  })
}

/**
 * Render the matched rows as one notice; the caller has already decided the
 * list is non-empty and owns the notice tone.
 */
export function formatSkillRows(
  rows: readonly SkillListEntry[],
  options: SkillListingOptions,
): string {
  const query = options.query?.trim()
  const skipped = options.complete ? '' : ', discovery incomplete'
  const heading = query === undefined || query === ''
    ? `Skills (${String(rows.length)}${skipped}) · /skills <name> loads one, /skills search <query> narrows`
    : `Skills matching "${query}" (${String(rows.length)}${skipped}) · /skills <name> loads one`
  const lines = [heading]
  for (const row of rows) {
    const description = row.description === '' ? '' : ` · ${row.description}`
    lines.push(`  ${row.name} — ${row.source}${description}`)
  }
  return lines.join('\n')
}
