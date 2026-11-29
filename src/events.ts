/**
 * Coordination events between the host row (`dsh-pi`) and the optional
 * dsh-TUI row (`dsh-pi-tui`). They are separate Cordis activations: the host
 * row loads in every DSH profile, while the TUI row waits for the four
 * dsh-TUI services before registering its surfaces.
 *
 * @module dsh-pi/events
 */

import type {} from '@deepseek-ai/cordis'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** A rule file changed; the footer counter should re-read it. */
    'dsh-pi/rules-changed'(): void
    /** A `/pi` command wants the Pi Hub panel opened. */
    'dsh-pi/open-hub'(): void
    /** The session directory a command ran in; the counter reads that rule set. */
    'dsh-pi/cwd'(cwd: string): void
  }
}
