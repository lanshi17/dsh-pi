/**
 * Defaults for the terminal settings schema and the features that read them.
 *
 * Kept in the terminal core layer so the schema (`core/config.ts`) never has
 * to import a feature controller for a default value.
 *
 * @module dsh-pi/terminal/core/defaults
 */

/** Character and line thresholds above which a paste collapses to a placeholder. */
export interface PasteThresholds {
  readonly chars: number
  readonly lines: number
}

/** Default paste-collapse thresholds. */
export const DEFAULT_PASTE_THRESHOLDS: PasteThresholds = { chars: 1000, lines: 10 }

/** Default maximum gap between the two Enter presses. */
export const DEFAULT_DOUBLE_ENTER_MS = 350

/** Default maximum file and directory candidates rendered for one query. */
export const DEFAULT_FILE_SEARCH_MAX_RESULTS = 20

/** Default maximum entries retained in one workspace search index. */
export const DEFAULT_FILE_SEARCH_MAX_ENTRIES = 10_000

/** Directory basenames omitted from traversal unless the deployment overrides them. */
export const DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES = ['.git', 'node_modules'] as const
