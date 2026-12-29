/** Shared line-level diff operations used by transcript cards and commit attribution. */
import { diffLines } from 'diff'

/** One contiguous run of unchanged, added, or removed lines. */
export interface DiffLineRun {
  /** Whether the run belongs to the old side, the new side, or both. */
  readonly op: 'equal' | 'added' | 'removed'
  /** Exact run text, keeping line terminators as the original package returns them. */
  readonly value: string
}

function diffLineRunsInTypeScript(
  oldText: string,
  newText: string,
  maxEditLength?: number,
): DiffLineRun[] | undefined {
  const toRuns = (changes: readonly { added?: boolean; removed?: boolean; value: string }[]) =>
    changes.map(change => ({
      op: change.added ? 'added' as const : change.removed ? 'removed' as const : 'equal' as const,
      value: change.value,
    }))
  if (maxEditLength === undefined) return toRuns(diffLines(oldText, newText))
  const changes = diffLines(oldText, newText, { maxEditLength })
  return changes === undefined ? undefined : toRuns(changes)
}

/** Compare two texts line by line; when `maxEditLength` is given, comparisons beyond that edit budget return `undefined` instead of spending unbounded work, matching the previous direct use of the `diff` package; oldText is base side of the comparison; newText is edited side of the comparison; maxEditLength is optional edit-distance budget; returns ordered runs, or `undefined` when the budget is exceeded. */
export function diffLineRuns(
  oldText: string,
  newText: string,
  maxEditLength?: number,
): DiffLineRun[] | undefined {
  return diffLineRunsInTypeScript(oldText, newText, maxEditLength)
}
