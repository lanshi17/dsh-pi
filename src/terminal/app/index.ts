/**
 * Interactive pi-tui front door for DeepSeek Harness agents and public facade
 * of the terminal row.
 *
 * Implementation lives beside this entry: `chat.ts` owns one mounted
 * conversation, `mount.ts` owns agent/session swaps, and `entry.ts` owns the
 * process boundary and Cordis activation.
 *
 * @module dsh-pi/terminal
 */

export { apply, disposeRootAndExit, mountTui } from './entry.ts'
export { createTuiChat } from './chat.ts'
export {
  FILE_REFERENCE_PROMPT,
  INITIAL_SKILL_KEY,
  MAIN_SESSION_ID_KEY,
  TUI_GOODBYE_MESSAGE_KEY,
  inject,
  name,
} from './chat.ts'
export type { CreateTuiChat, MainSessionIdentity, TuiController } from './contracts.ts'

export { TuiPromptService } from '../core/prompt.ts'
export type { TuiResumeHost, TuiRuntime } from '../core/runtime.ts'
export {
  resolveTuiConfig,
  TuiConfigSchema,
  Config,
  type ResolvedTuiConfig,
  type ResolvedTuiThemeConfig,
  type TuiConfig,
  type TuiThemeConfig,
} from '../core/config.ts'
export {
  DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES,
  DEFAULT_FILE_SEARCH_MAX_ENTRIES,
  DEFAULT_FILE_SEARCH_MAX_RESULTS,
} from '../core/defaults.ts'

export { TuiExtensionService } from '../extension/service.ts'

export type {
  TuiComponent,
  TuiFocusable,
  TuiOverlayAnchor,
  TuiOverlayCloseReason,
  TuiOverlayHost,
  TuiOverlayMargin,
  TuiOverlayOptions,
  TuiOverlayOutcome,
  TuiOverlayRequest,
  TuiOverlaySession,
  TuiOverlayState,
  TuiPointerEvent,
  TuiTheme,
  TuiViewport,
} from '../extension/types.ts'
