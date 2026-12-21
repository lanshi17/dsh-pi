/**
 * Interactive pi-tui front door for DeepSeek Harness agents. It renders the
 * durable session transcript, drives one configured agent, and provides
 * keyboard-driven user-interaction dialogs without owning agent lifecycle.
 * @module dsh-pi/terminal
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { homeDirectory } from '../utils.js'
import { workspaceDataDir, workspaceDataPath } from '../data-paths.js'
import { getService } from '../services.js'
import { executeSaveCommand } from './chat/save-command.ts'
import { executeSecurityCommand } from './chat/security-command.ts'
import { executeWorktreeCommand } from './chat/worktree-command.ts'
import {
  CombinedAutocompleteProvider,
  Container,
  Key,
  Spacer,
  Text,
  ImageProtocol,
  TERMINAL,
  matchesKey,
  renderTopRule,
  truncateToWidth,
  visibleWidth,
  type Component,
  type SlashCommand,
  type TerminalAppearance,
} from '#omp-tui'
import { Context, Service, type Fiber, type FiberState } from '@deepseek-ai/cordis'
import { resetContributionState, setContributionState } from '../registry-state.js'
import { pluginRoot, pluginVersion } from '../version.js'
import { closestMatches, joinChoices } from '../suggest.js'
import { PI_COMPLETION_HINT } from '../pi-grammar.js'
import type { TuiHotkey, TuiSlashCommand } from './extension/types.ts'
import { loadPrompt } from '../prompts.js'
import { PI_AI_NAMESPACE } from '../provider-namespaces.js'
import { matchesConfiguredIdentity } from './identity.ts'
import { openJudgeSettings } from './chat/judge-settings.js'
import { formatNotifyWebhookSummary, openNotifyWebhookSettings } from './chat/notify-webhook-settings.js'
import { formatOcrSummary, openOcrSettings } from './chat/ocr-settings.js'
import { modelProviderRow, providerSectionRow } from './chat/provider-view.js'
import { formatWebSearchSummary, openWebSearchSettings } from './chat/web-search-settings.js'
import {
  buildTurnCompleteNotification,
  DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV,
  isValidNotifyWebhookUrl,
  sendNotifyWebhook,
} from '../notify-webhook.js'
import { getActiveInboundTaskService, type InboundSourceStatus } from '../inbound-service.js'
import { lazyModule } from './lazy.ts'
import { HotkeyRegistry } from './chat/hotkey-registry.ts'
import { openPiHub, openPiStats, openRowsPanel, shortSession, type PanelRow } from './pi.ts'
import {
  assembleContextFor,
  type Agent,
  type AgentHandle,
  type AgentStatus,
  type InboxTarget,
  type ModelSelection,
} from '@deepseek-ai/dsh-agent'
import { AttachmentEditor } from './chat/attachment-editor.ts'
import {
  lastQueuedUserMessage,
  mergeRecalledBlocks,
  queuedAttachmentIds,
  queuedPreviewText,
  queuedUserMessages,
  recalledExtraBlocks,
  recalledMarkerKinds,
  type QueuedUserMessage,
} from './chat/queue.ts'
import { PendingQueueComponent } from './components/queue.ts'
import {
  clearSessionSecrets,
  listSessionSecrets,
  protectChatText,
  resolveSessionSecret,
  sessionSecretEnvironment,
} from '../session-secrets.js'
import { redactSecrets } from '../memory.js'
import {
  EXIT_CONFIRM_SETTLE_MS,
  ExitConfirm,
  interruptEvent,
  isInterruptBurst,
  isTerminalReport,
  type CtrlCEvent,
} from './chat/exit-confirm.ts'
import { CommandKey, pointerReport } from './chat/mouse.ts'
import { parseFileLocation, pathAtPosition } from './chat/file-preview.ts'
import type { FilePreview as FilePreviewInstance, PreviewOptions } from './components/file-preview.ts'
import { clipboardIsLocal, expandPasteSubmission, pasteAttachmentContext, readClipboardImage, readClipboardText, referencesAttachments } from './chat/paste-attachments.ts'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-agent-loop'
import type {} from '@deepseek-ai/dsh-jobs'
import type { TokenMeasurement } from '@deepseek-ai/dsh-token-meter'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { createUserMessage, errorChain, type MessageSource } from '@deepseek-ai/dsh-llm'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm-retry'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import {
  isReplacementSurfaceEvent,
  SessionId,
  SessionLogOffset,
  type SessionEvent,
  type UserMessage,
} from '@deepseek-ai/dsh-session'
import { foldGoal } from '@deepseek-ai/dsh-goal'
import {
  parseSessionReferenceText,
} from '@deepseek-ai/dsh-session-reference'
import { foldSessionTitle } from '@deepseek-ai/dsh-session-title'
// Type import also declaration-merges the optional `sessionPersistence`
// service onto `Context` so `ctx.get('sessionPersistence')` is typed.
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { SessionQueryEngine } from '@deepseek-ai/dsh-session-query'
import { renderSkillContent, type SkillRegistry } from '@deepseek-ai/dsh-skill'
import {
  TuiExtensionServiceImpl,
  TuiOverlayManager,
} from './extension/overlay-manager.ts'
import { PromptPredictor } from './chat/prompt-prediction.ts'

import {
  parseTuiPromptTemplate,
  renderTuiPromptTemplate,
  type TuiPromptValueHandle,
} from './prompt.ts'
import type {
  TuiOverlayRequest,
  TuiOverlaySession,
  TuiTheme,
} from './extension/types.ts'
import { displayInlineText, displayText } from './components/text.ts'
import { ThemedTUI } from './color-scheme.ts'
import { FullscreenLayout } from './components/fullscreen-layout.ts'
import { accentOverride, brandText, createPalette, markdownTheme, normalizePaletteFlavor, PALETTE_FLAVORS, parseHexColor, renderPalette, editorTheme, setAccentOverride, type PaletteFlavor } from './components/theme.ts'
import { contentText, transcriptUserText } from './components/content.ts'
import { ChildActivity } from './components/child-activity.ts'
import {
  cacheHitRate,
  formatTokens,
  recordEventUsage,
  sessionTokens,
} from './chat/tokens.ts'
import {
  ACTIVITY_FLAVORS,
  activityFrame,
  ACTIVITY_GLYPHS,
  fadeGlyph,
  formatQueuedStatus,
  formatStatusDuration,
  openTurn,
  pulseLevel,
  runningPhaseGlyph,
  STATUS_ANIMATION_INTERVAL_MS,
  STATUS_FADE_MS,
  STATUS_PULSE_PERIOD_MS,
  StepTimingTracker,
  TIMING_BUCKET_GLYPHS,
  type TimingBucket,
  type StepPosition,
} from './chat/timing.ts'
import {
  DEFAULT_INIT_SKILL,
  DEFAULT_INPUT_PLACEHOLDER,
  DEFAULT_LEFT_PROMPT,
  DEFAULT_RIGHT_PROMPT,
  resolveTuiConfig,
  type Config,
} from './config.ts'
import {
  ContextCardComponent,
  type ToolCardVisibility,
  HeaderComponent,
  AssistantReportComponent,
  ACTIVITY_INTENTS,
  ToolActivityComponent,
  ToolCardComponent,
  matchesToolCardFilter,
  validateToolCardQuery,
  type ToolCardFilter,
  PlanModeComponent,
  TodoComponent,
  UserMessageComponent,
} from './components/transcript.ts'
import {
  compactTargetLabel,
  DetailsDialog,
  ConfirmPrompt,
  FindPrompt,
  formatDiagnosticCount,
  formatDiagnosticNumber,
  formatDiagnosticTime,
  PromptContextComponent,
  targetLabel,
  type DetailsSelection,
} from './components/dialogs.ts'
import { ProviderKeyPrompt, ProviderPresetPicker, ProviderWizard } from './components/provider-wizard.ts'
import { readProviderProfiles, resolveRouteKey } from '../model-catalog.js'
import type { ProviderDraft, ProviderKeyPreset } from './components/provider-wizard.ts'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { providerDefaults } from '../provider-catalog.js'
import { mergeProviderDirectory, PROVIDER_PRESETS, selectPresetModel, type ProviderPreset } from './chat/provider-presets.ts'
import type { ProviderAddProfile } from './chat/provider-add.ts'
import { parseSkillCommand, SKILL_COMMAND_PREFIX } from './chat/skill-invocation.ts'
import { ReferenceAutocompleteProvider } from './chat/autocomplete.ts'
import {
  currentPermissionPreset,
  nextPermissionPreset,
  permissionPresetCompletions,
  type PermissionPresetsLike,
} from './chat/permissions.ts'
import { appendShellOutput, EMPTY_SHELL_OUTPUT, SHELL_LINE_PAINT_INTERVAL_MS, shellOutputRows, type ShellLineOutput } from './chat/shell-line.ts'
import { detectShellPasswordPrompt, normalizeShellChunk } from './chat/shell-password.ts'
import { PasswordPrompt } from './components/password-prompt.ts'
import { searchTranscript } from './chat/search.ts'
import { FIND_ROLES, parseFindRequest, type FindRole } from './chat/find-request.ts'
import { assistantAnswerAt, assistantAnswerText, classifyMultiplexer, clipboardFacts, clipboardSequences, codeExtension, codeLanguages, MAX_CLIPBOARD_CHARS, nativeClipboardCommands, normalizeLanguage, recordAssistantAnswer, selectCodeBlock, writeTmuxClipboard } from './chat/clipboard.ts'

import { subagentTargetCompletions } from './chat/agent-completions.ts'
import type { StatusField } from './chat/status.ts'
import { turnViewRange, withinTurnView, type TurnViewRange } from './chat/turn-view.ts'

import { pathArgumentCompletions } from './chat/path-completion.ts'
import { filterPromptHistory, PromptHistory, promptHistoryPosition, rememberPrompt } from './chat/prompt-history.ts'
import { eventsAfterSeq, lastSeq } from './chat/window.ts'
import {
  argumentCompletions,
  commandGroupTitle,
  findHelpCommand,
  groupCommands,
  helpEntry,
  helpCommandCompletions,
  isAliasCommand,
  searchHelpCommands,
  piSkillsArgumentCompletions,
  skillArgumentCompletions,
  SKILL_COMMAND,
  SKILL_SUBCOMMANDS,
  toSlashCompletion,
  unknownCommandNotice,
  type HelpCommand,
} from './chat/slash.ts'
import { formatSkillRows, parseSkillRequest, searchSkills } from './chat/skill-search.ts'
import { CommandHelpComponent } from './components/help.ts'
import { createTranscriptScrollState, ScrollIndicator, TranscriptViewport, underlineTextInStyledLine } from './components/transcript-viewport.ts'
import { SidePanel, SplitTranscript } from './components/side-panel.ts'
import {
  BANNER_REVEAL_INTERVAL_MS,
  BANNER_REVEAL_STEPS,
  formatCwd,
  shortenCwd,
  actionHints,
  isCompactCheckpoint,
  sessionReferenceCard,
  COMPACTION_MARKER as COMPACTION_MARKER_FROM_HELPERS,
  transcriptToolCallIds,
} from './chat/helpers.ts'
import {
  createModelController,
  type ModelController,
} from './chat/model-command.ts'
import { createQuestionQueue } from './chat/questions.ts'
import { checkpointSessionCache } from './chat/checkpoint.ts'
import { handoffFileFromEnv, writeRestoreHandoff, writeResumeHandoff, writeUpdateHandoff } from './chat/handoff.ts'
import { openDataCenter } from './chat/data-center.ts'
import { runSessionSecretsCommand, sessionSecretChoiceLabel } from './chat/session-secrets.ts'
import { installPause } from './chat/pause.ts'
import { ChatAutomation, type TurnCompletion } from './chat/automation.ts'
import { GoalInterview } from './chat/guided-goal.ts'
import { registerCommitRecorder, parseCommitRequest, draftCommitMessage } from './chat/commit.ts'
import { bootAgent } from '../agent-start.js'
import { executeUpdateCommand } from './chat/update.ts'
import { startNewSession } from './chat/new-session.ts'
import { familyEntries, familyRows, forkSeed, rewindBoundary, turnChoices } from './chat/session-family.ts'
import { clockLabel, jobRows, RECAP_PROMPT, timelineRows, tipLines, tokenSummary, traceEntries, traceRows } from './chat/session-views.ts'

import { createGitRunner, GitError, gitViewRows, parseGitRequest } from './chat/git.ts'
import { watchGitBranch } from './chat/git-branch.ts'
import { createUrlOpener, lastSessionLink } from './chat/links.ts'
import { withSuspendedUi } from './chat/suspend.ts'
import { askSideQuestion, recentConversation, SIDE_QUESTION_TIMEOUT_MS } from './chat/side-question.ts'
import { retryablePrompt } from './chat/retry.ts'
import { reloadPlugins } from './chat/reload-plugins.ts'
import { planModeActive } from './chat/plan-mode.ts'
import { setupRows } from './chat/setup.ts'
import { BackgroundJobs } from './chat/background.ts'
import type { AccountStateLike, WalletLike } from './chat/team-account.ts'
import type { CollabServer } from '../collab.js'
import { isInboundTask, type InboundTask } from '../tasks.js'
import { latestTodos, todoRows } from './chat/todo.ts'
import type { ChangelogView } from './chat/changelog.ts'
import type { ScreenRecorder } from './chat/recorder.ts'
import type { StatsDashboard } from './chat/stats-server.ts'
import { currentLocale, isLocale, LOCALES, messages, panelName, resolveLocale, setLocale, type Locale } from './i18n.ts'
import type { Finding } from '../security.js'
import { directoryLines, mcpRows, pluginRows, presetRows, terminalSetupLines, workspaceRows, type WorkspaceScope } from './chat/host-views.ts'
import type { McpLike, PluginLike, PresetLike } from './chat/host-views.ts'
import { isPinnableId, pinSession, pinsFilePath, unpinSession } from './chat/pins.ts'
import { createResumeController } from './chat/resume.ts'
import {
  formatSettingsPanelRows,
  mergeTuiSettings,
  readTuiSettings,
  settingsFilePath,
  settingsRows,
  settingsSnapshot,
  toggleSetting,
  writeTuiSettings,
  type SettingsExtraRow,
  type TuiSettings,
} from './settings-file.ts'
import type { TuiResumeHost, TuiRuntime } from './runtime.ts'
import { ScrollbackSafeTerminal, createScreenController } from './screen.ts'
import { WorkspaceFileSearch } from './chat/file-autocomplete.ts'

export { TuiPromptService } from './prompt.ts'
export type { TuiResumeHost, TuiRuntime } from './runtime.ts'
export {
  resolveTuiConfig,
  TuiConfigSchema,
  Config,
  type ResolvedTuiConfig,
  type ResolvedTuiThemeConfig,
  type TuiConfig,
  type TuiThemeConfig,
} from './config.ts'
export {
  DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES,
  DEFAULT_FILE_SEARCH_MAX_ENTRIES,
  DEFAULT_FILE_SEARCH_MAX_RESULTS,
} from './chat/file-autocomplete.ts'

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
} from './extension/types.ts'

/**
 * Command-only modules, joined to the graph on the keystroke that reaches them.
 *
 * A `/…` handler can only run after someone types it, so none of this belongs
 * on the boot path: a cold start pays for the editor, the transcript and the
 * palette, not for the marketplace, the scanner runner or the cast recorder.
 * Every handler below awaits its module before touching the exports, which
 * keeps one-shot setup and error reporting exactly where it was. Type-only
 * imports stay static — they are erased at compile time.
 */
const worktreeModule = lazyModule(() => import('./chat/worktree.ts'))
const filePreviewModule = lazyModule(() => import('./components/file-preview.ts'))
const localFilesModule = lazyModule(() => import('./chat/local-file.ts'))
const moveModule = lazyModule(() => import('./chat/move.ts'))
const costModule = lazyModule(() => import('../cost.ts'))
const providerAddModule = lazyModule(() => import('./chat/provider-add.ts'))
const teamAccountModule = lazyModule(() => import('./chat/team-account.ts'))
const collabModule = lazyModule(() => import('../collab.js'))
const joinModule = lazyModule(() => import('./chat/join.ts'))
const marketSearchModule = lazyModule(() => import('./chat/market-search.ts'))
const contextActions = lazyModule(() => import('./chat/context-actions.ts'))
const changelogModule = lazyModule(() => import('./chat/changelog.ts'))
const hotkeysModule = lazyModule(() => import('./chat/hotkeys.ts'))
const statsModule = lazyModule(() => import('./chat/stats.ts'))
const recorderModule = lazyModule(() => import('./chat/recorder.ts'))
const statsServerModule = lazyModule(() => import('./chat/stats-server.ts'))
const eventPanelModule = lazyModule(() => import('./chat/events-panel.ts'))
const hooksModule = lazyModule(() => import('../hooks.js'))
const customToolsModule = lazyModule(() => import('../custom-tools.js'))
const securityModule = lazyModule(() => import('../security.js'))
const marketplaceModule = lazyModule(() => import('./chat/marketplace.ts'))
const sessionMarkdownModule = lazyModule(() => import('./chat/session-markdown.ts'))
const sessionJsonlModule = lazyModule(() => import('./chat/session-jsonl.ts'))
const sessionJsonModule = lazyModule(() => import('./chat/session-json.ts'))
const saveRequestModule = lazyModule(() => import('./chat/save-request.ts'))
const copyRequestModule = lazyModule(() => import('./chat/copy-request.ts'))
const contextModule = lazyModule(() => import('./chat/context.ts'))
const statusRowsModule = lazyModule(() => import('./chat/status.ts'))

/** First terminal Cordis state: FAILED, DISPOSED, and UNLOADING are unusable. */
const FIBER_FAILED = 3 as FiberState.FAILED

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Terminal-only interaction service, available only while a TUI is mounted. */
    tui: TuiExtensionService
    /** Optional process host that can replace this TUI with a resumed session. */
    tuiResumeHost: TuiResumeHost
    /** Launcher-owned `main` session identity; absent lets the app mint one. */
    mainSessionId: MainSessionIdentity | undefined
    /** Line the launcher wants printed on exit; absent prints nothing. */
    tuiGoodbyeMessage: string | undefined
    /** Skill the launcher wants auto-invoked as the fresh session's first turn; absent leaves it to the user. */
    tuiInitialSkill: string | undefined
  }
}

/** Launcher-chosen identity for the app's `main` session. */
export interface MainSessionIdentity {
  /** Exact session id `main` binds to. */
  readonly id: SessionId
  /**
   * Whether that session already has persisted history to load. `true` requires
   * an existing log and fails loud when absent; `false` creates it fresh.
   */
  readonly resume: boolean
}

/** One resolved manual skill invocation ready to dispatch as a user turn. */
interface PreparedSkillInvocation {
  readonly prompt: string
  readonly context: UserMessage
}

/**
 * Context key a launcher sets before any Loader entry mounts
 * (`ctx.provide(MAIN_SESSION_ID_KEY, identity)`) to fix the `main` agent's
 * session identity, so an app bundle mounted from a `cordis.yml` binds a
 * launcher-selected session without a config key. `ctx.provide` is the only
 * channel from launcher argv into a Loader-mounted plugin, because config
 * `!!js` expressions evaluate against the entry's context. Absent leaves the
 * choice to the app.
 */
export const MAIN_SESSION_ID_KEY = 'mainSessionId'

/**
 * Context key a launcher sets before any Loader entry mounts
 * (`ctx.provide(TUI_GOODBYE_MESSAGE_KEY, line)`) to supply the line the TUI
 * prints once the terminal is released on exit — for the shipped CLI, the
 * command that resumes this session. The launcher owns the wording because only
 * it knows how it was invoked; the TUI escapes terminal controls before
 * rendering. Absent prints nothing.
 */
export const TUI_GOODBYE_MESSAGE_KEY = 'tuiGoodbyeMessage'

/**
 * Context key a launcher sets before any Loader entry mounts
 * (`ctx.provide(INITIAL_SKILL_KEY, name)`) to seed a fresh session's first user
 * turn with `/skill:<name>` — the `dsh migrate`/`dsh upgrade`
 * guided-session entry. The launcher sets it only when minting a fresh session,
 * so it never re-fires on a resumed one. Absent leaves the first turn to the user.
 */
export const INITIAL_SKILL_KEY = 'tuiInitialSkill'

/**
 * Optional terminal-local interaction service provided by one mounted TUI.
 *
 * The concrete provider retains pi-tui, focus, and terminal lifecycle state.
 * Plugins receive only effect-owned overlay sessions.
 */
export abstract class TuiExtensionService extends Service {
  /** Exact agent driven by this terminal instance. */
  abstract readonly agent: Agent

  /**
   * Queue an interactive overlay owned by the calling plugin fiber.
   *
   * The TUI displays one overlay at a time in FIFO order. Disposing the caller
   * removes a queued overlay or closes an active one before plugin teardown
   * settles. This live presentation is neither logged nor replayed.
   *
   * @param request - component factory, layout constraints, and cancellation.
   * @returns the effect-owned overlay session.
   * @throws when the TUI has begun shutting down.
   */
  abstract openOverlay(request: TuiOverlayRequest): TuiOverlaySession

  /**
   * Register one keyboard binding in the terminal's shared hotkey table.
   *
   * The binding is owned by the calling plugin fiber and removed on dispose.
   * Registering an id that already exists replaces the earlier binding until
   * this registration is disposed.
   *
   * @param hotkey - key id, display metadata and handler.
   * @returns a disposer that removes this registration.
   */
  abstract registerHotkey(hotkey: TuiHotkey): () => void

  /**
   * Register one terminal-local slash command. Names the host command grammar
   * rejects (for example `skill:<name>`) are available through this table and
   * are dispatched before built-in slash intercepts.
   *
   * @param command - name, description and handler.
   * @returns a disposer that removes this registration.
   */
  abstract registerSlashCommand(command: TuiSlashCommand): () => void
}

export const name = 'ui-tui'
export const inject = ['agents', 'sessions', 'commands', 'userQuestions', 'tools', 'llm', 'systemPrompt', 'tokenMeter', 'tuiPrompt', 'subagents', 'jobs', 'goals']

/** Model guidance for path-only file references selected through the TUI. */
export const FILE_REFERENCE_PROMPT = loadPrompt('file-reference')

/**
 * Transcript row standing in for one compacted range. The conversation the
 * compaction replaced stays rendered above it: the marker reports where the
 * model stopped seeing that history, not that the history is gone.
 */
const COMPACTION_MARKER = COMPACTION_MARKER_FROM_HELPERS

interface RunningStatus {
  turn: number | undefined
  timer: ReturnType<typeof setInterval>
  /** Render clock when the turn began; origin of the glyph fade-in. */
  startedAt: number
  /** The most recently rendered phase glyph, handed to the fade-out. */
  lastGlyph: string
}

/** A running glyph fading out after its turn ended, before the caret returns. */
interface FadingStatus {
  glyph: string
  /** Render clock when the turn ended; origin of the glyph fade-out. */
  endedAt: number
  timer: ReturnType<typeof setInterval>
}

/** Width/height adapter for a modal component rendered inside the base TUI flow. */
class InlineModalComponent extends Container {
  constructor(
    component: Component,
    private readonly width: number,
    private readonly maxHeight: number,
  ) {
    super()
    this.addChild(component)
  }

  override render(width: number): string[] {
    const lines = super.render(Math.max(1, Math.min(width, this.width)))
    return lines.slice(0, Math.max(1, this.maxHeight))
  }
}

/** Lifecycle handle for a mounted interactive terminal channel. */
export interface TuiController {
  /** Stop rendering, restore the terminal, and reject pending questions. */
  dispose(): Promise<void>
}

/**
 * Start the interactive pi-tui channel for an already-created target agent.
 * @param ctx - agent, tools, session-event, and user-interaction context.
 * @param config - target agent, banner, and TUI presentation config.
 * @param runtime - terminal and process-exit boundary.
 * @param targetSessionId - exact live session identity to drive; defaults to the
 *   configured label (the launcher-pinned identity when one exists).
 * @returns lifecycle controller used by the Cordis effect disposer.
 */
export function createTuiChat(
  ctx: Context,
  config: Config,
  runtime: TuiRuntime,
  targetSessionId?: SessionId,
): TuiController {
  const sessionId = targetSessionId ?? SessionId(config.sessionId ?? 'main')
  const agent = ctx.agents.get(sessionId)
  if (agent === undefined) throw new Error(`ui-tui: session "${sessionId}" is not running`)
  const resolved = resolveTuiConfig(config)
  const palette = createPalette(resolved.theme.color, 'dark', resolved.theme.palette)
  const mdTheme = markdownTheme(palette)
  const ui = new ThemedTUI(runtime.terminal, resolved.showHardwareCursor, scheme => applyColorScheme(scheme))
  const screen = createScreenController(runtime.terminal, {
    fullscreen: resolved.fullscreen,
    mouseTracking: resolved.mouseTracking,
    exitTranscript: resolved.fullscreenExitTranscript,
  })
  const chat = new Container()
  let children = new ChildActivity(palette, row => chat.addChild(row))
  let promptHistory: string[] = []
  let assistantAnswers: string[] = []
  const todoContainer = new Container()
  const questionContainer = new Container()
  const inputTemplate = parseTuiPromptTemplate(displayInlineText(resolved.theme.inputPrompt))
  const renderInputPrompt = (): string => renderTuiPromptTemplate(inputTemplate, valueName => ctx.tuiPrompt.get(valueName))
  const initialInputPrompt = renderInputPrompt()
  const inputTheme = editorTheme(palette)
  const editor = new AttachmentEditor(ui, inputTheme, {
    paddingX: 1,
    frame: 'none',
    prompt: {
      first: initialInputPrompt,
      continuation: ' '.repeat(visibleWidth(initialInputPrompt)),
    },
    vim: resolved.vim,
  })
  editor.completionHint = (width, literal) => {
    const t = messages().composer
    return actionHints(width, palette, literal
      ? [['Tab', t.complete], ['Enter', t.submit], ['↑↓', t.move]]
      : [['Tab', t.complete], ['↑↓', t.move]])
  }
  editor.pasteThresholds = { chars: resolved.pasteChars, lines: resolved.pasteLines }
  const terminal = runtime.terminal
  if (clipboardIsLocal()) {
    editor.clipboardProbe = async () => await readClipboardImage() ?? await readClipboardText()
  } else if (terminal instanceof ScrollbackSafeTerminal) {
    editor.requestRemotePaste = () => terminal.readRemotePaste()
  }
  if (terminal instanceof ScrollbackSafeTerminal) {
    terminal.onRemotePaste = payload => {
      if (!editor.focused || disposed) return false
      editor.enterInsertModeAfterPaste()
      if (payload.kind === 'text') editor.pasteText(payload.text)
      else editor.attachPayload(payload)
      requestRender()
      return true
    }
    terminal.onRemoteFailure = () => {
      if (!disposed) appendNotice(messages().notices.remotePasteFailed, 'warning')
    }
  }
  const todo = new TodoComponent(palette)
  const planModeStrip = new PlanModeComponent(palette)
  let planActive = false
  const compactionStatusLine = new Text('', 0, 0)
  const statusNotice = new Text('', 0, 0)
  let statusNoticeTimer: NodeJS.Timeout | undefined
  let showReasoning = resolved.showReasoning
  // Ctrl+O cycles collapsed -> expanded -> hidden. Codex-style: hidden leaves
  // one status row per call, collapsed previews, expanded shows full bodies.
  let toolsVisibility: ToolCardVisibility = 'hidden'
  let pendingReport: Extract<SessionEvent, { type: 'assistant/message' }>['data'] | undefined
  let activity: ToolActivityComponent | undefined
  // Active attempt state for timing and frame filtering; replay has no frames.
  let stream: (StepPosition & { attemptId: string }) | undefined
  // Latest streamed content of the running turn, kept across attempts and tool
  // steps so the Agent row previews thinking or output while tools execute.
  let thinkingPreview = ''
  let responsePreview = ''
  let previewPhase: 'thinking' | 'responding' | undefined
  const liveText = (): string => {
    if (viewRange !== undefined) return ''
    if (previewPhase === 'thinking') return showReasoning ? redactSecrets(thinkingPreview) : ''
    return previewPhase === 'responding' ? redactSecrets(responsePreview) : ''
  }
  const resetPreview = (): void => {
    thinkingPreview = ''
    responsePreview = ''
    previewPhase = undefined
  }
  let activityPhase: keyof typeof ACTIVITY_INTENTS = 'ttft'
  const setActivityPhase = (phase: keyof typeof ACTIVITY_INTENTS): void => {
    activityPhase = phase
    if (activity !== undefined) activity.phase = phase === 'thinking' && !showReasoning ? 'ttft' : phase
  }
  // Every group the current turn opened, in transcript order: a user message
  // that lands mid-turn seals one group and the rest of the turn opens another
  // below it.
  let turnActivities: ToolActivityComponent[] = []
  const ensureActivity = (): ToolActivityComponent => {
    if (activity === undefined) {
      activity = new ToolActivityComponent(palette, () => toolsVisibility === 'hidden', liveText)
      activity.phase = activityPhase
      chat.addChild(activity)
      turnActivities.push(activity)
    }
    return activity
  }
  /**
   * Close the current group without closing the turn.
   *
   * A user message can land in the middle of a turn (a steering submission).
   * Without this, every later tool card keeps growing the group above that
   * message, so the transcript reads as if the work happened before the
   * instruction. Sealing keeps the finished rows where they were and lets the
   * next card open a group below the message.
   */
  const sealActivity = (): void => {
    if (activity === undefined) return
    activity.sealed = true
    activity = undefined
  }
  const stepTimingTracker = new StepTimingTracker()
  let runningStatus: RunningStatus | undefined
  let fadingStatus: FadingStatus | undefined
  /**
   * Live standalone compaction observed by this process. Never derive this
   * state from history: a resumed log may contain a stale orphaned start.
   */
  let compacting: {
    startedAt: number
    timer: ReturnType<typeof setInterval>
  } | undefined
  // A queued message pulled back into the editor: its original delivery
  // boundary and attachment blocks ride along until the edited prompt submits.
  let recalledQueue: { readonly targets: Set<InboxTarget>; readonly extras: ContentBlock[] } | undefined
  let disposed = false
  let shuttingDown: Promise<void> | undefined
  // Optional: skills mount conditionally, so read the global service store
  // rather than declaring an injection that would make the TUI require them.
  let skills = ctx.get('skills')
  const cwd = agent.session.header.cwd ?? process.cwd()
  const permissionPresetsService = (): PermissionPresetsLike | undefined => {
    try {
      return ctx.get('permissionPresets', false) as PermissionPresetsLike | undefined
    } catch {
      return undefined
    }
  }
  editor.workspaceCwd = cwd
  // Conversion outcomes surface as transcript notices; `appendNotice` is
  // defined below but only ever fires from a paste, never at mount time.
  editor.onPasteNotice = (notice) => {
    if (notice.kind === 'empty') appendNotice(messages().notices.pasteEmpty)
    else if (notice.kind === 'remote-path') appendNotice(messages().notices.remotePasteFailed, 'warning')
    else if (notice.kind === 'image-error') appendNotice(messages().notices.pasteImageError(notice.detail), 'warning')
  }
  const historyStore = new PromptHistory(cwd)
  promptHistory = historyStore.load()
  for (const entry of [...promptHistory].reverse()) editor.addToHistory(entry)
  const fileSearch = new WorkspaceFileSearch(cwd, {
    maxResults: resolved.fileSearchMaxResults,
    maxEntries: resolved.fileSearchMaxEntries,
    excludedDirectories: resolved.fileSearchExcludedDirectories,
  })
  const skillAbort = new AbortController()
  const tokens = sessionTokens(agent.session)
  const toolCards = new Map<string, ToolCardComponent>()
  const allToolCards = new Set<ToolCardComponent>()
  const toolCardInfo = new Map<ToolCardComponent, { name: string; callId: string; turn: number }>()
  const contextCards = new Set<ContextCardComponent>()
  const liveErrors = new Set<number>()
  let reloadInFlight: 'plugins' | 'config' | undefined
  let committing = false
  let onAutomationTurnEnd: ((result: TurnCompletion) => void) | undefined
  const skipCompletionNotifyTurns = new Set<number>()
  const automation = new ChatAutomation({
    session: () => agent.session,
    ready: () => !disposed && !restarting && !compacting && !committing && !pause.paused && !reloadInFlight
      && !interview.active && agent.status === 'idle' && !agent.inbox.nextTurn.length && !agent.inbox.nextStep.length
      && !editor.disableSubmit && !commandControllers.size && !overlayManager.hasActiveOverlay() && !editor.getText(),
    send: text => {
      if (!currentSelection()) throw new Error(messages().notices.noModel)
      deliver(text)
    },
    notice: text => appendNotice(text, 'warning'),
    onTurnEnd: result => { onAutomationTurnEnd?.(result) },
  })
  let retryTurn: number | undefined
  let menuTodos = latestTodos(agent.session.snapshotEvents())
  const commandControllers = new Set<AbortController>()
  const referenceControllers = new Set<AbortController>()
  let tuiServiceFiber: Fiber | undefined
  /** Current durable model selection (recorded choice, last request, or route options). */
  const currentSelection = (): ModelSelection | undefined => agent.model.current()
  let restarting = false
  const pause = installPause(ctx)
  const commits = registerCommitRecorder(ctx, () => agent.session)
  const interview = new GoalInterview({
    route: currentSelection,
    stream: options => ctx.llm.stream(options),
    create: async objective => {
      if (agent.status !== 'idle' || compacting || pause.paused || disposed) return { kind: 'error', text: messages().retryTurn.busy }
      const goals = ctx.get('goals', false)
      if (!goals) return { kind: 'error', text: 'The DSH goal service is not installed.' }
      const created = goals.create(agent, { objective })
      return { kind: 'success', text: `${currentLocale() === 'zh' ? '已创建目标' : 'Goal created'}: ${created.objective}` }
    },
  })
  // `updatePromptValues` (defined below) closes over the model controller, but
  // the controller needs `appendNotice`/`overlayManager`, defined after that
  // closure. Declare here, assign once after those exist, and defer the first
  // `updatePromptValues()` call until after the assignment so no read precedes it.
  // oxlint-disable-next-line prefer-const -- single assignment is a forward-reference, not a const.
  let modelController!: ModelController
  const now = (): number => runtime.now?.() ?? Date.now()
  const agentStatus = (): AgentStatus => agent.status
  const isDisposed = (): boolean => disposed

  // Keep the full mark for the welcome screen and reclaim its rows during work.
  let sidePanelOpen = false
  /** Embedded right-rail preview; `undefined` shows the session panel or closes the rail. */
  let preview: FilePreviewInstance | undefined
  let previewAbort: AbortController | undefined
  /** Auto-open the task's changed files in the right rail after a completed turn. */
  let autoPreview = resolved.autoPreview
  let sessionTitle = foldSessionTitle(agent.session.snapshotEvents())?.title
  /** Desktop-notification transport; `/settings` owns it after mount. */
  let notificationMode: 'off' | 'osc9' | 'bell' | 'webhook' = resolved.notify
  /** Working-indicator preset; `/activity` and `/settings` own it after mount. */
  let activityFlavor: 'ohm' | 'dots' | 'braille' = resolved.activity
  const statusGlyphs = (): Record<'ttft' | 'thinking' | 'responding' | 'tools', string> => ACTIVITY_GLYPHS[activityFlavor]
  const compactHeader = (): boolean => runtime.terminal.rows < 18 || runtime.terminal.columns < 48
    || sidePanelOpen || preview !== undefined || chat.children.length > 0 || sessionTitle !== undefined
  const header = new HeaderComponent(
    () => sessionTitle ?? config.welcome,
    palette,
    resolved.theme.color && resolved.theme.truecolor,
    compactHeader,
    // Leave room for the rule, context and at least one transcript row. The
    // native menu and attachment previews can grow even before the first turn.
    () => {
      const editorRows = editor.textEquals('') && !editor.isShowingAutocomplete()
        ? 1 : editor.render(runtime.terminal.columns).length
      return runtime.terminal.rows - 3 - editorRows
    },
  )
  const formattedCwd = displayInlineText(runtime.formatCwd?.(agent.session.header.cwd) ?? formatCwd(agent.session.header.cwd))
  let branch = runtime.gitBranch?.(cwd)
  const promptValues: TuiPromptValueHandle[] = [
    ctx.tuiPrompt.register('cwd', `  ${palette.bold(palette.accent(formattedCwd))}`),
    ctx.tuiPrompt.register('git/worktree', branch === undefined ? undefined : palette.dim(` (${displayText(branch)})`)),
    ctx.tuiPrompt.register('token_meter/cache_hit_rate'),
    ctx.tuiPrompt.register('model'),
    ctx.tuiPrompt.register('context'),
    ctx.tuiPrompt.register('queued'),
    ctx.tuiPrompt.register('vim'),
    ctx.tuiPrompt.register('symbol', palette.bold(palette.accent('dsh'))),
    ctx.tuiPrompt.register('indicator', palette.dim('> ')),
  ]
  const [cwdValue, gitValue, tokenValue, modelValue, contextValue, queuedValue, vimValue, symbolValue, indicatorValue] = promptValues
  /* v8 ignore next -- the fixed built-in registration list always supplies each handle. */
  if (cwdValue === undefined || gitValue === undefined || tokenValue === undefined || modelValue === undefined
    || contextValue === undefined || queuedValue === undefined || vimValue === undefined || symbolValue === undefined || indicatorValue === undefined) {
    throw new Error('TUI prompt built-ins failed to initialize')
  }
  const defaultLayout = resolved.theme.leftPrompt === DEFAULT_LEFT_PROMPT && resolved.theme.rightPrompt === DEFAULT_RIGHT_PROMPT
  let contextPercent: number | undefined
  let cachedStatusEvents: readonly SessionEvent[] | undefined
  let sessionEventsDirty = true
  const markSessionEventsDirty = (): void => { sessionEventsDirty = true }
  const snapshotStatusEvents = (): readonly SessionEvent[] => {
    if (sessionEventsDirty || cachedStatusEvents === undefined) {
      cachedStatusEvents = agent.session.snapshotEvents()
      sessionEventsDirty = false
    }
    return cachedStatusEvents
  }
  const updatePromptValues = (): void => {
    const renderTime = now()
    cwdValue.set(`  ${palette.bold(palette.accent(formattedCwd))}`)
    gitValue.set(branch === undefined ? undefined : palette.dim(` (${displayText(branch)})`))
    const rate = cacheHitRate(tokens)
    const usage = `↑${formatTokens(tokens.input)} ↓${formatTokens(tokens.output)}`
    const selection = currentSelection()
    const t = messages().composer
    const model = displayInlineText(selection === undefined ? t.unset : compactTargetLabel(selection))
    modelValue.set(`${defaultLayout ? ' ' : ''}${palette.accent('◆')} ${palette.text(model)}`)
    tokenValue.set(`  ${palette.dim(rate === undefined ? usage : `${usage}  ${t.cache} ${rate}%`)}`)
    const contextWindow = modelController.contextWindow()
    contextPercent = contextWindow === undefined ? undefined
      : Math.min(100, Math.round(ctx.tokenMeter.measure(agent.session).totalTokens / contextWindow * 100))
    contextValue.set(contextPercent === undefined ? undefined
      : `  ${(contextPercent >= 90 ? palette.warning : palette.dim)(`${contextPercent}% ${t.context}`)}`)
    const queued = runningStatus === undefined ? undefined : formatQueuedStatus(queuedUserMessages(agent.inbox).length)
    queuedValue.set(queued === undefined ? undefined : palette.accent(queued))
    vimValue.set(!editor.vimEnabled ? undefined
      : editor.vimMode === 'normal' ? palette.warning('[NORMAL]') : palette.dim('[INSERT]'))
    symbolValue.set(palette.bold(palette.accent('dsh')))
    compactionStatusLine.setText(pause.paused ? palette.warning(messages().controls.pauseBadge)
      : interview.active ? palette.accent(messages().controls.guided)
        : compacting ? palette.dim(`Context being compacted ${formatStatusDuration(renderTime - compacting.startedAt)}`) : '')
    // `${indicator}` owns the caret column and its trailing gap before the
    // cursor. The active status glyph replaces the `>` caret in place — same
    // width every frame — fading in when work starts, throbbing while it runs,
    // and fading out after it ends before the plain `>` returns. Only the gray
    // brightness changes, so the cursor never shifts.
    const events = snapshotStatusEvents()
    const statusGlyph = runningPhaseGlyph(
      events,
      runningStatus !== undefined,
      compacting !== undefined,
      stepTimingTracker.openStepPhase(events),
      statusGlyphs(),
    )
    // Remember the live phase glyph so the fade-out shows it, not the ttft
    // fallback the derivation returns once the closing turn's step has ended.
    if (runningStatus !== undefined && statusGlyph !== undefined) runningStatus.lastGlyph = statusGlyph
    // The fade envelope gates appear/disappear; the active throb breathes the
    // glyph throughout the operation. Truecolor opacity is envelope × throb; the
    // non-truecolor fallback keys visibility off the envelope alone, so the
    // throb never blinks it. `envelope` clamps to [0, 1].
    const activeSince = runningStatus?.startedAt ?? compacting?.startedAt
    const envelope = activeSince !== undefined && statusGlyph !== undefined
      ? { glyph: statusGlyph, level: Math.min(1, (renderTime - activeSince) / STATUS_FADE_MS) }
      : fadingStatus !== undefined
        ? { glyph: fadingStatus.glyph, level: Math.max(0, 1 - (renderTime - fadingStatus.endedAt) / STATUS_FADE_MS) }
        : undefined
    const caret = envelope === undefined
      ? palette.dim('>')
      : fadeGlyph(
        envelope.glyph,
        palette,
        resolved.theme.color,
        resolved.theme.color && resolved.theme.truecolor,
        envelope.level * pulseLevel(renderTime),
        envelope.level >= 0.5,
      )
    indicatorValue.set(`${caret}${palette.dim(' ')}`)
  }
  const promptContext = new PromptContextComponent(
    parseTuiPromptTemplate(displayInlineText(resolved.theme.leftPrompt)),
    parseTuiPromptTemplate(displayInlineText(resolved.theme.rightPrompt)),
    valueName => ctx.tuiPrompt.get(valueName),
    width => width < 6 ? undefined : `  ${palette.bold(palette.accent(shortenCwd(formattedCwd, width - 2)))}`,
    defaultLayout ? () => ({
      usage: tokens.input > 0 || tokens.output > 0,
      context: contextPercent === undefined || contextPercent === 0 ? undefined
        : (contextPercent >= 90 ? palette.warning : palette.dim)(`${contextPercent}%`),
    }) : undefined,
  )
  const pendingQueue = new PendingQueueComponent(
    () => queuedUserMessages(agent.inbox).map(entry => ({
      target: entry.target,
      text: queuedPreviewText(entry.text),
    })),
    palette,
  )
  // A fixed-height window over the transcript keeps the editor, todo strip and
  // prompt row pinned while older output scrolls inside the app.
  const scrollState = createTranscriptScrollState()
  const viewStatus = new Text('', 0, 0)
  let viewRange: TurnViewRange | undefined
  // Captured before a submitted command exits the view, so `/save --view` can
  // export the turn that was on screen when the user pressed Enter.
  let submittedViewRange: TurnViewRange | undefined
  let lastSearchNeedle: string | undefined
  let lastFindQuery = ''
  /** Inspection commands that should not drop the turn in view. */
  const VIEW_PRESERVING_COMMANDS = new Set([
    'changes', 'git', 'preview',
    'copy', 'details', 'find', 'help', 'hist', 'history', 'keys', 'model', 'save', 'scroll', 'search', 'secrets', 'status', 'theme', 'title', 'tool', 'view',
  ])
  // Keep the cursor row for the draft. Dock only complete shortcuts on pi-tui's rule.
  const composerDivider: Component = {
    invalidate() {},
    render(width) {
      const progressPhase: TimingBucket | undefined = runningStatus !== undefined
        ? activityPhase === 'thinking' || activityPhase === 'responding' || activityPhase === 'tools' ? activityPhase : 'ttft'
        : compacting !== undefined ? 'thinking' : undefined
      if (progressPhase !== undefined && width > 0) {
        const { glyph, color } = activityFrame(activityFlavor, progressPhase, now())
        const role = palette[color]
        const horizontal = inputTheme.symbols.boxRound.horizontal
        const travel = Math.max(1, STATUS_PULSE_PERIOD_MS * 2)
        const step = (now() % travel) / travel
        const position = width <= 1 ? 0 : Math.round((step <= 0.5 ? step * 2 : (1 - step) * 2) * (width - 1))
        const left = position > 0 ? role(horizontal.repeat(position)) : ''
        const rightWidth = Math.max(0, width - position - 1)
        const right = rightWidth > 0 ? role(horizontal.repeat(rightWidth)) : ''
        return [
          `${left}${palette.bold(role(glyph))}${right}`,
        ]
      }
      const idle = editor.focused && editor.textEquals('') && editor.vimMode === 'insert'
        && !runningStatus && !exitConfirm.isArmed && !editor.isShowingAutocomplete()
      const t = messages().composer
      const hints = idle ? actionHints(width - 8, palette, [
        ['/', t.commands], ['@', t.files], ['/keys', t.shortcuts], ['F4', messages().filePreview.changes],
      ]) : ''
      return [renderTopRule({
        width, paddingX: 0, box: inputTheme.symbols.boxRound,
        borderColor: inputTheme.borderColor, accentColor: palette.accent, surfaceColor: palette.text,
        topBorder: hints ? { content: ` ${hints} `, width: visibleWidth(hints) + 2 } : undefined,
      })]
    },
  }
  let transcriptTop = 0
  const fixedTranscriptRows = (width: number): number => {
    transcriptTop = header.render(width).length + viewStatus.render(width).length
    return transcriptTop + scrollIndicator.render(width).length
      + 1 // composer rule
      + todoContainer.render(width).length
      + compactionStatusLine.render(width).length
      + statusNotice.render(width).length
      + 1 // prompt context
      + pendingQueue.render(width).length
      + questionContainer.render(width).length
      + editor.render(width).length
  }
  const transcriptViewport = new TranscriptViewport(
    chat,
    width => Math.max(1, runtime.terminal.rows - fixedTranscriptRows(width)),
    scrollState,
    (line, needle, occurrence) =>
      underlineTextInStyledLine(line, needle, text => palette.underline(text), occurrence),
    resolved.fullscreen ? {
      top: () => transcriptTop,
      render: () => ui.requestRender(),
      copy: text => { void copyToClipboard(text) },
      highlight: () => {
        if (!resolved.theme.color || !resolved.theme.truecolor) return '7'
        return currentScheme === 'light' ? '48;2;184;222;237' : '48;2;3;54;70'
      },
    } : undefined,
  )
  const selection = transcriptViewport.selection
  const fullscreenLayout = selection && new FullscreenLayout(ui, selection)
  if (fullscreenLayout) ui.addChild(fullscreenLayout)
  const screenContent = fullscreenLayout ?? ui
  const scrollIndicator = new ScrollIndicator(transcriptViewport, palette)
  /** Live facts for the side panel, recomputed on render. */
  const sidePanelLines = (width: number, height: number): string[] => {
    const selection = agent.model.current()
    const hit = cacheHitRate(tokens)
    const goal = foldGoal(agent.session.snapshotEvents()).goal
    const jobs = ctx.jobs.list(agent.session.id)
    const { sessionPanel: t, composer } = messages()
    const hide = `Ctrl+B ${t.hide}`
    const title = `◆ ${t.session}`
    const gap = width - visibleWidth(title) - visibleWidth(hide)
    const labelWidth = Math.max(
      visibleWidth(t.model),
      visibleWidth(t.cwd),
      visibleWidth(t.jobs),
      visibleWidth(t.goal),
      visibleWidth(t.tokens),
    )
    const row = (label: string, value: string, accent = false): string => {
      const pad = ' '.repeat(Math.max(0, labelWidth - visibleWidth(label)) + 2)
      return `${accent ? palette.accent(label) : palette.dim(label)}${pad}${value}`
    }
    const model = selection === undefined
      ? row(t.model, composer.unset)
      : row(t.model, displayInlineText(targetLabel(selection)))
    const stats = row(t.tokens, `↑${formatTokens(tokens.input)} ↓${formatTokens(tokens.output)}`)
    const usage = [
      hit === undefined ? '' : `${composer.cache} ${hit}%`,
      contextPercent === undefined ? '' : `${composer.context} ${contextPercent}%`,
    ].filter(Boolean).join(' · ')
    const counts = jobs.length === 0 ? t.none : t.counts(jobs.filter(job => job.status === 'running').length, jobs.length)
    const heading = gap < 1 ? palette.accent(hide) : `${palette.bold(palette.accent(title))}${' '.repeat(gap)}${palette.dim(hide)}`
    const jobLine = row(t.jobs, counts, true)
    const objective = goal === undefined ? t.none : displayInlineText(`${goal.phase}: ${goal.objective}`)
    const goalLine = row(t.goal, objective, true)
    // The footer already identifies the workspace. Preserve live work first
    // when the panel has only a few rows above it.
    if (height < 7) {
      const summary = [heading, jobLine, goalLine, model, stats, usage]
      return summary.slice(0, height).map(line => truncateToWidth(line, width))
    }
    return [
      heading,
      model,
      row(t.cwd, shortenCwd(formattedCwd, Math.max(1, width - labelWidth - 2))),
      jobLine,
      goalLine,
      stats,
      ...(usage === '' ? [] : [palette.dim(usage)]),
    ]
  }
  const sidePanelHeight = (): number => Math.max(1, runtime.terminal.rows - fixedTranscriptRows(runtime.terminal.columns))
  const sidePanel = new SidePanel(sidePanelLines, sidePanelHeight)
  const rightPanel = {
    invalidate(): void {
      preview?.invalidate()
      sidePanel.invalidate()
    },
    render(width: number, height = sidePanelHeight()): readonly string[] {
      return preview !== undefined ? preview.render(width, height) : sidePanel.render(width, height)
    },
  }
  const splitTranscript = new SplitTranscript(
    transcriptViewport,
    rightPanel,
    sidePanelHeight,
    text => palette.dim(text),
    () => sidePanelOpen || preview !== undefined,
  )
  screenContent.addChild(header)
  screenContent.addChild(viewStatus)
  screenContent.addChild(splitTranscript)
  screenContent.addChild(scrollIndicator)
  screenContent.addChild(composerDivider)
  todoContainer.addChild(planModeStrip)
  todoContainer.addChild(todo)
  screenContent.addChild(todoContainer)
  screenContent.addChild(compactionStatusLine)
  screenContent.addChild(statusNotice)
  screenContent.addChild(promptContext)
  screenContent.addChild(pendingQueue)
  screenContent.addChild(questionContainer)
  screenContent.addChild(editor)
  ui.setFocus(editor)
  const updateTerminalTitle = (): void => {
    runtime.terminal.setTitle(displayText(
      sessionTitle === undefined ? resolved.title : `${sessionTitle} — ${resolved.title}`,
    ))
  }
  updateTerminalTitle()

  const updatePromptSurface = (): void => {
    updatePromptValues()
    const inputPrompt = renderInputPrompt()
    editor.setPrompt({ first: inputPrompt, continuation: ' '.repeat(visibleWidth(inputPrompt)) })
    promptContext.invalidate()
  }
  const requestRender = (): void => {
    if (disposed) return
    updatePromptSurface()
    ui.requestRender()
  }
  /**
   * Repaint only the animated composer surface. Status glyphs, elapsed
   * compaction time and prompt values change at animation rate without
   * touching the transcript; a scoped component render lets pi-tui reuse the
   * previous transcript rows instead of walking/rebuilding a long session frame.
   * Fullscreen mode composes its window through the layout container, so it
   * keeps the full render path.
   */
  const requestStatusRender = (): void => {
    if (disposed) return
    updatePromptSurface()
    if (fullscreenLayout === undefined) {
      ui.requestComponentRender(composerDivider)
      ui.requestComponentRender(editor)
      ui.requestComponentRender(promptContext)
      ui.requestComponentRender(compactionStatusLine)
      return
    }
    ui.requestRender()
  }
  // A prompt value that changes on its own schedule (e.g. a plugin-owned
  // `${custom}` fragment) redraws through the registry's coalesced notification;
  // built-ins are already covered by the state-change callers of requestRender.
  const disposePromptChanges = ctx.tuiPrompt.subscribe(requestRender)

  const scrollTranscript = (direction: -1 | 1): void => {
    transcriptViewport.scrollBy(direction * transcriptViewport.pageSize())
    requestRender()
  }

  const scrollTranscriptTo = (edge: 'top' | 'bottom'): void => {
    if (edge === 'top') transcriptViewport.scrollToTop()
    else transcriptViewport.scrollToBottom()
    requestRender()
  }

  const appendTranscript = (message: string, kind: 'info' | 'warning' | 'error' = 'info'): void => {
    const color = kind === 'error' ? palette.error : kind === 'warning' ? palette.warning : palette.dim
    chat.addChild(new Spacer(1))
    chat.addChild(new Text(color(displayText(message)), 0, 0))
    requestRender()
  }

  /**
   * Short-lived interface feedback stays outside the scrollback and exit replay.
   */
  const appendNotice = (message: string, kind: 'info' | 'warning' | 'error' = 'info'): void => {
    if (kind === 'error') return appendTranscript(message, kind)
    if (disposed) return
    const warning = kind === 'warning'
    statusNotice.setText((warning ? palette.warning : palette.accent)(displayInlineText(message)))
    clearTimeout(statusNoticeTimer)
    statusNoticeTimer = setTimeout(() => {
      statusNotice.setText('')
      ui.requestRender()
    }, warning ? 4_000 : 2_000).unref()
    requestRender()
  }

  /**
   * Pull one pending message out of the inbox and into the editor for editing.
   * Removing first means the agent cannot claim the old copy while the user
   * rewrites it; submission then re-delivers it to the same queue boundary.
   */
  const recallQueuedMessage = (entry: QueuedUserMessage): boolean => {
    if (disposed) return false
    const current = queuedUserMessages(agent.inbox).find(candidate => candidate.id === entry.id)
    if (current === undefined || !agent.inbox.remove(current.id)) {
      appendNotice(messages().notices.queueGone, 'warning')
      return false
    }
    const draft = editor.getText()
    const nextText = draft.trim() === '' ? current.text : `${current.text}\n\n${draft}`
    const extras = recalledExtraBlocks(current.message.content)
    recalledQueue ??= { targets: new Set<InboxTarget>(), extras: [] }
    recalledQueue.targets.add(current.target)
    recalledQueue.extras.push(...extras)
    editor.reservePasteIds(queuedAttachmentIds(current.message.content))
    editor.setText(nextText)
    requestRender()
    appendNotice(messages().notices.queueRecalled)
    return true
  }

  // Ctrl+C leaves only on a second press. The first one arms the exit and puts
  // the reminder in the prompt's placeholder row, so a stray Ctrl+C while
  // reaching for a scroll or a chord costs one keystroke instead of the
  // session. The wait between the two presses is unbounded — take as long as
  // needed — because the arming is dropped by any real keystroke rather than by
  // a timer: once the reminder is gone, the next Ctrl+C arms again instead of
  // leaving. Presses that belong to one keystroke (a held key, or both bytes in
  // one chunk) never confirm their own arming.
  const exitConfirm = new ExitConfirm(now)
  editor.hint = width => {
    const { composer: t, notices } = messages()
    if (exitConfirm.isArmed) {
      return palette.warning(visibleWidth(notices.confirmExit) <= width ? notices.confirmExit : `Ctrl+C ${t.exit}`)
    }
    if (runningStatus !== undefined) {
      if (resolved.theme.inputPlaceholder !== DEFAULT_INPUT_PLACEHOLDER) {
        return palette.dim(displayInlineText(resolved.theme.inputPlaceholder))
      }
      const elapsed = now() - runningStatus.startedAt
      const hints: [string, string][] = [['Esc', t.cancel], ['Enter', t.steer]]
      if (elapsed >= 1_000) hints.push(['', formatStatusDuration(elapsed)])
      return actionHints(width, palette, hints)
    }
    if (editor.vimMode === 'normal') return `${palette.accent('NORMAL')} · ${palette.dim(t.insert)}`
    return palette.dim(t.task)
  }
  editor.onVimModeChange = () => {
    updatePromptValues()
    ui.requestRender()
  }
  const promptPredictor = new PromptPredictor({
    streamer: { stream: options => ctx.llm.stream(options) },
    route: () => {
      const selection = agent.model.current()
      return selection === undefined ? undefined : { provider: selection.provider, model: selection.model }
    },
    sessionId: () => agent.session.id,
    events: () => agent.session.snapshotEvents(),
    draft: () => editor.getText(),
    isBusy: () => agent.status === 'running' || runningStatus !== undefined || compacting !== undefined || overlayManager.hasActiveOverlay() || exitConfirm.isArmed,
    onUpdate: () => {
      editor.invalidate()
      requestRender()
    },
  }, resolved.promptPrediction)
  let completedTurnForPrediction = false
  editor.ghostText = () => {
    if (exitConfirm.isArmed || runningStatus !== undefined || compacting !== undefined || overlayManager.hasActiveOverlay()) return undefined
    return promptPredictor.current(editor.getText())
  }
  editor.ghostStyle = text => palette.dim(text)
  editor.ghostBadge = () => currentLocale() === 'zh' ? 'Tab 填充' : 'Tab'
  editor.onAcceptGhost = () => {
    promptPredictor.clear()
  }
  editor.onDismissGhost = () => promptPredictor.dismiss()
  /** Pending settle of a confirming Ctrl+C, cancelled by the next press. */
  let exitSettleTimer: ReturnType<typeof setTimeout> | undefined
  const clearExitSettle = (): void => {
    if (exitSettleTimer === undefined) return
    clearTimeout(exitSettleTimer)
    exitSettleTimer = undefined
  }
  const disarmExit = (): void => {
    clearExitSettle()
    if (!exitConfirm.disarm()) return
    requestRender()
  }

  const extensionTheme: TuiTheme = Object.freeze({
    text: (value: string) => palette.text(value),
    brand: (value: string) => resolved.theme.color
      ? resolved.theme.truecolor ? brandText(value) : palette.brand(value)
      : value,
    dim: (value: string) => palette.dim(value),
    accent: (value: string) => palette.accent(value),
    success: (value: string) => palette.success(value),
    warning: (value: string) => palette.warning(value),
    error: (value: string) => palette.error(value),
    bold: (value: string) => palette.bold(value),
  })
  const overlayManager = new TuiOverlayManager({
    viewport: () => Object.freeze({
      columns: runtime.terminal.columns,
      rows: runtime.terminal.rows,
    }),
    theme: () => extensionTheme,
    display: displayText,
    show: (component, options, placement) => {
      if (placement === 'overlay') {
        return screenContent.showOverlay(component, options)
      }
      selection?.invalidateScreen()
      const modal = new InlineModalComponent(
        component,
        resolved.questionDialogWidth,
        resolved.questionDialogMaxHeight,
      )
      questionContainer.clear()
      questionContainer.addChild(modal)
      ui.setFocus(component)
      return {
        hide(): void {
          selection?.invalidateScreen()
          questionContainer.clear()
          ui.setFocus(editor)
        },
      }
    },
    invalidate: () => {
      requestRender()
      if (automation.pending && !overlayManager.hasActiveOverlay()) automation.wake()
    },
    reportError: (error) => {
      const message = errorChain(error)
      ctx.logger.warn(`ui-tui: overlay failed: ${message}`)
      /* v8 ignore next -- shutdown removes overlays before the terminal stops */
      if (disposed) return
      appendNotice(`TUI overlay failed: ${message}`, 'error')
    },
  })

  modelController = createModelController({
    ctx,
    agent,
    resolved,
    palette,
    overlayManager,
    appendNotice,
    requestRender,
    isDisposed,
  })
  updatePromptValues()

  // `/dsh hub` and `/dsh stats` are host-row commands; the row emits and the
  // terminal renders, so the panels stay in the terminal's modal queue.
  /** Command names this terminal owns; `/help` groups them under Terminal. */
  const ownedCommands = new Set<string>()
  /** Terminal-local slash commands registered by TUI extensions. */
  const terminalSlashCommands = new Map<string, TuiSlashCommand>()

  /**
   * Resources owned by this chat mount. They are released by `dispose()` so a
   * `/new` or `/rewind` swap cannot leave a viewer, recorder or dashboard
   * serving the conversation that was just replaced.
   */
  const sessionCleanups: { readonly label: string, run: () => Promise<void> | void }[] = []
  const runSessionCleanups = async (): Promise<void> => {
    for (const cleanup of sessionCleanups.splice(0).reverse()) {
      // A swap awaits this before mounting the next conversation, so a socket
      // that never finishes closing must not leave the terminal input-dead.
      const running = (async () => { await cleanup.run() })().catch((error: unknown) => {
        ctx.logger.warn(`ui-tui: ${cleanup.label} cleanup failed: ${errorChain(error)}`)
      })
      let timer: NodeJS.Timeout | undefined
      try {
        await Promise.race([
          running,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, SESSION_CLEANUP_TIMEOUT_MS)
            timer.unref()
          }),
        ])
      } finally {
        clearTimeout(timer)
      }
    }
  }

  /** Active `/record` session; the terminal write below tees into it. */
  let recorder: ScreenRecorder | undefined
  const originalWriteDescriptor = Object.getOwnPropertyDescriptor(runtime.terminal, 'write')
  const terminalWrite = runtime.terminal.write.bind(runtime.terminal)
  const wrappedTerminalWrite = (data: string): void => {
    try {
      recorder?.write(data)
    } catch {
      // A full disk or a revoked fd must not throw out of the render path;
      // drop the recording instead of taking the session down with it.
      const failed = recorder
      recorder = undefined
      try {
        failed?.stop()
      } catch {
        // The recorder is already unusable; nothing left to close.
      }
    }
    terminalWrite(data)
  }
  runtime.terminal.write = wrappedTerminalWrite
  const restoreTerminalWrite = (): void => {
    if (runtime.terminal.write !== wrappedTerminalWrite) return
    if (originalWriteDescriptor !== undefined) Object.defineProperty(runtime.terminal, 'write', originalWriteDescriptor)
    else Reflect.deleteProperty(runtime.terminal, 'write')
  }

  /**
   * Clipboard routes for this launch, resolved once: the multiplexer envelope
   * and the installed host writers do not change while the session runs.
   */
  const clipboardMultiplexer = classifyMultiplexer()
  const clipboardWriters = nativeClipboardCommands()

  /**
   * Put text on the user's clipboard.
   *
   * The terminal sequence always goes out first, through the ordered write path
   * so it cannot tear a frame. A local desktop writer covers terminals that
   * ignore OSC 52. Over SSH only the terminal can reach the client.
   * @param text - clipboard payload.
   */
  const copyToClipboard = async (text: string): Promise<void> => {
    // TERM alone may describe a tmux on the far side of SSH, not a local server.
    if (!process.env.TMUX || !await writeTmuxClipboard(text)) {
      runtime.terminal.write(clipboardSequences(text, clipboardMultiplexer))
    }
    const writer = clipboardWriters[0]
    if (writer === undefined) return
    try {
      const child = spawn(writer.command, [...writer.args], {
        env: { ...process.env, ...writer.env },
        stdio: ['pipe', 'ignore', 'ignore'],
      })
      // Clipboard copy is best effort: a missing binary or a revoked pipe must
      // never surface as an unhandled error in the middle of a session.
      child.on('error', () => {})
      child.stdin?.on('error', () => {})
      child.stdin?.end(text, 'utf8')
      child.unref()
    } catch {
      // Same contract: the terminal sequence already carried the payload.
    }
  }

  const piPanelDeps = {
    ctx,
    agent,
    overlayManager,
    palette,
    cwd,
    // Read through the closure: the asynchronous probe below can land after
    // the first frame, and the Hub must show the branch it knows by then.
    get branch() { return branch },
    tokens: () => tokens,
    contextWindow: () => modelController.contextWindow(),
    isDisposed,
    requestRender,
  }
  const gitRunner = createGitRunner()
  const openUrl = createUrlOpener()
  const disposePiPanels = [
    ctx.on('dsh-pi/open-hub', () => {
      void openPiHub(piPanelDeps).catch((error: unknown) => {
        ctx.logger.warn(`ui-tui: DSH Hub failed: ${errorChain(error)}`)
      })
    }),
    ctx.on('dsh-pi/open-stats', () => {
      openPiStats(piPanelDeps)
    }),
  ]

  const renderStatus = (): void => {
    requestStatusRender()
  }

  /** Stop the turn-phase running and fade-out timers and drop both states. */
  const clearTurnStatus = (): void => {
    if (runningStatus !== undefined) {
      clearInterval(runningStatus.timer)
      runningStatus = undefined
    }
    if (fadingStatus !== undefined) {
      clearInterval(fadingStatus.timer)
      fadingStatus = undefined
    }
  }

  /** Hard clear: drop every indicator, including a live compaction bracket. */
  const clearStatus = (): void => {
    clearTimeout(statusNoticeTimer)
    statusNotice.setText('')
    if (compacting !== undefined) {
      clearInterval(compacting.timer)
      compacting = undefined
    }
    clearTurnStatus()
  }

  /**
   * Hand the last active glyph to a fade-out that re-renders until it settles
   * on the `>` caret, then stops its own timer. A hard clear (teardown) skips
   * this via {@link clearStatus}.
   */
  const beginFadeOut = (glyph: string): void => {
    clearTurnStatus()
    const fading: FadingStatus = {
      glyph,
      endedAt: now(),
      timer: setInterval(() => {
        if (now() - fading.endedAt >= STATUS_FADE_MS) clearTurnStatus()
        renderStatus()
      }, STATUS_ANIMATION_INTERVAL_MS),
    }
    fadingStatus = fading
  }

  const setStatus = (status: AgentStatus): void => {
    const priorTurn = runningStatus?.turn
    const fadeOutGlyph = status !== 'running' ? runningStatus?.lastGlyph : undefined
    if (status === 'running') clearTurnStatus()
    else if (fadeOutGlyph !== undefined) beginFadeOut(fadeOutGlyph)
    else clearTurnStatus()
    editor.borderColor = status === 'running' ? text => palette.accent(text) : text => palette.dim(text)
    if (status === 'running') {
      markSessionEventsDirty()
      const events = snapshotStatusEvents()
      const turn = priorTurn ?? openTurn(events)
      const running: RunningStatus = {
        turn,
        startedAt: now(),
        // Seed with the current phase (ttft before the first step opens) so the
        // fade-out always has a glyph, even for a turn that ends before a render.
        lastGlyph: TIMING_BUCKET_GLYPHS[stepTimingTracker.openStepPhase(events) ?? 'ttft'],
        // Refresh every tick so the fading prompt phase glyph animates even
        // before the first token, when no streaming component exists yet.
        timer: setInterval(renderStatus, STATUS_ANIMATION_INTERVAL_MS),
      }
      runningStatus = running
    }
    requestRender()
  }

  const refreshStatus = (): void => {
    renderStatus()
  }

  const parsedTool = (event: Extract<SessionEvent, { type: 'tool/call' }>): ToolCardComponent => {
    const parsed = children.toolCall(event.data)
    const card = new ToolCardComponent(
      event.data.name,
      parsed,
      ctx.tools.get(event.data.name, agent),
      resolved.maxToolOutputLines,
      resolved.maxDiffEditLength,
      palette,
      mdTheme,
    )
    card.setVisibility(toolsVisibility)
    toolCards.set(event.data.callId, card)
    allToolCards.add(card)
    toolCardInfo.set(card, { name: event.data.name, callId: event.data.callId, turn: event.data.turn })
    return card
  }

  const renderEvent = (
    event: SessionEvent,
    options: {
      addHistory: boolean
      /** A live session event, not a transcript rebuild. */
      live?: boolean
    },
  ): void => {
    // `plan/mode` belongs to the host plan-mode plugin, which this package does
    // not import: read the log event structurally so a deployment without the
    // plugin simply never sees one.
    if ((event.type as string) === 'plan/mode') {
      planActive = (event as { readonly data?: { readonly active?: unknown } }).data?.active === true
      planModeStrip.update(planActive)
      return
    }
    if (children.observe(event)) return
    switch (event.type) {
      case 'user/message': {
        // Injected context (plugin/goal source) renders as a dim context card,
        // not a human bubble; only a direct human prompt is a user message. The
        // boolean avoids narrowing `source`, so the label keeps its full union.
        const source = event.data.source
        if (source.kind !== 'user') {
          if (source.kind === 'dsh-pi-orchestration') break
          // A `/skill:<name>` invocation injects the full skill body as durable
          // context. Render a compact chip only: never expand the body in the
          // transcript, even under Ctrl+O.
          const invoked = source as { kind?: unknown; name?: unknown }
          if (invoked.kind === 'skill-invocation' && typeof invoked.name === 'string') {
            chat.addChild(new Spacer(1))
            chat.addChild(new Text(palette.dim(`Skill · ${displayText(invoked.name)}`), 0, 0))
            break
          }
          const references = sessionReferenceCard(event.data.source)
          if (references !== undefined) {
            chat.addChild(new Spacer(1))
            chat.addChild(new Text(palette.dim(`Referenced sessions · ${references.map(displayText).join(', ')}`), 0, 0))
            break
          }
          const text = contentText(event.data.content).trim()
          /* v8 ignore next -- context events with empty content are rejected by their owning producers. */
          if (text) {
            // The tui type view lacks plugin-augmented source kinds (e.g. goal),
            // so read the display label without narrowing on `kind`. The session
            // log is a durable/replay boundary: a corrupt or foreign injected
            // source may not match the typed shape, so fall back to `context`.
            const labelled = source as { kind?: unknown; plugin?: unknown }
            const label = typeof labelled.plugin === 'string' ? labelled.plugin
              : typeof labelled.kind === 'string' ? labelled.kind
                : 'context'
            const summary = 'summary' in source && typeof source.summary === 'string' ? source.summary : undefined
            const card = new ContextCardComponent(label, text, palette, summary)
            card.setHidden(toolsVisibility === 'hidden')
            card.setExpanded(toolsVisibility === 'expanded')
            contextCards.add(card)
            chat.addChild(card)
          }
          break
        }
        // The user text carries machine-readable reference lines plus the
        // full attachment context block. The transcript restores the compact
        // references and drops the payload block: collapse visually, never
        // expand — the payload itself stays durably in the session log for
        // the agent.
        const text = displayText(redactSecrets(transcriptUserText(event.data.content).trim()))
        sealActivity()
        if (options.live === true) resetPreview()
        if (text) {
          chat.addChild(new Spacer(1))
          chat.addChild(new UserMessageComponent(text, palette, mdTheme, undefined, cwd))
          ensureActivity()
          if (options.addHistory) {
            editor.addToHistory(text)
            promptHistory = rememberPrompt(promptHistory, text)
          }
        }
        break
      }
      case 'step/start':
        setActivityPhase('ttft')
        pendingReport = undefined
        break
      case 'assistant/message':
        pendingReport = event.data.message.content.some(block => block.type === 'tool-call') ? undefined : event.data
        break
      case 'llm/retry':
        setActivityPhase('ttft')
        pendingReport = undefined
        break
      // Compact tool rows come without a transcript spacer.
      case 'tool/call':
        pendingReport = undefined
        const feed = ensureActivity()
        setActivityPhase('tools')
        feed.add(parsedTool(event))
        break
      case 'tool/result': {
        const callId = event.data.message.source.callId
        let card = toolCards.get(callId)
        if (card === undefined) {
          card = new ToolCardComponent(
            'tool',
            { value: {}, valid: true },
            undefined,
            resolved.maxToolOutputLines,
            resolved.maxDiffEditLength,
            palette,
            mdTheme,
          )
          card.setVisibility(toolsVisibility)
          ensureActivity().add(card)
          allToolCards.add(card)
          toolCardInfo.set(card, { name: 'tool', callId, turn: event.data.turn })
        }
        card.updateResult(event.data)
        toolCards.delete(callId)
        break
      }
      case 'todo/write':
        todo.update(event.data.todos)
        break
      case 'turn/start':
        // Plan strip is turn-scoped: keep it after turn/end for reading, clear on the next turn.
        todo.update([])
        skipCompletionNotifyTurns.delete(event.data.turn)
        if (options.live === true) resetPreview()
        break
      case 'session/title':
        sessionTitle = event.data.title
        header.invalidate()
        updateTerminalTitle()
        break
      case 'turn/end': {
        const report = pendingReport?.turn === event.data.turn ? pendingReport : undefined
        pendingReport = undefined
        const reason = event.data.reason
        setActivityPhase('settled')
        if (options.live === true) resetPreview()
        const content = report?.message.content ?? []
        const activities = turnActivities
        // Every group settles together, including groups sealed by steering.
        for (const group of activities) group.phase = 'settled'
        activity = undefined
        turnActivities = []
        if (reason.kind === 'completed' && children.awaitingDelivery) break
        chat.addChild(new AssistantReportComponent(content, reason.kind, event.time, palette, mdTheme, cwd, activities))
        switch (reason.kind) {
          case 'completed': {
            const answer = assistantAnswerText(content)
            if (answer.trim() !== '') assistantAnswers = recordAssistantAnswer(assistantAnswers, answer)
            if (!skipCompletionNotifyTurns.delete(event.data.turn)) notifyTurnComplete(answer)
            break
          }
          case 'error': {
            if (!liveErrors.delete(event.data.turn)) appendNotice(reason.error.message, 'error')
            break
          }
          case 'aborted':
            appendTranscript(reason.reason.kind === 'disposed'
              ? 'Turn stopped: the agent was disposed.'
              : 'Turn cancelled.', 'warning')
            break
          case 'max-tokens':
            appendTranscript(messages().notices.turnLimit, 'warning')
            break
          case 'blocked':
            appendTranscript(messages().notices.turnBlocked, 'warning')
            break
          case 'interrupted':
            appendTranscript(messages().notices.turnInterrupted, 'warning')
            break
          case 'forked':
            appendTranscript(messages().notices.turnForkBoundary, 'warning')
            break
          default:
            // TurnEndReasonMap is merge-extensible: a plugin-added outcome
            // still names why the agent stopped rather than ending silently.
            appendTranscript(`Turn ended: ${(reason as { kind: string }).kind}.`, 'warning')
            break
        }
        break
      }
      default:
        break
    }
  }

  const renderCompactionMarker = (): void => {
    chat.addChild(new Spacer(1))
    chat.addChild(new Text(palette.dim(COMPACTION_MARKER), 0, 0))
  }

  /**
   * Replay the human transcript from the append-only log. The model-visible
   * surface shadows compacted ranges, so it is not the source here: every
   * append-origin message stays rendered, and a replacement contributes at most
   * the compaction marker at its own log position.
   *
   * The `tool/call` pairing check has no live counterpart, because only replay
   * can meet an orphan: `tool/call` carries no `surfaceOp` of its own, so it
   * inherits transcript membership from the `assistant/message` that advertised
   * it, which the live listener has necessarily just rendered. A loaded log is a
   * replay boundary, so the pairing is re-derived here instead of assumed.
   */
  // `/clear` moves the view forward without deleting history. Keeping the last
  // rendered sequence makes the clear survive later rebuilds (theme, reasoning,
  // detail toggles) instead of letting the full log reappear.
  let clearedThroughSeq: SessionEvent['seq'] | undefined

  const rebuildTranscript = (populateHistory: boolean): void => {
    markSessionEventsDirty()
    chat.clear()
    children = new ChildActivity(palette, row => chat.addChild(row))
    toolCards.clear()
    allToolCards.clear()
    toolCardInfo.clear()
    contextCards.clear()
    liveErrors.clear()
    assistantAnswers = []
    activity = undefined
    turnActivities = []
    pendingReport = undefined
    todo.update([])
    const transcriptCalls = transcriptToolCallIds(agent.session)
    const snapshot = agent.session.snapshotEvents()
    // A turn view supersedes the `/clear` marker: looking at a past turn is an
    // explicit request to bring that part of the history back.
    if (viewRange !== undefined || clearedThroughSeq !== undefined) {
      for (const event of snapshot) {
        if (viewRange ? event.seq >= viewRange.from : event.seq > clearedThroughSeq!) break
        if (!isReplacementSurfaceEvent(event)) children.seed(event)
      }
    }
    const events = viewRange === undefined ? eventsAfterSeq(snapshot, clearedThroughSeq) : snapshot
    for (const event of events) {
      if (viewRange !== undefined && !withinTurnView(event, viewRange)) continue
      if (isReplacementSurfaceEvent(event)) {
        if (isCompactCheckpoint(event)) renderCompactionMarker()
        continue
      }
      if (event.type === 'tool/call' && !transcriptCalls.has(event.data.callId)) continue
      renderEvent(event, { addHistory: populateHistory })
    }
    // The durable step/start cannot reconstruct chunks still in flight.
    if (viewRange === undefined && previewPhase !== undefined) setActivityPhase(previewPhase)
    // Plan mode is durable state, not transcript content: a `/clear` marker
    // must not hide the strip, so read the full log rather than the replay.
    planActive = planModeActive(agent.session.snapshotEvents())
    planModeStrip.update(planActive)
    requestRender()
  }

  const redrawTranscript = (): void => {
    selection?.clear()
    transcriptViewport.clearFocus()
    rebuildTranscript(false)
    transcriptViewport.scrollToBottom()
  }

  /** Leave any single-turn view and restore the live transcript. */
  const resetTurnView = (): boolean => {
    if (viewRange === undefined) return false
    viewRange = undefined
    lastSearchNeedle = undefined
    transcriptViewport.clearFocus()
    viewStatus.setText('')
    redrawTranscript()
    return true
  }

  /** Rebuild the transcript around one turn and show its first row. */
  const showTurnView = (range: TurnViewRange): void => {
    viewRange = range
    lastSearchNeedle = undefined
    transcriptViewport.clearFocus()
    viewStatus.setText(palette.dim(`viewing turn ${String(range.turn)} · /view all to return live`))
    redrawTranscript()
    transcriptViewport.scrollToTop()
    requestRender()
  }

  /** Enter a turn view by number; false when the turn is unknown. */
  const viewTurn = (turn: number): boolean => {
    const range = turnViewRange(agent.session.snapshotEvents(), turn)
    if (range === undefined) return false
    showTurnView(range)
    return true
  }

  const questions = createQuestionQueue({
    ctx,
    agent,
    resolved,
    palette,
    overlayManager,
    requestRender,
    isDisposed,
    questionMaxHeight: () => {
      const width = runtime.terminal.columns
      const editorRows = editor.render(width).length
      return Math.max(1, Math.min(
        resolved.questionDialogMaxHeight,
        runtime.terminal.rows - editorRows,
      ))
    },
  })

  // Optional and independently mounted. Cordis transiently leaves this sibling
  // non-ACTIVE during command callbacks, so the non-strict read is intentional;
  // terminal fiber states still exclude failed, closing, and closed providers.
  const sessionQueryService = (): SessionQueryEngine | undefined => {
    const implementation = ctx.reflect._getImpl('sessionQuery', false)
    if (implementation === undefined || implementation.ctx.fiber.state >= FIBER_FAILED) return undefined
    return ctx.get('sessionQuery', false)
  }
  const resume = createResumeController({
    ctx,
    agent,
    runtime,
    resolved,
    palette,
    overlayManager,
    sessionQuery: sessionQueryService,
    ui,
    editor,
    screen,
    appendNotice,
    requestRender,
    isDisposed,
    agentStatus,
  })

  /**
   * Render the whole transcript (not the scrolled window) for the exit replay.
   * A component that throws must not strand the channel with mouse reporting
   * or colors still on, so a failed render simply replays nothing.
   */
  const replayTranscript = (): readonly string[] | undefined => {
    if (!screen.isActive() || !resolved.fullscreenExitTranscript) return undefined
    try {
      return chat.render(runtime.terminal.columns)
    } catch (error: unknown) {
      ctx.logger.warn(`ui-tui: could not render the exit transcript: ${errorChain(error)}`)
      return undefined
    }
  }

  const shutdown = (exitProcess: boolean): Promise<void> => {
    shuttingDown ??= (async () => {
      disposed = true
      selection?.clear()
      overlayManager.beginShutdown()
      modelController.resetContextResolution()
      clearStatus()
      for (const controller of commandControllers) controller.abort(new Error('TUI disposed'))
      commandControllers.clear()
      for (const controller of referenceControllers) controller.abort(new Error('TUI disposed'))
      referenceControllers.clear()
      // The cache checkpoints on its own disposal, but that write is
      // fire-and-forget; checkpoint here while the session and its projections
      // are live so the next /resume lists what this session ended on.
      await checkpointSessionCache(ctx, agent.session, ctx.logger)
      await tuiServiceFiber?.dispose()
      tuiServiceFiber = undefined
      questions.rejectAll()
      await overlayManager.dispose()
      modelController.clearOverlay()
      questions.unregister()
      await runtime.terminal.drainInput(100, 20)
      ui.stop()
      // Replay the conversation into the normal screen's scrollback on a real
      // exit only: a dispose/reload or a resume handoff replaces this UI and
      // replays nothing.
      screen.leave(exitProcess ? replayTranscript() : undefined)
      if (exitProcess) {
        // The launcher supplies the wording when it can; the shipped one cannot
        // pass a ctx key from the outside, so it hands the resume hint down as
        // an environment flag and the session id comes from the session itself.
        const goodbye = runtime.goodbyeMessage
          ?? (process.env.DSH_PI_LAUNCHED === '1'
            ? `Resume this session: dsh-pi --resume ${agent.session.id}`
            : undefined)
        if (goodbye !== undefined) {
          runtime.terminal.write(`${palette.dim(displayText(goodbye))}\n`)
        }
        runtime.exit(0)
      }
    })()
    return shuttingDown
  }

  const requestExit = (): void => {
    if (committing) return appendNotice(messages().retryTurn.busy, 'warning')
    automation.dispose()
    interview.cancel()
    if (agent.status === 'running') {
      agent.cancel({ kind: 'user' })
      appendNotice(messages().notices.cancellingExit, 'warning')
      void agent.whenIdle().then(() => shutdown(true))
      return
    }
    void shutdown(true)
  }

  /**
   * Wait out the settle window after a confirming Ctrl+C. A tap is one press and
   * then silence; a held key keeps interrupting, and every further press — plus
   * any other keystroke through {@link disarmExit} — clears this timer before it
   * can fire, so holding Ctrl+C never leaves the session.
   */
  const armExitSettle = (): void => {
    clearExitSettle()
    exitSettleTimer = setTimeout(() => {
      exitSettleTimer = undefined
      if (!exitConfirm.settle()) return
      requestExit()
    }, EXIT_CONFIRM_SETTLE_MS)
  }

  let currentScheme: TerminalAppearance = 'dark'
  let currentFlavor: PaletteFlavor = resolved.theme.palette

  /**
   * Repaint every surface after the scheme or palette flavor changes. Components
   * capture `palette` and `mdTheme` by reference, so assigning their roles in
   * place updates the transcript, editor, dialogs and footer without a remount.
   */
  const repaintPalette = (): void => {
    Object.assign(palette, createPalette(resolved.theme.color, currentScheme, currentFlavor))
    Object.assign(mdTheme, markdownTheme(palette))
    // `setStatus` below re-derives `editor.borderColor` from the new palette.
    redrawTranscript()
    setStatus(agent.status)
    requestRender()
  }

  /** Swap the palette and all derived themes for the given terminal color scheme. */
  const applyColorScheme = (scheme: TerminalAppearance): void => {
    if (scheme === currentScheme) return
    currentScheme = scheme
    repaintPalette()
  }

  /** Switch the palette flavor for this terminal session. */
  const applyThemeFlavor = (flavor: PaletteFlavor): void => {
    if (flavor === currentFlavor) return
    currentFlavor = flavor
    repaintPalette()
  }

  const setToolsVisibility = (next: ToolCardVisibility): void => {
    toolsVisibility = next
    for (const card of allToolCards) card.setVisibility(toolsVisibility)
    for (const card of contextCards) {
      card.setExpanded(toolsVisibility === 'expanded')
      card.setHidden(toolsVisibility === 'hidden')
    }
    redrawTranscript()
    const zh = currentLocale() === 'zh'
    appendNotice(toolsVisibility === 'hidden'
      ? (zh ? '工具日志已精简。' : 'Compact tool log.')
      : zh
        ? (toolsVisibility === 'expanded' ? '工具与上下文卡片已展开。' : '工具与上下文卡片已折叠。')
        : `Tool and context cards ${toolsVisibility}.`)
  }

  const toggleTools = (): void => {
    // The cycle order puts the two common reading modes adjacent: preview ->
    // full detail -> summary-only, then back to the preview default.
    setToolsVisibility(toolsVisibility === 'collapsed' ? 'expanded'
      : toolsVisibility === 'expanded' ? 'hidden' : 'collapsed')
  }

  const setReasoning = (show: boolean): void => {
    showReasoning = show
    setActivityPhase(activityPhase)
    appendNotice(`Reasoning phase indicator ${show ? 'shown' : 'hidden'}. Model reasoning is never shown in this terminal.`)
  }

  const toggleReasoning = (): void => { setReasoning(!showReasoning) }

  // The selector and the argument grammar mutate the same closure state the
  // Ctrl+O cycle and Ctrl+R notice drive, so every entry converges.
  let detailsOverlay: TuiOverlaySession | undefined
  const showDetailsSelector = (): void => {
    void detailsOverlay?.close()
    const session = overlayManager.open({
      create: () => new DetailsDialog(
        toolsVisibility,
        showReasoning,
        palette,
        // Each Tab applies immediately; one dimension changes per call.
        (selection: DetailsSelection) => {
          if (selection.showReasoning !== showReasoning) setReasoning(selection.showReasoning)
          if (selection.visibility !== toolsVisibility) setToolsVisibility(selection.visibility)
        },
        () => { void session.close() },
      ),
      options: { width: resolved.detailsDialogWidth, anchor: 'center', margin: 1 },
    })
    detailsOverlay = session
    void session.closed.then(() => {
      if (detailsOverlay === session) detailsOverlay = undefined
    })
    requestRender()
  }

  // `/details` names the same transcript-detail state the Ctrl+O cycle and
  // Ctrl+R toggle mutate, so a user can jump to a mode without cycling.
  const runDetails = (rawInput: string): CommandResult => {
    const tokens = rawInput.split(/\s+/u).filter(token => token !== '')
    if (tokens.length === 0) {
      showDetailsSelector()
      return { kind: 'success' }
    }
    let visibility: ToolCardVisibility | undefined
    let reasoning: boolean | undefined
    for (let token = tokens.shift(); token !== undefined; token = tokens.shift()) {
      if (token === 'collapsed' || token === 'expanded' || token === 'hidden') {
        visibility = token
      } else if (token === 'reasoning') {
        const value = tokens[0]
        if (value === 'on' || value === 'off') {
          tokens.shift()
          reasoning = value === 'on'
        } else {
          reasoning = !showReasoning
        }
      } else {
        const suggestion = closestMatches(token, ['collapsed', 'expanded', 'hidden', 'reasoning', 'on', 'off'])[0]
        const hint = suggestion === undefined ? '' : ` Did you mean "${suggestion}"?`
        return { kind: 'error', text: `Unknown /details argument "${token}".${hint} Usage: /details [collapsed|expanded|hidden] [reasoning [on|off]]` }
      }
    }
    // Reasoning first: its transcript rebuild would drop the visibility notice.
    if (reasoning !== undefined) setReasoning(reasoning)
    if (visibility !== undefined) setToolsVisibility(visibility)
    return { kind: 'success' }
  }

  /**
   * Discovered skills as `/help` rows.
   *
   * The editor menu shortens each entry to the scope hint; `/help` needs the
   * invocation shape instead, because `/skill:<name>` is intercepted by the
   * terminal before the host command registry sees it.
   */
  const skillHelpRows = (): HelpCommand[] => skillCommands.map(command => ({
    name: command.name,
    description: command.description ?? 'Load this skill into the conversation',
    hint: '[instructions]',
  }))

  const helpCommands = (includeSkills = true): HelpCommand[] => [
    ...ctx.commands.list(agent).map(command => ({
      name: command.name,
      description: command.description,
      ...(command.input === undefined ? {} : { hint: command.input.hint }),
    })),
    ...includeSkills ? skillHelpRows() : [],
  ]

  const showHelp = (rawInput: string): void => {
    const query = rawInput.trim()
    const commands = helpCommands(query !== '')
    if (query !== '') {
      const name = query.replace(/^\/+/u, '').split(/\s+/u)[0] ?? ''
      const command = findHelpCommand(commands, name)
        ?? (name.startsWith(SKILL_COMMAND_PREFIX) ? SKILL_COMMAND : undefined)
      if (command === undefined) {
        // Concrete skill rows make the generic pattern redundant; keep it only
        // when discovery found nothing to name.
        const searchable = skills === undefined || commands.some(candidate => candidate.name.startsWith('skill:'))
          ? commands
          : [...commands, SKILL_COMMAND]
        const matches = searchHelpCommands(searchable, name)
        if (matches.length > 0) {
          chat.addChild(new Spacer(1))
          chat.addChild(new Text(palette.dim(`Commands matching "${displayInlineText(name)}"`), 0, 0))
          chat.addChild(new CommandHelpComponent(groupCommands(matches, { skills: false, owned: ownedCommands }), palette))
          chat.addChild(new Spacer(1))
          chat.addChild(new Text(palette.dim('Type /help to list every command.'), 0, 0))
          requestRender()
          return
        }
        const suggestions = closestMatches(name, commands.map(candidate => candidate.name))
        const hint = suggestions.length === 0
          ? ' Run /help to list commands.'
          : ` Did you mean ${joinChoices(suggestions.map(candidate => `/${candidate}`))}?`
        appendNotice(`No command matches "${displayInlineText(name)}".${hint}`, 'warning')
        return
      }
      chat.addChild(new Spacer(1))
      chat.addChild(new CommandHelpComponent([
        { title: commandGroupTitle(command.name, ownedCommands), entries: [helpEntry(command)] },
      ], palette))
      const completable = command.name === 'help'
        || command.name === 'model' || command.name === 'switch'
        || argumentCompletions(command.hint, '').length > 0
      chat.addChild(new Spacer(1))
      chat.addChild(new Text(palette.dim([
        'Type /help to list every command.',
        ...(completable ? ['Tab completes the arguments shown above.'] : []),
      ].join(' ')), 0, 0))
      requestRender()
      return
    }
    chat.addChild(new Spacer(1))
    chat.addChild(new CommandHelpComponent(
      groupCommands(commands, { skills: skills !== undefined, owned: ownedCommands }),
      palette,
    ))
    chat.addChild(new Spacer(1))
    const helpFooter = currentLocale() === 'zh'
      ? [
        'Enter 发送 · Shift/Alt+Enter 换行 · 空输入时 ↑/↓ 浏览历史',
        'PgUp/PgDn 滚动 · Ctrl+Home/End 顶/底 · Esc 取消轮次 · Ctrl+O 切换工具卡片',
        'Ctrl+R 推理阶段提示 · Ctrl+F 会话查找 · F3/Shift+F3 上下匹配',
        'Ctrl+T 工具面板 · Ctrl+P 输入历史 · Ctrl+L 重绘 · /keys 全部快捷键',
        '常用别名：/search /hist /cls /keys',
        'Ctrl+C 取消轮次、清空输入或空闲连按两次退出 · Ctrl+D 退出',
      ]
      : [
        'Enter send · Shift/Alt+Enter newline · ↑/↓ from an empty prompt: history',
        'PgUp/PgDn scroll · Ctrl+Home/End top/bottom · Esc cancel turn · Ctrl+O cards',
        'Ctrl+R reasoning phase indicator · Ctrl+F transcript search · F3/Shift+F3 next/prev hit',
        'Ctrl+T tool cards · Ctrl+P prompt history · Ctrl+L redraw · /hotkeys full list',
        'Aliases: /search /hist /cls /keys',
        'Ctrl+C cancel, clear input or press twice to exit · Ctrl+D exit',
      ]
    chat.addChild(new Text(helpFooter.map(line => palette.dim(line)).join('\n'), 0, 0))
    requestRender()
  }

  const showPalette = (): void => {
    chat.addChild(new Spacer(1))
    chat.addChild(new Text(
      renderPalette(palette, currentScheme, resolved.theme.color, currentFlavor).join('\n'), 0, 0,
    ))
    requestRender()
  }

  const showFindResults = (query: string, role?: FindRole): void => {
    lastFindQuery = query
    const shown = displayInlineText(query)
    const { matches, total } = searchTranscript(agent.session.snapshotEvents(), query, 80, role)
    if (total === 0) {
      appendNotice(`No transcript match for "${shown}"${role === undefined ? '' : ` in ${role}`}.`)
      return
    }
    const truncated = total > matches.length
      ? ` · ${String(matches.length)} shown`
      : ''
    const rows: PanelRow[] = matches.map((match): PanelRow => ({
      text: `turn ${match.turn === undefined ? '—' : String(match.turn)} · ${match.role.padEnd(9)}${match.occurrences > 1 ? ` ×${String(match.occurrences)}` : ''} ${match.snippet}`,
      tone: match.role === 'you'
        ? 'accent'
        : match.role === 'tool' ? 'warning' : match.role === 'result' ? 'dim' : undefined,
      highlight: query,
    }))
    openRowsPanel(
      piPanelDeps,
      `⬢ Transcript${role === undefined ? '' : ` · ${role}`} · ${String(total)} match${total === 1 ? '' : 'es'}${truncated}`,
      rows,
      { anchor: 'center', width: '88%', minWidth: 56, maxHeight: '88%', margin: 1 },
      {
        activate: (controller) => {
          const match = matches[controller.index]
          controller.close()
          if (match === undefined) return
          if (match.turn === undefined) {
            appendNotice(messages().notices.findPredates)
            return
          }
          if (!viewTurn(match.turn)) {
            appendNotice(`Turn ${String(match.turn)} is no longer in this session.`)
            return
          }
          // Land on the hit rather than the top of the turn: a short window around
          // the query survives Markdown and wrapping, with the query as fallback.
          const plain = match.snippet.replaceAll('…', '').trim()
          const at = plain.toLowerCase().indexOf(query.toLowerCase())
          const focus = at < 0
            ? query
            : plain.slice(Math.max(0, at - 24), at + query.length + 24)
          if (!transcriptViewport.scrollToText(focus, query)) transcriptViewport.scrollToText(query)
          lastSearchNeedle = query
          requestRender()
        },
      },
    )
  }

  const openFindPrompt = (role?: FindRole): void => {
    const overlay = overlayManager.open({
      create: () => new FindPrompt(
        palette,
        (query) => {
          void overlay.close()
          showFindResults(query, role)
        },
        () => { void overlay.close() },
        lastFindQuery,
        role === undefined ? 'Search transcript' : `Search transcript · ${role}`,
      ),
      options: { anchor: 'center', width: '70%', minWidth: 44, maxHeight: 12, margin: 1 },
    })
    requestRender()
  }

  const runFind = (rawInput: string): CommandResult => {
    const request = parseFindRequest(rawInput)
    if ('error' in request) return { kind: 'error', text: request.error }
    if (request.query === '') openFindPrompt(request.role)
    else showFindResults(request.query, request.role)
    return { kind: 'success' }
  }

  const clearTranscript = (): void => {
    promptPredictor.clear()
    viewRange = undefined
    lastSearchNeedle = undefined
    transcriptViewport.clearFocus()
    viewStatus.setText('')
    clearedThroughSeq = lastSeq(agent.session.snapshotEvents())
    redrawTranscript()
    appendNotice(messages().notices.transcriptCleared)
  }

  const runScroll = (rawInput: string): CommandResult => {
    const [verb = '', countText] = rawInput.trim().toLowerCase().split(/\s+/u)
    const usage = 'Usage: /scroll [top|bottom|up [n]|down [n]]'
    if (verb === '' || verb === 'bottom') {
      scrollTranscriptTo('bottom')
      appendNotice(messages().notices.transcriptBottom)
      return { kind: 'success' }
    }
    if (verb === 'top') {
      scrollTranscriptTo('top')
      return { kind: 'success' }
    }
    if (verb === 'up' || verb === 'down') {
      const count = countText === undefined ? transcriptViewport.pageSize() : Number(countText)
      if (!Number.isSafeInteger(count) || count < 1) {
        scrollTranscriptTo('bottom')
        return { kind: 'error', text: usage }
      }
      transcriptViewport.scrollBy((verb === 'up' ? -1 : 1) * count)
      requestRender()
      return { kind: 'success' }
    }
    scrollTranscriptTo('bottom')
    const suggestion = closestMatches(verb, ['top', 'bottom', 'up', 'down'])[0]
    const hint = suggestion === undefined ? '' : ` Did you mean "${suggestion}"?`
    return { kind: 'error', text: `Unknown /scroll argument "${verb}".${hint} ${usage}` }
  }

  const openToolPanel = (filter: ToolCardFilter = 'all', query = ''): void => {
    let totalCards = 0
    let runningCards = 0
    let failedCards = 0
    let hiddenCards = 0
    for (const card of allToolCards) {
      if (!toolCardInfo.has(card)) continue
      totalCards += 1
      if (!card.hasResult) runningCards += 1
      if (card.isError) failedCards += 1
      if (card.visibilityState === 'hidden') hiddenCards += 1
    }
    const entries = [...allToolCards].flatMap((card) => {
      const info = toolCardInfo.get(card)
      if (info === undefined) return []
      const status = {
        hasResult: card.hasResult,
        isError: card.isError,
        title: card.title,
        errorLabel: card.errorLabel,
        name: info.name,
        visibility: card.visibilityState,
        turn: info.turn,
      }
      return matchesToolCardFilter(status, filter, query) ? [{ card, ...info }] : []
    })
    const zh = currentLocale() === 'zh'
    if (entries.length === 0) {
      if (query !== '') {
        appendNotice(zh
          ? `未找到匹配“${displayInlineText(query)}”的工具卡片${filter === 'all' ? '' : `（筛选：${filter}）`}。`
          : `No tool cards match "${displayInlineText(query)}"${filter === 'all' ? '' : ` among ${filter}`}.`)
      } else {
        appendNotice(filter === 'all'
          ? (zh ? '当前视图暂无工具调用记录（发起任务后将在此显示）。' : 'No tool cards in this view.')
          : (zh ? `当前视图暂无 ${filter} 状态的工具卡片。` : `No ${filter} tool cards in this view.`))
      }
      return
    }
    const errorSuffix = (card: ToolCardComponent): string => {
      if (!card.isError) return ''
      const raw = card.errorLabel
      if (raw === undefined) return ''
      const label = displayInlineText(raw)
      return ` · ${label.length > 80 ? `${label.slice(0, 80)}…` : label}`
    }
    const rowFor = (entry: (typeof entries)[number]): PanelRow => {
      const { card, callId, name, turn } = entry
      const state = card.visibilityState
      const mark = state === 'expanded' ? '▼' : state === 'hidden' ? '·' : '▶'
      const status = !card.hasResult
        ? (zh ? '○ 运行中' : '○ running')
        : card.isError
          ? (zh ? '✗ 失败' : '✗ failed')
          : (zh ? '● 正常' : '● ok')
      const title = displayInlineText(card.title)
      const toolName = displayInlineText(name)
      const label = title === toolName ? title : `${title} [${toolName}]`
      const id = String(callId)
      return {
        text: `${mark} ${label} · t${String(turn)} · ${status}${errorSuffix(card)} · ${id.slice(0, 12)}`,
        ...state === 'hidden'
          ? { tone: 'dim' as const }
          : card.isError ? { tone: 'error' as const } : {},
      }
    }
    const titleParts = [zh ? '⬢ 工具卡片' : '⬢ Tool cards']
    if (filter === 'all' && query === '') {
      titleParts.push(String(totalCards))
      if (runningCards > 0) titleParts.push(zh ? `${String(runningCards)} 运行中` : `${String(runningCards)} running`)
      if (failedCards > 0) titleParts.push(zh ? `${String(failedCards)} 失败` : `${String(failedCards)} failed`)
      if (hiddenCards > 0) titleParts.push(zh ? `${String(hiddenCards)} 已隐藏` : `${String(hiddenCards)} hidden`)
    } else {
      titleParts.push(`${String(entries.length)}/${String(totalCards)}`)
      if (filter !== 'all') titleParts.push(filter)
      if (query !== '') titleParts.push(`"${query.slice(0, 24)}"`)
    }
    const buildView = (): {
      rows: PanelRow[]
      rowEntries: ((typeof entries)[number] | undefined)[]
    } => {
      const rows: PanelRow[] = []
      const rowEntries: ((typeof entries)[number] | undefined)[] = []
      let lastTurn: number | undefined
      for (const entry of entries) {
        if (entry.turn !== lastTurn) {
          rows.push({
            text: zh ? `── 第 ${String(entry.turn)} 轮 ──` : `— turn ${String(entry.turn)} —`,
            tone: 'accent',
            bold: true,
            selectable: false,
          })
          rowEntries.push(undefined)
          lastTurn = entry.turn
        }
        rows.push(rowFor(entry))
        rowEntries.push(entry)
      }
      return { rows, rowEntries }
    }
    let view = buildView()
    openRowsPanel(
      piPanelDeps,
      titleParts.join(' · '),
      view.rows,
      { anchor: 'center', width: '70%', minWidth: 44, maxHeight: '70%', margin: 1 },
      {
        actionLabel: 'toggle',
        activate: (controller) => {
          const entry = view.rowEntries[controller.index]
          if (entry === undefined) return
          entry.card.toggleExpanded()
          view = buildView()
          controller.setRows(view.rows)
          requestRender()
        },
        toggleHidden: (controller) => {
          const entry = view.rowEntries[controller.index]
          if (entry === undefined) return
          entry.card.setVisibility(entry.card.visibilityState === 'hidden' ? 'collapsed' : 'hidden')
          view = buildView()
          controller.setRows(view.rows)
          requestRender()
        },
      },
    )
  }

  const openHistoryPanel = (query: string): void => {
    let entries = filterPromptHistory(promptHistory, query)
    if (entries.length === 0) {
      appendNotice(query === '' ? 'No prompt history yet.' : `No prompt history matches "${displayInlineText(query)}".`)
      return
    }
    const rowFor = (text: string): PanelRow => {
      // Numbers are positions in the full history, so a filtered view still
      // agrees with `/history --delete <n>`.
      const position = promptHistoryPosition(promptHistory, text)
      return {
        text: `${String(position).padStart(2, ' ')}  ${displayInlineText(text.replace(/\s+/gu, ' ')).slice(0, 120)}`,
      }
    }
    const titleFor = (count: number): string => {
      const shownCount = Math.min(30, count)
      const suffix = count > shownCount ? ` · ${String(shownCount)} of ${String(count)}` : ` · ${String(count)}`
      return `⬢ Prompt history${query === '' ? '' : ` · "${query.slice(0, 32)}"`}${suffix}`
    }
    openRowsPanel(
      piPanelDeps,
      titleFor(entries.length),
      entries.slice(0, 30).map(rowFor),
      { anchor: 'center', width: '78%', minWidth: 48, maxHeight: '80%', margin: 1 },
      {
        actionLabel: 'insert',
        activate: (controller) => {
          const text = entries[controller.index]
          controller.close()
          if (text === undefined) return
          editor.setText(text)
          requestRender()
        },
        run: (controller) => {
          const text = entries[controller.index]
          controller.close()
          if (text === undefined) return
          editor.setText(text)
          editor.handleInput('\r')
        },
        remove: (controller) => {
          const text = entries[controller.index]
          if (text === undefined) return
          historyStore.delete(text)
          promptHistory = promptHistory.filter(item => item !== text)
          entries = filterPromptHistory(promptHistory, query)
          if (entries.length === 0) {
            controller.close()
            appendNotice(query === '' ? 'Prompt history is empty.' : `No prompt history matches "${displayInlineText(query)}".`)
            return
          }
          controller.setRows(entries.slice(0, 30).map(rowFor))
          controller.setTitle(titleFor(entries.length))
        },
      },
    )
  }

  const openConfirm = (
    title: string,
    detail: string,
    confirm: () => void,
    cancel: () => void,
    confirmLabel = 'overwrite',
  ): void => {
    const overlay = overlayManager.open({
      create: () => new ConfirmPrompt(
        palette,
        title,
        detail,
        () => { void overlay.close(); confirm() },
        () => { void overlay.close(); cancel() },
        confirmLabel,
      ),
      options: { anchor: 'center', width: '60%', minWidth: 44, maxHeight: 8, margin: 1 },
    })
    requestRender()
  }

  const runHistory = (rawInput: string): CommandResult => {
    const argument = rawInput.trim()
    const remove = /^--delete(?:\s+(\S+))?\s*$/u.exec(argument)
    if (remove !== null) {
      const countText = remove[1] ?? ''
      const index = Number(countText)
      if (!/^\d+$/u.test(countText) || !Number.isSafeInteger(index) || index < 1) {
        return { kind: 'error', text: 'Usage: /history [--clear|--delete <n>|<query>]' }
      }
      const entry = promptHistory[index - 1]
      if (entry === undefined) return { kind: 'error', text: `No prompt history #${String(index)}.` }
      historyStore.delete(entry)
      promptHistory = promptHistory.filter(item => item !== entry)
      appendNotice(`Deleted prompt history #${String(index)}: ${displayInlineText(entry.replace(/\s+/gu, ' ')).slice(0, 80)}`)
      return { kind: 'success' }
    }
    if (argument.startsWith('--delete')) {
      return { kind: 'error', text: 'Usage: /history [--clear|--delete <n>|<query>]' }
    }
    if (argument !== '--clear') {
      openHistoryPanel(argument)
      return { kind: 'success' }
    }
    const count = promptHistory.length
    openConfirm(
      'Clear prompt history?',
      `${String(count)} persisted entr${count === 1 ? 'y' : 'ies'} for ${displayText(cwd)} will be removed from SQLite. Session up-arrow history stays until exit.`,
      () => {
        historyStore.clear()
        promptHistory = []
        appendNotice(`Cleared prompt history (${String(count)} persisted entries).`)
      },
      () => appendNotice(messages().notices.clearCancelled),
      'clear',
    )
    return { kind: 'success' }
  }

  const runCopy = async (rawInput: string): Promise<CommandResult> => {
    const { parseCopyRequest } = await copyRequestModule()
    const request = parseCopyRequest(rawInput)
    if ('error' in request) return { kind: 'error', text: request.error }
    if (request.kind === 'test') {
      const marker = 'dsh-pi-copy-test'
      await copyToClipboard(marker)
      return { kind: 'success', text: messages().notices.clipboardProbe(marker) }
    }
    if (request.kind === 'code') {
      const selected = selectCodeBlock(assistantAnswers, request.selector)
      if (selected === undefined) {
        const languages = codeLanguages(assistantAnswers)
        return {
          kind: 'error',
          text: `No ${request.selector === '' ? 'code' : request.selector} code block to copy${languages.length === 0 ? '' : ` (have ${languages.join(', ')})`}.`,
        }
      }
      try {
        await copyToClipboard(selected.block.body)
        appendNotice(messages().notices.copiedCode(selected.label))
        return { kind: 'success' }
      } catch (error: unknown) {
        return { kind: 'error', text: `Could not copy the code block: ${errorChain(error)}` }
      }
    }
    const text = assistantAnswerAt(assistantAnswers, request.position)
    if (text === undefined) {
      return {
        kind: 'error',
        text: `No assistant reply #${String(request.position)} to copy (have ${String(assistantAnswers.length)}).`,
      }
    }
    try {
      await copyToClipboard(text)
      appendNotice(messages().notices.copiedReply(request.position))
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not copy the reply: ${errorChain(error)}` }
    }
  }

  /** `/open`: hand the session's newest web link to the user's browser. */
  const runOpen = async (rawInput: string): Promise<CommandResult> => {
    const argument = rawInput.trim().toLowerCase()
    if (argument !== '' && argument !== 'link' && argument !== 'url') {
      return { kind: 'error', text: 'Usage: /open [link|url]' }
    }
    const link = lastSessionLink(agent.session.snapshotEvents())
    if (link === undefined) return { kind: 'error', text: messages().notices.openNoLink }
    try {
      await openUrl(link)
      return { kind: 'success', text: messages().notices.openOpening(link) }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not open ${link}: ${errorChain(error)}` }
    }
  }

  /** `/local`: open a workspace note in the user's editor. */
  const editLocalFile = async (name: string): Promise<void> => {
    const { createLocalFile, editorCommandFromEnv, localRoot, resolveLocalTarget, runEditor } = await localFilesModule()
    const resolved = resolveLocalTarget(localRoot(cwd), name)
    if ('error' in resolved) {
      appendNotice(resolved.error, 'error')
      return
    }
    const editorCommand = editorCommandFromEnv(process.env)
    if (editorCommand === undefined) {
      appendNotice(messages().notices.localNoEditor, 'warning')
      return
    }
    try {
      createLocalFile(resolved.target.path)
    } catch (error: unknown) {
      appendNotice(`Could not create ${resolved.target.name}: ${errorChain(error)}`, 'error')
      return
    }
    let outcome: { readonly status: number | null, readonly error?: string }
    try {
      outcome = await withSuspendedUi({
        drain: () => runtime.terminal.drainInput(100, 20),
        stop: () => { ui.stop() },
        leave: () => { screen.leave() },
        enter: () => { screen.enter() },
        start: () => { ui.start() },
        renderFull: () => { ui.requestRender(true) },
        focus: () => { ui.setFocus(editor) },
        isDisposed,
      }, () => runEditor(editorCommand, resolved.target.path))
    } catch (error: unknown) {
      appendNotice(`Could not open ${resolved.target.name}: ${errorChain(error)}`, 'error')
      return
    }
    if (outcome.error !== undefined) {
      appendNotice(`Could not run ${editorCommand.command}: ${outcome.error}`, 'error')
      return
    }
    if (outcome.status !== null && outcome.status !== 0) {
      appendNotice(`${editorCommand.command} exited with code ${String(outcome.status)}; ${resolved.target.name} keeps whatever it saved.`, 'warning')
      return
    }
    appendNotice(messages().notices.localEdited(resolved.target.name))
  }

  /** `/local`: pick or name a workspace note to edit. */
  const runLocal = async (rawInput: string): Promise<CommandResult> => {
    if (agent.status !== 'idle') {
      return { kind: 'error', text: `Wait for the current turn to finish before editing (status: ${agent.status}).` }
    }
    const name = rawInput.trim()
    if (name !== '') {
      await editLocalFile(name)
      return { kind: 'success' }
    }
    const { listLocalFiles, localRoot } = await localFilesModule()
    const files = listLocalFiles(localRoot(cwd))
    if (files.length === 0) {
      return { kind: 'error', text: 'No Markdown files in workspace data yet; /local <name> creates one.' }
    }
    openRowsPanel(piPanelDeps, `⬢ ${panelName('localFiles')} · ${String(files.length)}`, files.map(file => ({ text: file })), {
      anchor: 'center', width: '70%', minWidth: 40, maxHeight: '80%', margin: 1,
    }, {
      actionLabel: 'edit',
      activate: controller => {
        const chosen = files[controller.index]
        controller.close()
        if (chosen !== undefined) void editLocalFile(chosen)
      },
    })
    return { kind: 'success' }
  }

  /** `/dump`: copy the whole transcript as Markdown through OSC 52. */
  const runDump = async (): Promise<CommandResult> => {
    const snapshot = agent.session.snapshotEvents()
    if (snapshot.length === 0) return { kind: 'error', text: 'Nothing to dump: this session has no events yet.' }
    const { renderSessionMarkdown } = await sessionMarkdownModule()
    const body = renderSessionMarkdown(snapshot, {
      sessionId: String(agent.session.id),
      title: sessionTitle ?? '',
      cwd,
      createdAt: agent.session.header.createdAt,
      exportedAt: now(),
    })
    const facts = clipboardFacts(body)
    try {
      await copyToClipboard(body)
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not copy the transcript: ${errorChain(error)}` }
    }
    appendNotice(messages().notices.dumpCopied(facts.lines, facts.bytes, facts.truncated ? MAX_CLIPBOARD_CHARS : undefined))
    return { kind: 'success' }
  }

  const runSave = (rawInput: string): Promise<CommandResult> => executeSaveCommand(rawInput, {
    cwd,
    sessionId: String(agent.session.id),
    sessionTitle,
    createdAt: agent.session.header.createdAt,
    assistantAnswers,
    submittedViewRange,
    snapshotEvents: () => agent.session.snapshotEvents(),
    now,
    parseSaveRequest: async raw => (await saveRequestModule()).parseSaveRequest(raw),
    renderMarkdown: async (events, meta) => (await sessionMarkdownModule()).renderSessionMarkdown(events, meta),
    renderJson: async (events, meta) => (await sessionJsonModule()).renderSessionJson(events, meta),
    renderJsonl: async events => (await sessionJsonlModule()).renderSessionJsonl(events),
    openConfirm,
    appendNotice,
  })

  const runTitle = (rawInput: string): CommandResult => {
    const title = rawInput.trim()
    if (title === '') {
      appendTranscript(`Session title: ${displayText(sessionTitle ?? 'untitled')}. Usage: /title <text>`)
      return { kind: 'success' }
    }
    const service = ctx.get('sessionTitle')
    if (service === undefined) {
      return { kind: 'error', text: 'Session titles are not available in this session.' }
    }
    try {
      const snapshot = service.rename(agent.session, title)
      sessionTitle = snapshot.title
      header.invalidate()
      updateTerminalTitle()
      appendNotice(`Session title: ${displayText(snapshot.title)}`)
      requestRender()
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not rename the session: ${errorChain(error)}` }
    }
  }

  /** `/pin` and `/unpin`: keep a session at the top of the `/resume` list. */
  const runPin = (rawInput: string, mode: 'pin' | 'unpin'): CommandResult => {
    const argument = rawInput.trim()
    const target = argument === '' ? String(agent.session.id) : argument
    if (!isPinnableId(target)) return { kind: 'error', text: `Usage: /${mode} [session id]` }
    const label = shortSession(target)
    try {
      const changed = mode === 'pin' ? pinSession(pinsFilePath(), target) : unpinSession(pinsFilePath(), target)
      const text = mode === 'pin'
        ? changed ? `Pinned ${label} to the top of /resume.` : `${label} is already pinned.`
        : changed ? `Unpinned ${label}.` : `${label} is not pinned.`
      return { kind: 'success', text }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not update session pins: ${errorChain(error)}` }
    }
  }

  /** `/rename`: the same pinning as `/title`, with its own usage hint. */
  const runRename = (rawInput: string): CommandResult => {
    if (rawInput.trim() === '') {
      appendTranscript(`Session title: ${displayText(sessionTitle ?? 'untitled')}. Usage: /rename <text>`)
      return { kind: 'success' }
    }
    return runTitle(rawInput)
  }

  /** `/fork`: copy the whole conversation into a new session and switch to it. */
  const runFork = (rawInput: string): CommandResult => {
    if (runtime.forkSession === undefined) return { kind: 'error', text: 'Forking is unavailable in this host.' }
    if (agent.status !== 'idle') {
      appendNotice(messages().notices.forkBusy, 'warning')
      return { kind: 'success' }
    }
    const title = rawInput.trim() === '' ? `Fork: ${sessionTitle ?? 'session'}` : rawInput.trim()
    void runtime.forkSession({ title }).catch((error: unknown) => {
      if (!disposed) appendNotice(`Fork failed: ${errorChain(error)}`, 'error')
    })
    return { kind: 'success' }
  }

  /** `/rewind`: fork the log up to just before one turn and switch to it. */
  const runRewind = (rawInput: string): CommandResult => {
    if (runtime.forkSession === undefined) return { kind: 'error', text: 'Rewinding is unavailable in this host.' }
    if (agent.status !== 'idle') {
      appendNotice(messages().notices.rewindBusy, 'warning')
      return { kind: 'success' }
    }
    const argument = rawInput.trim()
    if (argument === '') {
      const choices = turnChoices(agent.session.snapshotEvents())
      const rows: PanelRow[] = choices.length === 0
        ? [{ text: 'No turns to rewind to.', tone: 'dim', selectable: false }]
        : choices.map(choice => ({ text: `turn ${choice.turn} · ${choice.snippet}`, selectable: false }))
      rows.push({ text: 'Rewind with /rewind <turn>; the current session stays intact.', tone: 'dim', selectable: false })
      openRowsPanel(piPanelDeps, `⬢ ${panelName('rewind')} · ${String(choices.length)}`, rows, { anchor: 'center', width: '76%', minWidth: 48, maxHeight: '90%', margin: 1 })
      return { kind: 'success' }
    }
    const turn = Number(argument)
    let boundary: number
    try {
      boundary = rewindBoundary(agent.session.snapshotEvents(), turn)
    } catch (error: unknown) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
    }
    void runtime.forkSession({ boundary, title: `Rewind to turn ${turn}` }).catch((error: unknown) => {
      if (!disposed) appendNotice(`Rewind failed: ${errorChain(error)}`, 'error')
    })
    return { kind: 'success' }
  }

  /** `/tree`: this session's lineage (ancestors and forks) in a panel. */
  const showTree = async (): Promise<CommandResult> => {
    const query = sessionQueryService()
    if (query === undefined) return { kind: 'error', text: 'Session tree is unavailable: session query is not mounted.' }
    const signal = new AbortController().signal
    try {
      const records = await query.listSessions(signal)
      const entries = familyEntries(records, String(agent.session.id))
      const ids = entries.map(entry => SessionId(entry.id))
      const titles = new Map<string, string>()
      const resolved = await query.readTitleSnapshots(ids, signal)
      for (const result of resolved) {
        if (result.status === 'rejected') continue
        const title = result.value.title?.title
        if (title !== undefined) titles.set(String(result.sessionId), title)
      }
      const rows = familyRows(entries, titles, clockLabel)
      openRowsPanel(piPanelDeps, `⬢ ${panelName('sessionTree')} · ${String(entries.length)}`, rows, { anchor: 'center', width: '86%', minWidth: 48, maxHeight: '90%', margin: 1 })
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read the session tree: ${errorChain(error)}` }
    }
  }

  /** `/tokens`: the session's own usage, recomputed at call time. */
  const showTokens = (): CommandResult => {
    let used: number | undefined
    try {
      used = ctx.tokenMeter.measure(agent.session).totalTokens
    } catch (error: unknown) {
      ctx.logger.warn(`ui-tui: token measurement failed: ${errorChain(error)}`)
    }
    return {
      kind: 'success',
      text: tokenSummary(sessionTokens(agent.session), {
        ...used === undefined ? {} : { used },
        ...modelController.contextWindow() === undefined ? {} : { window: modelController.contextWindow() },
      }),
    }
  }

  /** `/context`: window occupancy, surface composition and the heaviest messages. */
  const showContext = async (): Promise<CommandResult> => {
    const { contextRows, contextTitle } = await contextModule()
    let measurement: TokenMeasurement
    try {
      measurement = ctx.tokenMeter.measure(agent.session)
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not measure the context: ${errorChain(error)}` }
    }
    const selection = currentSelection()
    const window = modelController.contextWindow()
    const report = {
      measurement,
      events: agent.session.snapshotEvents(),
      ...window === undefined ? {} : { window },
      tokens: sessionTokens(agent.session),
      model: selection === undefined ? 'unset' : displayText(targetLabel(selection)),
      effort: selection?.reasoningEffort === undefined ? 'default' : displayText(selection.reasoningEffort),
    }
    openRowsPanel(piPanelDeps, contextTitle(report), contextRows(report), {
      anchor: 'center', width: '88%', minWidth: 56, maxHeight: '90%', margin: 1,
    })
    return { kind: 'success' }
  }

  /** Close the embedded preview rail and optionally hand the keyboard back to the editor. */
  const closePreview = (restoreFocus = true): void => {
    const active = preview
    if (active === undefined) return
    preview = undefined
    previewAbort?.abort()
    previewAbort = undefined
    if (restoreFocus && ui.getFocused() === active) ui.setFocus(editor)
    ui.requestRender(true)
  }

  /** Switch the right rail between the live session facts and an open preview. */
  const toggleSessionPanel = (): void => {
    if (preview !== undefined) {
      closePreview()
      sidePanelOpen = true
    } else {
      sidePanelOpen = !sidePanelOpen
    }
    ui.requestRender(true)
  }

  const openFilePreview = async (
    source: PreviewOptions['source'],
    options: { readonly cards?: Iterable<ToolCardComponent> } = {},
  ): Promise<CommandResult> => {
    const { FilePreview } = await filePreviewModule()
    if (isDisposed()) return { kind: 'success' }
    const previous = preview
    if (previous !== undefined) closePreview(false)
    const controller = new AbortController()
    const holder: { current?: FilePreviewInstance } = {}
    const host = {
      signal: controller.signal,
      get viewport() {
        return { columns: runtime.terminal.columns, rows: runtime.terminal.rows }
      },
      display: displayText,
      invalidate: () => { requestRender() },
      close: () => {
        if (holder.current !== undefined && preview === holder.current) closePreview()
      },
    }
    const instance = new FilePreview(host, palette, {
      source,
      cwd,
      cards: options.cards ?? allToolCards,
      runner: gitRunner,
      maxDiffEditLength: resolved.maxDiffEditLength,
    })
    holder.current = instance
    preview = instance
    previewAbort = controller
    if (!overlayManager.hasActiveOverlay()) {
      ui.setFocus(instance)
    } else if (previous !== undefined && ui.getFocused() === previous) {
      ui.setFocus(editor)
    }
    ui.requestRender(true)
    return { kind: 'success' }
  }

  /** Open the completed turn's changed files beside the transcript when enabled. */
  const openTaskPreview = async (cards: readonly ToolCardComponent[]): Promise<void> => {
    if (!autoPreview || disposed || viewRange !== undefined || overlayManager.hasActiveOverlay()) return
    if (!cards.some(card => card.appliedDiffs.length > 0)) return
    await openFilePreview('task', { cards })
  }

  /** `/git`: read-only status, diff or log for this session's repository. */
  const runGitView = async (rawInput: string): Promise<CommandResult> => {
    const parsed = parseGitRequest(rawInput)
    if ('error' in parsed) return { kind: 'error', text: parsed.error }
    if (parsed.request.view === 'status') return openFilePreview('git')
    try {
      const view = await gitViewRows(gitRunner, cwd, parsed.request)
      openRowsPanel(piPanelDeps, view.title, view.rows, {
        anchor: 'center', width: '88%', minWidth: 56, maxHeight: '92%', margin: 1,
      })
      return { kind: 'success' }
    } catch (error: unknown) {
      return {
        kind: 'error',
        text: error instanceof GitError ? error.message : `Could not read the repository: ${errorChain(error)}`,
      }
    }
  }

  /** Side questions stay outside model history and live only in this mounted chat. */
  const sideAnswers: { question: string; model: string; rows: PanelRow[] }[] = []
  const showSideAnswer = (answer: typeof sideAnswers[number]): void => {
    openRowsPanel(piPanelDeps, `⬢ ${panelName('btw')} · ${answer.model}`, answer.rows, {
      anchor: 'center', width: '86%', minWidth: 48, maxHeight: '80%', margin: 1,
    })
  }
  const runBtw = async (rawInput: string): Promise<CommandResult> => {
    const question = rawInput.trim()
    if (question === '') {
      if (!sideAnswers.length) return { kind: 'success', text: messages().notices.btwEmpty }
      const answers = sideAnswers.slice()
      openRowsPanel(piPanelDeps, `⬢ ${panelName('btw')} · ${answers.length}`,
        answers.map(entry => ({ text: entry.question })),
        { anchor: 'center', width: '86%', minWidth: 48, maxHeight: '80%', margin: 1 }, {
          actionLabel: messages().notices.providerOpenAction,
          activate: controller => {
            const answer = answers[controller.index]
            controller.close()
            if (answer) showSideAnswer(answer)
          },
        })
      return { kind: 'success' }
    }
    const selection = currentSelection()
    if (selection === undefined) return { kind: 'error', text: 'No model route is selected for this session.' }
    const model = displayText(selection.model)
    appendNotice(`btw: asking ${model}…`)
    try {
      const answer = await askSideQuestion(ctx.llm, {
        provider: selection.provider,
        model: selection.model,
        ...selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort },
      }, question, {
        conversation: recentConversation(agent.session.snapshotEvents()),
        signal: AbortSignal.timeout(SIDE_QUESTION_TIMEOUT_MS),
      })
      if (disposed) return { kind: 'success' }
      if (answer.text === '') return { kind: 'error', text: 'The side question returned no text.' }
      const rows: PanelRow[] = answer.text.split('\n').map(line => ({ text: line, selectable: false }))
      if (answer.usage !== undefined) {
        rows.push(
          { text: '', selectable: false },
          {
            text: `tokens  input ${String(answer.usage.inputTokens)} · output ${String(answer.usage.outputTokens)}`,
            tone: 'dim',
            selectable: false,
          },
        )
      }
      const entry = { question: displayInlineText(question), model, rows }
      sideAnswers.unshift(entry)
      if (sideAnswers.length > 30) sideAnswers.pop()
      showSideAnswer(entry)
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Side question failed: ${errorChain(error)}` }
    }
  }

  /** `/retry`: queue the prompt that started the last failed turn. */
  const runRetry = (rawInput: string): CommandResult => {
    if (rawInput.trim()) return { kind: 'error', text: 'Usage: /retry' }
    const t = messages().retryTurn
    if (agent.status !== 'idle' || compacting || reloadInFlight || agent.inbox.nextTurn.length) {
      return { kind: 'error', text: t.busy }
    }
    const lookup = retryablePrompt(agent.session.snapshotEvents())
    if (lookup.kind === 'refused') return { kind: 'error', text: lookup.reason }
    const resend = (): void => {
      if (disposed) return
      if (agent.status !== 'idle' || compacting || reloadInFlight || agent.inbox.nextTurn.length || retryTurn !== lookup.turn) {
        appendNotice(t.changed, 'warning')
        return
      }
      dispatchMessage([...lookup.content], lookup.attachedContext)
      appendNotice(t.queued(lookup.turn))
    }
    if (lookup.hadToolCalls) openConfirm(`/retry · #${lookup.turn}`, t.confirm, resend, requestRender, '/retry')
    else resend()
    return { kind: 'success' }
  }

  /** `/wt`: create, list, switch or remove managed git worktrees. */
  const runWorktree = (rawInput: string): Promise<CommandResult> => executeWorktreeCommand(rawInput, {
    cwd,
    agentStatus: agent.status,
    gitRunner,
    switchTo: async path => {
      await startNewSession({
        ctx, agent, runtime, resolved, palette, overlayManager, requestRender, isDisposed, appendNotice, ui, editor, screen,
      }, { cwd: path })
    },
    openPanel: (title, rows, action) => {
      openRowsPanel(piPanelDeps, title, rows, {
        anchor: 'center', width: '88%', minWidth: 56, maxHeight: '80%', margin: 1,
      }, {
        actionLabel: action.actionLabel,
        activate: controller => {
          const index = controller.index
          controller.close()
          action.onSelect(index)
        },
      })
    },
    openConfirm,
    appendNotice,
  })

  /** `/setup`: readiness checklist for this session. */
  const runSetup = async (): Promise<CommandResult> => {
    const selection = currentSelection()
    const sandboxRead = readSandbox()
    const { editorCommandFromEnv } = await localFilesModule()
    const editor = editorCommandFromEnv(process.env)
    const protocol = TERMINAL.imageProtocol
    let skillsCount: number | undefined
    if (skills !== undefined) {
      try {
        const rows = await skills.list({ cwd, signal: new AbortController().signal, scope: agent })
        skillsCount = rows.length
      } catch (error: unknown) {
        ctx.logger.warn(`ui-tui: setup skill count failed: ${errorChain(error)}`)
      }
    }
    let commandsCount: number | undefined
    try {
      commandsCount = ctx.commands.list(agent).length
    } catch {
      commandsCount = undefined
    }
    openRowsPanel(piPanelDeps, `⬢ ${messages().setup.title}`, setupRows({
      version: pluginVersion(),
      providers: ctx.llm.listProviders().map(provider => provider.id),
      ...selection === undefined ? {} : {
        model: {
          provider: selection.provider,
          model: selection.model,
          ...selection.reasoningEffort === undefined ? {} : { effort: String(selection.reasoningEffort) },
        },
      },
      workspace: cwd,
      ...branch === undefined ? {} : { branch },
      ...sandboxRead.kind === 'mounted'
        ? { sandbox: { mode: sandboxRead.scope.mode, root: sandboxRead.scope.root, extras: sandboxRead.scope.extras } }
        : {},
      ...editor === undefined ? {} : { editor: { command: editor.command, args: editor.args } },
      terminal: {
        images: protocol === ImageProtocol.Kitty ? 'kitty' : protocol === ImageProtocol.Iterm2 ? 'iterm2' : protocol === ImageProtocol.Sixel ? 'sixel' : 'none',
        trueColor: TERMINAL.trueColor,
        hyperlinks: TERMINAL.hyperlinks,
      },
      ...commandsCount === undefined ? {} : { commands: commandsCount },
      ...skillsCount === undefined ? {} : { skills: skillsCount },
      sessionStore: sessionQueryService() !== undefined,
      planMode: planActive,
    }, false), { anchor: 'center', width: '86%', minWidth: 56, maxHeight: '90%', margin: 1 })
    return { kind: 'success' }
  }

  /** `/hooks`: status, trust and revocation for `.dsh-pi/hooks.json`. */
  const runEvents = async (rawInput: string): Promise<CommandResult> => {
    const argument = rawInput.trim().toLowerCase()
    const panel = await eventPanelModule()
    if (argument === '' || argument === 'status' || argument === 'overview') {
      void panel.openEventsPanel(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (argument === 'settings' || argument === 'config' || argument === 'hooks' || argument === 'event') {
      void panel.openEventSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    return { kind: 'error', text: 'Usage: /events [settings]' }
  }

  const runHooks = async (rawInput: string): Promise<CommandResult> => {
    const verb = rawInput.trim().toLowerCase()
    const { hooksStatus, hooksStatusText, trustHooks, untrustHooks } = await hooksModule()
    if (verb === '' || verb === 'status') {
      return { kind: 'success', text: hooksStatusText(hooksStatus(cwd)) }
    }
    if (verb === 'trust') {
      try {
        const result = trustHooks(cwd)
        const parts = [
          result.trusted.length === 0 ? 'No hooks file to trust.' : `Trusted ${result.trusted.join(', ')}.`,
          ...result.missing.length === 0 ? [] : [`Missing: ${result.missing.join(', ')}.`],
          'Editing a hooks file requires trusting it again.',
        ]
        return { kind: 'success', text: parts.join(' ') }
      } catch (error: unknown) {
        return { kind: 'error', text: `Could not record hook trust: ${errorChain(error)}` }
      }
    }
    if (verb === 'untrust') {
      try {
        untrustHooks()
        return { kind: 'success', text: 'Cleared hook trust; hooks will not run until trusted again.' }
      } catch (error: unknown) {
        return { kind: 'error', text: `Could not clear hook trust: ${errorChain(error)}` }
      }
    }
    const suggestions = closestMatches(verb, ['status', 'trust', 'untrust'])
    const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
    return { kind: 'error', text: `Unknown /hooks subcommand "${verb}".${hint} Usage: /hooks [status|trust|untrust]` }
  }

  /** `/tools`: status, trust, revocation and reload for `.dsh-pi/tools/*.js`. */
  const runCustomTools = async (rawInput: string): Promise<CommandResult> => {
    const verb = rawInput.trim().toLowerCase()
    const { customToolsStatus, customToolsStatusText, reloadCustomTools, trustCustomTools, untrustCustomTools } = await customToolsModule()
    if (verb === 'list') {
      const catalog = getService<{
        getAll(scope?: unknown): readonly { readonly name?: string, readonly description?: string }[]
      }>(ctx, 'tools')
      if (catalog === undefined) return { kind: 'error', text: 'The tools service is not mounted in this profile.' }
      const custom = new Set(customToolsStatus(cwd).registered)
      const rows = catalog.getAll(agent).flatMap((schema) => {
        if (typeof schema.name !== 'string' || schema.name === '') return []
        const description = typeof schema.description === 'string' ? schema.description.split('\n')[0]!.trim() : ''
        const isCustom = custom.has(schema.name)
        return [{ text: `${isCustom ? '✚' : ' '} ${schema.name.padEnd(18)} ${description}`, tone: isCustom ? 'accent' as const : undefined, selectable: false }]
      })
      openRowsPanel(piPanelDeps, `⬢ ${panelName('tools')} · ${String(rows.length)}`, rows, {
        anchor: 'center', width: '84%', minWidth: 48, maxHeight: '90%', margin: 1,
      })
      return { kind: 'success' }
    }
    if (verb === '' || verb === 'status') {
      return { kind: 'success', text: customToolsStatusText(customToolsStatus(cwd)) }
    }
    if (verb === 'trust') {
      try {
        const result = trustCustomTools(cwd)
        const status = await reloadCustomTools(cwd)
        return {
          kind: 'success',
          text: [
            result.trusted.length === 0
              ? 'No tool modules to trust.'
              : `Trusted ${String(result.trusted.length)} file(s).`,
            ...result.missing.length === 0 ? [] : [`Missing: ${result.missing.join(', ')}.`],
            customToolsStatusText(status),
          ].join('\n\n'),
        }
      } catch (error: unknown) {
        return { kind: 'error', text: `Could not record tool trust: ${errorChain(error)}` }
      }
    }
    if (verb === 'untrust') {
      try {
        untrustCustomTools()
        const status = await reloadCustomTools(cwd)
        return { kind: 'success', text: `Cleared tool trust.\n\n${customToolsStatusText(status)}` }
      } catch (error: unknown) {
        return { kind: 'error', text: `Could not clear tool trust: ${errorChain(error)}` }
      }
    }
    if (verb === 'reload') {
      return { kind: 'success', text: customToolsStatusText(await reloadCustomTools(cwd)) }
    }
    const suggestions = closestMatches(verb, ['status', 'trust', 'untrust', 'reload'])
    const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
    return { kind: 'error', text: `Unknown /tools subcommand "${verb}".${hint} Usage: /tools [status|trust|untrust|reload]` }
  }

  /** `/marketplace`: list, install or remove profile packages. */
  const runMarketplace = async (rawInput: string): Promise<CommandResult> => {
    const {
      marketplaceRows,
      parseMarketplaceRequest,
      profileCommand,
      profileCommandReport,
      profilePackagePath,
      readProfilePackages,
    } = await marketplaceModule()
    const request = parseMarketplaceRequest(rawInput)
    if ('error' in request) return { kind: 'error', text: request.error }
    if (request.verb === 'list') {
      const packages = readProfilePackages(profilePackagePath())
      openRowsPanel(piPanelDeps, `⬢ ${panelName('marketplace')} · ${String(packages.dependencies.length)}`, marketplaceRows(packages), {
        anchor: 'center', width: '84%', minWidth: 52, maxHeight: '86%', margin: 1,
      })
      return { kind: 'success' }
    }
    if (request.verb === 'indexes' || request.verb === 'add-index' || request.verb === 'remove-index') {
      const market = getService<{
        listIndexes(): { url: string, title?: Record<string, string>, error?: string }[]
        setIndexes(urls: string[]): Promise<void>
      }>(ctx, 'pluginMarket')
      if (market === undefined) return { kind: 'success', text: messages().notices.marketNotMounted }
      const indexes = market.listIndexes()
      if (request.verb === 'indexes') {
        const rows = indexes.length === 0
          ? [{ text: 'No market indexes are configured.', tone: 'dim' as const, selectable: false }]
          : indexes.map(index => ({
            text: `${index.error === undefined ? '●' : '✗'} ${index.title?.['en'] ?? index.url}${index.error === undefined ? '' : ` · ${index.error}`}`,
            tone: index.error === undefined ? undefined : 'warning' as const,
            selectable: false,
          }))
        openRowsPanel(piPanelDeps, `⬢ ${panelName('marketplace')} · ${String(indexes.length)}`, rows, {
          anchor: 'center', width: '84%', minWidth: 48, maxHeight: '86%', margin: 1,
        })
        return { kind: 'success' }
      }
      const current = indexes.map(index => index.url)
      if (request.verb === 'remove-index' && !current.includes(request.url)) {
        return { kind: 'error', text: messages().notices.marketIndexMissing(request.url) }
      }
      const next = request.verb === 'add-index' ? [...current, request.url] : current.filter(url => url !== request.url)
      try {
        await market.setIndexes(next)
      } catch (error: unknown) {
        return { kind: 'error', text: errorChain(error) }
      }
      return {
        kind: 'success',
        text: request.verb === 'add-index'
          ? messages().notices.marketIndexAdded(request.url)
          : messages().notices.marketIndexRemoved(request.url),
      }
    }
    if (request.verb === 'search') {
      const market = getService<{
        listIndexes(): { url: string, title?: Record<string, string>, error?: string }[]
        search(url: string, query: unknown): Promise<{ url: string, title?: Record<string, string>, entries: { name: string, defaultVersion?: string, installation?: { status?: string } }[] }>
      }>(ctx, 'pluginMarket')
      if (market === undefined) return { kind: 'success', text: messages().notices.marketNotMounted }
      const indexes = market.listIndexes().filter(index => index.error === undefined)
      if (indexes.length === 0) return { kind: 'success', text: messages().notices.marketNoIndexes }
      const results = await Promise.all(indexes.map(index => market
        .search(index.url, { text: request.text, sort: 'relevance', offset: 0, limit: 20 })
        .catch(() => undefined)))
      const usable = results.filter((result): result is NonNullable<typeof result> => result !== undefined)
      const title = usable.length === 1 ? (usable[0]!.title?.['en'] ?? request.text) : request.text
      const { marketSearchRows } = await marketSearchModule()
      openRowsPanel(piPanelDeps, `⬢ ${panelName('marketplace')} · ${title}`, marketSearchRows(usable.map(result => ({ ...result, title: result.title?.['en'] }))), {
        anchor: 'center', width: '86%', minWidth: 52, maxHeight: '86%', margin: 1,
      })
      return { kind: 'success' }
    }
    const verb = request.verb === 'install' ? 'add' : 'remove'
    const spec = request.spec
    const { command, args } = profileCommand('dsh-pi', verb, spec)
    openConfirm(
      request.verb === 'install' ? `Install ${spec}?` : `Remove ${spec}?`,
      `This runs: ${command} ${args.join(' ')}`,
      () => {
        void (async () => {
          const { createProfileCommandRunner } = await marketplaceModule()
          const result = await createProfileCommandRunner()(command, args)
          appendTranscript(profileCommandReport(request.verb, spec, result), result.code === 0 ? 'info' : 'error')
        })()
      },
      () => appendNotice(messages().notices.marketplaceCancelled),
    )
    return { kind: 'success' }
  }

  /** `/security`: plan, run, list or show local scanner runs. */
  const runSecurity = (rawInput: string): Promise<CommandResult> => executeSecurityCommand(rawInput, {
    cwd,
    openScanPanel: (title, rows) => {
      openRowsPanel(piPanelDeps, title, rows, {
        anchor: 'center', width: '90%', minWidth: 60, maxHeight: '90%', margin: 1,
      })
    },
    openScanListPanel: (title, rows, onSelect) => {
      openRowsPanel(piPanelDeps, title, rows, {
        anchor: 'center', width: '60%', minWidth: 40, maxHeight: '80%', margin: 1,
      }, {
        actionLabel: 'show',
        activate: controller => {
          const index = controller.index
          controller.close()
          onSelect(index)
        },
      })
    },
    appendNotice,
  })

  /** Apply the same live preference from the settings panel and `/lang`. */
  const switchLanguage = (language: Locale): CommandResult => {
    if (language !== currentLocale()) {
      setLocale(language)
      ui.invalidate()
      requestRender()
      ui.requestRender(true)
    }
    try {
      writeTuiSettings(settingsFilePath(), { lang: language })
    } catch (error: unknown) {
      return { kind: 'error', text: messages().languageSaveFailed(errorChain(error)) }
    }
    return { kind: 'success', text: messages().languageSet }
  }

  /** `/lang`: switch the terminal interface language and persist it. */
  const runLang = (rawInput: string): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument === '') return { kind: 'success', text: messages().languageUsage }
    if (!isLocale(argument)) {
      const suggestions = closestMatches(argument, LOCALES)
      const hint = suggestions.length === 0 ? '' : ` Did you mean "${suggestions[0]!}"?`
      return { kind: 'error', text: `Unknown language "${rawInput.trim()}".${hint} Usage: /lang en|zh` }
    }
    return switchLanguage(argument)
  }

  /** `/move`: reopen this conversation in another workspace. */
  const runMove = async (rawInput: string): Promise<CommandResult> => {
    if (agent.status !== 'idle') {
      return { kind: 'error', text: `Move requires an idle agent (status: ${agent.status}).` }
    }
    const { resolveMoveTarget } = await moveModule()
    const move = resolveMoveTarget(cwd, rawInput, {
      exists: path => existsSync(path),
      isDirectory: path => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true,
    })
    if ('error' in move) return { kind: 'error', text: move.error }
    await startNewSession({
      ctx,
      agent,
      runtime,
      resolved,
      palette,
      overlayManager,
      requestRender,
      isDisposed,
      appendNotice,
      ui,
      editor,
      screen,
    }, { cwd: move.target })
    return { kind: 'success' }
  }

  /** `/color`: session-only accent override. */
  const runColor = (rawInput: string): CommandResult => {
    const argument = rawInput.trim()
    if (argument === '') {
      return {
        kind: 'success',
        text: `Accent: ${accentOverride() ?? `theme default (${currentFlavor})`} · usage: /color #rrggbb|reset`,
      }
    }
    if (argument.toLowerCase() === 'reset') {
      setAccentOverride(undefined)
      ui.requestRender(true)
      return { kind: 'success', text: 'Accent reset to the theme.' }
    }
    const hex = parseHexColor(argument)
    if (hex === undefined) return { kind: 'error', text: `Not a #rrggbb color: "${argument}". Usage: /color #rrggbb|reset` }
    setAccentOverride(hex)
    ui.requestRender(true)
    return { kind: 'success', text: `Accent: ${hex} (session only).` }
  }

  /** `/collab`: a read-only viewer link for this session. */
  let collab: CollabServer | undefined
  let collabTimer: NodeJS.Timeout | undefined
  let collabStarting = false
  const publishCollab = (): void => {
    if (collab === undefined) return
    try {
      // Render at the active terminal width so publishing reuses each card's
      // single-width cache instead of thrashing the whole transcript every second.
      const width = Math.max(40, runtime.terminal.columns || 120)
      collab.publish({
        title: sessionTitle ?? `${displayText(cwd)} · dsh-pi`,
        status: `${agent.status}${planActive ? ' · plan mode' : ''} · ${displayText(cwd)}`,
        lines: chat.render(width).slice(-400),
      })
    } catch (error: unknown) {
      ctx.logger.warn(`ui-tui: collab publish failed: ${errorChain(error)}`)
    }
  }
  const stopCollab = async (): Promise<void> => {
    if (collabTimer !== undefined) {
      clearInterval(collabTimer)
      collabTimer = undefined
    }
    const server = collab
    collab = undefined
    if (server !== undefined) await server.stop()
  }
  sessionCleanups.push({ label: 'collab', run: stopCollab })
  const runCollab = async (rawInput: string): Promise<CommandResult> => {
    const verb = rawInput.trim().toLowerCase()
    const { CollabServer, isCollabEnabled } = await collabModule()
    if (!isCollabEnabled()) {
      return { kind: 'success', text: messages().notices.collabDisabled }
    }
    if (verb === '' || verb === 'status') {
      const status = collab?.status() ?? { running: false, clients: 0 }
      return {
        kind: 'success',
        text: status.running && status.url !== undefined
          ? `Collab: ${status.url} · ${String(status.clients)} viewer(s) · read-only`
          : messages().notices.collabOff,
      }
    }
    if (verb === 'view' || verb === 'start') {
      if (collab !== undefined) return { kind: 'success', text: messages().notices.collabAlready(collab.url) }
      if (collabStarting) return { kind: 'error', text: 'Collaboration server is already starting.' }
      collabStarting = true
      try {
        collab = await CollabServer.start()
      } catch (error: unknown) {
        collab = undefined
        return { kind: 'error', text: `Could not start collaboration: ${errorChain(error)}` }
      } finally {
        collabStarting = false
      }
      if (disposed) {
        await stopCollab()
        return { kind: 'error', text: 'The session was replaced while collaboration started; nothing is being shared.' }
      }
      publishCollab()
      collabTimer = setInterval(publishCollab, 1_000)
      collabTimer.unref()
      return {
        kind: 'success',
        text: messages().notices.collabStarted(collab.url),
      }
    }
    if (verb === 'stop') {
      await stopCollab()
      return { kind: 'success', text: messages().notices.collabStopped }
    }
    const suggestions = closestMatches(verb, ['view', 'status', 'stop'])
    const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
    return { kind: 'error', text: `Unknown /collab subcommand "${verb}".${hint} Usage: /collab [view|status|stop]` }
  }

  /** `/bg`: run a shell command in the background, or manage the tracked list. */
  let background: BackgroundJobs | undefined
  const runBg = (rawInput: string): CommandResult => {
    if (!resolved.background) return { kind: 'success', text: messages().notices.bgDisabled }
    const argument = rawInput.trim()
    background ??= new BackgroundJobs({
      dir: join(homeDirectory(), '.dsh-pi', 'bg'),
      cwd,
      onExit: (task) => {
        if (isDisposed()) return
        appendTranscript(messages().notices.bgExited(task.id, task.exitCode ?? 1))
        requestRender()
      },
    })
    if (argument === '' || argument === 'list') {
      const tasks = background.list()
      if (tasks.length === 0) return { kind: 'success', text: messages().notices.bgNone }
      return {
        kind: 'success',
        text: tasks.map(task => `${task.id}  ${task.status}${task.exitCode === undefined ? '' : ` (${String(task.exitCode)})`}  ${task.command}`).join('\n'),
      }
    }
    if (argument.startsWith('stop ')) {
      const id = argument.slice('stop '.length).trim()
      if (!background.stop(id)) return { kind: 'error', text: messages().notices.bgNoSuchTask(id) }
      return { kind: 'success', text: messages().notices.bgStopped(id) }
    }
    if (argument === 'stop') return { kind: 'error', text: messages().notices.bgUsage }
    if (argument.startsWith('restart ')) {
      const id = argument.slice('restart '.length).trim()
      try {
        const task = background.restart(id)
        return { kind: 'success', text: messages().notices.bgRestarted(id, task.id) }
      } catch (error: unknown) {
        return { kind: 'error', text: errorChain(error) }
      }
    }
    if (argument.startsWith('tail ')) {
      const id = argument.slice('tail '.length).trim()
      try {
        const lines = background.tail(id)
        if (lines.length === 0) return { kind: 'success', text: messages().notices.bgEmptyLog(id) }
        openRowsPanel(piPanelDeps, `⬢ ${id} · ${messages().notices.bgTail}`, lines.map(text => ({
          text: text === '' ? ' ' : text,
          selectable: false,
        })), { anchor: 'center', width: '86%', minWidth: 44, maxHeight: '80%', margin: 1 })
        return { kind: 'success' }
      } catch (error: unknown) {
        return { kind: 'error', text: errorChain(error) }
      }
    }
    try {
      const task = background.start(argument)
      return { kind: 'success', text: messages().notices.bgStarted(task.id, task.command, task.logPath) }
    } catch (error: unknown) {
      return { kind: 'error', text: errorChain(error) }
    }
  }
  sessionCleanups.push({ label: 'background', run: () => { background?.dispose(); background = undefined } })

  /**
   * Shell lines are a keyboard affordance: a launcher-seeded prompt is text
   * nobody typed at the prompt, so it may not start a child process.
   */
  let acceptingShellLines = true
  /** Running shell lines, so session teardown cannot leave one behind. */
  const shellStops = new Set<() => void>()
  sessionCleanups.push({
    label: 'shell lines',
    run: () => {
      for (const stop of shellStops) stop()
      shellStops.clear()
    },
  })

  /**
   * `!cmd`: run one shell line in the foreground of the transcript. The card
   * streams stdout/stderr live and folds long output behind the tool-card
   * budget; the editor stays responsive because the child is async. Output
   * never enters the conversation — the model only sees what the user quotes.
   * The buffer is bounded ({@link appendShellOutput}) and frames are coalesced,
   * so a chatty command cannot outgrow memory or starve the render loop.
   */
  const runShellLine = (command: string): void => {
    const sessionId = String(agent.session.id)
    const secretEnvironment = sessionSecretEnvironment(sessionId)
    const header = new Text(palette.accent(`$ ${displayText(command)}`), 0, 0)
    const body = new Text('', 0, 0)
    const status = new Text(palette.dim('running…'), 0, 0)
    chat.addChild(new Spacer(1))
    chat.addChild(header)
    chat.addChild(body)
    chat.addChild(status)
    requestRender()
    let output: ShellLineOutput = EMPTY_SHELL_OUTPUT
    // Streaming paints the generous tail; the settled card shrinks to the
    // tool-card budget, so a chatty command does not bury the next turn under
    // output nobody re-reads. The buffer itself is unaffected — nothing is
    // lost, the fold is only visual.
    const streamingCap = Math.max(1, resolved.maxToolOutputLines * 4)
    const settledCap = Math.max(1, resolved.maxToolOutputLines)
    let pendingPaint: ReturnType<typeof setTimeout> | undefined
    const paint = (finished?: { code: number | null, signal: NodeJS.Signals | null }): void => {
      if (pendingPaint !== undefined) {
        clearTimeout(pendingPaint)
        pendingPaint = undefined
      }
      const rows = shellOutputRows(output, finished === undefined ? streamingCap : settledCap)
      body.setText(finished === undefined ? palette.dim(rows.join('\n')) : rows.join('\n'))
      if (finished !== undefined) {
        status.setText(palette.dim(finished.signal !== null ? `signal ${finished.signal}` : `exit ${String(finished.code ?? 1)}`))
      }
      requestRender()
    }
    /** Coalesce a burst of chunks into one frame; the tail is what matters. */
    const schedulePaint = (): void => {
      if (pendingPaint !== undefined) return
      pendingPaint = setTimeout(() => {
        pendingPaint = undefined
        paint()
      }, SHELL_LINE_PAINT_INTERVAL_MS)
    }
    let finished = false
    let waitingForPassword = false
    let detection = ''
    type PasswordOverlay = { close(): Promise<unknown>; readonly closed: Promise<unknown> }
    let passwordOverlay: PasswordOverlay | undefined
    let writeInput: (text: string) => void = () => {}
    let invokeStop: () => void = () => {}
    const stop = (): void => {
      if (passwordOverlay !== undefined) {
        const overlay = passwordOverlay
        passwordOverlay = undefined
        void overlay.close()
      }
      waitingForPassword = false
      invokeStop()
    }
    shellStops.add(stop)
    const closeOverlay = (): void => {
      if (passwordOverlay === undefined) return
      const overlay = passwordOverlay
      passwordOverlay = undefined
      void overlay.close()
    }
    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (finished) return
      finished = true
      shellStops.delete(stop)
      closeOverlay()
      waitingForPassword = false
      detection = ''
      paint({ code, signal })
    }
    const finishError = (error: unknown): void => {
      if (finished) return
      finished = true
      shellStops.delete(stop)
      closeOverlay()
      waitingForPassword = false
      output = appendShellOutput(output, `${output.text === '' ? '' : '\n'}${errorChain(error)}`)
      paint({ code: 1, signal: null })
    }
    const requestPassword = (label: string): void => {
      if (finished || waitingForPassword || disposed) return
      waitingForPassword = true
      let settled = false
      let overlay: PasswordOverlay | undefined
      const finishInput = (value: string | undefined): void => {
        if (settled) return
        settled = true
        waitingForPassword = false
        detection = ''
        if (overlay !== undefined) {
          const current = overlay
          overlay = undefined
          if (passwordOverlay === current) passwordOverlay = undefined
          void current.close()
        }
        if (value === undefined) {
          output = appendShellOutput(output, '^C\n')
          schedulePaint()
          invokeStop()
        } else {
          output = appendShellOutput(output, `${'*'.repeat(Math.max(1, Math.min(value.length, 32)))}\n`)
          schedulePaint()
          try {
            writeInput(`${value}\n`)
          } catch (error) {
            output = appendShellOutput(output, `${errorChain(error)}\n`)
            schedulePaint()
          }
        }
        requestRender()
      }
      try {
        const zh = currentLocale() === 'zh'
        const saved = listSessionSecrets(sessionId).map(entry => ({
          ref: entry.ref,
          label: sessionSecretChoiceLabel(entry, zh),
        }))
        overlay = overlayManager.open({
          create: () => new PasswordPrompt(
            label,
            value => finishInput(value),
            () => finishInput(undefined),
            zh,
            palette,
            saved,
            ref => resolveSessionSecret(ref, sessionId),
          ),
          options: { anchor: 'center', width: '64%', minWidth: 38, maxHeight: 16, margin: 1 },
        })
      } catch (error) {
        waitingForPassword = false
        invokeStop()
        finishError(error)
        return
      }
      passwordOverlay = overlay
      void overlay.closed.then(() => {
        if (passwordOverlay === overlay) passwordOverlay = undefined
      })
      requestRender()
    }
    const onChunk = (chunk: Buffer | string): void => {
      if (finished) return
      const text = normalizeShellChunk(typeof chunk === 'string' ? chunk : chunk.toString('utf8'))
      output = appendShellOutput(output, text)
      schedulePaint()
      if (waitingForPassword || finished) return
      detection = (detection + text).slice(-4096)
      const prompt = detectShellPasswordPrompt(detection)
      if (prompt !== undefined) {
        detection = ''
        requestPassword(prompt)
      }
    }
    const spawnPiped = (): void => {
      const child = spawn('sh', ['-c', command], {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...secretEnvironment },
      })
      invokeStop = () => { child.kill('SIGTERM') }
      writeInput = (text) => {
        if (!child.stdin.destroyed) child.stdin.write(text)
      }
      child.stdin.on('error', () => {})
      child.stdout.on('data', onChunk)
      child.stderr.on('data', onChunk)
      child.once('error', finishError)
      child.once('close', finish)
    }
    type PtyHandle = {
      readonly output: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown }
      readonly done: Promise<{ readonly exitCode: number | null; readonly signal: string | null }>
      write(data: string): Promise<void>
      terminate(): Promise<void>
    }
    const subprocess = ctx.get('subprocess', false) as unknown as {
      spawnTerminal?(spec: {
        argv: readonly string[]
        cwd: string
        env?: Record<string, string>
        rows: number
        cols: number
        terminalType: string
        graceMs: number
      }): Promise<PtyHandle>
    } | undefined
    if (disposed) return
    if (typeof subprocess?.spawnTerminal === 'function') {
      void subprocess.spawnTerminal({
        argv: ['sh', '-c', 'stty -echo 2>/dev/null; exec sh -c "$1"', 'dsh-pi-shell-line', command],
        cwd,
        env: secretEnvironment,
        rows: Math.max(1, runtime.terminal.rows || 24),
        cols: Math.max(1, runtime.terminal.columns || 80),
        terminalType: 'dumb',
        graceMs: 3_000,
      }).then((handle) => {
        if (disposed || finished) {
          void handle.terminate().catch(() => {})
          return
        }
        invokeStop = () => { void handle.terminate().catch(() => {}) }
        writeInput = (text) => {
          void handle.write(text).catch((error: unknown) => {
            output = appendShellOutput(output, `${errorChain(error)}\n`)
            schedulePaint()
          })
        }
        handle.output.on('data', onChunk)
        handle.done.then(
          outcome => finish(outcome.exitCode, outcome.signal as NodeJS.Signals | null),
          error => finishError(error),
        )
      }, error => finishError(error))
      return
    }
    spawnPiped()
  }

  /** `/cost`: estimate this session's spend from the logged usage and the user's price table. */
  const runCost = async (): Promise<CommandResult> => {
    const { costBreakdown, costReport, readPricing } = await costModule()
    const route = agent.model.current()
    if (route === undefined) return { kind: 'error', text: messages().notices.noModel }
    const file = join(homeDirectory(), '.dsh-pi', 'pricing.json')
    const key = `${route.provider}/${route.model}`
    const price = readPricing(file)[key]
    const report = costReport(tokens, price, key, file)
    if (price !== undefined && tokens.byStep.size > 0) report.push('', ...costBreakdown(tokens.byStep, price))
    return { kind: 'success', text: report.join('\n') }
  }

  /** The subject, confirmation and final commit must all see the same scoped diff. */
  const runCommit = async (rawInput: string): Promise<CommandResult> => {
    const parsed = parseCommitRequest(rawInput)
    if ('error' in parsed) return { kind: 'error', text: parsed.error }
    if (agent.status !== 'idle' || committing) return { kind: 'error', text: messages().retryTurn.busy }
    const preview = await commits.preview(cwd)
    let message = parsed.request.message
    if (message === undefined) {
      const route = agent.model.current()
      if (route === undefined) return { kind: 'error', text: messages().notices.noModel }
      message = await draftCommitMessage(
        { stream: options => ctx.llm.stream(options) },
        { provider: route.provider, model: route.model, ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort } },
        `${preview.stat}\n${preview.diff.slice(0, 8_000)}`.slice(0, 8_000),
      )
      if (message === '') return { kind: 'error', text: messages().notices.commitNoDraft }
    }
    if (disposed) return { kind: 'success' }
    appendTranscript(preview.stat.trim())
    openConfirm(
      messages().notices.commitConfirmTitle(displayInlineText(message)),
      displayInlineText(preview.stat.trim().split('\n').at(-1) ?? ''),
      () => {
        if (committing || agent.status !== 'idle') return appendNotice(messages().retryTurn.busy, 'warning')
        committing = true
        void preview.commit(message).then(
          outcome => { if (!disposed) appendTranscript(messages().notices.commitDone(outcome.hash, outcome.subject)) },
          error => { if (!disposed) appendNotice(messages().notices.commitFailed(errorChain(error)), 'error') },
        ).finally(() => { committing = false; automation.wake() })
      },
      () => { appendNotice(messages().notices.commitCancelled) },
      'commit',
    )
    return { kind: 'success' }
  }

  /** `/todo`: the agent's current todo list, read-only. */
  const showTodo = (): CommandResult => {
    const todos = latestTodos(agent.session.snapshotEvents())
    openRowsPanel(piPanelDeps, `⬢ ${panelName('todo')} · ${String(todos.length)}`, todoRows(todos), {
      anchor: 'center', width: '70%', minWidth: 40, maxHeight: '80%', margin: 1,
    })
    return { kind: 'success' }
  }

  /** `/record`: toggle an asciinema cast of this screen. */
  const runRecord = async (rawInput: string): Promise<CommandResult> => {
    const { ScreenRecorder } = await recorderModule()
    const argument = rawInput.trim().toLowerCase()
    if (argument === 'status') {
      return { kind: 'success', text: recorder === undefined ? messages().notices.recordIdle : messages().notices.recordStatus(recorder.path) }
    }
    if (argument === 'start' && recorder !== undefined) return { kind: 'success', text: messages().notices.recordStatus(recorder.path) }
    if (argument === 'stop' && recorder === undefined) return { kind: 'success', text: messages().notices.recordIdle }
    if (argument !== '' && argument !== 'start' && argument !== 'stop') return { kind: 'error', text: 'Usage: /record [start|stop|status]' }
    if (argument === 'start') {
      if (recorder === undefined) {
        try {
          recorder = ScreenRecorder.start({ dir: join(homeDirectory(), '.dsh-pi', 'recordings'), columns: runtime.terminal.columns, rows: runtime.terminal.rows, shell: process.env['SHELL'], term: process.env['TERM'] })
          return { kind: 'success', text: messages().notices.recordStarted(recorder.path) }
        } catch (error: unknown) {
          recorder = undefined
          return { kind: 'error', text: messages().notices.recordFailed(errorChain(error)) }
        }
      }
      return { kind: 'success', text: messages().notices.recordStatus(recorder.path) }
    }
    if (recorder !== undefined) {
      const path = recorder.path
      recorder.stop()
      recorder = undefined
      return { kind: 'success', text: messages().notices.recordStopped(path) }
    }
    try {
      recorder = ScreenRecorder.start({
        dir: join(homeDirectory(), '.dsh-pi', 'recordings'),
        columns: runtime.terminal.columns,
        rows: runtime.terminal.rows,
        shell: process.env['SHELL'],
        term: process.env['TERM'],
      })
      return { kind: 'success', text: messages().notices.recordStarted(recorder.path) }
    } catch (error: unknown) {
      recorder = undefined
      return { kind: 'error', text: messages().notices.recordFailed(errorChain(error)) }
    }
  }
  sessionCleanups.push({ label: 'recorder', run: () => { recorder?.stop(); recorder = undefined } })

  /** `/stats`: the summary panel, or a local dashboard page. */
  let statsDashboard: StatsDashboard | undefined
  let statsTimer: NodeJS.Timeout | undefined
  const stopStatsDashboard = async (): Promise<void> => {
    if (statsTimer !== undefined) {
      clearInterval(statsTimer)
      statsTimer = undefined
    }
    const dashboard = statsDashboard
    statsDashboard = undefined
    if (dashboard !== undefined) await dashboard.stop()
  }
  const publishStats = async (dashboard: StatsDashboard): Promise<void> => {
    const { computeStats } = await statsModule()
    dashboard.publish(computeStats(agent.session.snapshotEvents(), tokens))
  }
  let statsStarting = false
  const runStats = async (rawInput: string): Promise<CommandResult> => {
    const argument = rawInput.trim().toLowerCase()
    if (argument === 'stop') {
      if (statsDashboard === undefined) return { kind: 'success', text: messages().notices.statsViewNotRunning }
      await stopStatsDashboard()
      return { kind: 'success', text: messages().notices.statsViewStopped }
    }
    if (argument === 'view' || argument === 'start') {
      if (statsDashboard !== undefined) return { kind: 'success', text: messages().notices.statsViewAlready(statsDashboard.url) }
      if (statsStarting) return { kind: 'error', text: 'Stats dashboard is already starting.' }
      statsStarting = true
      try {
        const { startStatsDashboard } = await statsServerModule()
        statsDashboard = await startStatsDashboard()
      } catch (error: unknown) {
        statsDashboard = undefined
        return { kind: 'error', text: errorChain(error) }
      } finally {
        statsStarting = false
      }
      if (disposed) {
        await stopStatsDashboard()
        return { kind: 'error', text: 'The session was replaced while the dashboard started.' }
      }
      await publishStats(statsDashboard)
      statsTimer = setInterval(() => {
        if (statsDashboard !== undefined) void publishStats(statsDashboard)
      }, 2_000)
      statsTimer.unref()
      return { kind: 'success', text: messages().notices.statsViewStarted(statsDashboard.url) }
    }
    if (argument !== '') return { kind: 'error', text: 'Usage: /stats [view|stop]' }
    const { computeStats, statsRows } = await statsModule()
    const stats = computeStats(agent.session.snapshotEvents(), tokens)
    openRowsPanel(piPanelDeps, `⬢ ${panelName('stats')}`, statsRows(stats), {
      anchor: 'center', width: '64%', minWidth: 42, maxHeight: '70%', margin: 1,
    })
    return { kind: 'success' }
  }
  sessionCleanups.push({ label: 'stats dashboard', run: stopStatsDashboard })

  /** `/queue`: queue a follow-up turn instead of steering the current one. */
  const runQueue = (rawInput: string): CommandResult => {
    if (disposed) return { kind: 'error', text: messages().notices.queueDisposed(agent.id) }
    const text = rawInput.trim()
    if (text !== '') {
      agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      return { kind: 'success', text: messages().notices.queueQueued }
    }
    const initial = queuedUserMessages(agent.inbox)
    if (initial.length === 0) return { kind: 'error', text: messages().notices.queueEmpty }
    let entries = initial
    const rows = (): PanelRow[] => entries.map(entry => {
      const label = entry.target === 'next-step' ? messages().composer.queueSteering : messages().composer.queueNext
      const preview = displayInlineText(queuedPreviewText(entry.text, 200)) || messages().composer.queueAttachment
      return { text: `${label} · ${preview}` }
    })
    const title = (): string => `⬢ ${panelName('queue')} · ${String(entries.length)}`
    openRowsPanel(piPanelDeps, title(), rows(), {
      anchor: 'center', width: '86%', minWidth: 48, maxHeight: '80%', margin: 1,
    }, {
      actionLabel: 'edit',
      activate: (controller) => {
        const entry = entries[controller.index]
        controller.close()
        if (entry !== undefined) recallQueuedMessage(entry)
      },
      remove: (controller) => {
        const entry = entries[controller.index]
        if (entry === undefined) return
        if (agent.inbox.remove(entry.id)) appendNotice(messages().notices.queueRemoved)
        else appendNotice(messages().notices.queueGone, 'warning')
        entries = queuedUserMessages(agent.inbox)
        if (entries.length === 0) {
          controller.close()
          return
        }
        controller.setTitle(title())
        controller.setRows(rows())
      },
    })
    return { kind: 'success' }
  }

  /** `/hotkeys`: every bound shortcut, grouped and localized. */
  const showHotkeys = async (): Promise<CommandResult> => {
    const { hotkeyRows } = await hotkeysModule()
    openRowsPanel(piPanelDeps, `⬢ ${messages().hotkeys.title}`, hotkeyRows([...messages().hotkeys.groups, ...hotkeyRegistry.groups()]), {
      anchor: 'center', width: '78%', minWidth: 48, maxHeight: '90%', margin: 1,
    })
    return { kind: 'success' }
  }

  /** `/changelog`: show this package's release entries. */
  const runChangelog = async (rawInput: string): Promise<CommandResult> => {
    const argument = rawInput.trim().toLowerCase()
    let view: ChangelogView = { last: 1 }
    if (argument === 'full' || argument === 'all') {
      view = { full: true }
    } else if (argument !== '') {
      const match = /^last(?:\s+(\d+))?$/u.exec(argument)
      if (match === null) return { kind: 'error', text: messages().notices.changelogUsage }
      const count = match[1] === undefined ? 1 : Number(match[1])
      if (!Number.isSafeInteger(count) || count < 1) return { kind: 'error', text: messages().notices.changelogUsage }
      view = { last: count }
    }
    const { readChangelog } = await changelogModule()
    const result = readChangelog([cwd, dirname(fileURLToPath(import.meta.url))], view)
    if (result === undefined) return { kind: 'success', text: messages().notices.changelogNotFound }
    openRowsPanel(piPanelDeps, `⬢ ${panelName('changelog')} · ${String(result.releases)}`, result.rows, {
      anchor: 'center', width: '86%', minWidth: 52, maxHeight: '90%', margin: 1,
    })
    return { kind: 'success' }
  }

  /** `/join`: check a shared viewer link, then hand it to the browser. */
  const runJoin = async (rawInput: string): Promise<CommandResult> => {
    const argument = rawInput.trim()
    if (argument === '') {
      return { kind: 'success', text: collab === undefined ? messages().notices.joinNoLocal : `Collab link: ${collab.url}` }
    }
    const { parseJoinUrl, probeViewer } = await joinModule()
    const target = parseJoinUrl(argument)
    if ('error' in target) return { kind: 'error', text: target.error }
    const probe = await probeViewer(target.url)
    if (probe === 'unreachable') return { kind: 'error', text: messages().notices.joinUnreachable(target.url) }
    if (probe === 'not-viewer') return { kind: 'error', text: messages().notices.joinNotViewer(target.url) }
    try {
      await openUrl(target.url)
      return { kind: 'success', text: messages().notices.joinOpened(target.url) }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not open ${target.url}: ${errorChain(error)}` }
    }
  }

  /** `/timeline`: jump to a turn, or list every turn with its time and prompt. */
  const runTimeline = (rawInput: string): CommandResult => {
    const argument = rawInput.trim()
    if (argument !== '') {
      const turn = Number(argument)
      if (!Number.isSafeInteger(turn) || turn < 1) return { kind: 'error', text: 'Usage: /timeline [turn]' }
      return runView(argument)
    }
    const choices = turnChoices(agent.session.snapshotEvents())
    if (choices.length === 0) {
      appendNotice(messages().notices.noTurns)
      return { kind: 'success' }
    }
    openRowsPanel(piPanelDeps, `⬢ ${panelName('timeline')} · ${String(choices.length)}`, timelineRows(choices, clockLabel), {
      anchor: 'center',
      width: '80%',
      minWidth: 48,
      maxHeight: '90%',
      margin: 1,
    }, {
      actionLabel: 'view',
      activate: (controller) => {
        const choice = choices[controller.index]
        controller.close()
        if (choice !== undefined) runView(String(choice.turn))
      },
    })
    return { kind: 'success' }
  }

  /** Presentation preferences and host settings (TypeSafe, OCR, Web Search). */
  const runSettings = (rawInput = ''): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument === 'typesafe') {
      void openJudgeSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (argument === 'ocr') {
      void openOcrSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (argument === 'search' || argument === 'web-search') {
      void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (argument === 'webhook') {
      void openNotifyWebhookSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (argument === 'events' || argument === 'hooks' || argument === 'event') {
      void eventPanelModule().then(panel => panel.openEventSettings(piPanelDeps, openConfirm, appendNotice))
      return { kind: 'success' }
    }
    if (argument) return { kind: 'error', text: 'Usage: /settings [typesafe|ocr|search|webhook|events]' }
    const file = settingsFilePath()
    let state = settingsSnapshot({
      fullscreen: resolved.fullscreen,
      mouseTracking: resolved.mouseTracking,
      fullscreenExitTranscript: resolved.fullscreenExitTranscript,
      showReasoning: resolved.showReasoning,
      showHardwareCursor: resolved.showHardwareCursor,
      vim: resolved.vim,
      promptPrediction: promptPredictor.enabled,
      autoPreview,
      notify: resolved.notify,
      activity: resolved.activity,
      theme: { palette: resolved.theme.palette },
    })
    const buildExtras = (): readonly { readonly entry: SettingsExtraRow, readonly open: () => void }[] => {
      const zh = currentLocale() === 'zh'
      const extras: { readonly entry: SettingsExtraRow, readonly open: () => void }[] = []
      const judge = ctx.bail('dsh-pi/judge-settings')
      if (judge) {
        extras.push({
          entry: { label: 'TypeSafe', value: `${judge.values.typesafe ? messages().values.on : messages().values.off}  ›`, tone: 'accent' },
          open: () => { void openJudgeSettings(piPanelDeps, openConfirm, appendNotice) },
        })
      }
      const ocr = ctx.bail('dsh-pi/ocr-settings')
      if (ocr) {
        extras.push({
          entry: { label: zh ? 'OCR 供应商' : 'OCR providers', value: `${formatOcrSummary(ocr.values, zh)}  ›`, tone: 'accent' },
          open: () => { void openOcrSettings(piPanelDeps, openConfirm, appendNotice) },
        })
      }
      const search = ctx.bail('dsh-pi/web-search-settings')
      if (search) {
        extras.push({
          entry: { label: zh ? 'Web Search 供应商' : 'Web Search providers', value: `${formatWebSearchSummary(search.values, zh)}  ›`, tone: 'accent' },
          open: () => { void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice) },
        })
      }
      const webhook = ctx.bail('dsh-pi/notify-webhook-settings')
      if (webhook) {
        extras.push({
          entry: { label: 'Webhook', value: `${formatNotifyWebhookSummary(webhook.values, zh)}  ›`, tone: 'accent' },
          open: () => { void openNotifyWebhookSettings(piPanelDeps, openConfirm, appendNotice) },
        })
      }
      const inbound = ctx.bail('dsh-pi/inbound-settings')
      if (inbound) {
        const running = getActiveInboundTaskService()?.status().filter(status => status.state === 'started').length ?? 0
        extras.push({
          entry: {
            label: zh ? '事件与 Hooks' : 'Events & hooks',
            value: `${String(running)} ${zh ? '源' : 'src'} · ${String(inbound.values.triggerCount)} ${zh ? '规则' : 'rules'}  ›`,
            tone: 'accent',
          },
          open: () => {
            void eventPanelModule().then(panel => panel.openEventSettings(piPanelDeps, openConfirm, appendNotice))
          },
        })
      }
      return extras
    }
    const renderRows = (): PanelRow[] => formatSettingsPanelRows(
      settingsRows(state),
      buildExtras().map(extra => extra.entry),
    )
    const title = (): string => `⬢ ${messages().settings.title}`
    openRowsPanel(piPanelDeps, title(), renderRows(), {
      anchor: 'center',
      width: '76%',
      minWidth: 44,
      maxHeight: '90%',
      margin: 1,
    }, {
      actionLabel: 'toggle',
      activate: (controller) => {
        const base = settingsRows(state)
        const row = base[controller.index]
        if (row === undefined) {
          const extra = buildExtras()[controller.index - base.length]
          if (extra) {
            controller.close()
            extra.open()
          }
          return
        }
        const patch = toggleSetting(state, row.key)
        if (patch.lang !== undefined) {
          const result = switchLanguage(patch.lang)
          state = { ...state, lang: patch.lang }
          controller.setTitle(title())
          controller.setRows(renderRows())
          if (result.text) appendNotice(result.text, result.kind === 'error' ? 'error' : 'info')
          return
        }
        try {
          writeTuiSettings(file, patch)
        } catch (error: unknown) {
          appendNotice(`Could not save settings: ${errorChain(error)}`, 'error')
        }
        state = { ...state, ...patch } as typeof state
        controller.setRows(renderRows())
        if (row.key === 'palette' && patch.palette !== undefined) {
          applyThemeFlavor(patch.palette)
        } else if (row.key === 'showReasoning' && patch.showReasoning !== undefined) {
          appendNotice('Model reasoning is never shown in this terminal.')
        } else if (row.key === 'promptPrediction' && patch.promptPrediction !== undefined) {
          promptPredictor.setEnabled(patch.promptPrediction)
          appendNotice(currentLocale() === 'zh'
            ? `输入预测补全：${patch.promptPrediction ? '开' : '关'}。`
            : `Prompt prediction: ${patch.promptPrediction ? 'on' : 'off'}.`)
        } else if (row.key === 'autoPreview' && patch.autoPreview !== undefined) {
          autoPreview = patch.autoPreview
          appendNotice(currentLocale() === 'zh'
            ? `任务完成后自动打开改动预览：${patch.autoPreview ? '开' : '关'}。`
            : `Auto-open changed files after tasks: ${patch.autoPreview ? 'on' : 'off'}.`)
        } else if (row.key === 'notify' && patch.notify !== undefined) {
          notificationMode = patch.notify
          appendNotice(patch.notify === 'webhook'
            ? 'Task notifications: webhook (configure URL and token in /settings webhook).'
            : `Task notifications: ${patch.notify}.`)
        } else if (row.key === 'activity' && patch.activity !== undefined) {
          activityFlavor = patch.activity
          appendNotice(`Working indicator: ${patch.activity}.`)
          requestRender()
        } else {
          appendNotice(`${row.label}: ${patch[row.key] === true ? 'on' : patch[row.key] === false ? 'off' : String(patch[row.key])}. Applies on the next launch.`)
        }
      },
    })
    return { kind: 'success' }
  }

  /** `/activity`: switch the working-indicator glyph preset. */
  const runActivity = (rawInput: string): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument === '') {
      return { kind: 'success', text: `Working indicator: ${activityFlavor}. Usage: /activity ${ACTIVITY_FLAVORS.join('|')}` }
    }
    if (!(ACTIVITY_FLAVORS as readonly string[]).includes(argument)) {
      return { kind: 'error', text: `Unknown activity preset "${argument}". Usage: /activity ${ACTIVITY_FLAVORS.join('|')}` }
    }
    activityFlavor = argument as typeof activityFlavor
    try {
      writeTuiSettings(settingsFilePath(), { activity: activityFlavor })
    } catch (error: unknown) {
      appendNotice(`Could not save the activity preset: ${errorChain(error)}`, 'warning')
      return { kind: 'success' }
    }
    appendNotice(`Working indicator: ${activityFlavor}.`)
    requestRender()
    return { kind: 'success' }
  }

  /** `/panel`: toggle the persistent right-hand session panel. */
  const runPanel = (rawInput: string): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument !== '' && argument !== 'on' && argument !== 'off') return { kind: 'error', text: 'Usage: /panel [on|off]' }
    if (argument === '') {
      toggleSessionPanel()
      return { kind: 'success' }
    }
    closePreview()
    sidePanelOpen = argument === 'on'
    ui.requestRender(true)
    return { kind: 'success' }
  }

  /** `/vim`: toggle the editor's normal/insert layer and persist the choice. */
  const runVim = (rawInput: string): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument !== '' && argument !== 'on' && argument !== 'off') {
      return { kind: 'error', text: 'Usage: /vim [on|off]' }
    }
    const enabled = argument === '' ? !editor.vimEnabled : argument === 'on'
    editor.setVimEnabled(enabled)
    try {
      writeTuiSettings(settingsFilePath(), { vim: enabled })
    } catch (error: unknown) {
      appendNotice(`Could not save the vim setting: ${errorChain(error)}`, 'warning')
      return { kind: 'success' }
    }
    appendNotice(enabled
      ? 'Vim mode on. Esc returns to normal; i/a/I/A/o/O insert; h j k l w b 0 $ x X d d D C u G g g.'
      : 'Vim mode off. The editor uses its default keybindings.')
    requestRender()
    return { kind: 'success' }
  }

  /** Minimal structural views of optional host services that are not npm deps here. */
  interface McpManagerLike { list(): readonly McpLike[] }
  interface PluginInventoryLike { list(): Promise<{ readonly entries: readonly PluginLike[] }> }
  interface PresetRegistryLike { list(): Promise<readonly PresetLike[]> }

  /** `/provider`: registered LLM adapters and where they are configured. */
  /** `/provider add`: declare one route in the llm-pi-ai user settings. */
  const runProvider = async (rawInput: string): Promise<CommandResult> => {
    const argument = rawInput.trim()
    // The subcommand word is matched case-insensitively; every value after it
    // keeps its case: credential variables and model ids are case-sensitive.
    const [firstWord = ''] = argument.split(/\s+/u)
    const subcommand = firstWord.toLowerCase()
    const rest = argument.slice(firstWord.length).trim()
    if (subcommand === 'ocr') {
      void openOcrSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (subcommand === 'search' || subcommand === 'web-search') {
      void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (subcommand === 'edit') {
      const profile = readProviderProfiles(ctx).get(rest)
      if (rest === '') return showProviders()
      if (profile === undefined) return { kind: 'error', text: messages().notices.providerNotEditable(rest) }
      editProvider(rest, profile)
      return { kind: 'success' }
    }
    if (subcommand === 'remove') {
      const { parseProviderRemove } = await providerAddModule()
      const target = parseProviderRemove(rest)
      if ('error' in target) return { kind: 'error', text: target.error }
      const settings = getService<{
        mutate(ns: string, ops: readonly { op: 'unset', path: string[] }[]): Promise<void>
      }>(ctx, 'settings')
      if (settings === undefined) return { kind: 'error', text: messages().notices.providerAddNoSettings }
      openConfirm(
        messages().notices.providerRemoveTitle(target.name),
        `${PI_AI_NAMESPACE}.providers.${target.name}`,
        () => {
          void (async () => {
            try {
              await settings.mutate(PI_AI_NAMESPACE, [{ op: 'unset', path: ['providers', target.name] }])
              const defaults = getService<{
                currentSelection(): { provider: string }
              }>(ctx, 'agentDefaultModel')
              const wasDefault = defaults?.currentSelection().provider === target.name
              appendNotice(wasDefault
                ? messages().notices.providerRemovedDefault(target.name)
                : messages().notices.providerRemoved(target.name), wasDefault ? 'warning' : 'info')
            } catch (error: unknown) {
              appendNotice(messages().notices.providerAddFailed(errorChain(error)), 'error')
            }
            requestRender()
          })()
        },
        () => { appendNotice(messages().notices.providerRemoveCancelled) },
        'remove',
      )
      return { kind: 'success' }
    }
    if (subcommand !== 'add') return showProviders()
    if (rest === '') {
      openProviderPicker()
      return { kind: 'success' }
    }
    const { parseProviderAdd, providerSettingsValue } = await providerAddModule()
    const parsed = parseProviderAdd(rest)
    if ('error' in parsed) return { kind: 'error', text: parsed.error }
    const settings = getService<{
      mutate(ns: string, ops: readonly { op: 'set', path: string[], value: unknown }[]): Promise<void>
    }>(ctx, 'settings')
    if (settings === undefined) {
      return { kind: 'error', text: messages().notices.providerAddNoSettings }
    }
    const value = providerSettingsValue(parsed.profile)
    openConfirm(
      messages().notices.providerAddTitle(parsed.profile.name),
      JSON.stringify(value, null, 2),
      () => {
        void saveProviderRoute(parsed.profile).then(error => {
          if (error !== undefined) appendNotice(error, 'error')
          requestRender()
        })
      },
      () => { appendNotice(messages().notices.providerAddCancelled) },
      'add',
    )
    return { kind: 'success' }
  }

  /** Persist one route through the settings service; shared by the flag form and the wizard. */
  const saveProviderRoute = async (profile: ProviderAddProfile, apiKey?: string): Promise<string | undefined> => {
    const settings = getService<{
      mutate(ns: string, ops: readonly ({ op: 'set', path: string[], value: unknown } | { op: 'unset', path: string[] })[]): Promise<void>
    }>(ctx, 'settings')
    if (settings === undefined) return messages().notices.providerAddNoSettings
    try {
      const credentials = ctx.get('credentials', false)
      const reference = apiKey === undefined || !profile.apiKeyEnv ? undefined : credentialRef(profile.apiKeyEnv)
      if (apiKey !== undefined && (reference === undefined || credentials === undefined)) return messages().notices.providerCredentialUnavailable
      const { providerSettingsValue, validProviderUrl } = await providerAddModule()
      if (profile.catalog !== true && !validProviderUrl(profile.baseURL)) {
        return messages().notices.providerAddFailed('Use a base URL without credentials, query or fragment.')
      }
      const value = providerSettingsValue(profile)
      const path = ['providers', profile.name]
      const existing = readProviderProfiles(ctx).get(profile.name)
      // Store the secret first: a route pointing at a reference with no key is
      // worse than a stored key with no route, because the write would have
      // reported failure while the config already changed.
      if (apiKey !== undefined && reference !== undefined && credentials !== undefined) {
        try {
          await credentials.set(reference, apiKey)
        } catch {
          return messages().notices.providerCredentialUnavailable
        }
      }
      if (existing === undefined) {
        await settings.mutate(PI_AI_NAMESPACE, [{ op: 'set', path, value }])
      } else {
        const previous: { id: string }[] = Array.isArray(existing.models) ? existing.models : []
        if (Array.isArray(value.models)) {
          const model = (value.models as readonly { id: string }[])[0]!
          value.models = previous.some(entry => entry.id === model.id)
            ? previous.map(entry => entry.id === model.id ? { ...entry, ...model } : entry) : [...previous, model]
        }
        await settings.mutate(PI_AI_NAMESPACE, [
          ...Object.entries(value).map(([field, fieldValue]) => ({ op: 'set' as const, path: [...path, field], value: fieldValue })),
          ...!profile.apiKeyEnv && existing.apiKeyEnv ? [{ op: 'unset' as const, path: [...path, 'apiKeyEnv'] }] : [],
        ])
      }
      if (profile.asDefault === true) await modelController.selectRoute(profile.name, profile.model)
      appendNotice(profile.asDefault === true
        ? messages().notices.providerAddSavedDefault(profile.name, profile.model)
        : messages().notices.providerAddSaved(profile.name))
    } catch (error: unknown) {
      const detail = errorChain(error)
      return messages().notices.providerAddFailed(apiKey === undefined ? detail : detail.replaceAll(apiKey, '[redacted]'))
    }
    requestRender()
  }

  /** `/provider add` with no flags: pick a known gateway, or start blank. */
  const configurableProviders = () => {
    try {
      return ctx.llm.listConfigurableProviders().filter(entry => entry.settingsNs === PI_AI_NAMESPACE)
    } catch {
      return []
    }
  }

  const configuredProviderPresets = (): readonly ProviderPreset[] => {
    const directory = configurableProviders()
    return directory.length === 0 ? PROVIDER_PRESETS : mergeProviderDirectory(PROVIDER_PRESETS, directory)
  }

  const isCatalogRoute = (name: string): boolean => {
    return configurableProviders().some(entry => entry.provider === name && entry.declared === false)
  }

  const presetForRoute = (name: string, profile: Record<string, unknown>): ProviderKeyPreset => {
    const preset = configuredProviderPresets().find(entry => entry.id === name)
    return {
      id: name,
      label: preset?.label ?? name,
      baseUrl: typeof profile.baseURL === 'string' ? profile.baseURL : preset?.baseUrl ?? '',
      api: typeof profile.api === 'string' ? profile.api : preset?.api ?? '',
      apiKeyEnv: typeof profile.apiKeyEnv === 'string' ? profile.apiKeyEnv : preset?.apiKeyEnv ?? '',
      ...preset?.defaultModel === undefined ? {} : { defaultModel: preset.defaultModel },
    }
  }

  /** Built-in provider onboarding: one masked API key, then model discovery and selection. */
  const openProviderKeyPrompt = (preset: ProviderKeyPreset, editing = false): void => {
    const overlay = overlayManager.open({
      create: () => new ProviderKeyPrompt({
        palette,
        strings: editing
          ? { ...messages().notices.providerKey, title: () => messages().notices.providerEditTitle(preset.id) }
          : messages().notices.providerKey,
        preset,
        editing,
        envPresent: variable => (process.env[variable] ?? '') !== '',
        hasStoredKey: async variable => (await ctx.get('credentials', false)?.describe(credentialRef(variable)))?.configured === true,
        render: requestRender,
        advanced: () => {
          void overlay.close()
          openProviderWizard({
            name: preset.id,
            baseUrl: preset.baseUrl,
            api: preset.api === '' ? undefined : preset.api,
            apiKeyEnv: preset.apiKeyEnv,
            ...preset.defaultModel === undefined ? {} : { model: preset.defaultModel },
          })
        },
        cancel: () => {
          void overlay.close()
          appendNotice(messages().notices.providerAddCancelled)
        },
        submit: async (apiKey) => {
          const catalog = isCatalogRoute(preset.id)
          const configured = readProviderProfiles(ctx).get(preset.id)
          const defaults = configured === undefined ? providerDefaults(preset.api, preset.baseUrl) : undefined
          let model = preset.defaultModel ?? ''
          try {
            const discovered = defaults?.models ?? await ctx.llm.discoverModels(PI_AI_NAMESPACE, {
              provider: preset.id,
              ...preset.baseUrl === '' ? {} : { baseURL: preset.baseUrl },
              ...preset.api === '' ? {} : { api: preset.api },
              ...apiKey === undefined ? {} : { apiKey },
            }, AbortSignal.timeout(15_000))
            const chosen = selectPresetModel(preset, discovered.map(entry => entry.id))
            if (chosen !== undefined) model = chosen
          } catch (error: unknown) {
            if (!catalog || model === '') {
              const detail = errorChain(error)
              return messages().notices.providerAddFailed(apiKey === undefined ? detail : detail.replaceAll(apiKey, '[redacted]'))
            }
          }
          if (model === '') return messages().notices.providerDiscoveryEmpty
          const error = await saveProviderRoute({
            name: preset.id,
            api: preset.api,
            baseURL: preset.baseUrl,
            ...preset.apiKeyEnv === '' ? {} : { apiKeyEnv: preset.apiKeyEnv },
            model,
            ...catalog && !defaults ? { catalog: true } : {},
            ...defaults ? { presetModels: true } : {},
            asDefault: !editing,
          }, apiKey)
          if (error === undefined) void overlay.close()
          return error
        },
      }),
      options: { anchor: 'center', width: '72%', minWidth: 52, maxHeight: 18, margin: 1 },
    })
    requestRender()
  }

  const openProviderPicker = (): void => {
    const presets = configuredProviderPresets()
    const overlay = overlayManager.open({
      create: () => new ProviderPresetPicker({
        palette,
        strings: messages().notices.providerPicker,
        presets,
        choose: (preset: ProviderPreset) => {
          void overlay.close()
          openProviderKeyPrompt(preset)
        },
        chooseCustom: () => {
          void overlay.close()
          openProviderWizard()
        },
        cancel: () => {
          void overlay.close()
          appendNotice(messages().notices.providerAddCancelled)
        },
      }),
      options: { anchor: 'center', width: '72%', minWidth: 52, maxHeight: 22, margin: 1 },
    })
    requestRender()
  }

  /** Open the route form on one stored profile, prefilled and in editing mode. */
  const editProvider = (name: string, profile: Record<string, unknown>, modelId?: string): void => {
    if (modelId === undefined && isCatalogRoute(name) && profile.baseURL === undefined
      && profile.api === undefined && !Array.isArray(profile.models)) {
      openProviderKeyPrompt(presetForRoute(name, profile), true)
      return
    }
    const models: { id?: string, contextWindow?: number }[] = Array.isArray(profile.models) ? profile.models : []
    const current = agent.model.current()
    const model = modelId === undefined
      ? (current?.provider === name ? models.find(entry => entry.id === current.model) : undefined) ?? models[0]
      : models.find(entry => entry.id === modelId)
    const preset = configuredProviderPresets().find(entry => entry.id === name)
    openProviderWizard({
      name,
      baseUrl: typeof profile.baseURL === 'string' ? profile.baseURL : preset?.baseUrl ?? '',
      api: typeof profile.api === 'string' ? profile.api : preset?.api || undefined,
      apiKeyEnv: typeof profile.apiKeyEnv === 'string' ? profile.apiKeyEnv : preset?.apiKeyEnv,
      model: model?.id ?? modelId ?? preset?.defaultModel,
      context: model?.contextWindow,
    }, true)
  }

  const openProviderWizard = (initial?: Partial<ProviderDraft>, editing = false): void => {
    const overlay = overlayManager.open({
      create: () => new ProviderWizard({
        palette,
        strings: editing ? { ...messages().notices.providerWizard, title: messages().notices.providerEditTitle(initial?.name ?? '') }
          : messages().notices.providerWizard,
        initial,
        editing,
        envPresent: variable => (process.env[variable] ?? '') !== '',
        hasStoredKey: async variable => (await ctx.get('credentials', false)?.describe(credentialRef(variable)))?.configured === true,
        render: requestRender,
        probe: async (baseURL, apiKeyEnv, api, enteredKey) => {
          const apiKey = enteredKey ?? (apiKeyEnv === '' ? undefined : await resolveRouteKey(ctx, apiKeyEnv))
          try {
            const models = await ctx.llm.discoverModels(PI_AI_NAMESPACE, { baseURL, api, apiKey }, AbortSignal.timeout(15_000))
            return { models: models.map(model => model.id) }
          } catch (error: unknown) {
            const raw = error instanceof Error ? error.message : String(error)
            const redacted = apiKey && apiKey.length > 0 ? raw.replaceAll(apiKey, '[redacted]') : raw
            return { error: redacted }
          }
        },
        submit: async (draft, apiKey) => {
          let model = draft.model
          if (model === '') {
            try {
              const models = await ctx.llm.discoverModels(PI_AI_NAMESPACE, {
                baseURL: draft.baseUrl, api: draft.api, apiKey,
              }, AbortSignal.timeout(5_000))
              model = models[0]?.id ?? ''
            } catch {
              // Do not show errors from a request carrying a new secret.
            }
            if (model === '') return messages().notices.providerDiscoveryEmpty
          }
          const error = await saveProviderRoute({
            name: draft.name, baseURL: draft.baseUrl, api: draft.api,
            ...draft.apiKeyEnv === '' ? {} : { apiKeyEnv: draft.apiKeyEnv },
            model,
            ...draft.context === undefined ? {} : { contextWindow: draft.context },
            asDefault: draft.asDefault,
          }, apiKey)
          if (error === undefined) void overlay.close()
          return error
        },
        cancel: () => {
          void overlay.close()
          appendNotice(messages().notices.providerAddCancelled)
        },
      }),
      options: { anchor: 'center', width: '80%', minWidth: 56, maxHeight: 24, margin: 1 },
    })
    requestRender()
  }

  /** `/team`: the root session's durable task board and Team mode. */
  const showTeam = async (rawInput: string): Promise<CommandResult> => {
    const { teamRows } = await teamAccountModule()
    const teams = getService<{
      isEnabled(agent: unknown): boolean
      setEnabled(agent: unknown, enabled: boolean): Promise<void>
      listTasks(agent: unknown): { id: string, subject: string, status: 'pending' | 'in_progress' | 'completed' | 'deleted', ownerName?: string }[]
    }>(ctx, 'agentTeams')
    if (teams === undefined) return { kind: 'success', text: messages().notices.teamNotMounted }
    const argument = rawInput.trim().toLowerCase()
    if (argument === 'on' || argument === 'off') {
      void (async () => {
        try {
          await teams.setEnabled(agent, argument === 'on')
          if (!isDisposed()) appendNotice(argument === 'on' ? messages().notices.teamModeOn : messages().notices.teamModeOff)
        } catch (error: unknown) {
          if (!isDisposed()) appendNotice(errorChain(error), 'error')
        }
      })()
      return { kind: 'success' }
    }
    try {
      openRowsPanel(piPanelDeps, `⬢ Team`, teamRows(teams.isEnabled(agent), teams.listTasks(agent)), {
        anchor: 'center', width: '82%', minWidth: 44, maxHeight: '90%', margin: 1,
      })
      return { kind: 'success' }
    } catch (error: unknown) {
      const message = errorChain(error)
      return { kind: 'error', text: message.includes('enable Agent Teams') ? messages().notices.teamDisabled : message }
    }
  }

  /** `/balance`: account state and, when signed in, the wallet balances. */
  const showBalance = async (): Promise<void> => {
    const account = getService<{
      getState(): Promise<AccountStateLike>
      getBalance(client: { version: string, locale: string, timezoneOffsetSeconds: number }): Promise<{ value: readonly WalletLike[], bonusWallets: readonly WalletLike[] } | null>
    }>(ctx, 'deepseekAccount')
    if (account === undefined) {
      appendNotice(messages().notices.balanceNotMounted)
      return
    }
    try {
      const state = await account.getState()
      if (isDisposed()) return
      if (state.status !== 'credential-stored') {
        appendNotice(messages().notices.balanceSignedOut)
        return
      }
      let balanceTimer: NodeJS.Timeout | undefined
      const balance = await Promise.race([
        account.getBalance({ version: '0', locale: currentLocale(), timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 }),
        new Promise<undefined>(resolve => {
          balanceTimer = setTimeout(() => resolve(undefined), 5_000)
          balanceTimer.unref()
        }),
      ]).finally(() => {
        clearTimeout(balanceTimer)
      })
      if (isDisposed()) return
      const { balanceRows } = await teamAccountModule()
      const rows = balance === undefined
        ? balanceRows(state, undefined, [], 'query timed out')
        : balance === null
          ? balanceRows(state, undefined, [], 'not available for this credential')
          : balanceRows(state, balance.value, balance.bonusWallets)
      openRowsPanel(piPanelDeps, `⬢ Balance`, rows, { anchor: 'center', width: '62%', minWidth: 40, maxHeight: '60%', margin: 1 })
    } catch (error: unknown) {
      if (!isDisposed()) appendNotice(messages().notices.balanceFailed(errorChain(error)), 'error')
    }
  }

  const showProviders = (): CommandResult => {
    const providers = ctx.llm.listProviders()
    const current = agent.model.current()
    const profiles = readProviderProfiles(ctx)
    const defaults = getService<{ currentSelection(): { provider: string, model: string } | undefined }>(ctx, 'agentDefaultModel')
      ?.currentSelection()
    const zh = currentLocale() === 'zh'
    const t = (en: string, cn: string) => zh ? cn : en
    const configurable = new Set(configuredProviderPresets().map(preset => preset.id))
    const entries: { readonly row: PanelRow, readonly activate?: () => void }[] = []
    let initialIndex: number | undefined
    const push = (row: PanelRow, activate?: () => void, preferred = false) => {
      const index = entries.length
      entries.push({ row: activate === undefined ? { ...row, selectable: false } : row, activate })
      if (preferred && activate !== undefined && initialIndex === undefined) initialIndex = index
    }
    const section = (title: string) => {
      entries.push({ row: providerSectionRow(title) })
    }

    section(t('Model providers', '模型供应商'))
    push({ text: `＋ ${t('Add model provider', '添加模型供应商')}…`, tone: 'accent' }, () => openProviderPicker())
    const listed = new Set<string>()
    for (const provider of providers) {
      listed.add(provider.id)
      const profile = profiles.get(provider.id)
      const configurableRoute = configurable.has(provider.id)
      const activate = profile !== undefined
        ? () => editProvider(provider.id, profile)
        : configurableRoute ? () => openProviderKeyPrompt(presetForRoute(provider.id, {})) : undefined
      push(modelProviderRow({
        name: provider.id,
        label: provider.name,
        ...profile === undefined ? {} : { profile },
        registered: true,
        current: current?.provider === provider.id,
        isDefault: defaults?.provider === provider.id,
        configurable: configurableRoute,
        actionable: activate !== undefined,
      }, t), activate, current?.provider === provider.id)
    }
    for (const [name, profile] of profiles) {
      if (listed.has(name)) continue
      listed.add(name)
      push(modelProviderRow({
        name,
        profile,
        registered: false,
        current: current?.provider === name,
        isDefault: defaults?.provider === name,
        configurable: configurable.has(name),
        actionable: true,
      }, t), () => editProvider(name, profile), current?.provider === name)
    }
    const ocr = ctx.bail('dsh-pi/ocr-settings')
    if (ocr) {
      section(t('OCR providers', 'OCR 供应商'))
      push(
        { text: `${t('OCR service', 'OCR 服务')}  ${formatOcrSummary(ocr.values, zh)}  ›`, tone: 'accent' },
        () => { void openOcrSettings(piPanelDeps, openConfirm, appendNotice) },
      )
    }
    const search = ctx.bail('dsh-pi/web-search-settings')
    if (search) {
      section(t('Web Search providers', 'Web Search 供应商'))
      push(
        { text: `${t('Search service', '搜索服务')}  ${formatWebSearchSummary(search.values, zh)}  ›`, tone: 'accent' },
        () => { void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice) },
      )
    }
    openRowsPanel(piPanelDeps, `⬢ ${panelName('providers')} · ${String(listed.size)}`, entries.map(entry => entry.row),
      { anchor: 'center', width: '72%', minWidth: 44, maxHeight: '90%', margin: 1 }, {
        actionLabel: messages().notices.providerOpenAction,
        initialIndex: initialIndex ?? 0,
        activate: controller => {
          const entry = entries[controller.index]
          controller.close()
          entry?.activate?.()
        },
      })
    return { kind: 'success' }
  }

  /** `/mcp`: managed Model Context Protocol servers and their state. */
  const showMcp = (): CommandResult => {
    const manager = getService<McpManagerLike>(ctx, 'mcpManager')
    if (manager === undefined) return { kind: 'success', text: 'The MCP manager is not mounted in this profile.' }
    const servers = manager.list()
    const rows: PanelRow[] = servers.length === 0
      ? [{ text: 'No MCP servers are configured or registered.', tone: 'dim', selectable: false }]
      : mcpRows(servers)
    openRowsPanel(piPanelDeps, `⬢ ${panelName('mcp')} · ${String(servers.length)}`, rows, { anchor: 'center', width: '82%', minWidth: 44, maxHeight: '90%', margin: 1 })
    return { kind: 'success' }
  }

  /** `/plugin`: Loader entries in this profile with their effective state. */
  const showPlugins = async (): Promise<CommandResult> => {
    const inventory = getService<PluginInventoryLike>(ctx, 'pluginInventory')
    if (inventory === undefined) return { kind: 'success', text: 'The plugin inventory is not mounted in this profile.' }
    try {
      const snapshot = await inventory.list()
      const rows: PanelRow[] = snapshot.entries.length === 0
        ? [{ text: 'No Loader entries in this profile.', tone: 'dim', selectable: false }]
        : pluginRows(snapshot.entries)
      openRowsPanel(piPanelDeps, `⬢ ${panelName('plugins')} · ${String(snapshot.entries.length)}`, rows, { anchor: 'center', width: '86%', minWidth: 48, maxHeight: '90%', margin: 1 })
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read the plugin inventory: ${errorChain(error)}` }
    }
  }

  /** `/preset`: agent presets declared by this profile (read-only). */
  const showPresets = async (): Promise<CommandResult> => {
    const registry = getService<PresetRegistryLike>(ctx, 'agentPresets')
    if (registry === undefined) return { kind: 'success', text: 'No agent-preset registry is mounted in this profile.' }
    try {
      const presets = await registry.list()
      const rows: PanelRow[] = presets.length === 0
        ? [{ text: 'No agent presets are declared.', tone: 'dim', selectable: false }]
        : presetRows(presets)
      rows.push({ text: 'Presets compose at session creation; this profile uses its configured default.', tone: 'dim', selectable: false })
      openRowsPanel(piPanelDeps, `⬢ ${panelName('presets')} · ${String(presets.length)}`, rows, { anchor: 'center', width: '76%', minWidth: 44, maxHeight: '90%', margin: 1 })
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read the presets: ${errorChain(error)}` }
    }
  }

  /** `/home`, `/workspace`: sessions grouped by workspace and how switching works. */
  const showWorkspaces = async (): Promise<CommandResult> => {
    const query = sessionQueryService()
    if (query === undefined) return { kind: 'error', text: 'Workspaces are unavailable: session query is not mounted.' }
    try {
      const records = await query.listSessions(new AbortController().signal)
      const counts = new Map<string, number>()
      for (const record of records) {
        const key = record.header.cwd ?? '(no workspace)'
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      const groups = [...counts].map(([cwd, count]) => ({ cwd, count }))
      const rows: PanelRow[] = groups.length === 0
        ? [{ text: 'No sessions are stored yet.', tone: 'dim', selectable: false }]
        : workspaceRows(groups, agent.session.header.cwd)
      rows.push({ text: 'Resuming a session in another workspace restarts the terminal there (/resume, Tab = all).', tone: 'dim', selectable: false })
      openRowsPanel(piPanelDeps, `⬢ ${panelName('workspaces')} · ${String(groups.length)}`, rows, { anchor: 'center', width: '82%', minWidth: 44, maxHeight: '90%', margin: 1 })
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read workspaces: ${errorChain(error)}` }
    }
  }

  /** The mounted sandbox policy, resolved for this session. */
  const readSandbox = ():
    | { readonly kind: 'mounted', readonly scope: WorkspaceScope, readonly defaultMode: string }
    | { readonly kind: 'missing' }
    | { readonly kind: 'error', readonly message: string } => {
    const policy = getService<{
      defaultMode: string
      workspaceRoot: string
      additionalWritableRoots?: readonly string[]
      resolve(request?: { session?: unknown }): { mode: string; workspaceRoot: string }
    }>(ctx, 'sandboxPolicy')
    if (policy === undefined) return { kind: 'missing' }
    try {
      const resolved = policy.resolve({ session: agent.session })
      return {
        kind: 'mounted',
        defaultMode: policy.defaultMode,
        scope: {
          mode: resolved.mode,
          root: resolved.workspaceRoot,
          extras: policy.additionalWritableRoots ?? [],
        },
      }
    } catch (error: unknown) {
      return { kind: 'error', message: `Could not resolve the sandbox policy: ${errorChain(error)}` }
    }
  }

  /** `/add-dir`: the sandbox policy this session's tools run under. */
  const showSandbox = (): CommandResult => {
    const sandbox = readSandbox()
    if (sandbox.kind === 'missing') return { kind: 'success', text: 'No sandbox policy is mounted in this profile.' }
    if (sandbox.kind === 'error') return { kind: 'error', text: sandbox.message }
    const extras = sandbox.scope.extras ?? []
    return {
      kind: 'success',
      text: [
        `Sandbox mode: ${sandbox.scope.mode ?? 'unknown'} (deployment default: ${sandbox.defaultMode})`,
        `Workspace root: ${sandbox.scope.root ?? cwd}`,
        `Extra writable roots: ${extras.length === 0 ? 'none' : extras.join(', ')}`,
        'Directory grants belong to the host sandbox policy; this terminal only displays them.',
      ].join('\n'),
    }
  }

  /** `/dirs`: the session workspace and the sandbox's own roots, as a list. */
  const showDirs = (): CommandResult => {
    const sandbox = readSandbox()
    if (sandbox.kind === 'error') return { kind: 'error', text: sandbox.message }
    return {
      kind: 'success',
      text: directoryLines(cwd, sandbox.kind === 'mounted' ? sandbox.scope : undefined).join('\n'),
    }
  }

  /** `/jobs`: this session's background jobs, as the registry projects them. */
  const showJobs = (): CommandResult => {
    const jobs = ctx.jobs.list(agent.session.id)
    const rows = jobs.length === 0
      ? [{ text: 'No background jobs in this session.', tone: 'dim' as const, selectable: false }]
      : jobRows(jobs, clockLabel)
    openRowsPanel(piPanelDeps, `⬢ ${panelName('jobs')} · ${String(jobs.length)}`, rows, { anchor: 'center', width: '76%', minWidth: 48, maxHeight: '90%', margin: 1 })
    return { kind: 'success' }
  }

  /** `/trace`: the tail of this session's event log in a scrollable panel. */
  const showTrace = (): CommandResult => {
    const rows = traceRows(traceEntries(agent.session.snapshotEvents()))
    openRowsPanel(
      piPanelDeps,
      `⬢ Session trace · ${rows.length} events`,
      rows.length === 0 ? [{ text: 'No events in this session yet.', tone: 'dim', selectable: false }] : rows,
      { anchor: 'center', width: '86%', minWidth: 48, maxHeight: '90%', margin: 1 },
    )
    return { kind: 'success' }
  }

  const runView = (rawInput: string): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    const usage = 'Usage: /view [all|<turn>]'
    if (argument === '' || argument === 'all') {
      resetTurnView()
      appendNotice(messages().notices.viewingLive)
      return { kind: 'success' }
    }
    const turn = Number(argument)
    if (!Number.isSafeInteger(turn) || turn < 1) {
      scrollTranscriptTo('bottom')
      return { kind: 'error', text: usage }
    }
    if (!viewTurn(turn)) {
      scrollTranscriptTo('bottom')
      return { kind: 'error', text: `No turn ${String(turn)} in this session. ${usage}` }
    }
    return { kind: 'success' }
  }

  const openThemePicker = (): void => {
    const zh = currentLocale() === 'zh'
    const descriptions: Record<PaletteFlavor, string> = zh
      ? {
        violet: 'dsh-pi 紫罗兰主色与状态配色',
        ansi: '跟随终端原生 16 色主题',
        nord: 'Nord 极地冷色调配色',
        solarized: 'Solarized 经典低对比配色',
        gruvbox: 'Gruvbox 复古暖色调配色',
      }
      : {
        violet: 'dsh-pi violet accent/status hues',
        ansi: "the terminal's 16 colors",
        nord: 'Nord frost/aurora hues',
        solarized: 'Solarized accent set',
        gruvbox: 'Gruvbox warm hues',
      }
    const options: { id: PaletteFlavor; label: string; description: string }[] = PALETTE_FLAVORS.map(id => ({
      id,
      label: id,
      description: descriptions[id],
    }))
    const nameWidth = Math.max(...options.map(option => visibleWidth(option.label)))
    const rows: PanelRow[] = options.map(option => {
      const pad = ' '.repeat(Math.max(0, nameWidth - visibleWidth(option.label)) + 2)
      return {
        text: `${currentFlavor === option.id ? '●' : '○'} ${option.label}${pad}${option.description}`,
        ...currentFlavor === option.id ? { tone: 'accent' as const } : {},
      }
    })
    if (!resolved.theme.color) {
      rows.push(
        { text: '' },
        {
          text: zh
            ? '当前配置已关闭颜色输出，切换主题不会产生视觉变化'
            : 'color is off in this profile; switching has no visible effect',
          tone: 'dim',
        },
      )
    }
    openRowsPanel(
      piPanelDeps,
      `⬢ ${panelName('theme')} · ${currentFlavor}`,
      rows,
      { anchor: 'center', width: '60%', minWidth: 44, maxHeight: '40%', margin: 1 },
      {
        actionLabel: 'apply',
        initialIndex: Math.max(0, options.findIndex(option => option.id === currentFlavor)),
        activate: (controller) => {
          const option = options[controller.index]
          controller.close()
          if (option === undefined) {
            appendNotice(messages().notices.themeInvisible)
            return
          }
          applyThemeFlavor(option.id)
          appendNotice(messages().notices.themeSession(option.id))
        },
      },
    )
  }

  const runTheme = (rawInput: string): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument === '') {
      openThemePicker()
      return { kind: 'success' }
    }
    const flavor = normalizePaletteFlavor(argument)
    if (flavor === undefined) {
      const suggestions = closestMatches(argument, [...PALETTE_FLAVORS])
      const hint = suggestions.length === 0 ? '' : ` Did you mean "${suggestions[0]!}"?`
      return { kind: 'error', text: `Unknown theme "${rawInput.trim()}".${hint} Usage: /theme [${PALETTE_FLAVORS.join('|')}]` }
    }
    applyThemeFlavor(flavor)
    appendNotice([
      messages().notices.themeSession(flavor),
      ...(resolved.theme.color ? [] : [messages().notices.themeInvisible]),
    ].join(' '))
    return { kind: 'success' }
  }

  const showStatus = async (signal: AbortSignal, mode: 'panel' | 'print'): Promise<void> => {
    const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent, signal))
    /* v8 ignore next -- disposal during the awaited assembly is covered by command-owner teardown tests. */
    if (disposed) return
    /* v8 ignore next -- SystemPrompt always emits at least its required base section. */
    const systemPrompt = displayText(renderPrompt(assembly)) || '(empty)'
    const registeredTools = assembly.tools.map(tool => displayText(tool.name)).join(', ') || '(none)'
    const events = agent.session.snapshotEvents()
    const latestActivity = events.at(-1)?.time ?? agent.session.header.createdAt
    const usedContext = Math.max(0, Math.round(ctx.tokenMeter.measure(agent.session).totalTokens))
    let context = `${formatDiagnosticNumber(usedContext)} used · capacity unknown`
    const contextWindow = modelController.contextWindow()
    if (contextWindow !== undefined) {
      const contextPercent = Math.round(usedContext / contextWindow * 100)
      context = `${String(contextPercent)}% used (${formatDiagnosticNumber(usedContext)} / ${formatDiagnosticNumber(contextWindow)})`
    }
    const rate = cacheHitRate(tokens)
    const turns = events.filter(event => event.type === 'turn/start').length
    const steps = events.filter(event => event.type === 'step/start').length
    const toolCalls = events.filter(event => event.type === 'tool/call').length
    const zh = currentLocale() === 'zh'
    const t = (en: string, cn: string) => zh ? cn : en
    const selection = currentSelection()
    const model = selection === undefined ? t('unset', '未设置') : displayText(targetLabel(selection))
    const effort = selection === undefined
      ? t('unset', '未设置')
      : selection.reasoningEffort === undefined
        ? t('default', '默认')
        : displayText(selection.reasoningEffort)
    const contextText = contextWindow === undefined
      ? context
      : zh
        ? `已用 ${String(Math.round(usedContext / contextWindow * 100))}%（${formatDiagnosticNumber(usedContext)} / ${formatDiagnosticNumber(contextWindow)}）`
        : context
    const fields: StatusField[] = [
      { label: t('Session', '会话'), value: displayText(agent.session.id) },
      { label: t('Title', '标题'), value: displayText(sessionTitle ?? t('untitled', '未命名')) },
      { label: t('Directory', '工作区'), value: displayText(cwd) },
      {
        label: t('Model', '模型'),
        value: zh
          ? `${model}（推理档位 ${effort}；推理阶段提示${showReasoning ? '显示' : '隐藏'}）`
          : `${model} (effort ${effort}; reasoning phase indicator ${showReasoning ? 'shown' : 'hidden'})`,
      },
      {
        label: t('Mode', '模式'),
        value: planActive
          ? t('plan (exit_plan_mode presents the plan for approval)', '规划模式（exit_plan_mode 提交审批）')
          : t('execute', '执行模式'),
      },
      {
        label: t('Agent', '代理'),
        value: zh
          ? `${agent.status === 'running' ? '运行中' : '空闲'} · ${String(events.length)} 事件 · ${String(turns)} 轮次 · ${String(steps)} 步骤 · ${String(toolCalls)} 次工具调用`
          : [
            agent.status,
            formatDiagnosticCount(events.length, 'event'),
            formatDiagnosticCount(turns, 'turn'),
            formatDiagnosticCount(steps, 'step'),
            formatDiagnosticCount(toolCalls, 'tool call'),
          ].join(' · '),
      },
      {
        label: t('Tokens', '用量'),
        value: zh
          ? `输入 ${formatDiagnosticNumber(tokens.input)} + 输出 ${formatDiagnosticNumber(tokens.output)}`
          : `${formatDiagnosticNumber(tokens.input)} input + ${formatDiagnosticNumber(tokens.output)} output`,
      },
      {
        label: t('KV cache', 'KV 缓存'),
        value: rate === undefined
          ? zh
            ? `暂无（读取 ${formatDiagnosticNumber(tokens.cacheRead)} + 写入 ${formatDiagnosticNumber(tokens.cacheWrite)}）`
            : `n/a (${formatDiagnosticNumber(tokens.cacheRead)} read + ${formatDiagnosticNumber(tokens.cacheWrite)} write)`
          : zh
            ? `命中率 ${String(rate)}%（读取 ${formatDiagnosticNumber(tokens.cacheRead)} + 写入 ${formatDiagnosticNumber(tokens.cacheWrite)}）`
            : `${String(rate)}% hit (${formatDiagnosticNumber(tokens.cacheRead)} read + ${formatDiagnosticNumber(tokens.cacheWrite)} write)`,
      },
      { label: t('Context', '上下文'), value: contextText },
      { label: t('Created', '创建于'), value: formatDiagnosticTime(agent.session.header.createdAt) },
      { label: t('Active', '最近活跃'), value: formatDiagnosticTime(latestActivity) },
    ]
    const { statusPanelRows } = await statusRowsModule()
    const rows = statusPanelRows(fields, systemPrompt, registeredTools)
    if (mode === 'print') {
      chat.addChild(new Spacer(1))
      chat.addChild(new Text(palette.bold(palette.accent('Session status')), 0, 0))
      chat.addChild(new Text(rows.map(row => row.text).join('\n'), 0, 0))
      requestRender()
      return
    }
    openRowsPanel(piPanelDeps, `⬢ ${panelName('sessionStatus')}`, rows, {
      anchor: 'center', width: '88%', minWidth: 56, maxHeight: '92%', margin: 1,
    })
  }

  // Skill listing is async while `createTuiChat` is synchronous, so the TUI
  // retains the last complete invocation-neutral catalog for synchronous
  // editor completion, filters it for user invocation, and refreshes it after
  // registry invalidation.
  let skillCommands: SlashCommand[] = []
  let skillCommandScan = 0
  const commandStatus = (): Record<string, string> => {
    const t = messages().composer.status
    const route = currentSelection()
    const state: Record<string, string> = {
      ...automation.status(),
      pause: pause.paused ? messages().controls.pauseBadge : 'off',
      queue: t.queue(queuedUserMessages(agent.inbox).length),
      jobs: t.jobs(ctx.jobs.list(agent.session.id).filter(job => job.status === 'running').length),
      tools: t.tools(ctx.tools.getAll(agent).length),
      todo: t.todo(menuTodos.filter(item => item.status === 'completed').length, menuTodos.length),
    }
    if (contextPercent !== undefined) state.context = state.compact = t.context(contextPercent)
    if (route) state.model = state.switch = displayInlineText(targetLabel(route))
    if (reloadInFlight) state['reload-plugins'] = t.reloadBusy
    else if (retryTurn !== undefined && agent.status === 'idle' && !compacting) state.retry = t.retry(retryTurn)
    return state
  }
  const refreshCommandAutocomplete = (): void => {
    const listed = ctx.commands.list(agent)
    const helpCommands = [
      ...listed
        .filter(command => !isAliasCommand(command.name, ownedCommands))
        .map(command => ({
          name: command.name,
          description: command.description,
          ...(command.input === undefined ? {} : { hint: command.input.hint }),
        })),
      ...skillHelpRows(),
    ]
    const base = new CombinedAutocompleteProvider(
      [
        // Skills carry their scope hint from `skillCommands`; `helpCommands`
        // also feeds `/help <name>` completion, so drop its copies here.
        ...helpCommands.filter(command => !command.name.startsWith('skill:')).map((command) => {
          const completion = toSlashCompletion(command)
          if (command.name === 'dsh') {
            // The advertised hint stays short; completion uses the full nested
            // grammar so `/dsh memory ` and `/dsh rule ` reach their own arguments.
            return {
              ...completion,
              getArgumentCompletions: (argumentPrefix: string) => {
                const skillMatch = /^skills\s+(.*)$/u.exec(argumentPrefix)
                if (skillMatch !== null) {
                  const items = piSkillsArgumentCompletions(skillCommands, skillMatch[1] ?? '')
                  return items.length === 0 ? null : items
                }
                const items = argumentCompletions(PI_COMPLETION_HINT, argumentPrefix)
                return items.length === 0 ? null : items
              },
            }
          }
          if (command.name === 'dsh-agents') {
            return {
              ...completion,
              getArgumentCompletions: async (argumentPrefix: string) => {
                if (/^list\s+$/u.test(argumentPrefix)) {
                  return [{ value: 'list --live', label: '--live', description: 'only running subagents' }]
                }
                const match = /^(send|steer|show|info|interrupt)\s+(.*)$/u.exec(argumentPrefix)
                if (match !== null) {
                  try {
                    const rows = await ctx.subagents.listDescendants(agent.id)
                    const items = subagentTargetCompletions(rows, match[1]!, match[2] ?? '')
                    return items.length === 0 ? null : items
                  } catch {
                    return null
                  }
                }
                const items = argumentCompletions(command.hint, argumentPrefix)
                return items.length === 0 ? null : items
              },
            }
          }
          if (command.name === 'permission') {
            return {
              ...completion,
              getArgumentCompletions: (argumentPrefix: string) => {
                const service = permissionPresetsService()
                const current = currentPermissionPreset(service, agent.session)
                const items = permissionPresetCompletions(service, current, argumentPrefix)
                return items.length === 0 ? null : items
              },
            }
          }
          if (command.name === 'find' || command.name === 'search') {
            return {
              ...completion,
              getArgumentCompletions: (argumentPrefix: string) => {
                if (!/\s/u.test(argumentPrefix) && '--role'.startsWith(argumentPrefix)) {
                  return [{ value: '--role ', label: '--role', description: 'restrict to one speaker bucket' }]
                }
                const role = /^--role\s+(\S*)$/u.exec(argumentPrefix)
                if (role === null) return null
                const partial = (role[1] ?? '').toLowerCase()
                const descriptions: Record<string, string> = {
                  you: 'human prompts',
                  assistant: 'assistant replies',
                  tool: 'tool calls',
                  result: 'tool results',
                }
                const items = FIND_ROLES
                  .filter(candidate => candidate.startsWith(partial))
                  .map(candidate => ({
                    value: `--role ${candidate} `,
                    label: candidate,
                    description: descriptions[candidate],
                  }))
                return items.length === 0 ? null : items
              },
            }
          }
          if (command.name === 'preview') {
            return {
              ...completion,
              getArgumentCompletions: (prefix: string) => {
                const items = pathArgumentCompletions(prefix, cwd)
                return items.length ? items : null
              },
            }
          }
          if (command.name === 'save') {
            return {
              ...completion,
              getArgumentCompletions: (argumentPrefix: string) => {
                let pathPrefix = argumentPrefix
                for (;;) {
                  const flag = /^(?:--turn\s+\d+|--view|--json-(?:doc|object)|--jsonl?|--force|-f)\s+/u.exec(pathPrefix)
                  if (flag === null) break
                  pathPrefix = pathPrefix.slice(flag[0].length)
                }
                const scope = argumentPrefix.slice(pathPrefix.length)
                const used = new Set(scope.split(/\s+/u).filter(Boolean))
                const flags = [
                  { flag: '--turn', value: '--turn ', description: 'restrict the export to one turn' },
                  { flag: '--view', value: '--view ', description: 'export the turn open in /view' },
                  { flag: '--json', value: '--json ', description: 'raw JSONL instead of Markdown' },
                  { flag: '--json-doc', value: '--json-doc ', description: 'one pretty-printed JSON document' },
                  { flag: '--code', value: '--code ', description: 'write the newest code block instead of the transcript' },
                  { flag: '--force', value: '--force ', description: 'overwrite without confirmation' },
                ]
                  .filter(entry => !used.has(entry.flag))
                  .filter(entry => entry.flag.startsWith(pathPrefix))
                  .map(entry => ({ value: `${scope}${entry.value}`, label: entry.flag, description: entry.description }))
                if (pathPrefix.startsWith('-')) return flags.length === 0 ? null : flags
                const items = pathArgumentCompletions(pathPrefix, workspaceDataDir(cwd))
                const combined = [...flags, ...items.map(item => ({ ...item, value: `${scope}${item.value}` }))]
                return combined.length === 0 ? null : combined
              },
            }
          }
          if (command.name === 'model' || command.name === 'switch') {
            // The catalog is async; the editor awaits this provider per keystroke.
            return {
              ...completion,
              getArgumentCompletions: async (argumentPrefix: string) => {
                const items = await modelController.argumentCompletions(argumentPrefix)
                return items.length === 0 ? null : items
              },
            }
          }
          if (command.name === 'skills') {
            return {
              ...completion,
              getArgumentCompletions: (argumentPrefix: string) => {
                const items = skillArgumentCompletions(skillCommands, argumentPrefix, '', SKILL_SUBCOMMANDS)
                return items.length === 0 ? null : items
              },
            }
          }
          // `/help ` completes command names, not the placeholder in its hint.
          if (command.name !== 'help') return completion
          return {
            ...completion,
            getArgumentCompletions: (argumentPrefix: string) => {
              const items = helpCommandCompletions(helpCommands, argumentPrefix, ownedCommands)
              return items.length === 0 ? null : items
            },
          }
        }),
        ...skillCommands,
      ],
      agent.session.header.cwd ?? process.cwd(),
    )
    const sessionReferences = ctx.get('sessionReferenceResolver')
    editor.setAutocompleteProvider(new ReferenceAutocompleteProvider(
      base,
      fileSearch,
      sessionReferences,
      agent,
      commandStatus,
    ))
  }
  const refreshVisibleSlashAutocomplete = (): void => {
    const cursor = editor.getCursor()
    const textBeforeCursor = editor.getLines().slice(cursor.line, cursor.line + 1).join('').slice(0, cursor.col)
    if (cursor.line === 0 && textBeforeCursor.startsWith('/') && !textBeforeCursor.includes(' ')) {
      // OMP retains the old menu when the provider changes. Close it first
      // so Tab requests the new list without accepting a stale suggestion.
      if (editor.isShowingAutocomplete()) editor.handleInput('\x1b')
      editor.handleInput('\t')
    }
  }
  const disposeCommandChanges = ctx.on('commands/change', () => {
    if (reloadInFlight !== 'plugins') refreshCommandAutocomplete()
  })
  refreshCommandAutocomplete()

  const refreshSkillCommands = async (service: SkillRegistry): Promise<boolean> => {
    const scan = ++skillCommandScan
    const snapshot = await service.snapshot({ cwd, signal: skillAbort.signal, scope: agent })
    if (disposed || scan !== skillCommandScan) return false
    skillCommands = snapshot.skills.filter(skill => skill.invocation.userInvocable).map(skill => ({
      name: `skill:${skill.name}`,
      description: skill.description,
      argumentHint: skill.source.startsWith('project-') ? '(project)' : '(user)',
    }))
    if (reloadInFlight !== 'plugins') {
      refreshCommandAutocomplete()
      refreshVisibleSlashAutocomplete()
      requestRender()
    }
    return snapshot.complete
  }
  const updateSkills = (): void => {
    if (!skills || reloadInFlight === 'plugins') return
    void refreshSkillCommands(skills).catch(error => {
      if (!disposed) ctx.logger.warn(`Skill discovery failed: ${errorChain(error)}`)
    })
  }
  const disposeSkillChanges = ctx.on('skills/change', updateSkills)
  updateSkills()

  const restartBusy = (): boolean => !!compacting || committing || !!reloadInFlight || commandControllers.size > 1
    || ctx.agents.list().some(item => item.status !== 'idle' || item.inbox.nextStep.length || item.inbox.nextTurn.length
      || ctx.jobs.list(item.session.id).some(job => job.status === 'running'))
    || !!background?.list().some(job => job.status === 'running')

  const handoffRestart = async (
    notice: string,
    handoff: string | undefined,
    action: {
      readonly unsupported: string
      readonly write: (file: string) => void
      readonly inProcess?: () => Promise<void>
    },
  ): Promise<CommandResult> => {
    const t = messages().controls
    if (!handoff && action.inProcess === undefined) return { kind: 'error', text: action.unsupported }
    if (restarting || restartBusy()) return { kind: 'error', text: t.restartBusy }
    if (pause.paused || automation.pending || interview.active) return { kind: 'error', text: t.restartPending }
    restarting = true
    editor.disableSubmit = true
    appendNotice(notice)
    // Paint the restart notice before stopping the UI for the handoff; a
    // throttled repaint could otherwise be dropped if the host switches fast.
    ui.requestRender(true)
    await new Promise<void>(resolve => { setImmediate(resolve) })
    try {
      if (!await ctx.sessions.flush(agent.session)) return { kind: 'error', text: t.restartVolatile }
      await checkpointSessionCache(ctx, agent.session, ctx.logger)
      await runtime.terminal.drainInput(100, 20)
      if (disposed || restartBusy()) return { kind: 'error', text: t.restartBusy }
      if (handoff) {
        action.write(handoff)
        await shutdown(false)
        runtime.exit(0)
      } else if (action.inProcess !== undefined) {
        ui.stop()
        screen.leave()
        try {
          await action.inProcess()
        } catch (error) {
          screen.enter()
          ui.start()
          ui.requestRender(true)
          ui.setFocus(editor)
          throw error
        }
      }
      return { kind: 'success' }
    } finally {
      restarting = false
      if (!disposed) editor.disableSubmit = false
    }
  }

  const restart = async (raw: string, backup?: string): Promise<CommandResult> => {
    if (raw.trim()) return { kind: 'error', text: 'Usage: /restart' }
    const t = messages().controls
    const handoff = handoffFileFromEnv()
    const unsupported = `${t.restartUnsupported} ${agent.session.id}`
    if (!handoff && (backup || !runtime.handoffResume)) return { kind: 'error', text: unsupported }
    const inProcess = runtime.handoffResume
    return handoffRestart(t.restartSave, handoff, {
      unsupported,
      write: file => {
        if (backup) writeRestoreHandoff(file, backup)
        else writeResumeHandoff(file, { id: agent.session.id, cwd })
      },
      ...(handoff === undefined && inProcess !== undefined ? { inProcess: () => inProcess(agent.session.id, cwd) } : {}),
    })
  }

  const restartForUpdate = async (target: string): Promise<CommandResult> => {
    const handoff = handoffFileFromEnv()
    const zh = currentLocale() === 'zh'
    const unsupported = zh
      ? '安装更新需要使用 dsh-pi 启动器交接；请在终端运行 dsh-pi update。'
      : 'Installing an update requires the dsh-pi launcher handoff; run dsh-pi update in a shell instead.'
    if (handoff === undefined) return { kind: 'error', text: unsupported }
    return handoffRestart(
      zh ? `正在更新 dsh-pi 到 ${target}，准备重启…` : `Updating dsh-pi to ${target} and restarting…`,
      handoff,
      {
        unsupported,
        write: file => writeUpdateHandoff(file, { id: agent.session.id, cwd, target }),
      },
    )
  }

  // The agent scope is minted by agent-loop and intentionally inherits only
  // that core plugin's dependencies. A child command producer declares its own
  // UI-service dependency while retaining the parent agent scope and lifetime.
  const commandFiber = agent.ctx.inject(['commands'], (commandCtx) => {
    const register = (definition: Parameters<typeof commandCtx.commands.register>[0]): void => {
      ownedCommands.add(definition.name)
      commandCtx.commands.register(definition)
    }
    const dataCenter = (input: string) => openDataCenter(piPanelDeps, {
      notice: appendNotice, confirm: openConfirm,
      resume: id => resume.resumeById(id), restore: id => restart('', id),
      addProvider: openProviderPicker, editProvider,
      model: route => modelController.queueModelCommand(route),
    }, input)
    register({
      name: 'data',
      description: currentLocale() === 'zh' ? '数据中心 · 历史对话、供应商、模型、密钥与备份' : 'Manage conversations, providers, models, keys and backups',
      input: { hint: '[sessions [query]|archived [query]|providers|models|keys|backups]' },
      handler: ({ rawInput }) => dataCenter(rawInput),
    })
    register({ name: 'restart', description: 'Restart the launcher and resume this session in its workspace',
      handler: ({ rawInput }) => restart(rawInput) })
    register({ name: 'pause', description: 'Pause or resume all agents at model and tool boundaries',
      input: { hint: '[on|off|resume|status]' }, handler: ({ rawInput }) => pause.command(rawInput) })
    for (const [name, description, hint] of [
      ['schedule', 'Schedule a prompt in this chat or manage pending prompts', '[in <duration>|at <time>|reset] <prompt>|list|cancel <id|all>'],
      ['loop', 'Continue successful turns until done, stopped or the round limit is reached', '[off|status|[count] [prompt]]'],
      ['autoresearch', 'Iterate on a measurable research goal and compare experiment results', '[off|clear|status|[count] <goal>]'],
    ] as const) register({ name, description, input: { hint }, handler: ({ rawInput }) => automation.command(name, rawInput) })
    register({
      name: 'record',
      description: 'Start, stop or query recording this screen to a cast file',
      input: { hint: '[start|stop|status]' },
      handler: ({ rawInput }) => runRecord(rawInput),
    })
    register({
      name: 'stats',
      description: 'Show whole-session counts, or serve a local stats dashboard',
      input: { hint: '[view|stop]' },
      handler: ({ rawInput }) => runStats(rawInput),
    })
    register({
      name: 'queue',
      description: 'Queue a follow-up message, or edit the pending message queue',
      input: { hint: '[message]' },
      handler: ({ rawInput }) => runQueue(rawInput),
    })
    register({
      name: 'hotkeys',
      description: 'Show all keyboard shortcuts',
      handler: () => showHotkeys(),
    })
    register({
      name: 'keys',
      description: 'Alias for /hotkeys',
      handler: () => showHotkeys(),
    })
    register({
      name: 'help',
      description: 'List commands and keyboard shortcuts; /help <command> shows one',
      input: { hint: '[command]' },
      handler: ({ rawInput }) => { showHelp(rawInput); return { kind: 'success' } },
    })
    for (const [name, description, hint] of [
      ['modelpreset', 'Save and load model, effort and sampling presets', '[list|save <name>|load <name>|delete <name>|<name>]'],
      ['sampling', 'Show or change sampling for this chat', '[temperature <0..2>|maxTokens <n>|stop <text>|clear [key]]'],
      ['prewalk', 'Hand the next turn to another model and restore the original route', '[[provider/]model|restart|cancel]'],
    ] as const) register({ name, description, input: { hint }, handler: ({ rawInput }) => modelController.runModelOption(name, rawInput) })
    register({
      name: 'model',
      description: 'Show or switch this session\'s model',
      input: { hint: '[[provider/]model]' },
      handler: ({ rawInput }) => {
        modelController.queueModelCommand(rawInput)
        return { kind: 'success' }
      },
    })
    register({
      name: 'skills',
      description: 'List or search skills; /skills <name> [instructions] loads one',
      input: { hint: '[search <query>|installed|<name> [instructions]]' },
      handler: ({ rawInput }) => {
        runSkills(rawInput)
        return { kind: 'success' }
      },
    })
    register({
      name: 'clear',
      description: 'Clear the transcript view (session history is unchanged)',
      handler: () => { clearTranscript(); return { kind: 'success' } },
    })
    register({
      name: 'cls',
      description: 'Alias for /clear',
      handler: () => { clearTranscript(); return { kind: 'success' } },
    })
    register({
      name: 'hist',
      description: 'Alias for /history',
      input: { hint: '[--clear|--delete <n>|<query>]' },
      handler: ({ rawInput }) => runHistory(rawInput),
    })
    register({
      name: 'history',
      description: 'Search and insert a previous prompt, or clear persisted history',
      input: { hint: '[--clear|--delete <n>|<query>]' },
      handler: ({ rawInput }) => runHistory(rawInput),
    })
    register({
      name: 'tools',
      description: 'Show, trust, revoke or reload .dsh-pi/tools/*.js custom tools',
      input: { hint: '[list|status|trust|untrust|reload]' },
      handler: ({ rawInput }) => runCustomTools(rawInput),
    })
    register({
      name: 'tool',
      description: 'Expand or collapse one tool card; filter by status and text',
      input: { hint: '[all|running|ok|failed|hidden] [query]' },
      handler: ({ rawInput }) => {
        const trimmed = rawInput.trim()
        const [head = '', ...rest] = trimmed.split(/\s+/u)
        const name = head.toLowerCase()
        let filter: ToolCardFilter = 'all'
        let query = trimmed
        if (name === '' || name === 'all') {
          query = rest.join(' ').trim()
        } else if (name === 'running' || name === 'ok' || name === 'failed' || name === 'hidden') {
          filter = name
          query = rest.join(' ').trim()
        }
        const invalid = validateToolCardQuery(query)
        if (invalid !== undefined) return { kind: 'error', text: invalid }
        openToolPanel(filter, query)
        return { kind: 'success' }
      },
    })
    register({
      name: 'copy',
      description: 'Copy a reply or code block, or test the terminal clipboard',
      input: { hint: '[<n>|code [<n|lang>]|test]' },
      handler: ({ rawInput }) => runCopy(rawInput),
    })
    register({
      name: 'local',
      description: 'Edit a workspace data file in $VISUAL/$EDITOR',
      input: { hint: '[name]' },
      handler: ({ rawInput }) => runLocal(rawInput),
    })
    register({
      name: 'open',
      description: 'Open the newest web link from this session in the browser',
      input: { hint: '[link|url]' },
      handler: ({ rawInput }) => runOpen(rawInput),
    })
    register({
      name: 'dump',
      description: 'Copy the whole transcript as Markdown via OSC 52',
      handler: () => runDump(),
    })
    register({
      name: 'save',
      description: 'Save this session, one turn, or the current view to workspace data as Markdown, JSONL or JSON',
      input: { hint: '[--turn <n> | --view] [--json | --json-doc] [--force] [path]' },
      handler: ({ rawInput }) => runSave(rawInput),
    })
    register({
      name: 'title',
      description: 'Show or rename this session',
      input: { hint: '[text]' },
      handler: ({ rawInput }) => runTitle(rawInput),
    })
    register({
      name: 'rename',
      description: 'Rename this session (alias of /title)',
      input: { hint: '<text>' },
      handler: ({ rawInput }) => runRename(rawInput),
    })
    register({
      name: 'export',
      description: 'Export a self-contained HTML transcript to workspace data without overwriting files',
      input: { hint: '[path]' },
      handler: async ({ rawInput }) => (await contextActions()).runExport(agent.session, rawInput, { cwd, title: sessionTitle ?? '', exportedAt: now() }),
    })
    register({
      name: 'compact',
      description: 'Compact older conversation history',
      handler: async ({ rawInput, signal, commandId }) => {
        const { runCompact } = await contextActions()
        if (disposed || agent.status !== 'idle' || compacting) return { kind: 'error', text: messages().retryTurn.busy }
        return runCompact(ctx, agent.session, rawInput, { agent, signal, commandId })
      },
    })
    register({
      name: 'shake',
      description: 'Trim old large tool results and pasted context without deleting history',
      handler: async ({ rawInput }) => {
        const { runShake } = await contextActions()
        if (disposed || agent.status !== 'idle' || compacting) return { kind: 'error', text: messages().retryTurn.busy }
        return runShake(ctx, agent.session, rawInput)
      },
    })
    register({
      name: 'guided-goal',
      description: 'Interview about scope and success criteria, then confirm a goal',
      input: { hint: '[objective|start|cancel|status]' },
      handler: ({ rawInput }) => {
        if (rawInput.trim() !== 'cancel') {
          if (agent.status !== 'idle' || compacting || pause.paused) return { kind: 'error', text: messages().retryTurn.busy }
          const goal = foldGoal(agent.session.snapshotEvents()).goal
          if (goal && goal.phase !== 'complete') return { kind: 'error', text: 'Use /goal clear or finish the current goal first.' }
        }
        const result = interview.run(rawInput)
        requestRender()
        return result
      },
    })
    register({
      name: 'view',
      description: 'Show one past turn; /view all restores the live transcript',
      input: { hint: '[all|<turn>]' },
      handler: ({ rawInput }) => runView(rawInput),
    })
    register({
      name: 'scroll',
      description: 'Scroll the transcript; /scroll bottom follows live output',
      input: { hint: '[top|bottom|up <n>|down <n>]' },
      handler: ({ rawInput }) => runScroll(rawInput),
    })
    register({
      name: 'details',
      description: 'Select tool-card visibility and reasoning display',
      input: { hint: '[collapsed|expanded|hidden|reasoning [on|off]]' },
      handler: ({ rawInput }) => runDetails(rawInput),
    })
    register({
      name: 'color',
      description: 'Set a session-only accent color (#rrggbb) or reset it',
      input: { hint: '[#rrggbb|reset]' },
      handler: ({ rawInput }) => runColor(rawInput),
    })
    register({
      name: 'palette',
      description: 'Show every color and attribute role this terminal renders',
      handler: () => { showPalette(); return { kind: 'success' } },
    })
    register({
      name: 'search',
      description: 'Alias for /find',
      input: { hint: '[--role <role>] <text>' },
      handler: ({ rawInput }) => runFind(rawInput),
    })
    register({
      name: 'find',
      description: 'Search this session transcript; --role restricts the speaker',
      input: { hint: '[--role <role>] <text>' },
      handler: ({ rawInput }) => runFind(rawInput),
    })
    register({
      name: 'theme',
      description: 'Show or switch this session\'s palette flavor',
      input: { hint: '[violet|ansi|nord|solarized|gruvbox]' },
      handler: ({ rawInput }) => runTheme(rawInput),
    })
    register({
      name: 'tokens',
      description: 'Show this session\'s token usage and context occupancy',
      handler: () => showTokens(),
    })
    register({
      name: 'context',
      description: 'Browse context usage and the messages that fill it',
      handler: () => showContext(),
    })
    register({
      name: 'wt',
      description: 'Create, list, switch or remove managed git worktrees',
      input: { hint: '[list|add [branch]|switch <target>|remove <target>]' },
      handler: ({ rawInput }) => runWorktree(rawInput),
    })
    register({
      name: 'worktree',
      description: 'Alias for /wt',
      input: { hint: '[list|add [branch]|switch <target>|remove <target>]' },
      handler: ({ rawInput }) => runWorktree(rawInput),
    })
    register({
      name: 'changes',
      description: currentLocale() === 'zh' ? '预览 Git 或会话中的文件改动' : 'Browse Git changes or completed edits in this chat',
      input: { hint: '[chat]' },
      handler: ({ rawInput }) => {
        const scope = rawInput.trim()
        if (scope && scope !== 'chat') return { kind: 'error', text: '/changes [chat]' }
        return openFilePreview(scope === 'chat' ? 'chat' : 'changes')
      },
    })
    register({
      name: 'preview',
      description: currentLocale() === 'zh' ? '按路径和行号预览工作区文件' : 'Preview a workspace file at an optional line number',
      input: { hint: '[path[:line]]' },
      handler: ({ rawInput }) => {
        if (!rawInput.trim()) return openFilePreview('changes')
        const target = parseFileLocation(rawInput)
        return target ? openFilePreview(target) : { kind: 'error', text: messages().filePreview.invalid }
      },
    })
    register({
      name: 'git',
      description: 'Inspect this repository: status, diff or log (read-only)',
      input: { hint: '[status|diff [--staged] <path>|log <n>]' },
      handler: ({ rawInput }) => runGitView(rawInput),
    })
    register({
      name: 'trace',
      description: 'Show the tail of this session\'s event trace in a panel',
      handler: () => showTrace(),
    })
    register({
      name: 'tips',
      description: 'Show keyboard and workflow tips',
      handler: () => ({ kind: 'success', text: [`${messages().tipsTitle}:`, ...tipLines(messages().tips)].join('\n') }),
    })
    register({
      name: 'retry',
      description: 'Retry the last failed or interrupted turn with its prompt and attachments',
      handler: ({ rawInput }) => runRetry(rawInput),
    })
    register({
      name: 'btw',
      description: 'Ask a side question or browse recent side answers for this chat',
      input: { hint: '[question]' },
      handler: ({ rawInput }) => runBtw(rawInput),
    })
    register({
      name: 'recap',
      description: 'Queue a recap turn over this session so far',
      handler: () => {
        deliver(loadPrompt('session-recap'))
        return { kind: 'success', text: 'Queued a recap of this session.' }
      },
    })
    register({
      name: 'init',
      description: 'Initialize this workspace with BTAE: AGENTS.md, SPEC.md and task/ADR templates',
      input: { hint: '[focus]' },
      handler: async ({ rawInput }) => {
        const prompt = loadPrompt('session-init')
        const focus = rawInput.trim()
        const instructions = focus === '' ? prompt : `${prompt}\n\nAdditional focus for this initialization: ${focus}`
        const skill = (config.initSkill ?? DEFAULT_INIT_SKILL).trim()
        if (skill !== '') {
          const prepared = await loadSkillInvocation(skill, focus === '' ? '/init' : `/init ${focus}`, {
            quietMissing: true,
            contextSuffix: instructions,
          }).catch(() => undefined)
          if (prepared !== undefined && !disposed) {
            dispatchMessage([{ type: 'text', text: prepared.prompt }], prepared.context)
            return { kind: 'success', text: `Queued BTAE initialization via skill ${skill}.` }
          }
        }
        deliver(instructions)
        return { kind: 'success', text: 'Queued BTAE project initialization.' }
      },
    })
    register({
      name: 'effort',
      description: 'Show or set this model\'s reasoning effort',
      input: { hint: '[id]' },
      handler: ({ rawInput }) => {
        modelController.setEffort(rawInput)
        return { kind: 'success' }
      },
    })
    register({
      name: 'activity',
      description: 'Switch the working-indicator glyph preset',
      input: { hint: `[${ACTIVITY_FLAVORS.join('|')}]` },
      handler: ({ rawInput }) => runActivity(rawInput),
    })
    register({
      name: 'panel',
      description: 'Toggle the right-hand session panel (Ctrl+B)',
      input: { hint: '[on|off]' },
      handler: ({ rawInput }) => runPanel(rawInput),
    })
    register({
      name: 'vim',
      description: 'Toggle Vim keybindings in the prompt editor',
      input: { hint: '[on|off]' },
      handler: ({ rawInput }) => runVim(rawInput),
    })
    register({
      name: 'lang',
      description: 'Show or switch the terminal interface language (en/zh)',
      input: { hint: '[en|zh]' },
      handler: ({ rawInput }) => runLang(rawInput),
    })
    register({
      name: 'settings',
      description: 'Configure the terminal, TypeSafe judge, OCR, and Web Search',
      input: { hint: '[typesafe|ocr|search]' },
      handler: ({ rawInput }) => runSettings(rawInput),
    })
    register({
      name: 'timeline',
      description: 'Jump to a turn; bare opens the turn timeline',
      input: { hint: '[turn]' },
      handler: ({ rawInput }) => runTimeline(rawInput),
    })
    register({
      name: 'provider',
      description: 'Manage model, OCR, and Web Search providers',
      input: { hint: '[add|remove|ocr|search]' },
      handler: ({ rawInput }) => runProvider(rawInput),
    })
    register({
      name: 'mcp',
      description: 'Show managed MCP servers and their state',
      handler: () => showMcp(),
    })
    register({
      name: 'team',
      description: "Show the root session's team mode and task board, or set it on/off",
      input: { hint: '[on|off]' },
      handler: ({ rawInput }) => showTeam(rawInput),
    })
    register({
      name: 'balance',
      description: 'Show account state and wallet balances when signed in',
      handler: () => { void showBalance(); return { kind: 'success' } },
    })
    register({
      name: 'cost',
      description: "Estimate this session's spend from ~/.dsh-pi/pricing.json",
      handler: () => runCost(),
    })
    register({
      name: 'bg',
      description: 'Run a shell command in the background, or list/stop tracked commands',
      input: { hint: '[list|tail <id>|restart <id>|stop <id>|<command>]' },
      handler: ({ rawInput }) => runBg(rawInput),
    })
    register({
      name: 'changelog',
      description: "Show this package's changelog entries",
      input: { hint: '[full|last [N]]' },
      handler: ({ rawInput }) => runChangelog(rawInput),
    })
    register({
      name: 'todo',
      description: "Show the agent's current todo list",
      handler: () => showTodo(),
    })
    register({
      name: 'commit',
      description: 'Confirm a commit of only verified edits by this chat and its subagents',
      input: { hint: '[message]' },
      handler: ({ rawInput }) => runCommit(rawInput),
    })
    register({
      name: 'join',
      description: 'Open a shared collaboration viewer link after checking it',
      input: { hint: '[<url>]' },
      handler: ({ rawInput }) => runJoin(rawInput),
    })
    register({
      name: 'collab',
      description: 'Share a read-only viewer link for this session',
      input: { hint: '[view|status|stop]' },
      handler: ({ rawInput }) => runCollab(rawInput),
    })
    register({
      name: 'security',
      description: 'Plan, run, list or show local scanner runs (semgrep/trivy)',
      input: { hint: '[plan|scan [scanner]|list|show [id]]' },
      handler: ({ rawInput }) => runSecurity(rawInput),
    })
    register({
      name: 'marketplace',
      description: 'List, install or remove profile packages through the host CLI',
      input: { hint: '[list|install <package>|remove <package>]' },
      handler: ({ rawInput }) => runMarketplace(rawInput),
    })
    register({
      name: 'plugin',
      description: 'Show this profile\'s Loader entries and their state',
      handler: () => showPlugins(),
    })
    register({
      name: 'preset',
      description: 'Show agent presets declared by this profile',
      handler: () => showPresets(),
    })
    register({
      name: 'agentview',
      description: 'Browse sessions across all workspaces',
      handler: () => {
        resume.showResume({ scope: 'all' })
        return { kind: 'success' }
      },
    })
    register({
      name: 'home',
      description: 'List workspaces and their session counts',
      handler: () => showWorkspaces(),
    })
    register({
      name: 'workspace',
      description: 'List workspaces; resuming a session switches workspace',
      handler: () => showWorkspaces(),
    })
    register({
      name: 'dirs',
      description: 'List this session\'s workspace and sandbox directories',
      handler: () => showDirs(),
    })
    register({
      name: 'add-dir',
      description: 'Show the sandbox policy scope for this session',
      handler: () => showSandbox(),
    })
    register({
      name: 'secrets',
      description: currentLocale() === 'zh' ? '管理当前会话的临时密钥或密码' : 'Manage temporary secrets for the current session',
      input: { hint: '[list|add [name]|rm <ref|name>]' },
      handler: ({ rawInput }) => runSessionSecretsCommand(
        piPanelDeps,
        { notice: appendNotice, confirm: openConfirm },
        rawInput,
      ),
    })
    register({
      name: 'login',
      description: 'Manage stored credentials in the data center',
      handler: () => dataCenter('keys'),
    })
    register({
      name: 'events',
      description: currentLocale() === 'zh'
        ? '查看事件源、触发器路由与任务队列，或配置事件与 Hooks'
        : 'Show event sources, trigger routing and task queue; configure events & hooks',
      input: { hint: '[settings]' },
      handler: ({ rawInput }) => runEvents(rawInput),
    })
    register({
      name: 'hooks',
      description: 'Show, trust or revoke .dsh-pi/hooks.json shell hooks',
      input: { hint: '[status|trust|untrust]' },
      handler: ({ rawInput }) => runHooks(rawInput),
    })
    register({
      name: 'update',
      description: 'Check for or install a newer dsh-pi release',
      input: { hint: '[--check]' },
      handler: ({ rawInput }) => executeUpdateCommand(rawInput, {
        currentVersion: pluginVersion(),
        root: pluginRoot(),
        handoff: handoffFileFromEnv() !== undefined,
        restartForUpdate,
      }),
    })
    register({
      name: 'migrate',
      description: 'Explain conversation import status',
      handler: () => ({
        kind: 'success',
        text: 'Importing conversations from other agents is not bundled: dsh-pi reads DSH sessions only. Use the host migration tooling (dsh migrate) when the deployment provides it.',
      }),
    })
    register({
      name: 'terminal-setup',
      description: 'Show the terminal capabilities this front door expects',
      handler: () => ({ kind: 'success', text: ['Terminal setup:', ...terminalSetupLines()].join('\n') }),
    })
    register({
      name: 'jobs',
      description: 'Show this session\'s background jobs',
      handler: () => showJobs(),
    })
    register({
      name: 'agents',
      description: 'Open the agent hub: live roster, background jobs, goal and plan',
      handler: () => {
        void openPiHub(piPanelDeps).catch((error: unknown) => {
          ctx.logger.warn(`ui-tui: DSH Hub failed: ${errorChain(error)}`)
        })
        return { kind: 'success' }
      },
    })
    register({
      name: 'reload-plugins',
      description: 'Reload skills, commands, agent presets and MCP. Restart for extension hooks and tools.',
      handler: ({ rawInput, signal }) => runPluginReload(rawInput, signal),
    })
    register({
      name: 'reload',
      description: 'EXPERIMENTAL (dev): re-read loader config files and apply the diff (idle only)',
      handler: () => { runReload(); return { kind: 'success' } },
    })
    register({
      name: 'move',
      description: 'Reopen this conversation in another directory',
      input: { hint: '<directory>' },
      handler: ({ rawInput }) => runMove(rawInput),
    })
    register({
      name: 'new',
      description: 'Start a new conversation in this workspace; this session stays resumable',
      handler: () => {
        void startNewSession({
          ctx,
          agent,
          runtime,
          resolved,
          palette,
          overlayManager,
          requestRender,
          isDisposed,
          appendNotice,
          ui,
          editor,
          screen,
        })
        return { kind: 'success' }
      },
    })
    register({
      name: 'fork',
      description: 'Fork this conversation into a new session and switch to it',
      input: { hint: '[title]' },
      handler: ({ rawInput }) => runFork(rawInput),
    })
    register({
      name: 'rewind',
      description: 'Fork the log up to just before one turn; /rewind lists turns',
      input: { hint: '[turn]' },
      handler: ({ rawInput }) => runRewind(rawInput),
    })
    register({
      name: 'tree',
      description: 'Show this session\'s lineage: ancestors and forks',
      handler: () => showTree(),
    })
    register({
      name: 'resume',
      description: 'List resumable sessions; Ctrl+P previews the highlighted one',
      handler: () => { resume.showResume(); return { kind: 'success' } },
    })
    register({
      name: 'pin',
      description: 'Pin a session to the top of /resume (current session by default)',
      input: { hint: '[session id]' },
      handler: ({ rawInput }) => runPin(rawInput, 'pin'),
    })
    register({
      name: 'unpin',
      description: 'Unpin a session from the top of /resume',
      input: { hint: '[session id]' },
      handler: ({ rawInput }) => runPin(rawInput, 'unpin'),
    })
    register({
      name: 'setup',
      description: 'Check this session\'s readiness: route, workspace, editor, terminal and host surfaces',
      handler: () => runSetup(),
    })
    register({
      name: 'status',
      description: 'Show session diagnostics, system prompt and tools in a scrollable panel',
      input: { hint: '[panel|print]' },
      handler: async ({ rawInput, signal }) => {
        const argument = rawInput.trim().toLowerCase()
        if (argument !== '' && argument !== 'panel' && argument !== 'print') {
          const suggestion = closestMatches(argument, ['panel', 'print'])[0]
          const hint = suggestion === undefined ? '' : ` Did you mean "${suggestion}"?`
          return { kind: 'error', text: `Unknown /status argument "${argument}".${hint} Usage: /status [panel|print]` }
        }
        await showStatus(signal, argument === 'print' ? 'print' : 'panel')
        return { kind: 'success' }
      },
    })
    // Reuse the same handlers and argument contracts, respecting host-owned names.
    for (const [name, target] of Object.entries({
      switch: 'model', fresh: 'new', branch: 'rewind', hub: 'agents', plugins: 'plugin', extensions: 'plugin',
    })) {
      if (ctx.commands.find(agent, name)) continue
      const command = ctx.commands.find(agent, target)
      if (command) register({ ...command, name })
    }
    if (!ctx.commands.find(agent, 'leave')) register({
      name: 'leave', description: 'Stop sharing the local collaboration viewer', handler: () => runCollab('stop'),
    })
    for (const [name, description, hint] of [
      ['advisor', 'Show or toggle second-model review', '[on|off|status]'],
      ['memory', 'Inspect and manage curated memory', '[status|list|search|add|edit|remove|clear|export|import]'],
      ['review', 'Queue a review of the current changes', '[instructions]'],
      ['handoff', 'Queue a continuation brief for this conversation', '[instructions]'],
    ] as const) {
      if (ctx.commands.find(agent, name)) continue
      register({ name, description, input: { hint }, handler: invocation => {
        const pi = ctx.commands.find(agent, 'dsh')
        if (!pi) return { kind: 'error', text: messages().plugins.noHost }
        return pi.handler({ ...invocation, rawInput: ` ${name}${invocation.rawInput}` })
      } })
    }
    const exitHandler = (): CommandResult => {
      requestExit()
      return { kind: 'success' }
    }
    register({
      name: 'exit',
      description: 'Exit after the active turn reaches idle',
      handler: exitHandler,
    })
    register({
      name: 'quit',
      description: 'Exit after the active turn reaches idle',
      handler: exitHandler,
    })
    register({
      name: 'q',
      description: 'Exit after the active turn reaches idle (alias of /exit)',
      handler: exitHandler,
    })
  })
  const fileReferencePromptFiber = agent.ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.systemPrompt.section({
      name: 'ui:tui-file-reference',
      order: 99,
      // Tool visibility can change dynamically or by agent scope. Empty
      // sections are omitted by renderPrompt, so guidance never names a tool
      // that this agent cannot call.
      text: () => agent.ctx.tools.get('read', agent) === undefined ? '' : loadPrompt('file-reference'),
    })
  })

  const runCommand = (text: string): void => {
    const controller = new AbortController()
    commandControllers.add(controller)
    void ctx.commands.execute(agent, text, [], controller.signal).then(
      (execution) => {
        if (disposed) return
        if (execution === undefined) {
          appendNotice(unknownCommandNotice(text, helpCommands()), 'warning')
        } else if (execution.result.text !== undefined && execution.result.text !== '') {
          const message = execution.result.text
          if (execution.result.kind === 'success' && /^\/(?:permission|lang|color|queue)\s+\S/u.test(text)) {
            appendNotice(message)
          } else {
            appendTranscript(message, execution.result.kind === 'error' ? 'error' : 'info')
          }
        }
      },
      (error: unknown) => {
        if (!disposed) {
          appendNotice(`Command failed: ${errorChain(error)}`, 'error')
        }
      },
    ).finally(() => {
      commandControllers.delete(controller)
      automation.wake()
      requestRender()
    })
  }

  /** Emit the configured completion notification without drawing anything. */
  const notifyTurnComplete = (answer = ''): void => {
    if (notificationMode === 'off') return
    if (notificationMode === 'webhook') {
      const bridge = ctx.bail('dsh-pi/notify-webhook-settings')
      if (!bridge) {
        ctx.logger.warn('ui-tui: webhook notifications are unavailable; settings bridge is not mounted')
        return
      }
      const values = bridge.values
      if (!isValidNotifyWebhookUrl(values.url)) {
        ctx.logger.warn('ui-tui: webhook notification skipped; configure the URL in /settings webhook')
        return
      }
      const ref = values.tokenEnv.trim() || DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV
      void (async () => {
        const token = (await resolveRouteKey(ctx, ref))?.trim() ?? ''
        if (token === '') {
          ctx.logger.warn('ui-tui: webhook notification skipped; the token is not configured')
          return
        }
        const delivery = await sendNotifyWebhook({
          url: values.url,
          token,
          timeoutMs: values.timeoutMs,
          message: buildTurnCompleteNotification({
            ...sessionTitle === undefined ? {} : { sessionTitle },
            cwd,
            ...answer.trim() === '' ? {} : { answer },
          }),
        })
        ctx.logger.info?.(`ui-tui: webhook notification delivered (HTTP ${String(delivery.status)})`)
      })().catch((error: unknown) => {
        ctx.logger.warn(`ui-tui: webhook notification failed: ${errorChain(error)}`)
      })
      return
    }
    // OSC 9 is line-bounded: strip controls and newlines, like every other
    // terminal-bound string, or a crafted title can escape the sequence.
    const text = displayText(`${sessionTitle ?? 'DeepSeek Harness'} · turn complete`).replace(/[\r\n]+/gu, ' ')
    try {
      runtime.terminal.write(notificationMode === 'bell' ? '\x07' : `\x1b]9;${text}\x07`)
    } catch (error: unknown) {
      ctx.logger.warn(`ui-tui: completion notification failed: ${errorChain(error)}`)
    }
  }

  const dispatchMessage = (
    content: ContentBlock[],
    attachedContext?: UserMessage,
    source: MessageSource = { kind: 'user' },
    preferredTarget?: InboxTarget,
  ): void => {
    if (disposed) {
      appendNotice(`Agent "${agent.id}" is disposed.`, 'error')
      return
    }
    if (agent.status === 'running') {
      // A recalled follow-up returns to the follow-up FIFO instead of being
      // promoted into steering just because the turn is still running.
      if (preferredTarget === 'next-turn') {
        if (attachedContext !== undefined) agent.inject(attachedContext)
        agent.followup(createUserMessage({ content, source }))
        return
      }
      // Steering is never subject to prompt admission; an attached snapshot
      // drains beside it at the same step boundary through the outbox.
      if (attachedContext !== undefined) {
        agent.inject(attachedContext)
      }
      // Pending steering renders once in the queue band above the composer;
      // the transcript adds it as a durable user message at the step boundary.
      agent.steer(createUserMessage({ content, source }))
      refreshStatus()
      return
    }
    if (attachedContext === undefined) {
      agent.followup(createUserMessage({ content, source }))
      return
    }
    // Idle: the snapshot rides the prompt's admission transaction so a
    // blocking hook discards both together.
    let cleanedUp = false
    let discarded = false
    const message: UserMessage = createUserMessage({ content, source })
    const cleanup = (): void => {
      // Every completion path detaches both listeners. Keep this
      // idempotent so later cleanup paths cannot double-release them.
      /* v8 ignore next -- unreachable idempotence guard, see above */
      if (cleanedUp) return
      cleanedUp = true
      pendingAttachmentCleanups.delete(cleanup)
      detachPreStep()
      detachDiscard()
    }
    pendingAttachmentCleanups.add(cleanup)
    // Prepended so this wrapper is outermost: it observes the exact admitted
    // message identity whether a downstream hook enters or rejects the step,
    // then detaches. An entered step carries the snapshot beside the prompt.
    const detachPreStep = ctx.on('agent/pre-step', async ({ agent: subject, messages }, next) => {
      if (subject !== agent || !messages.some(item => item.id === message.id)) return next()
      cleanup()
      const decision = await next()
      if (decision.kind !== 'enter') return decision
      return { ...decision, messages: [...decision.messages, attachedContext] }
    }, { prepend: true })
    // Installed before followup(): an enqueue listener can synchronously
    // cancel and discard before followup() returns its id.
    const detachDiscard = ctx.on('agent/inbox/discarded', ({ agent: subject, message: discardedMessage }) => {
      if (subject !== agent || discardedMessage.id !== message.id) return
      discarded = true
      cleanup()
    })
    // followup() accepts any typed input and contains listener failures;
    // this guards a future synchronous throw so the wrapper cannot leak.
    /* v8 ignore start -- future-proofing guard, see above */
    try {
      agent.followup(message)
      if (discarded) cleanup()
    } catch (error: unknown) {
      cleanup()
      throw error
    }
    /* v8 ignore stop */
  }

  /** Active pre-step attachment listeners waiting for queued followups; released on dispose. */
  const pendingAttachmentCleanups = new Set<() => void>()
  const clearPendingAttachments = (): void => {
    for (const cleanup of [...pendingAttachmentCleanups]) cleanup()
    pendingAttachmentCleanups.clear()
  }

  /** Deliver a user turn to the agent: steer while running, send while idle, or report a disposed agent. */
  const deliver = (payload: string, source?: MessageSource): void => {
    dispatchMessage([{ type: 'text', text: payload }], undefined, source)
  }

  /**
   * Resolve one manually invoked skill and build its context message. Reports
   * lookup and invocation failures as notices and resolves `undefined` when no
   * message should be sent.
   * @param options - `quietMissing` suppresses unknown or non-invocable
   *   notices so command defaults can fall back silently; `contextSuffix`
   *   appends command instructions to the model-facing skill content while the
   *   visible prompt stays compact.
   */
  const loadSkillInvocation = (
    name: string,
    instructions: string,
    options: { readonly quietMissing?: boolean; readonly contextSuffix?: string } = {},
  ): Promise<PreparedSkillInvocation | undefined> => {
    const registry = skills
    const quietMissing = options.quietMissing === true
    if (registry === undefined) {
      if (!quietMissing) appendNotice(messages().notices.skillsUnavailable, 'warning')
      return Promise.resolve(undefined)
    }
    const lookup = { cwd, signal: skillAbort.signal, scope: agent }
    const reportFailure = (error: unknown): undefined => {
      if (!disposed) appendNotice(`Skill "${name}" failed to load: ${errorChain(error)}`, 'error')
      return undefined
    }
    return registry.list(lookup).then(
      (summaries) => {
        if (disposed) return undefined
        const summary = summaries.find(skill => skill.name === name)
        if (summary === undefined) {
          if (!quietMissing) {
            const suggestions = closestMatches(name, summaries.map(skill => skill.name))
            appendNotice(suggestions.length === 0
              ? `Unknown skill: ${name}`
              : `Unknown skill: ${name}. Did you mean ${joinChoices(suggestions.map(candidate => `/skill:${candidate}`))}?`, 'warning')
          }
          return undefined
        }
        if (!summary.invocation.userInvocable) {
          if (!quietMissing) appendNotice(`Skill "${name}" is not available for user invocation.`, 'warning')
          return undefined
        }
        return registry.get(name, lookup).then(
          (skill) => {
            if (disposed) return undefined
            if (skill === undefined) {
              if (!quietMissing) appendNotice(`Unknown skill: ${name}`, 'warning')
              return undefined
            }
            if (!skill.invocation.userInvocable) {
              if (!quietMissing) appendNotice(`Skill "${name}" is not available for user invocation.`, 'warning')
              return undefined
            }
            // Keep the user message compact: the transcript shows only what the
            // user typed, while the complete skill body rides an injected
            // `skill-invocation` context message next to the turn. The model
            // still receives both; `Ctrl+O` never expands this injection.
            const prompt = instructions === '' ? `/skill:${skill.name}` : `/skill:${skill.name} ${instructions}`
            // dsh-skill augments `MessageSourceMap` through the dsh-llm root,
            // while the map is declared in its `./message` module, so the merged
            // key is not visible to this project's typechecker.
            const source = {
              kind: 'skill-invocation', name: skill.name, form: 'instructions',
            } as unknown as MessageSource
            const skillContent = renderSkillContent(skill)
            const contextText = options.contextSuffix === undefined || options.contextSuffix.trim() === ''
              ? skillContent
              : `${skillContent}\n\n${options.contextSuffix}`
            const context = createUserMessage({
              content: [{ type: 'text', text: contextText }],
              source,
            })
            return { prompt, context }
          },
          reportFailure,
        )
      },
      reportFailure,
    )
  }

  /** Load a manually invoked skill and deliver its rendered body as a user turn, reporting lookup outcomes as notices. */
  const invokeSkill = (name: string, instructions: string): void => {
    void loadSkillInvocation(name, instructions).then((resolved) => {
      if (resolved === undefined || disposed) return
      dispatchMessage([{ type: 'text', text: resolved.prompt }], resolved.context)
    }).catch((error: unknown) => {
      if (!disposed) appendNotice(`Skill "${name}" failed to load: ${errorChain(error)}`, 'error')
    })
  }

  /**
   * List the DSH skill catalog, narrow it, or load one skill by name.
   *
   * `search` and `installed` mirror omp's `/skills` verbs against the local
   * registry; any other first token stays a skill name, which is what
   * `/skills <name> [instructions]` has always meant.
   */
  const runSkills = (raw: string): void => {
    const request = parseSkillRequest(raw)
    if (request.kind === 'load') {
      invokeSkill(request.name, request.instructions)
      return
    }
    if (request.kind === 'usage') {
      appendNotice(messages().notices.skillsSearchUsage, 'warning')
      return
    }
    if (request.kind === 'unsupported') {
      appendNotice(messages().notices.skillsVerbUnavailable(request.verb), 'warning')
      return
    }
    if (skills === undefined) {
      appendNotice(messages().notices.skillsUnavailable, 'warning')
      return
    }
    const query = request.kind === 'search' ? request.query : undefined
    const lookup = { cwd, signal: skillAbort.signal, scope: agent }
    skills.snapshot(lookup).then(
      (snapshot) => {
        if (disposed) return
        const rows = snapshot.skills.filter(skill => skill.invocation.userInvocable)
        const matched = searchSkills(rows, query)
        if (matched.length === 0) {
          appendNotice(
            query === undefined
              ? 'No user-invocable skills are discoverable for this workspace and profile. '
                + 'DSH searched .dsh/skills, .agents/skills, ~/.dsh/skills, ~/.agents/skills and the dsh-pi bundle.'
              : `No skills match "${query}". Run /skills to list the catalog.`,
            'warning',
          )
          return
        }
        appendTranscript(formatSkillRows(matched, { ...query === undefined ? {} : { query }, complete: snapshot.complete }))
      },
      (error: unknown) => {
        if (!disposed) appendNotice(`Could not list skills: ${errorChain(error)}`, 'error')
      },
    )
  }

  const runPluginReload = async (rawInput: string, signal: AbortSignal): Promise<CommandResult> => {
    if (rawInput.trim()) return { kind: 'error', text: 'Usage: /reload-plugins' }
    const t = messages().plugins
    if (reloadInFlight) return { kind: 'error', text: messages().notices.reloadRunning }
    if (compacting || agent.status !== 'idle') return { kind: 'error', text: t.busy }
    reloadInFlight = 'plugins'
    skillCommandScan++
    appendNotice(messages().composer.status.reloadBusy)
    try {
      const result = await reloadPlugins(ctx, cwd, signal)
      if (disposed) return result
      const registry = ctx.get('skills', false)
      skills = registry
      if (!registry) {
        skillCommands = []
        return { kind: 'error', text: `${result.text}\n${messages().notices.skillsUnavailable}` }
      }
      const complete = await refreshSkillCommands(registry)
      return {
        kind: complete ? result.kind : 'error',
        text: `${result.text}\n${t.skills(skillCommands.length)}${complete ? '' : ` ${t.incomplete}`}`,
      }
    } catch (error) {
      return { kind: 'error', text: t.failed(errorChain(error)) }
    } finally {
      reloadInFlight = undefined
      if (!disposed) {
        refreshCommandAutocomplete()
        refreshVisibleSlashAutocomplete()
        requestRender()
      }
    }
  }

  // EXPERIMENTAL, dev-only: manually re-read every file-backed loader config
  // tree and apply the diff to the running app — the same path the HMR
  // watcher's config-change branch drives, minus the watcher. Useful when the
  // watcher misses an edit (replace-by-rename saves) or HMR is not mounted.
  // Module-source hot reload stays watcher-owned; this refreshes configs only.
  const runReload = (): void => {
    // Idle-only: a reload can dispose and re-mount entries mid-flight; doing
    // that under an active turn could tear tools or the adapter out from
    // under in-flight calls. Idleness is advisory (a send can race in after
    // the check), but it removes the common footgun.
    if (agent.status !== 'idle') {
      appendNotice(`/reload requires an idle agent (status: ${agent.status}).`, 'warning')
      return
    }
    // Re-entrancy guard: concurrent refreshes over a genuinely changed file
    // would race unmutexed tree updates (create/remove interleaving); one
    // reload at a time keeps the update pass single-writer.
    if (reloadInFlight) {
      appendNotice(messages().notices.reloadRunning, 'warning')
      return
    }

    // Optional-service lookup: the TUI must not depend on the Loader (tests
    // and embedders run without one), so `loader` stays out of `inject` and
    // is read through the non-throwing `ctx.get` accessor — a bare `ctx.loader`
    // proxy read would throw `cannot get property without inject` in a fiber.
    const loader = ctx.get('loader') as { entries(): Iterable<{ subtree?: { refresh?(): Promise<void> } }> } | undefined
    if (loader === undefined) {
      appendNotice(messages().notices.reloadNoLoader, 'warning')
      return
    }
    const refreshes: Promise<void>[] = []
    for (const entry of loader.entries()) {
      if (entry.subtree?.refresh !== undefined) refreshes.push(entry.subtree.refresh())
    }
    reloadInFlight = 'config'
    appendNotice(`Reloading ${refreshes.length} config tree(s)… (experimental)`)
    // refresh() never rejects (it warns and keeps the running tree), so the
    // join can only fulfill; the catch arm guards a future contract change.
    void Promise.all(refreshes).then(() => {
      appendNotice(messages().notices.reloadComplete)
    }).catch((error: unknown) => {
      appendNotice(`Config reload failed: ${errorChain(error)}`, 'error')
    }).finally(() => {
      reloadInFlight = undefined
      automation.wake()
    })
  }

  // A due prompt yields to a draft. Wake after input handling, not while the
  // stock editor clears the buffer just before it calls onSubmit.
  const changed = editor.onChange
  editor.onChange = text => {
    changed?.(text)
    promptPredictor.onDraftChanged(text)
    if (!text && automation.pending) queueMicrotask(() => automation.wake())
  }
  editor.onSubmit = (value: string) => {
    promptPredictor.clear()
    let text = value.trim()
    if (text === '') return
    // A submitted prompt is a jump to the live transcript. The inspection
    // commands below keep operating on the turn in view; every other command
    // (model-triggering workflows, unknown names, `/skill:`) returns live so new
    // output cannot be hidden behind a frozen turn.
    submittedViewRange = viewRange
    const commandName = /^\/([a-z][a-z0-9-]*)/iu.exec(text)?.[1]?.toLowerCase()
    const keepsView = commandName !== undefined && VIEW_PRESERVING_COMMANDS.has(commandName)
    if (!keepsView) resetTurnView()
    scrollTranscriptTo('bottom')
    const draft = value
    const restoreSubmittedInput = (): void => {
      if (editor.getText() !== '') return
      editor.restoreSubmissionAttachments()
      editor.setText(draft)
    }
    if (committing || restarting) {
      restoreSubmittedInput()
      appendNotice(messages().retryTurn.busy, 'warning')
      return
    }
    if (reloadInFlight) {
      restoreSubmittedInput()
      appendNotice(messages().notices.reloadRunning, 'warning')
      return
    }
    const attachmentInDraft = editor.pasteStore.ids.length > 0 || referencesAttachments(editor.displayRewrite(value))
    const skillInvocation = text.startsWith(SKILL_COMMAND_PREFIX)
      || (editor.pasteStore.ids.length > 0
        && /^\/skills(?:\s|$)/u.test(text)
        && parseSkillRequest(text.slice('/skills'.length)).kind === 'load')
    if ((text.startsWith('/') || text.startsWith('!')) && !skillInvocation && attachmentInDraft) {
      restoreSubmittedInput()
      appendNotice(messages().notices.attachmentCommand, 'warning')
      return
    }
    if (/^\/secrets(?:\s|$)/iu.test(text) && redactSecrets(text) !== text) {
      restoreSubmittedInput()
      appendNotice(currentLocale() === 'zh' ? '检测到密钥，请在遮罩输入框中输入。' : 'Secret detected. Enter it in the masked field.', 'warning')
      return
    }
    if (!interview.active && text.startsWith('!') && redactSecrets(text) !== text) {
      restoreSubmittedInput()
      appendNotice(currentLocale() === 'zh' ? '检测到密钥，未执行命令。请移除明文密钥。' : 'Secret detected. Remove the plaintext credential before running this command.', 'warning')
      return
    }
    try {
      value = protectChatText(value, String(agent.session.id))
      text = value.trim()
    } catch {
      restoreSubmittedInput()
      appendNotice(currentLocale() === 'zh' ? '临时密钥处理失败，消息未发送。' : 'Could not protect chat secrets. Message not sent.', 'error')
      return
    }
    if (interview.active && !text.startsWith('/')) {
      if (editor.pasteStore.ids.length || !interview.accepting) {
        restoreSubmittedInput()
        appendNotice(messages().controls.guided, 'warning')
        return
      }
      // Answers, including lines prefixed by !, are interview text, never shell input.
      editor.setText('')
      recalledQueue = undefined
      void interview.answer(text).then(result => {
        if (!disposed && result.text) appendTranscript(result.text, result.kind === 'error' ? 'error' : 'info')
      }, error => {
        if (!disposed) appendNotice(errorChain(error), 'error')
      }).finally(() => { requestRender(); automation.wake() })
      return
    }
    const terminalSlash = /^\/([^\s]+)(?:\s([\s\S]*))?$/u.exec(text)
    const registeredSlash = terminalSlash === null ? undefined : terminalSlashCommands.get(terminalSlash[1]!)
    if (registeredSlash !== undefined) {
      editor.addToHistory(text)
      editor.setText('')
      recalledQueue = undefined
      void Promise.resolve(registeredSlash.handler(terminalSlash?.[2] ?? '')).catch(error => {
        if (!disposed) appendNotice(errorChain(error), 'error')
      })
      return
    }
    // `/skill:<name>` carries a colon, which the command registry's name
    // grammar rejects, so it is intercepted before generic command routing.
    if (skillInvocation && editor.pasteStore.ids.length === 0) {
      editor.addToHistory(text)
      editor.setText('')
      recalledQueue = undefined
      const { name: skillName, instructions } = parseSkillCommand(text)
      if (skillName === '') appendNotice(messages().notices.skillUsage, 'warning')
      else invokeSkill(skillName, instructions)
      return
    }
    if (text.startsWith('!')) {
      // `!cmd` runs the shell line inside the session, as the boot tip
      // promises. The command streams into a transcript card while the editor
      // stays live; the output never reaches the model unless the user quotes
      // it. Long output folds behind the same budget as tool cards.
      const command = text.slice(1).trim()
      if (command === '') {
        restoreSubmittedInput()
        appendNotice('Usage: !<shell command>', 'warning')
        return
      }
      if (!acceptingShellLines) {
        // A launcher-seeded prompt arrives through this same submit path, and
        // running its `!` line would execute shell nobody typed. Hand the line
        // back to the editor instead: the human decides whether to run it.
        restoreSubmittedInput()
        appendNotice('An initial prompt cannot run a shell line; press Enter to run it yourself.', 'warning')
        return
      }
      editor.addToHistory(text)
      editor.setText('')
      recalledQueue = undefined
      runShellLine(command)
      return
    }
    if (!skillInvocation && value.startsWith('/')) {
      editor.addToHistory(text)
      editor.setText('')
      recalledQueue = undefined
      runCommand(value)
      return
    }
    if (currentSelection() === undefined) {
      // Without a route the host rejects the turn with an internal
      // provider/model error; name the fix instead and keep the text.
      restoreSubmittedInput()
      appendNotice(messages().notices.noModel, 'warning')
      return
    }
    // Clipboard attachments ride with the submission. `value` is the buffer
    // text as submitted — the stock form, `[paste #N +M lines]` — because the
    // stock submit path clears the editor before this callback runs. The
    // display rewrite maps those markers onto their kind labels before
    // expansion, so references in the log read the way the user saw them.
    const displayPrompt = editor.displayRewrite(value).trim()
    const preserved = recalledQueue === undefined ? undefined : recalledMarkerKinds(recalledQueue.extras)
    const expansion = expandPasteSubmission(displayPrompt, editor.pasteStore, preserved)
    const hasAttachments = expansion.parts.length > 0
    let attachmentContext: string
    try {
      attachmentContext = protectChatText(pasteAttachmentContext(expansion.parts), String(agent.session.id))
    } catch {
      restoreSubmittedInput()
      appendNotice(currentLocale() === 'zh' ? '临时密钥处理失败，消息未发送。' : 'Could not protect chat secrets. Message not sent.', 'error')
      return
    }
    const beginHandoff = (): void => {
      editor.disableSubmit = true
      editor.parkDraft()
    }

    /**
     * Build the submission's content blocks: the expanded user text first,
     * then one image block per referenced clipboard image in order, with the
     * pasted-text payloads carried as an attachment context block spliced in
     * after the text. The agent reads numbered references inline and
     * resolves it against these blocks; nothing is ever truncated.
     */
    const buildSubmissionContent = async (userText: string): Promise<{ content: ContentBlock[]; context: string } | { error: string }> => {
      const content: ContentBlock[] = []
      if (userText !== '') content.push({ type: 'text', text: userText })
      const imagePayloads = expansion.parts.flatMap(part => part.payload.kind === 'image' ? [part.payload] : [])
      if (imagePayloads.length || expansion.parts.some(part => part.payload.kind === 'file')) {
        const store = ctx.get('attachments')
        if (store === undefined) return { error: messages().notices.pasteNoStore }
        try {
          const refs = imagePayloads.length === 0 ? [] : await store.saveImages(imagePayloads.map(payload => ({
            data: Buffer.from(payload.data, 'base64'),
            mediaType: payload.mediaType as ImageMediaType,
          })))
          let image = 0
          for (const { payload } of expansion.parts) {
            if (payload.kind === 'image') content.push({ type: 'image', attachment: refs[image++]! })
            if (payload.kind === 'file') content.push({ type: 'file', attachment: await store.admitEncodedFile(payload) })
          }
        } catch (error: unknown) {
          return { error: messages().notices.pasteImageSave(errorChain(error)) }
        }
      }
      return { content, context: attachmentContext }
    }

    /**
     * Dispatch the final blocks. The attachment context (full pasted text)
     * rides inside the same user message directly after the user text, so
     * the durable log keeps the association and the agent resolves `#N`
     * references without a second channel.
     */
    const dispatchSubmission = (blocks: ContentBlock[], contextText: string, additionalContext?: UserMessage): void => {
      const recalled = recalledQueue
      recalledQueue = undefined
      const content = recalled === undefined ? blocks : mergeRecalledBlocks(blocks, recalled.extras)
      const target = recalled !== undefined && recalled.targets.size === 1 ? [...recalled.targets][0] : undefined
      if (contextText === '') {
        dispatchMessage(content, additionalContext, { kind: 'user' }, target)
        return
      }
      const merged = [...content]
      const firstText = merged.findIndex(block => block.type === 'text')
      const attachmentBlock: ContentBlock = { type: 'text', text: contextText }
      if (firstText < 0) merged.unshift(attachmentBlock)
      else merged.splice(firstText + 1, 0, attachmentBlock)
      dispatchMessage(merged, additionalContext, { kind: 'user' }, target)
    }

    /** Clear the editor and retire only the handed-off attachments once the message is gone. */
    const settleSubmittedEditor = (): void => {
      editor.addToHistory(displayPrompt)
      editor.settleSubmissionAttachments()
    }

    if (skillInvocation) {
      const request = text.startsWith(SKILL_COMMAND_PREFIX)
        ? parseSkillCommand(expansion.text)
        : (() => {
          const parsed = parseSkillRequest(expansion.text.slice('/skills'.length))
          return parsed.kind === 'load'
            ? { name: parsed.name, instructions: parsed.instructions }
            : { name: '', instructions: '' }
        })()
      if (request.name === '') {
        restoreSubmittedInput()
        appendNotice(messages().notices.skillUsage, 'warning')
        return
      }
      recalledQueue = undefined
      beginHandoff()
      void (async () => {
        const resolved = await loadSkillInvocation(request.name, request.instructions)
        if (resolved === undefined) return undefined
        const built = await buildSubmissionContent(resolved.prompt)
        if ('error' in built) return built
        return { resolved, built }
      })().then((settled) => {
        if (disposed) return
        if (settled === undefined) {
          restoreSubmittedInput()
          return
        }
        if ('error' in settled) {
          restoreSubmittedInput()
          appendNotice(settled.error, 'error')
          return
        }
        settleSubmittedEditor()
        dispatchSubmission(settled.built.content, settled.built.context, settled.resolved.context)
      }, (error: unknown) => {
        if (disposed) return
        restoreSubmittedInput()
        appendNotice(`Skill "${request.name}" failed to load: ${errorChain(error)}`, 'error')
      }).finally(() => {
        editor.disableSubmit = false
        automation.wake()
        requestRender()
      })
      return
    }

    promptHistory = rememberPrompt(promptHistory, displayPrompt)
    try { historyStore.append(displayPrompt) } catch (error) {
      appendNotice(`Could not save prompt history: ${errorChain(error)}`, 'warning')
    }
    let parsed: ReturnType<typeof parseSessionReferenceText>
    try {
      parsed = parseSessionReferenceText(expansion.text)
    } catch (error: unknown) {
      restoreSubmittedInput()
      appendNotice(`Invalid session reference: ${errorChain(error)}`, 'error')
      return
    }
    if (parsed.references.length === 0) {
      if (!hasAttachments) {
        settleSubmittedEditor()
        dispatchSubmission([{ type: 'text', text: parsed.text }], '')
        return
      }
      beginHandoff()
      void buildSubmissionContent(parsed.text).then((built) => {
        if (disposed) return
        if ('error' in built) {
          restoreSubmittedInput()
          appendNotice(built.error, 'error')
          return
        }
        settleSubmittedEditor()
        dispatchSubmission(built.content, built.context)
      }).finally(() => {
        editor.disableSubmit = false
        automation.wake()
        requestRender()
      })
      return
    }
    const sessionReferences = ctx.get('sessionReferenceResolver')
    if (sessionReferences === undefined) {
      restoreSubmittedInput()
      appendNotice(messages().notices.sessionRefUnavailable, 'error')
      return
    }
    // The service sizes and truncates referenced snapshots against the model
    // route of the step this prompt will enter.
    const route = currentSelection()
    if (route === undefined) {
      restoreSubmittedInput()
      appendNotice(messages().notices.sessionRefNeedsModel, 'error')
      return
    }
    const controller = new AbortController()
    referenceControllers.add(controller)
    beginHandoff()
    void (async () => {
      let base: { content: ContentBlock[]; context: string } | undefined
      if (hasAttachments) {
        const built = await buildSubmissionContent(parsed.text)
        if ('error' in built) return built
        base = built
      }
      const prepared = await sessionReferences.prepare(
        agent,
        base === undefined ? [{ type: 'text', text: parsed.text }] : base.content,
        parsed.references,
        { provider: route.provider, model: route.model },
        controller.signal,
      )
      return { prepared, base }
    })().then((settled) => {
      if (disposed) return
      if ('error' in settled) {
        restoreSubmittedInput()
        appendNotice(settled.error, 'error')
        return
      }
      settleSubmittedEditor()
      // The snapshot travels with the prompt so a blocking admission hook
      // discards them together — see dispatchMessage's attached-context path.
      dispatchSubmission(settled.prepared.content, settled.base?.context ?? '', settled.prepared.additionalContext)
    }, (error: unknown) => {
      if (!disposed && !controller.signal.aborted) {
        restoreSubmittedInput()
        appendNotice(`Session reference failed: ${errorChain(error)}`, 'error')
      }
    }).finally(() => {
      referenceControllers.delete(controller)
      editor.disableSubmit = false
      automation.wake()
      requestRender()
    })
  }

  // Escape belongs to whatever dialog is on screen. The listener below enforces
  // that while one is open, but two windows still fall through to the turn: a
  // dialog that just closed (a held or repeated press arrives after it
  // disappeared) and a slash command that is still preparing one (`/model`
  // refreshes the catalog before it opens its picker). Cancelling the reply
  // because a picker closed is never what the user meant.
  const ESC_CANCEL_GUARD_MS = 300
  let lastDialogKeyAt: number | undefined
  /** Whether Escape still belongs to a dialog instead of the running turn. */
  const dialogOwnsCancel = (): boolean =>
    commandControllers.size > 0
    || (lastDialogKeyAt !== undefined && now() - lastDialogKeyAt < ESC_CANCEL_GUARD_MS)

  // One Ctrl+C key event, however many bytes carried it. Shared by the key
  // branch and the coalesced-chunk branch below, so both follow the same arming
  // rules. Held-key repeats and key-up reports reach this point too — the
  // terminal types them as Ctrl+C — so the event kind decides what they mean.
  const handleCtrlC = (event: CtrlCEvent): void => {
    if (agent.status === 'running') {
      disarmExit()
      agent.cancel({ kind: 'user' })
      return
    }
    if (editor.getText() !== '') {
      // setText cancels the completion list too, but nothing schedules a frame
      // from inside an input listener: without this render the cleared editor
      // and its dismissed list stay on screen until the next key, which reads
      // as "Ctrl+C did nothing".
      disarmExit()
      editor.setText('')
      recalledQueue = undefined
      requestRender()
      return
    }
    switch (exitConfirm.press(event)) {
      case 'arm':
        // First press: arm instead of leaving, and say so in the placeholder
        // row the editor already reserves for an empty prompt.
        requestRender()
        return
      case 'confirm':
        // A real second press, but a held key looks like one until it stops
        // repeating: leave only once the settle window passes in silence.
        armExitSettle()
        return
      case 'repeat':
        // Same keystroke, still arriving: the reminder stays up and the exit
        // waits for a press the user actually made.
        clearExitSettle()
        return
      case 'ignored':
        // A key-up, or a repeat of a key that never armed anything.
        return
    }
  }

  const hotkeyRegistry = new HotkeyRegistry((id, error) => {
    appendNotice(`Hotkey ${id} failed: ${error instanceof Error ? error.message : String(error)}`, 'error')
  })
  const registerBuiltinHotkey = (
    id: string,
    keys: string,
    action: string,
    match: (data: string) => boolean,
    run: (data: string) => void,
  ): void => {
    hotkeyRegistry.register({ id, keys, action, group: 'Built-in', priority: 50, match, run: (data) => { run(data); return true } })
  }
  registerBuiltinHotkey('scroll.page-up', 'PageUp / PageDown', 'Scroll the transcript',
    data => questionContainer.children.length === 0 && !editor.isShowingAutocomplete()
      && (editor.getLines().length === 1 || transcriptViewport.scrolled)
      && (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)),
    data => { scrollTranscript(matchesKey(data, Key.pageUp) ? -1 : 1) })
  registerBuiltinHotkey('search.next', 'F3 / Shift+F3', 'Next or previous transcript match',
    data => questionContainer.children.length === 0 && !editor.isShowingAutocomplete()
      && (matchesKey(data, Key.f3) || matchesKey(data, Key.shift('f3'))),
    data => {
      if (lastSearchNeedle === undefined) {
        appendNotice(messages().notices.noFindQuery, 'warning')
        return
      }
      const direction: -1 | 1 = matchesKey(data, Key.shift('f3')) ? -1 : 1
      if (!transcriptViewport.findNext(lastSearchNeedle, direction)) {
        appendNotice(`No transcript match for "${displayInlineText(lastSearchNeedle)}".`)
      } else {
        requestRender()
      }
    })
  registerBuiltinHotkey('history.prompt', 'Ctrl+P', 'Browse prompt history',
    data => questionContainer.children.length === 0 && !editor.isShowingAutocomplete() && matchesKey(data, Key.ctrl('p')),
    () => { openHistoryPanel('') })
  registerBuiltinHotkey('queue.edit', 'Alt+Up / Shift+Up', 'Restore the last queued message to the editor',
    data => questionContainer.children.length === 0 && !editor.isShowingAutocomplete()
      && (matchesKey(data, Key.alt('up')) || matchesKey(data, Key.shift('up'))),
    () => {
      const entry = lastQueuedUserMessage(agent.inbox)
      if (entry === undefined) {
        appendNotice(messages().notices.queueEmpty)
        return
      }
      recallQueuedMessage(entry)
    })
  registerBuiltinHotkey('permission.cycle', 'Shift+Tab', 'Cycle the permission preset',
    data => questionContainer.children.length === 0 && matchesKey(data, Key.shift('tab')),
    () => {
      const service = permissionPresetsService()
      const current = currentPermissionPreset(service, agent.session)
      const next = nextPermissionPreset(service, current)
      if (next === undefined) {
        appendNotice(messages().notices.permissionUnavailable, 'warning')
        return
      }
      runCommand(`/permission ${next}`)
    })
  registerBuiltinHotkey('turn.retry', 'F5', 'Retry the last failed turn',
    data => questionContainer.children.length === 0 && matchesKey(data, Key.f5),
    () => {
      const result = runRetry('')
      if (result.kind === 'error' && result.text !== undefined) appendNotice(result.text, 'warning')
    })
  registerBuiltinHotkey('scroll.top', 'Ctrl+Home', 'Jump to the transcript top',
    data => questionContainer.children.length === 0 && !editor.isShowingAutocomplete() && matchesKey(data, Key.ctrl('home')),
    () => { scrollTranscriptTo('top') })
  registerBuiltinHotkey('scroll.bottom', 'Ctrl+End', 'Jump to the transcript bottom',
    data => questionContainer.children.length === 0 && !editor.isShowingAutocomplete() && matchesKey(data, Key.ctrl('end')),
    () => { scrollTranscriptTo('bottom') })
  registerBuiltinHotkey('panel.side', 'Ctrl+B', 'Toggle the session panel',
    data => questionContainer.children.length === 0 && matchesKey(data, Key.ctrl('b')),
    () => { toggleSessionPanel() })
  registerBuiltinHotkey('panel.tools', 'Ctrl+T', 'Open the tool panel',
    data => questionContainer.children.length === 0 && matchesKey(data, Key.ctrl('t')),
    () => { openToolPanel() })
  registerBuiltinHotkey('panel.changes', 'F4', 'Preview changed files',
    data => questionContainer.children.length === 0 && matchesKey(data, Key.f4),
    () => {
      if (preview !== undefined) closePreview()
      else runCommand('/changes')
    })
  registerBuiltinHotkey('tools.detail', 'Ctrl+O', 'Cycle tool detail', data => matchesKey(data, Key.ctrl('o')), () => { toggleTools() })
  registerBuiltinHotkey('reasoning.toggle', 'Ctrl+R', 'Toggle the reasoning phase indicator',
    data => matchesKey(data, Key.ctrl('r')), () => { toggleReasoning() })
  registerBuiltinHotkey('search.find', 'Ctrl+F', 'Find in the transcript',
    data => matchesKey(data, Key.ctrl('f')), () => { openFindPrompt() })
  registerBuiltinHotkey('screen.redraw', 'Ctrl+L', 'Repaint the screen',
    data => matchesKey(data, Key.ctrl('l')), () => { screen.refreshPointer(); ui.invalidate(); ui.requestRender(true) })
  registerBuiltinHotkey('turn.cancel', 'Esc', 'Cancel a running turn',
    data => matchesKey(data, Key.escape) && agent.status === 'running',
    () => { if (!dialogOwnsCancel()) agent.cancel({ kind: 'user' }) })
  registerBuiltinHotkey('turn.interrupt', 'Ctrl+C', 'Copy selection, cancel or exit',
    data => (data.length > 1 && isInterruptBurst(data)) || matchesKey(data, Key.ctrl('c')),
    data => { handleCtrlC(interruptEvent(data)) })
  registerBuiltinHotkey('session.exit', 'Ctrl+D', 'Exit from an empty prompt',
    data => matchesKey(data, Key.ctrl('d')),
    () => {
      if (agent.status === 'running') appendNotice(messages().notices.cancelBeforeExit, 'warning')
      else if (editor.getText() === '') requestExit()
    })

  let copyingSelection = false
  const commandKey = selection && resolved.mouseTracking ? new CommandKey() : undefined
  const removeInputListener = ui.addInputListener((data) => {
    if (commandKey?.observe(data)) return { consume: true }
    const pointer = pointerReport(data, commandKey)
    if (pointer) {
      if (!disposed) {
        const modal = overlayManager.hasActiveOverlay() || questionContainer.children.length > 0
        if (!modal && preview !== undefined) {
          const bounds = splitTranscript.panelBounds(runtime.terminal.columns)
          if (bounds !== undefined) {
            const column = pointer.column - bounds.x
            const row = pointer.row - (transcriptTop + bounds.y)
            if (
              column >= 0 && column < bounds.width && row >= 0 && row < bounds.height
              && preview.handlePointer({ ...pointer, column, row })
            ) {
              return { consume: true }
            }
          }
        }
        if (selection) {
          // Ignore stray reports from a multiplexer when the terminal owns selection.
          if (resolved.mouseTracking) {
            if (modal && fullscreenLayout?.routePointer(pointer)) {
              if (selection.clear()) ui.requestRender()
            } else if (pointer.modifier) {
              const target = !modal && pathAtPosition(
                row => selection.rowAt(row), pointer.row, pointer.column, runtime.terminal.columns, palette,
              )
              if (target) void openFilePreview(target).catch(error => appendNotice(errorChain(error), 'warning'))
            } else selection.handle(pointer, modal)
          }
        } else if (!modal && (pointer.action === 'up' || pointer.action === 'down')) {
          if (transcriptViewport.scrollBy(pointer.action === 'up' ? -3 : 3)) ui.requestRender()
        }
      }
      return { consume: true }
    }
    // Several interrupt bytes in one chunk are one keystroke — a repeat, or a
    // terminal that hands both halves over at once — and neither byte matches
    // the key on its own. Without this, the chunk below would read as "some
    // other key" and drop the pending exit.
    const interruptBurst = data.length > 1 && isInterruptBurst(data)
    const ctrlC = interruptBurst || matchesKey(data, Key.ctrl('c'))
    // Selection owns the entire keystroke before dialogs, cancel and exit.
    // Kitty reports the Ctrl modifier itself as well as repeats and key-up.
    if (ctrlC && selection && !disposed) {
      const event = interruptEvent(data)
      if (event === 'press' || interruptBurst) {
        copyingSelection = selection.copy()
        if (copyingSelection) {
          disarmExit()
          return { consume: true }
        }
      } else if (copyingSelection || selection.active) {
        if (event === 'release') copyingSelection = false
        return { consume: true }
      }
    }
    if (selection?.active && (isTerminalReport(data) || /^\x1b\[574(?:42|48)(?:;[\d:]+)?u$/u.test(data))) {
      return { consume: true }
    }
    if (selection?.clear() && !disposed) ui.requestRender()
    // Any other keystroke disarms the pending exit, so the reminder under the
    // prompt never outlives the input that would have made a second Ctrl+C the
    // wrong one. Replies the terminal sends by itself (wheel notches, size
    // reports) were never typed: they must not silently cancel the reminder.
    if (exitConfirm.isArmed && !ctrlC && !isTerminalReport(data)) {
      disarmExit()
    }
    if (overlayManager.hasActiveOverlay()) {
      lastDialogKeyAt = now()
      return undefined
    }
    if (preview !== undefined && ui.getFocused() === preview) {
      if (matchesKey(data, Key.f4) || matchesKey(data, Key.ctrl('b')) || matchesKey(data, Key.ctrl('l'))) {
        if (hotkeyRegistry.dispatch(data)) return { consume: true }
      }
      preview.handleInput(data)
      return { consume: true }
    }
    if (hotkeyRegistry.dispatch(data)) return { consume: true }
    return undefined
  })

  const disposeAssistantStream = ctx.on('agent/assistant-stream', ({ agent: subject, frame }) => {
    if (subject !== agent) return
    if (frame.type === 'start') {
      stream = { turn: frame.turn, step: frame.step, attemptId: frame.attemptId }
      if (viewRange === undefined) setActivityPhase('ttft')
      return
    }
    if (!stream || stream.attemptId !== frame.attemptId) return
    if (frame.type === 'end') {
      stream = undefined
      return
    }
    const { chunk } = frame
    stepTimingTracker.observeChunk(stream, frame.time, chunk)
    const cap = Math.max(1024, runtime.terminal.columns * 4)
    if (chunk.type === 'reasoning-delta' || chunk.type === 'block-start' && chunk.blockType === 'reasoning') {
      if (showReasoning) {
        thinkingPreview = chunk.type === 'block-start' ? '' : (thinkingPreview + chunk.text).slice(-cap)
        previewPhase = 'thinking'
      } else if (chunk.type === 'block-start') {
        thinkingPreview = ''
      }
      if (viewRange !== undefined) return
      if (activityPhase === 'thinking' && !showReasoning) return
      setActivityPhase('thinking')
    } else if (chunk.type === 'text-delta' || chunk.type === 'block-start' && chunk.blockType === 'text') {
      responsePreview = chunk.type === 'block-start' ? '' : (responsePreview + chunk.text).slice(-cap)
      previewPhase = 'responding'
      if (viewRange !== undefined) return
      setActivityPhase('responding')
    } else if (chunk.type === 'block-start' && chunk.blockType === 'tool-call') {
      if (viewRange !== undefined) return
      setActivityPhase('tools')
    } else {
      return
    }
    ui.requestRender()
  })
  const disposeInboxInserted = ctx.on('agent/inbox/inserted', ({ agent: subject, message }) => {
    if (subject !== agent || message.source.kind !== 'user') return
    requestRender()
  })

  const disposeSessionEvents = ctx.on('session/event', (session, event) => {
    if (session !== agent.session) return
    markSessionEventsDirty()
    if (event.type === 'tool/result') fileSearch.invalidate()
    recordEventUsage(tokens, event)
    automation.observe(event)
    if (event.type === 'turn/start') {
      if (runningStatus !== undefined) runningStatus.turn = event.data.turn
      retryTurn = undefined
      menuTodos = []
      completedTurnForPrediction = false
      promptPredictor.clear()
    } else if (event.type === 'todo/write') {
      menuTodos = latestTodos([event])
    } else if (event.type === 'turn/end') {
      for (const [callId, card] of toolCards) {
        if (toolCardInfo.get(card)?.turn === event.data.turn) toolCards.delete(callId)
      }
      const reason = event.data.reason.kind
      if (reason === 'completed') completedTurnForPrediction = true
      if (reason === 'error' || reason === 'interrupted') {
        const latest = retryablePrompt(agent.session.snapshotEvents())
        retryTurn = latest.kind === 'ready' ? latest.turn : undefined
      }
    }
    // A past-turn view is a frozen snapshot; keep token/file bookkeeping above,
    // but do not append live events into it.
    if (viewRange !== undefined) return
    // Track live standalone compaction state.
    if (event.type === 'compaction/start' && event.data.turn === null) {
      if (compacting === undefined) {
        const startedAt = now()
        compacting = {
          startedAt,
          timer: setInterval(renderStatus, STATUS_ANIMATION_INTERVAL_MS),
        }
      }
      requestRender()
      return
    }
    if (event.type === 'compaction/end' && event.data.turn === null && compacting !== undefined) {
      const fadeOutGlyph = runningPhaseGlyph(agent.session.snapshotEvents(), false, true, undefined, statusGlyphs())
      clearInterval(compacting.timer)
      compacting = undefined
      automation.wake()
      if (event.data.error !== undefined) {
        appendNotice(`Compaction failed: ${event.data.error}`, 'warning')
      }
      // A concurrently running turn owns the indicator. Keep its timer instead
      // of letting the compaction fade clear that state.
      if (runningStatus === undefined && fadeOutGlyph !== undefined) beginFadeOut(fadeOutGlyph)
      requestRender()
      return
    }
    // A replacement mutates only the model surface, so the rendered transcript
    // keeps what it already showed; a landed summary checkpoint adds its marker.
    if (isReplacementSurfaceEvent(event)) {
      if (isCompactCheckpoint(event)) renderCompactionMarker()
      requestRender()
      return
    }
    renderEvent(event, { addHistory: false, live: true })
    if (event.type === 'llm/retry') {
      const retryLimit = event.data.mode === 'always' ? '∞' : String(event.data.maxRetries)
      appendNotice(
        `Retrying model request (${event.data.retry}/${retryLimit}) in ${Math.round(event.data.delayMs)}ms: ${event.data.failure.message}`,
        'warning',
      )
    }
    if (event.type === 'turn/end' && retryTurn === event.data.turn) appendNotice(messages().retryTurn.hint, 'warning')
    if (event.type === 'turn/end' && event.data.reason.kind === 'completed') {
      const cards = [...allToolCards].filter(card => toolCardInfo.get(card)?.turn === event.data.turn)
      void openTaskPreview(cards).catch((error: unknown) => {
        ctx.logger.warn(`ui-tui: auto preview failed: ${errorChain(error)}`)
      })
    }
    requestRender()
  })
  const disposeClaimed = ctx.on('agent/inbox/claimed', ({ agent: subject, message }) => {
    if (subject !== agent) return
    requestRender()
  })
  const disposeDiscarded = ctx.on('agent/inbox/discarded', ({ agent: subject, message }) => {
    if (subject !== agent) return
    automation.discarded(message)
    requestRender()
  })
  const disposeStatus = ctx.on('agent/status', ({ agent: subject, status }) => {
    if (subject !== agent) return
    setStatus(status)
    if (status === 'idle') {
      automation.wake()
      if (completedTurnForPrediction) {
        completedTurnForPrediction = false
        promptPredictor.scheduleAfterTurn()
      }
    }
  })
  const disposeError = ctx.on('agent/error', ({ agent: subject, turn, error }) => {
    if (subject !== agent) return
    liveErrors.add(turn)
    // Full cause chain: wrapper messages like `fetch failed` carry the
    // actionable transport detail on `cause`.
    appendNotice(errorChain(error), 'error')
  })
  const disposeTransportRecovery = ctx.on('dsh-pi/transport-recovery', (notice) => {
    if (notice.agent !== agent) return
    const text = notice.kind === 'queue' ? 'Upstream queued — waiting' : 'Connection interrupted — retrying'
    appendNotice(
      `${text} (recovery ${notice.attempt}/${notice.maxAttempts}) in ${Math.round(notice.delayMs)}ms: ${notice.message}`,
      'warning',
    )
  })
  const disposeAgent = ctx.on('agent/disposed', ({ agent: subject }) => {
    if (subject !== agent) return
    clearSessionSecrets(String(agent.session.id))
    // The agent left the registry (e.g. an agent-loop-only reload) while the
    // TUI stays mounted. Retained agents accept deliveries after detachment, so
    // without this a later send would drive a zombie agent/session; mark
    // disposed so dispatchMessage reports it instead.
    // The hard clear also retires live compaction. A later compaction/end is
    // intentionally presentation-silent: this disposal notice owns the
    // terminal outcome, and no animation may survive agent detachment.
    clearStatus()
    appendTranscript(`Agent "${agent.id}" was disposed.`, 'warning')
    automation.dispose()
    interview.cancel()
    disposed = true
  })

  const detachListeners = (): void => {
    clearSessionSecrets(String(agent.session.id))
    restoreTerminalWrite()
    previewAbort?.abort()
    previewAbort = undefined
    preview = undefined
    clearPendingAttachments()
    automation.dispose()
    interview.cancel()
    pause.dispose()
    commits.dispose()
    skillAbort.abort()
    fileSearch.dispose()
    historyStore.close()
    selection?.clear()
    removeInputListener()
    if (terminal instanceof ScrollbackSafeTerminal) {
      terminal.onRemotePaste = undefined
      terminal.onRemoteFailure = undefined
    }
    clearExitSettle()
    promptPredictor.dispose()
    disposeCommandChanges()
    disposeSkillChanges()
    disposePromptChanges()
    for (const value of promptValues) value.dispose()
    stopBannerReveal()
    disposeGitBranch()
    disposeSessionEvents()
    disposeAssistantStream()
    disposeInboxInserted()
    disposeClaimed()
    disposeDiscarded()
    disposeStatus()
    disposeError()
    disposeTransportRecovery()
    disposeAgent()
    for (const dispose of disposePiPanels) dispose()
    modelController.detach()
  }

  // Sweep reveal of the whole banner: the header wipes in left-to-right over
  // ~BANNER_REVEAL_STEPS frames (started after `ui.start()` succeeds).
  // Configured subtitles skip it so deployments (and snapshot fixtures) stay
  // frame-deterministic.
  let revealTimer: ReturnType<typeof setInterval> | undefined
  let disposeGitBranch = (): void => {}
  const stopBannerReveal = (): void => {
    if (revealTimer === undefined) return
    clearInterval(revealTimer)
    revealTimer = undefined
    header.setRevealWidth(undefined)
  }
  const startBannerReveal = (): void => {
    if (config.welcome !== undefined || compactHeader() || process.env.REDUCE_MOTION === '1') return
    const total = Math.max(1, runtime.terminal.columns)
    const step = Math.max(1, Math.ceil(total / BANNER_REVEAL_STEPS))
    let shown = 0
    header.setRevealWidth(0)
    revealTimer = setInterval(() => {
      shown += step
      if (shown >= total) {
        stopBannerReveal()
      } else {
        header.setRevealWidth(shown)
      }
      requestRender()
    }, BANNER_REVEAL_INTERVAL_MS)
  }

  rebuildTranscript(true)
  const restoredEvents = agent.session.snapshotEvents()
  const restoredGoal = foldGoal(restoredEvents).goal
  const retry = retryablePrompt(restoredEvents)
  if (retry.kind === 'ready') retryTurn = retry.turn
  /* v8 ignore next -- goal replay coverage lives with the goal seam; the TUI only formats its startup notice. */
  if (restoredGoal !== undefined && restoredGoal.phase !== 'complete') {
    appendTranscript(
      `Goal restored (${restoredGoal.phase}) with automatic continuation disarmed. `
      + 'Human confirmation is required; send “继续” or run /goal resume.',
      'warning',
    )
  }
  setStatus(agent.status)
  try {
    screen.enter()
    ui.start()
  } catch (error: unknown) {
    disposed = true
    detachListeners()
    void Promise.all([
      commandFiber.dispose(),
      fileReferencePromptFiber.dispose(),
    ]).catch(
      /* v8 ignore next 2 -- command registration cleanup is non-throwing; this guards a future disposer regression */
      (cleanupError: unknown) => {
        ctx.logger.warn(`ui-tui: scoped cleanup after startup failure failed: ${errorChain(cleanupError)}`)
      },
    )
    void runSessionCleanups()
    clearStatus()
    questions.unregister()
    ui.stop()
    screen.leave()
    throw error
  }
  tuiServiceFiber = ctx.inject([], (serviceCtx) => {
    new TuiExtensionServiceImpl(serviceCtx, agent, overlayManager, hotkeyRegistry, terminalSlashCommands)
  })
  startBannerReveal()
  if (runtime.gitBranch === undefined) {
    disposeGitBranch = watchGitBranch(cwd, (resolved) => {
      if (disposed || resolved === branch) return
      branch = resolved
      updatePromptValues()
      requestRender()
    })
  }

  // A launcher-seeded first turn (`dsh migrate`/`dsh upgrade`):
  // invoke the named skill exactly as a typed `/skill:<name>` would, once the
  // chat is live and the agent is idle. The launcher sets this only for a fresh
  // session, so there is no prior turn to collide with; invokeSkill reports an
  // unknown skill as a notice.
  if (config.initialSkill !== undefined) invokeSkill(config.initialSkill, '')
  else if (runtime.initialPrompt !== undefined) {
    // Launcher-seeded text is not keyboard input, so `!cmd` inside it must not
    // start a child process; the submit path pre-fills the editor instead.
    acceptingShellLines = false
    try {
      editor.onSubmit(runtime.initialPrompt)
    } finally {
      acceptingShellLines = true
    }
  }

  const formatInboundStatus = (status: InboundSourceStatus): void => {
    if (status.kind === 'webhook') {
      if (status.state === 'started' && status.url !== undefined) appendNotice(messages().notices.webhookStarted(status.url))
      else if (status.state === 'warning') appendNotice(messages().notices.webhookNoSecret, 'warning')
      else if (status.state === 'failed') appendNotice(messages().notices.webhookStartFailed(status.message ?? 'unknown error'), 'warning')
      return
    }
    if (status.kind === 'feishu') {
      if (status.state === 'started') {
        appendNotice(status.transport === 'long-connection'
          ? messages().notices.feishuLongConnectionStarted
          : messages().notices.feishuStarted(status.url ?? ''))
      } else if (status.state === 'warning') {
        appendNotice(status.code === 'no-credentials' ? messages().notices.feishuNoCredentials : messages().notices.feishuNoKey, 'warning')
      } else if (status.state === 'failed') {
        appendNotice(messages().notices.feishuStartFailed(status.message ?? 'unknown error'), 'warning')
      }
      return
    }
    if (status.kind === 'notify-websocket') {
      if (status.state === 'started') appendNotice(messages().notices.notifyWsStarted(status.host ?? 'notification-hub'))
      else if (status.state === 'warning') appendNotice(messages().notices.notifyWsNoToken, 'warning')
      else if (status.state === 'failed') appendNotice(messages().notices.notifyWsStartFailed(status.message ?? 'unknown error'), 'warning')
    }
  }
  const inboundService = getActiveInboundTaskService()
  if (inboundService !== undefined) {
    const appendInboundTask = (task: InboundTask): void => {
      if (task.source === 'webhook') {
        const event = typeof task.metadata?.['event'] === 'string' ? task.metadata['event'] : 'webhook'
        appendNotice(messages().notices.webhookTaskQueued(event, task.id))
        return
      }
      if (task.source === 'feishu') {
        const event = typeof task.metadata?.['event'] === 'string' ? task.metadata['event'] : 'im.message.receive_v1'
        appendNotice(messages().notices.feishuTaskQueued(event, task.id))
        return
      }
      if (task.source === 'notify-websocket') {
        appendNotice(messages().notices.notifyWsTaskQueued(task.title ?? 'notification', task.id))
      }
    }
    for (const status of inboundService.status()) formatInboundStatus(status)
    const unsubscribeInbound = inboundService.subscribe((event) => {
      if (disposed) return
      if (event.type === 'source') formatInboundStatus(event.status)
      else appendInboundTask(event.task)
    })
    const detachInboundSink = inboundService.attachSink((task) => {
      if (disposed) return false
      return automation.enqueue(task.prompt, task)
    })
    sessionCleanups.push({
      label: 'inbound task service',
      run: () => {
        unsubscribeInbound()
        detachInboundSink()
      },
    })
    onAutomationTurnEnd = (completion) => {
      if (!isInboundTask(completion.meta)) return
      const task = completion.meta
      const fallback = (): void => {
        if (completion.outcome === 'completed') notifyTurnComplete(completion.answer)
      }
      if (completion.outcome === 'completed' && completion.turn !== undefined) {
        skipCompletionNotifyTurns.add(completion.turn)
      }
      void inboundService.completeTask(task, completion.outcome, completion.answer)
        .then((result) => { if (!result.routed) fallback() })
        .catch(() => { fallback() })
    }
  }

  return {
    async dispose(): Promise<void> {
      detachListeners()
      await runSessionCleanups()
      await shutdown(false)
      await Promise.all([
        commandFiber.dispose(),
        fileReferencePromptFiber.dispose(),
      ])
    },
  }
}

/**
 * Open the pi-tui channel once its configured agent exists.
 *
 * @param ctx - Context supplying the agent registry, tools, and event stream.
 * @param config - Target agent and presentation configuration.
 * @param runtime - Terminal and process-exit boundary.
 */
export function mountTui(ctx: Context, config: Config, runtime: TuiRuntime): void {
  const sessionId = SessionId(config.sessionId ?? 'main')
  const label = String(sessionId)
  const isTarget = (agentId: SessionId): boolean => matchesConfiguredIdentity(label, String(agentId))
  const matchesTuiIdentity = (agent: Agent): boolean => isTarget(agent.id)
  let settled = false
  /** The channel on screen and the session it drives; replaced by `/new`. */
  let mounted: TuiController | undefined
  let mountedAgent: Agent | undefined
  let mountedHandle: AgentHandle | undefined
  let switching = false
  /** Launcher-seeded first turn applies to the boot mount only, never a swap. */
  let pendingInitialSkill = config.initialSkill
  let pendingInitialPrompt = runtime.initialPrompt

  /**
   * Put one live agent on screen. The caller owns `handle`, if any: the
   * configured boot agent belongs to the loop, a `/new` agent to this mount.
   */
  const present = (agent: Agent, handle?: AgentHandle): void => {
    mountedAgent = agent
    mountedHandle = handle
    const mountConfig = pendingInitialSkill === undefined ? config : { ...config, initialSkill: pendingInitialSkill }
    pendingInitialSkill = undefined
    mounted = createTuiChat(ctx, mountConfig, {
      ...runtime,
      initialPrompt: pendingInitialPrompt,
      // In-process `/new` and live-session resume: the host owns agent creation
      // and the channel swap, so the chat only asks and keeps its boundary.
      newSession: () => replaceSession(),
      adoptSession: target => adoptSession(target),
      forkSession: options => forkSession(options),
    }, agent.id)
    pendingInitialPrompt = undefined
    // The host row's `/dsh` probes read one in-process record of what the
    // terminal actually mounted. Hub, settings sections and the stats scene
    // live in the terminal extension surface and are not mounted yet.
    setContributionState({ active: true, themes: 1, hub: true, footer: true, settings: 0, completion: true, scene: true })
  }
  /**
   * Move the terminal onto another live agent: checkpoint the conversation
   * being left, tear its channel down without exiting, mount the next one, and
   * only then dispose the previous session (if this mount owns it). A failure
   * after teardown puts the previous channel back.
   * @param nextAgent - live agent to mount.
   * @param nextHandle - disposal capability for `nextAgent`, when this mount owns it.
   * @returns resolution once the replacement is on screen.
   */
  const swapTo = async (nextAgent: Agent, nextHandle?: AgentHandle): Promise<void> => {
    const previous = mounted
    const previousAgent = mountedAgent
    const previousHandle = mountedHandle
    if (previous === undefined || previousAgent === undefined) throw new Error('no conversation is mounted')
    await checkpointSessionCache(ctx, previousAgent.session, ctx.logger)
    mounted = undefined
    mountedAgent = undefined
    mountedHandle = undefined
    try {
      await previous.dispose()
      resetContributionState()
      present(nextAgent, nextHandle)
    } catch (error: unknown) {
      // The old channel is gone but the new one did not land: restore the
      // previous conversation rather than leave the terminal blank.
      if (mounted === undefined) {
        try {
          present(previousAgent, previousHandle)
        } catch (remountError: unknown) {
          ctx.logger.warn(`ui-tui: could not restore the previous session after a failed swap: ${errorChain(remountError)}`)
        }
      }
      throw error
    }
    if (previousHandle !== undefined && previousHandle.agent.id !== nextAgent.id) {
      await previousHandle.dispose().catch((error: unknown) => {
        ctx.logger.warn(`ui-tui: previous session disposal failed: ${errorChain(error)}`)
      })
    }
  }
  /**
   * `/new` in the shipped CLI: create a fresh session through the same factory
   * the loop uses at boot, then swap the channel onto it.
   * @returns resolution once the new conversation is on screen.
   */
  const replaceSession = async (): Promise<void> => {
    if (switching) throw new Error('a new conversation is already starting')
    switching = true
    try {
      const previousAgent = mountedAgent
      if (mounted === undefined || previousAgent === undefined) throw new Error('no conversation is mounted')
      // The same identity shape the loop derives from the configured label, so
      // the new conversation sorts and resumes like every other one.
      const created = await ctx.agents.create({
        sessionId: SessionId(`${label}-session-${randomUUID()}`),
        meta: { cwd: previousAgent.session.header.cwd ?? process.cwd() },
      })
      try {
        await swapTo(created.agent, created)
      } catch (error: unknown) {
        await created.dispose().catch((disposeError: unknown) => {
          ctx.logger.warn(`ui-tui: abandoned /new session disposal failed: ${errorChain(disposeError)}`)
        })
        throw error
      }
    } finally {
      switching = false
    }
  }
  /**
   * `/fork` and `/rewind`: seed a fresh session from a turn-closed slice of
   * this log, then swap the channel onto it. The source session is untouched
   * and stays resumable.
   * @param options - inclusive boundary to copy, and the child's title.
   * @returns resolution once the child conversation is on screen.
   */
  const forkSession = async (options: { boundary?: number; title?: string }): Promise<void> => {
    if (switching) throw new Error('another conversation switch is already running')
    const source = mountedAgent
    if (mounted === undefined || source === undefined) throw new Error('no conversation is mounted')
    // Throws a user-facing reason when the cut is empty or ends inside a turn.
    const seed = forkSeed(source.session.snapshotEvents(), options.boundary)
    const route = source.model.current()
    switching = true
    try {
      const created = await ctx.agents.create({
        sessionId: SessionId(`${label}-session-${randomUUID()}`),
        seed,
        inheritedEventCount: SessionLogOffset(seed.length),
        meta: {
          cwd: source.session.header.cwd ?? process.cwd(),
          parentSession: source.id,
          isSeeded: true,
        },
        ...route === undefined ? {} : {
          agentOptions: {
            provider: route.provider,
            model: route.model,
            ...route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort },
          },
        },
      })
      try {
        if (options.title !== undefined) {
          const titles = ctx.get('sessionTitle')
          try {
            titles?.rename(created.agent.session, options.title)
          } catch (error: unknown) {
            ctx.logger.warn(`ui-tui: fork title failed: ${errorChain(error)}`)
          }
        }
        await swapTo(created.agent, created)
      } catch (error: unknown) {
        await created.dispose().catch((disposeError: unknown) => {
          ctx.logger.warn(`ui-tui: abandoned fork disposal failed: ${errorChain(disposeError)}`)
        })
        throw error
      }
    } finally {
      switching = false
    }
  }
  /**
   * `/resume` on a session that is already live here (the boot agent, or one
   * `/new` created): move the channel onto it instead of restarting.
   * @param target - live session identity selected in the picker.
   * @returns resolution once that conversation is on screen.
   */
  const adoptSession = async (target: SessionId): Promise<void> => {
    if (switching) throw new Error('another conversation switch is already running')
    const agent = ctx.agents.get(target)
    if (agent === undefined) throw new Error(`session "${target}" is not live in this runtime`)
    if (agent === mountedAgent) return
    switching = true
    try {
      await swapTo(agent)
    } finally {
      switching = false
    }
  }
  const fail = (error: unknown): void => {
    if (settled) return
    settled = true
    runtime.terminal.write(displayText(`ui-tui: session "${sessionId}" failed to start: ${errorChain(error)}\n`))
    runtime.exit(1)
  }
  ctx.effect(() => () => {
    const controller = mounted
    const handle = mountedHandle
    mounted = undefined
    mountedAgent = undefined
    mountedHandle = undefined
    resetContributionState()
    void controller?.dispose().catch((error: unknown) => {
      ctx.logger.warn(`ui-tui: terminal dispose failed: ${errorChain(error)}`)
    })
    void handle?.dispose().catch((error: unknown) => {
      ctx.logger.warn(`ui-tui: agent handle dispose failed: ${errorChain(error)}`)
    })
  }, 'ui-tui')

  const boot = async (): Promise<void> => {
    const resume = process.env.DSH_RESUME_SESSION || undefined
    const existing = resume === undefined
      ? ctx.agents.list().find(agent => matchesTuiIdentity(agent))
      : ctx.agents.get(SessionId(resume)) ?? ctx.agents.list().find(agent => matchesTuiIdentity(agent))
    if (existing !== undefined) {
      if (settled) return
      settled = true
      present(existing)
      return
    }
    const handle = await bootAgent(ctx, label, resume)
    if (settled) { await handle.dispose(); return }
    settled = true
    present(handle.agent, handle)
  }
  void boot().catch(fail)
}

/** Upper bound one chat resource gets to close before a swap moves on. */
const SESSION_CLEANUP_TIMEOUT_MS = 2_000

const ROOT_DISPOSE_TIMEOUT_MS = 5_000

/**
 * Dispose the whole application before process exit, with a bounded fallback.
 * @param ctx - The TUI plugin context whose root owns sibling resources.
 * @param code - Process status to report.
 * @param exit - Exit boundary, replaceable by tests.
 */
export function disposeRootAndExit(
  ctx: Context,
  code: number,
  exit: (status: number) => void = (status) => { process.exit(status) },
): void {
  let exited = false
  const exitOnce = (): void => {
    if (exited) return
    exited = true
    exit(code)
  }
  const timeout = setTimeout(exitOnce, ROOT_DISPOSE_TIMEOUT_MS)
  void ctx[Context.root].fiber.dispose().then(
    () => { clearTimeout(timeout); exitOnce() },
    () => { clearTimeout(timeout); exitOnce() },
  )
}

/** Cordis entry point using the process terminal; explicit TUI composition requires a TTY pair. */
/* v8 ignore start -- production process wiring; fake-terminal tests cover mountTui/createTuiChat,
   and apps/cli PTY smokes cover the real entry */
export function apply(ctx: Context, config: Config): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('ui-tui: both stdin and stdout must be TTYs; use dsh-pi -p or dsh-pi headless for non-interactive runs')
  }
  // Truecolor is a terminal capability, so detect it here at the process
  // boundary from COLORTERM; an explicit theme value still wins.
  const truecolor = config.theme?.truecolor ?? ['truecolor', '24bit'].includes(process.env.COLORTERM ?? '')
  const resumeHost = ctx.get('tuiResumeHost')
  const goodbyeMessage = ctx.get('tuiGoodbyeMessage')
  // The launcher seeds a guided fresh session's first turn through this key; a
  // config value still wins. Consumed in createTuiChat via config.initialSkill.
  const initialSkill = config.initialSkill ?? ctx.get('tuiInitialSkill')
  // The person's own `/settings` choices layer over the profile row.
  const settings: TuiSettings = readTuiSettings(settingsFilePath())
  setLocale(resolveLocale(settings.lang))
  const layered = mergeTuiSettings(config, settings)
  const initialPrompt = process.env.DSH_PI_INITIAL_PROMPT
  delete process.env.DSH_PI_INITIAL_PROMPT
  // The host writes successful account catalog refreshes to the same terminal
  // the TUI draws on. Drop only that diagnostic, not stderr or the refresh itself.
  ctx.effect(() => {
    const original = console.error
    const filtered = (...args: unknown[]): void => {
      if (args.length === 2 && args[0] === '[llm-deepseek-account]' && typeof args[1] === 'string'
        && /^model listing from \S+ loaded \d+ model\(s\), skipped \d+ row\(s\)$/u.test(args[1])) return
      original.apply(console, args)
    }
    console.error = filtered
    return () => { if (console.error === filtered) console.error = original }
  }, 'ui-tui: quiet account catalog refresh')
  mountTui(ctx, Object.assign(
    {},
    layered,
    { theme: Object.assign({}, layered.theme, { truecolor }) },
    initialSkill === undefined ? {} : { initialSkill },
    process.env.DSH_PI_HIDE_THINKING === '1' ? { showReasoning: false } : {},
  ), {
    // Keep saved transcript and shell lines across full redraws and resizes.
    terminal: new ScrollbackSafeTerminal(),
    exit: (code) => { disposeRootAndExit(ctx, code) },
    initialPrompt,
    ...resumeHost === undefined ? {} : { handoffResume: (sessionId, cwd) => resumeHost.handoff(sessionId, cwd) },
    ...goodbyeMessage === undefined ? {} : { goodbyeMessage },
  })
}
/* v8 ignore stop */
