/**
 * Cached rule/memory counts for the Pi Hub and the `π` footer field.
 *
 * Both surfaces re-render on a timer (the Hub ticks once per second while it
 * is visible), and each read used to hit up to four files synchronously. This
 * reader loads both counts together, reuses them for a short TTL so external
 * edits still appear, and lets the owning row invalidate immediately when a
 * command or settings edit reports a change.
 *
 * @module dsh-pi/tui/counts
 */

/** One cached count pair. */
export interface TuiCounts {
  readonly rules: number
  readonly memory: number
}

/** Inputs the reader closes over. */
export interface CountReaderOptions {
  /** Directory whose rule and memory files are counted. */
  readonly cwd: () => string
  /** Total project + user rules for one directory. */
  readonly loadRules: (cwd: string) => number
  /** Total project + user memory entries for one directory. */
  readonly loadMemory: (cwd: string) => number
  /** Wall clock; defaults to `Date.now`. */
  readonly now?: () => number
  /** Reuse window; defaults to two seconds. `0` disables caching. */
  readonly ttlMs?: number
}

/** The live count reader. */
export interface CountReader {
  countRules(): number
  countMemory(): number
  /** Drop the cached pair; the next read reloads both files. */
  invalidate(): void
}

/**
 * Create a TTL-cached count reader.
 * @param options - cwd accessor, loaders, clock and TTL.
 * @returns a reader whose getters never throw for a bad count.
 */
export function createCountReader(options: CountReaderOptions): CountReader {
  const now = options.now ?? Date.now
  const ttl = options.ttlMs ?? 2_000
  let cached: { readonly cwd: string; readonly at: number; readonly counts: TuiCounts } | undefined
  const read = (): TuiCounts => {
    const cwd = safeCwd(options.cwd)
    const at = now()
    if (cached !== undefined && cached.cwd === cwd && ttl > 0 && at - cached.at < ttl) return cached.counts
    const counts = Object.freeze({
      rules: safeCount(() => options.loadRules(cwd)),
      memory: safeCount(() => options.loadMemory(cwd)),
    })
    cached = { cwd, at, counts }
    return counts
  }
  return {
    countRules: () => read().rules,
    countMemory: () => read().memory,
    invalidate: () => {
      cached = undefined
    },
  }
}

function safeCwd(reader: () => string): string {
  try {
    const cwd = reader()
    return typeof cwd === 'string' && cwd !== '' ? cwd : process.cwd()
  } catch {
    return process.cwd()
  }
}

function safeCount(reader: () => number): number {
  try {
    const value = reader()
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  } catch {
    return 0
  }
}
