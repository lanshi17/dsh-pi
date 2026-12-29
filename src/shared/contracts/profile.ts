/**
 * Read-only profile facts shared between the host row and terminal commands.
 * @module dsh-pi/shared/contracts/profile
 */

/** Read-only profile facts for the in-TUI doctor. */
export interface ProfileProbe {
  readonly dir: string
  readonly bundles: readonly string[]
  /** Installed dsh-pi version, when the profile declares it. */
  readonly dshPiVersion?: string
}
