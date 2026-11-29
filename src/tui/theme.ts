/**
 * Pi (earendil-works/pi) palette as dsh-TUI runtime themes.
 *
 * The Pi TUI is not the omp orange skin: its accent is violet, borders are
 * blue, and the logo keeps the fixed coral/blue/yellow mark. Every semantic
 * `Theme` key is overridden, so no surface falls back to dsh-TUI's mist or
 * claude palette.
 *
 * @module dsh-pi/tui/theme
 */

import type { LoggerLike, ThemeDescriptorLike, ThemeServiceLike } from '../contracts.js'

const DARK_COLORS: Readonly<Record<string, string>> = Object.freeze({
  accent: '#a798d7',
  accentShimmer: '#c8bced',
  activity: '#69add0',
  activityShimmer: '#8ecbe8',
  text: '#dee0e1',
  inverseText: '#1b1b1f',
  inactive: '#7e888e',
  inactiveShimmer: '#9da5a9',
  subtle: '#9da5a9',
  background: '#1f1d26',
  success: '#68b78d',
  error: '#ea7f81',
  warning: '#cd9a22',
  merged: '#a798d7',
  promptBorder: '#a798d7',
  promptBorderShimmer: '#c8bced',
  planMode: '#a798d7',
  ide: '#69add0',
  permission: '#cd9a22',
  permissionShimmer: '#e0c15a',
  diffAdded: '#68b78d',
  diffRemoved: '#ea7f81',
  diffAddedDimmed: '#3e6b55',
  diffRemovedDimmed: '#7a3f45',
  toolCardBackground: '#26262e',
  toolCardBackgroundDim: '#1b1b1f',
  toolDotExec: '#5fa8cc',
  toolDotRead: '#69add0',
  toolDotWrite: '#e48a7a',
  toolDotWeb: '#a798d7',
  toolDotTask: '#68b78d',
  syntaxKeyword: '#69add0',
  syntaxString: '#d9c56a',
  syntaxComment: '#7e888e',
  syntaxNumber: '#68b78d',
  syntaxFunction: '#e0c15a',
  syntaxType: '#a798d7',
  syntaxVariable: '#6aa7c4',
  syntaxOperator: '#9da5a9',
  syntaxPunctuation: '#9da5a9',
  syntaxConstant: '#a798d7',
  contextBarSystem: '#69add0',
  contextBarPrompt: '#69add0',
  contextBarAssistant: '#68b78d',
  contextBarThinking: '#a798d7',
  contextBarTools: '#cd9a22',
  ignition: '#a798d7',
  ignitionDim: '#4f4768',
  inputBackground: '#1f1d26',
  userMessageBackground: '#213b49',
  userMessageBackgroundHover: '#2a4d60',
  selectionBg: '#2b3d4a',
  bashMessageBackgroundColor: '#26262e',
  memoryBackgroundColor: '#2a2433',
  rate_limit_fill: '#68b78d',
  rate_limit_empty: '#3b3f46',
  fastMode: '#cd9a22',
  fastModeShimmer: '#e0c15a',
  userPromptLabel: '#a798d7',
  subagentBullet: '#a798d7',
  subagentDescription: '#dee0e1',
  subagentModel: '#69add0',
  subagentElapsed: '#7e888e',
  subagentToolName: '#e0c15a',
  subagentStatusRunning: '#cd9a22',
  subagentStatusCompleted: '#68b78d',
  subagentStatusFailed: '#ea7f81',
  autoAccept: '#a798d7',
  bashBorder: '#69add0',
  toolNameMutate: '#e48a7a',
  toolNameExec: '#5fa8cc',
  suggestion: '#c8bced',
  remember: '#e0c15a',
  warningShimmer: '#e0c15a',
  diffAddedWord: '#8ed3ac',
  diffRemovedWord: '#f3a0a2',
  presentCardWarm: '#2c2530',
  presentCardTint: '#2a2433',
  professionalBlue: '#69add0',
  chromeYellow: '#cd9a22',
  cursor: '#a798d7',
  messageActionsBackground: '#26262e',
  mascotBody: '#e48a7a',
})

