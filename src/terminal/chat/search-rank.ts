/**
 * Shared fuzzy retrieval for model and provider search surfaces.
 *
 * Matching and tokenization come from pi-tui's fuzzy matcher. This module adds
 * field priorities, exact/prefix boosts and stable catalog-order tie-breaking
 * so pickers, completions and the route form rank the same query consistently.
 *
 * @module dsh-pi/terminal/chat/search-rank
 */

import { fuzzyMatch } from '#omp-tui'

/** One searchable projection of a candidate. */
export interface SearchField {
  /** Text exposed to fuzzy matching. */
  readonly text: string
  /** Priority penalty added to the fuzzy score; lower is better. */
  readonly penalty?: number
}

/** A model-like candidate shared by the picker, completions and route form. */
export interface SearchableModel {
  readonly provider: string
  readonly model: string
  readonly modelName: string
  readonly description?: string
}

const EXACT_BONUS = 600
const PREFIX_BONUS = 300
const COMBINED_PENALTY = 60

/** Normalize text the way pi-tui's matcher splits it into searchable words. */
function searchTokens(value: string): string[] {
  const normalized = value
    .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Mark}\p{Number}]+/gu, ' ')
    .trim()
  return normalized === '' ? [] : normalized.split(/\s+/u)
}

/**
 * Normalize text the way pi-tui's matcher does, then remove separators so an
 * id, display name and query can be compared for exact or prefix agreement.
 */
function compactText(value: string): string {
  return searchTokens(value).join('')
}

/** Whether every character of `needle` occurs in order inside `haystack`. */
function isSubsequence(needle: string, haystack: string): boolean {
  let matched = 0
  for (const character of haystack) {
    if (character !== needle[matched]) continue
    matched += 1
    if (matched === needle.length) return true
  }
  return false
}

/**
 * Rank items by fuzzy relevance while preserving catalog order for ties.
 *
 * Exact and prefix matches against a field outrank a fuzzy hit inside another
 * field. Multi-token queries may also span fields (provider + model, id +
 * keyword), which is why the combined projection is scored when a candidate
 * exposes more than one field.
 *
 * @param items - candidates in stable catalog order.
 * @param query - user-typed search text.
 * @param fields - prioritized searchable projections for one candidate.
 * @returns matching items, best first.
 */
export function rankSearch<T>(
  items: readonly T[],
  query: string,
  fields: (item: T) => readonly SearchField[],
): T[] {
  const trimmed = query.trim()
  const queryTokens = searchTokens(trimmed)
  const queryCompact = compactText(trimmed)
  if (queryCompact === '') return [...items]
  const ranked: { item: T; score: number; index: number }[] = []
  for (const [index, item] of items.entries()) {
    const candidates = fields(item).filter(field => field.text !== '')
    if (candidates.length === 0) continue
    const compacts = candidates.map(field => compactText(field.text))
    // pi-tui tolerates a query token extending a candidate word by up to two
    // characters. Keep that tolerance only when the candidate actually carries
    // the query's characters, so nonsense like `zzz` does not match `Z.AI`.
    if (!queryTokens.every(token => compacts.some(compact => isSubsequence(token, compact)))) continue
    let best: number | undefined
    for (const [fieldIndex, field] of candidates.entries()) {
      const match = fuzzyMatch(trimmed, field.text)
      if (!match.matches) continue
      let score = match.score + (field.penalty ?? 0)
      const fieldCompact = compacts[fieldIndex] ?? ''
      if (fieldCompact === queryCompact) score -= EXACT_BONUS
      else if (fieldCompact.startsWith(queryCompact)) score -= PREFIX_BONUS
      if (best === undefined || score < best) best = score
    }
    if (candidates.length > 1) {
      const combined = fuzzyMatch(trimmed, candidates.map(field => field.text).join(' '))
      if (combined.matches) {
        const score = combined.score + COMBINED_PENALTY
        if (best === undefined || score < best) best = score
      }
    }
    if (best !== undefined) ranked.push({ item, score: best, index })
  }
  ranked.sort((left, right) => left.score - right.score || left.index - right.index)
  return ranked.map(entry => entry.item)
}

/**
 * Searchable fields of a model route, from most to least authoritative.
 * @param choice - one advertised provider/model route.
 * @returns fields for {@link rankSearch} or {@link rankModelChoices}.
 */
export function modelSearchFields(choice: SearchableModel): SearchField[] {
  return [
    { text: `${choice.provider}/${choice.model}`, penalty: 0 },
    { text: choice.model, penalty: 60 },
    { text: choice.provider, penalty: 80 },
    { text: choice.modelName, penalty: 1200 },
    { text: choice.description ?? '', penalty: 1600 },
  ]
}

/**
 * Rank model choices by route, model id, display name and description.
 * @param choices - advertised routes in catalog order.
 * @param query - user-typed filter or completion prefix.
 * @returns matching choices, best first.
 */
export function rankModelChoices<T extends SearchableModel>(
  choices: readonly T[],
  query: string,
): T[] {
  return rankSearch(choices, query, modelSearchFields)
}

/**
 * Rank bare model ids advertised by one gateway.
 * @param models - model ids in gateway order.
 * @param query - user-typed model filter.
 * @returns matching model ids, best first.
 */
export function rankModelIds(models: readonly string[], query: string): string[] {
  return rankSearch(models, query, model => [{ text: model }])
}
