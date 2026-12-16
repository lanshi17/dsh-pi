/**
 * Capability registry: provider-prioritized config discovery with source
 * metadata.
 *
 * The pattern is adopted from oh-my-pi's capability layer at bundle scale.
 * Instead of every loader hand-rolling "project wins over user, keep every
 * entry, report nothing about where an item came from", a capability says
 * what is being discovered and each provider says where one level of it
 * lives. The registry merges providers in priority order, shadows duplicates
 * on the capability's dedupe key, and attaches `_source` provenance to every
 * surviving item so diagnostics can answer "which file did this rule come
 * from" without reading loader source.
 *
 * Deliberate simplifications from oh-my-pi's version, matching the bundle's
 * real shape:
 *
 * - Providers are registered in code, not discovered from settings or plugin
 *   caches. The three built-in lanes (project / user / bundled) cover every
 *   current consumer.
 * - No settings-bound enable/disable switches. A provider that must not run
 *   is simply not registered by its caller.
 * - Loading is synchronous: every provider here reads local files, and the
 *   prompt-section builders that consume them are synchronous hot paths.
 *
 * The registry is internal to the bundle. If a fifth consumer never appears,
 * inlining it back is a valid endgame — the point is one audited precedence
 * implementation with provenance, not a framework.
 *
 * @module dsh-pi/capability
 */

/** Which configuration lane an item came from. */
export type SourceLevel = 'project' | 'user' | 'bundled'

/**
 * Provenance attached to every loaded item. `path` is absolute for file-backed
 * items and empty for synthetic ones (a bundled skill has a package-relative
 * path instead, still recorded here as its absolute package file).
 */
export interface SourceMeta {
  /** Provider id that loaded the item, e.g. `project`, `user`, `bundled`. */
  readonly provider: string
  /** Absolute source path (file or directory the item was read from). */
  readonly path: string
  /** Configuration lane, for display and precedence-aware tooling. */
  readonly level: SourceLevel
}

/** Context handed to every provider load. */
export interface LoadContext {
  /** Session working directory; project-level paths resolve against it. */
  readonly cwd: string
}

/** One provider's load outcome: items plus non-fatal warnings. */
export interface LoadResult<T> {
  readonly items: readonly T[]
  readonly warnings?: readonly string[]
}

/**
 * Where one lane of a capability lives. Higher priority loads first and wins
 * dedupe conflicts. Suggested lanes: project 100, user 50, bundled 10.
 */
export interface Provider<T> {
  /** Unique provider id within one capability, e.g. `project`. */
  readonly id: string
  /** Lane the provider reads, recorded on every item it yields. */
  readonly level: SourceLevel
  /** Higher loads first and shadows same-keyed lower-priority items. */
  readonly priority: number
  /** Read this lane. Missing files and empty lanes return empty, never throw. */
  load(ctx: LoadContext): LoadResult<T>
}

/**
 * What is being discovered. The dedupe key decides shadowing: the first
 * (highest-priority) item claiming a key survives and later same-keyed items
 * are moved to the shadowed list. Returning `undefined` opts the item out of
 * dedupe entirely — rules and memory use this because adjacent duplicates
 * across scopes are both meaningful.
 */
export interface Capability<T> {
  /** Capability id, e.g. `prompt-commands`. */
  readonly id: string
  /** Dedupe key for one item, or undefined to never shadow it. */
  key(item: T): string | undefined
  /**
   * Optional validation; a message means the item is dropped with a warning.
   * Runs before dedupe so an invalid item cannot claim a key.
   */
  validate?(item: T): string | undefined
}

/** One item with its provenance, as yielded in `items`. */
export type Sourced<T> = T & { readonly _source: SourceMeta }

/** One shadowed or surviving row in the diagnostic `all` list. */
export type ShadowRow<T> = Sourced<T> & { readonly shadowed: boolean }

/** Merged load outcome for one capability. */
export interface CapabilityResult<T> {
  /** Surviving items in provider-priority order, provenance attached. */
  readonly items: readonly Sourced<T>[]
  /** Every item including shadowed duplicates, for diagnostics. */
  readonly all: readonly ShadowRow<T>[]
  /** Non-fatal warnings from every provider plus validation drops. */
  readonly warnings: readonly string[]
  /** Ids of providers that contributed at least one surviving item. */
  readonly providers: readonly string[]
}

/**
 * Merge one capability across its providers.
 *
 * Providers run in descending priority. An item whose key was already claimed
 * is shadowed, not dropped: it stays visible in `all` so `/dsh doctor` can
 * report "the user-level `foo` command is shadowed by the project one"
 * instead of the item vanishing silently. Items dropped by validation are
 * not listed even there — they never existed as far as consumers care.
 *
 * @param capability - what is being discovered.
 * @param providers - lanes to read; ordering is normalized internally.
 * @param ctx - load context, currently just the session cwd.
 * @returns merged, provenance-attached items plus diagnostics.
 */
export function loadCapability<T>(
  capability: Capability<T>,
  providers: readonly Provider<T>[],
  ctx: LoadContext,
): CapabilityResult<T> {
  const ordered = [...providers].sort((left, right) => right.priority - left.priority)
  const items: Sourced<T>[] = []
  const all: ShadowRow<T>[] = []
  const warnings: string[] = []
  const contributing = new Set<string>()
  const claimed = new Set<string>()
  for (const provider of ordered) {
    let result: LoadResult<T>
    try {
      result = provider.load(ctx)
    } catch (error) {
      warnings.push(`${provider.id}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    if (result.warnings !== undefined) {
      for (const warning of result.warnings) warnings.push(`${provider.id}: ${warning}`)
    }
    for (const item of result.items) {
      if (capability.validate !== undefined) {
        const invalid = capability.validate(item)
        if (invalid !== undefined) {
          warnings.push(`${provider.id}: ${invalid}`)
          continue
        }
      }
      const key = capability.key(item)
      const shadowed = key !== undefined && claimed.has(key)
      if (key !== undefined) claimed.add(key)
      const row: ShadowRow<T> = Object.freeze({
        ...item,
        _source: Object.freeze({ provider: provider.id, path: sourcePath(item), level: provider.level }),
        shadowed,
      }) as ShadowRow<T>
      all.push(row)
      if (!shadowed) {
        items.push(row)
        contributing.add(provider.id)
      }
    }
  }
  return Object.freeze({
    items: Object.freeze(items),
    all: Object.freeze(all),
    warnings: Object.freeze(warnings),
    providers: Object.freeze([...contributing]),
  })
}

/**
 * Best-effort provenance path for one raw item. Providers may carry the file
 * path on a conventional `path`/`file` property; items without either record
 * an empty path and rely on the provider id plus level for provenance.
 */
function sourcePath(item: unknown): string {
  if (typeof item !== 'object' || item === null) return ''
  const record = item as Record<string, unknown>
  const value = record.path ?? record.file
  return typeof value === 'string' ? value : ''
}