const PAPER_COLORS: Readonly<Record<string, string>> = Object.freeze({
  accent: '#7459b4',
  accentShimmer: '#9a82cc',
  activity: '#2d748f',
  activityShimmer: '#5c9ab8',
  text: '#3b3f41',
  inverseText: '#fffdf7',
  inactive: '#7a8088',
  inactiveShimmer: '#9aa1a8',
  subtle: '#636d72',
  background: '#f2f1f1',
  success: '#2e7650',
  error: '#c8253d',
  warning: '#876203',
  merged: '#7459b4',
  promptBorder: '#7459b4',
  promptBorderShimmer: '#9a82cc',
  planMode: '#7459b4',
  ide: '#2d748f',
  permission: '#876203',
  permissionShimmer: '#b08a15',
  diffAdded: '#2e7650',
  diffRemoved: '#c8253d',
  diffAddedDimmed: '#86b98a',
  diffRemovedDimmed: '#e3a3a3',
  toolCardBackground: '#f7f6f6',
  toolCardBackgroundDim: '#efeeee',
  toolDotExec: '#2d748f',
  toolDotRead: '#2d748f',
  toolDotWrite: '#c8253d',
  toolDotWeb: '#7459b4',
  toolDotTask: '#2e7650',
  syntaxKeyword: '#2d748f',
  syntaxString: '#876203',
  syntaxComment: '#636d72',
  syntaxNumber: '#2e7650',
  syntaxFunction: '#876203',
  syntaxType: '#7459b4',
  syntaxVariable: '#2d748f',
  syntaxOperator: '#636d72',
  syntaxPunctuation: '#636d72',
  syntaxConstant: '#7459b4',
  contextBarSystem: '#2d748f',
  contextBarPrompt: '#2d748f',
  contextBarAssistant: '#2e7650',
  contextBarThinking: '#7459b4',
  contextBarTools: '#876203',
  ignition: '#7459b4',
  ignitionDim: '#d6c9ee',
  inputBackground: '#f7f6f6',
  userMessageBackground: '#dfe7ec',
  userMessageBackgroundHover: '#d2dee5',
  selectionBg: '#d5e2e8',
  bashMessageBackgroundColor: '#f7f6f6',
  memoryBackgroundColor: '#f1edf6',
  rate_limit_fill: '#2e7650',
  rate_limit_empty: '#d8d5d2',
  fastMode: '#876203',
  fastModeShimmer: '#b08a15',
  userPromptLabel: '#7459b4',
  subagentBullet: '#7459b4',
  subagentDescription: '#3b3f41',
  subagentModel: '#2d748f',
  subagentElapsed: '#636d72',
  subagentToolName: '#876203',
  subagentStatusRunning: '#876203',
  subagentStatusCompleted: '#2e7650',
  subagentStatusFailed: '#c8253d',
  autoAccept: '#7459b4',
  bashBorder: '#2d748f',
  toolNameMutate: '#c8253d',
  toolNameExec: '#2d748f',
  suggestion: '#7559b0',
  remember: '#876203',
  warningShimmer: '#b08a15',
  diffAddedWord: '#4c9a6e',
  diffRemovedWord: '#d9536a',
  presentCardWarm: '#f1edf6',
  presentCardTint: '#f1edf6',
  professionalBlue: '#2d748f',
  chromeYellow: '#876203',
  cursor: '#7459b4',
  messageActionsBackground: '#f7f6f6',
  mascotBody: '#e48a7a',
})

/** Themes registered by dsh-pi. */
export const THEMES: readonly ThemeDescriptorLike[] = Object.freeze([
  Object.freeze({ name: 'pi', displayName: 'Pi', base: 'dark', colors: DARK_COLORS }),
  Object.freeze({ name: 'pi-paper', displayName: 'Pi Light', base: 'light', colors: PAPER_COLORS }),
])

/**
 * Register the Pi themes. A host that refuses a duplicate or reserved name
 * logs and continues; the other theme still registers.
 * @param service - `ctx.tuiThemes`.
 * @param logger - host logger.
 * @returns one disposer per accepted theme.
 */
export function registerThemes(service: ThemeServiceLike, logger: LoggerLike): (() => void)[] {
  const disposers: (() => void)[] = []
  for (const theme of THEMES) {
    try {
      disposers.push(service.register(theme))
    } catch (error) {
      logger.warn?.(`dsh-pi: theme "${theme.name}" was refused: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return disposers
}
