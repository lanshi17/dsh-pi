/**
 * Hook lifecycle event names shared by the config schema and the hook runner.
 *
 * @module dsh-pi/hook-events
 */

/** Events a hook file may register. */
export const HOOK_EVENT_NAMES = ['session-start', 'pre-tool', 'post-tool', 'turn-end'] as const

/** One hook event name. */
export type HookEventName = (typeof HOOK_EVENT_NAMES)[number]
