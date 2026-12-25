/**
 * Deferred module loading for the terminal's command surface.
 *
 * The first frame needs the editor, the transcript and the palette; it does
 * not need the marketplace, the debug bridge or the cast recorder. A module
 * behind this helper joins the graph on the keystroke that reaches it, and the
 * promise is kept so a second `/command` does not re-resolve it.
 *
 * A failed load is dropped, not cached: the next invocation retries the import
 * and reports its error through the caller's own `catch`, so a transient
 * failure never latches a command off for the rest of the session.
 *
 * @module dsh-pi/terminal/lazy
 */

/** Importer of one deferred module, memoized across invocations. */
export type LazyModule<Module> = () => Promise<Module>

/**
 * Wrap one dynamic import so its promise is created at most once.
 * @param load - the `import()` to run on first use.
 * @returns an importer that resolves to the module namespace.
 */
export function lazyModule<Module>(load: () => Promise<Module>): LazyModule<Module> {
  let pending: Promise<Module> | undefined
  return () => {
    if (pending === undefined) {
      pending = load().catch((error: unknown) => {
        pending = undefined
        throw error
      })
    }
    return pending
  }
}
