/**
 * Shared hotkey table for the terminal front door and its extensions.
 *
 * Built-in bindings and plugin bindings use the same registry and dispatch
 * order; a binding registered later with the same id replaces the earlier one
 * and disposing it restores the earlier binding.
 *
 * @module dsh-pi/terminal/chat/hotkey-registry
 */

/** One registered key binding. */
export interface HotkeyBinding {
  readonly id: string
  /** Human-readable key combination for `/hotkeys`. */
  readonly keys: string
  /** Human-readable action for `/hotkeys`. */
  readonly action: string
  /** Panel group title; defaults to `Extensions`. */
  readonly group?: string
  /** Higher priority dispatches first; extensions default above built-ins. */
  readonly priority?: number
  /** Whether this binding matches one input chunk. */
  match(data: string): boolean
  /** Run the action; return `false` to let later bindings try. */
  run(data: string): boolean | void
}

/** One `/hotkeys` group row source. */
export interface HotkeyGroupView {
  readonly title: string
  readonly items: readonly { readonly keys: string, readonly action: string }[]
}

/** Error sink for a failing extension binding. */
export type HotkeyErrorSink = (id: string, error: unknown) => void

/** Ordered table of input bindings with replacement and ownership tracking. */
export class HotkeyRegistry {
  private readonly bindings = new Map<string, HotkeyBinding>()

  constructor(private readonly onError: HotkeyErrorSink = () => {}) {}

  /**
   * Add or replace one binding.
   * @param binding - binding to register.
   * @returns a disposer that removes it or restores the replaced binding.
   */
  register(binding: HotkeyBinding): () => void {
    const previous = this.bindings.get(binding.id)
    this.bindings.set(binding.id, binding)
    return () => {
      if (this.bindings.get(binding.id) !== binding) return
      if (previous === undefined) this.bindings.delete(binding.id)
      else this.bindings.set(binding.id, previous)
    }
  }

  /**
   * Dispatch one input chunk to the first matching binding.
   * @param data - raw terminal input sequence.
   * @returns whether a binding consumed the input.
   */
  dispatch(data: string): boolean {
    const ordered = [...this.bindings.values()].sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0))
    for (const binding of ordered) {
      if (!binding.match(data)) continue
      try {
        if (binding.run(data) === false) continue
        return true
      } catch (error) {
        this.onError(binding.id, error)
        return true
      }
    }
    return false
  }

  /**
   * Bindings grouped for `/hotkeys` display.
   * @returns groups in registration order.
   */
  groups(): HotkeyGroupView[] {
    const buckets = new Map<string, { keys: string, action: string }[]>()
    for (const binding of this.bindings.values()) {
      const title = binding.group ?? 'Extensions'
      if (title === 'Built-in') continue
      const items = buckets.get(title) ?? []
      items.push({ keys: binding.keys, action: binding.action })
      buckets.set(title, items)
    }
    return [...buckets.entries()].map(([title, items]) => ({ title, items }))
  }
}
