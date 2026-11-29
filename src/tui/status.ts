/**
 * The `π` footer field. It carries the number of active rules and explains
 * itself on hover; in fullscreen it opens the Pi Hub.
 *
 * @module dsh-pi/tui/status
 */

import type { StatusServiceLike } from '../contracts.js'

/** Footer field key. */
export const STATUS_KEY = 'dsh-pi'

/** Live handle for a registered footer field. */
export interface StatusFieldHandle {
  refresh(): void
  dispose(): void
}

/**
 * Register the status field.
 * @param service - `ctx.tuiStatus`.
 * @param countRules - reads the current total rule count.
 * @param openHub - opens the Pi Hub when the field is clicked.
 * @returns the live handle, or undefined when the host refuses the field.
 */
export function registerStatusField(
  service: StatusServiceLike,
  countRules: () => number,
  openHub: () => boolean,
): StatusFieldHandle | undefined {
  let disposer: (() => void) | undefined
  let disposed = false

  const apply = (): boolean => {
    if (disposed) return false
    const count = safeCount(countRules)
    const text = count === 0 ? 'π' : `π ${String(count)}`
    const detail = count === 0
      ? 'dsh-pi · no rules · /pi rule <text>'
      : `dsh-pi · ${String(count)} rule${count === 1 ? '' : 's'} · /pi rules`
    try {
      const next = service.setField(STATUS_KEY, text, {
        slot: 'left-tail',
        tone: 'accent',
        maxCells: 10,
        detail,
        onClick: () => {
          openHub()
        },
      })
      disposer?.()
      disposer = next
      return true
    } catch {
      return false
    }
  }

  if (!apply()) return undefined
  return {
    refresh: () => {
      apply()
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      const current = disposer
      disposer = undefined
      current?.()
    },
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
