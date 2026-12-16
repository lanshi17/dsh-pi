/**
 * In-process record of the terminal contributions the built-in front door
 * actually registered.
 *
 * The host row and the terminal row are separate Cordis activations in one process.
 * `/dsh doctor` runs in the host row, so a module-level record is the simplest
 * way to report what the TUI row managed to register — service presence alone
 * cannot tell a refused duplicate theme from a live one.
 *
 * @module dsh-pi/registry-state
 */

/** What the terminal row currently owns. */
export interface ContributionState {
  /** Whether the built-in terminal row is mounted and drawing. */
  readonly active: boolean
  /** Accepted runtime themes (0–6). */
  readonly themes: number
  /** Whether the DSH Hub panel is registered. */
  readonly hub: boolean
  /** Whether the optional status footer field is registered. */
  readonly footer: boolean
  /** Registered `dsh-pi` settings sections. */
  readonly settings: number
  /** Whether the `/dsh` completion provider is registered. */
  readonly completion: boolean
  /** Whether the `/dsh stats` full-screen scene is registered. */
  readonly scene: boolean
}

const EMPTY: ContributionState = Object.freeze({
  active: false,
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

/** Reset every field; used by the terminal row's activation and tests. */
export function resetContributionState(): void {
  current = EMPTY
}
