/**
 * Soft service lookup. Cordis `ctx.get(name, false)` returns undefined for a
 * missing service; a throwing context proxy is treated the same way so a
 * plugin never fails boot because an optional seam is absent.
 *
 * @module dsh-pi/services
 */

import type { Context } from '@deepseek-ai/cordis'

/** Read an optional service; ctx is active context; name is service name; returns the service or undefined. */
export function getService<T>(ctx: Context, name: string): T | undefined {
  try {
    return ctx.get(name, false) as T | undefined
  } catch {
    return undefined
  }
}

/** Run a callback once an optional service is available; direct path runs in the plugin's own activation, otherwise ctx.inject gates readiness and defers lookup to a microtask; ctx is the plugin activation context; name is service name; callback is registration body. */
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
