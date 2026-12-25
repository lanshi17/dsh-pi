/**
 * Host plan mode, read from the durable log.
 *
 * DSH's `dsh-plan-mode` plugin owns the mode: it logs `plan/mode` events, adds
 * its guidance section to every request and exposes `exit_plan_mode` for
 * approval. The terminal only surfaces that state, so the strip, `/status`,
 * DSH Hub and DSH stats agree with what the agent is actually told.
 *
 * The event is read structurally instead of importing the plugin's type
 * augmentation: a deployment without `dsh-plan-mode` simply has no events.
 *
 * @module dsh-pi/terminal/chat/plan-mode
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** The one-line strip shown above the prompt while plan mode is active. */
export const PLAN_MODE_LINE = '◆ Plan mode · plan first, then exit_plan_mode for approval · /plan off'

/**
 * Whether the log's last `plan/mode` event says plan mode is active.
 * @param events - durable session events in log order.
 * @returns true when the newest recorded mode is active.
 */
export function planModeActive(events: readonly SessionEvent[]): boolean {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event === undefined || (event.type as string) !== 'plan/mode') continue
    const data = (event as { readonly data?: { readonly active?: unknown } }).data
    return data?.active === true
  }
  return false
}
