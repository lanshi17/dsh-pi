/**
 * In-process record of the dsh-TUI contributions this plugin actually
 * registered.
 *
 * The host row and the TUI row are separate Cordis activations in one process.
 * `/pi doctor` runs in the host row, so a module-level record is the simplest
 * way to report what the TUI row managed to register — service presence alone
 * cannot tell a refused duplicate theme from a live one.
 *
 * @module dsh-pi/registry-state
 */

/** The TUI row's resolved config, shared for `/pi config` and `/pi doctor`. */
export interface TuiConfigSnapshot {
  readonly theme: boolean
  readonly statusField: boolean
  readonly hubPanel: boolean
  readonly commandTree: boolean
  readonly settingsSection: boolean
  readonly statsScene: boolean
}

/** What the TUI row currently owns. */
export interface ContributionState {
  /** The TUI row's effective config; absent before that row activates. */
  readonly config?: TuiConfigSnapshot
  /** Accepted runtime themes (0–6). */
  readonly themes: number
  /** Whether the Pi Hub panel is registered. */
  readonly hub: boolean
  /** Whether the optional `π` footer field is registered. */
  readonly footer: boolean
  /** Registered `dsh-pi` settings sections. */
  readonly settings: number
  /** Whether the `/pi` completion provider is registered. */
  readonly completion: boolean
  /** Whether the `/pi stats` full-screen scene is registered. */
  readonly scene: boolean
}

const EMPTY: ContributionState = Object.freeze({
  themes: 0,
  hub: false,
  footer: false,
  settings: 0,
  completion: false,
  scene: false,
})

let current: ContributionState = EMPTY

/**
 * Merge one registration update.
 * @param patch - fields that changed.
 */
export function setContributionState(patch: Partial<ContributionState>): void {
  current = Object.freeze({ ...current, ...patch })
}

/** Read the current state. */
export function contributionState(): ContributionState {
  return current
}

/** Reset every field; used by the TUI row's activation and tests. */
export function resetContributionState(): void {
  current = EMPTY
}
