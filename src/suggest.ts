/**
 * Nearest-name lookup shared by the `/dsh` command surface and the terminal's
 * unknown-command notices. Keeping it here means one distance rule and one
 * ranking order for every "did you mean" message in the package.
 * @module dsh-pi/suggest
 */

/**
 * Bounded Levenshtein distance between two already-lowercased strings.
 *
 * The bound stops the row scan once every cell exceeds `limit`, so a long
 * unrelated candidate costs about one row rather than a full matrix.
 *
 * @param left - lowercased needle.
 * @param right - lowercased candidate.
 * @param limit - largest distance the caller will accept.
 * @returns the edit distance, or `limit + 1` when it is certainly larger.
 */
function boundedDistance(left: string, right: string, limit: number): number {
  if (Math.abs(left.length - right.length) > limit) return limit + 1
  let previous: number[] = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current: number[] = [leftIndex]
    let rowMinimum = leftIndex
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const substitution = previous[rightIndex - 1]! + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1)
      const insertion = current[rightIndex - 1]! + 1
      const deletion = previous[rightIndex]! + 1
      const value = Math.min(substitution, insertion, deletion)
      current.push(value)
      rowMinimum = Math.min(rowMinimum, value)
    }
    if (rowMinimum > limit) return limit + 1
    previous = current
  }
  return previous[right.length]!
}

/**
 * The edit distance a typed word must stay inside to be treated as a typo of a
 * candidate. Longer words tolerate one more transposition; short words tolerate
 * one edit so a two-letter prefix does not match half the catalog.
 *
 * @param length - length of the typed word.
 * @returns the inclusive distance limit.
 */
function typoBudget(length: number): number {
  return Math.max(1, Math.min(3, Math.floor(length / 2)))
}

/**
 * Rank candidate names by how close they are to a typed word.
 *
 * Candidates equal to the input are ignored: callers only ask after an exact
 * lookup failed, and echoing the typed word is never a correction. Results are
 * ordered by distance and then alphabetically so repeated typos produce a
 * stable message.
 *
 * @param input - the word the user typed.
 * @param candidates - names that would have been accepted.
 * @param limit - maximum suggestions to return (default 2).
 * @returns the closest names, or an empty array when nothing is close enough.
 */
export function closestMatches(
  input: string,
  candidates: Iterable<string>,
  limit = 2,
): string[] {
  const needle = input.trim().toLowerCase()
  if (needle === '') return []
  const budget = typoBudget(needle.length)
  const scored: { name: string; distance: number }[] = []
  for (const candidate of new Set(candidates)) {
    const normalized = candidate.toLowerCase()
    if (normalized === needle) continue
    const distance = boundedDistance(needle, normalized, budget)
    if (distance <= budget) scored.push({ name: candidate, distance })
  }
  scored.sort((left, right) => left.distance - right.distance
    || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
  return scored.slice(0, Math.max(1, limit)).map(entry => entry.name)
}

/**
 * Join names into a readable choice list: `a`, `a or b`, `a, b or c`.
 *
 * @param names - names to join.
 * @returns the joined phrase, or an empty string for no names.
 */
export function joinChoices(names: readonly string[]): string {
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]!
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]!}`
}
