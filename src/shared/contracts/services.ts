/**
 * Soft service lookup. Cordis `ctx.get(name, false)` returns undefined for a
 * missing service; a throwing context proxy is treated the same way so a
 * plugin never fails boot because an optional seam is absent.
 *
 * @module dsh-pi/services
 */

import type { Context } from '@deepseek-ai/cordis'

/**
 * Read an optional service.
 * @param ctx - active context.
 * @param name - service name.
 * @returns the service or undefined.
 */
export function getService<T>(ctx: Context, name: string): T | undefined {
  try {
    return ctx.get(name, false) as T | undefined
  } catch {
    return undefined
  }
}

/**
 * Run a callback once an optional service is available.
 *
 * The direct path runs in the plugin's own activation, which is what the terminal's
 * caller-bound services require. When the service is not mounted yet, the
 * `ctx.inject` callback is used only as a readiness gate: the actual service
 * read and registration are deferred to a microtask, after the child
 * activation's context token has been restored. Calling a terminal service
 * synchronously from inside an inject callback makes it see that anonymous
 * child activation, and the host rejects the registration as non-plugin.
 *
 * @param ctx - the plugin activation context.
 * @param name - service name.
 * @param callback - registration body.
 */
export function whenService<T>(ctx: Context, name: string, callback: (service: T) => void): void {
  const service = getService<T>(ctx, name)
  if (service !== undefined) {
    callback(service)
    return
  }
  let fired = false
  ctx.inject([name], inner => {
    let disposed = false
    if (typeof inner.effect === 'function') inner.effect(() => () => { disposed = true })
    queueMicrotask(() => {
      if (fired || disposed) return
      const ready = getService<T>(ctx, name)
      if (ready !== undefined) {
        fired = true
        callback(ready)
      }
    })
  })
}
