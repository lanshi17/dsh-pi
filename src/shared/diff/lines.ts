/** Shared line-level diff operations used by transcript cards and commit attribution. */
import { createRequire } from 'node:module'
import { diffLines } from 'diff'

/** One contiguous run of unchanged, added, or removed lines. */
export interface DiffLineRun {
  /** Whether the run belongs to the old side, the new side, or both. */
  readonly op: 'equal' | 'added' | 'removed'
  /** Exact run text, keeping line terminators as the original package returns them. */
  readonly value: string
}

interface NativeLineDiff {
  diffLineRuns(oldText: string, newText: string, maxEditLength?: number): DiffLineRun[] | undefined
}

/**
 * Load the Rust accelerator when this checkout or build shipped it. Published
 * installs without the platform binary keep the TypeScript implementation.
 */
function loadNativeDiff(): NativeLineDiff | undefined {
  try {
    const loaded: unknown = createRequire(import.meta.url)('../../../rust/lines-rs/index.cjs')
    if (typeof loaded === 'object' && loaded !== null && 'diffLineRuns' in loaded
      && typeof loaded.diffLineRuns === 'function') {
      return loaded as NativeLineDiff
    }
  } catch {
    // Optional accelerator: fall through to the TypeScript implementation.
  }
  return undefined
}

const nativeDiff = loadNativeDiff()
const nativeDisabled = process.env.RUST_ANYTHING_MODE === 'old'
  || process.env.RUST_ANYTHING_UNIT_LINES === 'original'
  || process.env.RUST_ANYTHING_CASE !== undefined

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

/**
 * Compare two texts line by line.
 *
 * When `maxEditLength` is given, comparisons beyond that edit budget return
 * `undefined` instead of spending unbounded work, matching the previous
 * direct use of the `diff` package.
 *
 * @param oldText - base side of the comparison.
 * @param newText - edited side of the comparison.
 * @param maxEditLength - optional edit-distance budget.
 * @returns ordered runs, or `undefined` when the budget is exceeded.
 */
export function diffLineRuns(
  oldText: string,
  newText: string,
  maxEditLength?: number,
): DiffLineRun[] | undefined {
  if (nativeDiff !== undefined && !nativeDisabled) {
    return nativeDiff.diffLineRuns(oldText, newText, maxEditLength)
  }
  return diffLineRunsInTypeScript(oldText, newText, maxEditLength)
}
