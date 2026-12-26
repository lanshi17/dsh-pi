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
import { homeDirectory } from '../../shared/text/utils.js'
import { workspaceDataDir, workspaceDataPath } from '../../shared/config/data-paths.js'
import { getService } from '../../shared/contracts/services.js'
import { executeSaveCommand } from '../chat/commands/save-command.ts'
import { executeWorktreeCommand } from '../chat/commands/worktree-command.ts'
import { createHostCommands } from '../chat/commands/host-commands.ts'
import { openAuxiliaryModelEditor } from '../chat/settings/auxiliary-model-panel.ts'
import { createProviderCommands } from '../chat/commands/provider-command.ts'
import { createThemeCommands } from '../chat/commands/theme-command.ts'
import { createCollabCommands } from '../chat/commands/collab-command.ts'
import { createStatsCommands } from '../chat/commands/stats-command.ts'
import { createQueueCommands } from '../chat/commands/queue-command.ts'
import { createBackgroundCommands } from '../chat/commands/background-command.ts'
import { createShellLineRunner } from '../chat/composer/shell-line-runner.ts'
import { createHostInfoCommands } from '../chat/commands/host-info-commands.ts'
import { createSettingsCommands } from '../chat/commands/settings-command.ts'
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
import { Context, type Fiber, type FiberState } from '@deepseek-ai/cordis'
import { pluginRoot, pluginVersion } from '../../shared/config/version.js'
import { closestMatches, joinChoices } from '../../shared/text/suggest.js'
import { PI_COMPLETION_HINT } from '../../shared/text/pi-grammar.js'
import type { TuiHotkey, TuiSlashCommand } from '../extension/types.ts'
import { TuiExtensionService } from '../extension/service.ts'
import { loadPrompt } from '../../shared/text/prompts.js'
import { PI_AI_NAMESPACE } from '../../shared/config/provider-namespaces.js'
import { openOcrSettings } from '../chat/settings/ocr-settings.js'
import { openWebSearchSettings } from '../chat/settings/web-search-settings.js'
import { lazyModule } from '../core/lazy.ts'
import { HotkeyRegistry } from '../core/hotkey-registry.ts'
import { FULL_PAGE_OVERLAY, openPiHub, openPiStats, openRowsPanel, sectionRow, shortSession, type PanelRow } from '../components/panels.ts'
import {
  assembleContextFor,
  type Agent,
  type AgentHandle,
  type AgentStatus,
  type InboxTarget,
  type ModelSelection,
} from '@deepseek-ai/dsh-agent'
import { AttachmentEditor } from '../chat/composer/attachment-editor.ts'
import {
  lastQueuedUserMessage,
  queuedAttachmentIds,
  queuedPreviewText,
  queuedUserMessages,
  recalledQueueDraft,
  recalledExtraBlocks,
  type QueuedUserMessage,
} from '../chat/session/queue.ts'
import { PendingQueueComponent } from '../components/layout/queue.ts'
import { clearSessionSecrets } from '../../shared/runtime/session-secrets.js'
import type {} from '../../shared/contracts/events.js'
import { redactSecrets } from '../../shared/runtime/secrets.js'
import {
  EXIT_CONFIRM_SETTLE_MS,
  ExitConfirm,
  interruptEvent,
  isInterruptBurst,
  isTerminalReport,
  type CtrlCEvent,
} from '../chat/session/exit-confirm.ts'
import { CommandKey, pointerReport } from '../core/mouse.ts'
import { DoubleEnter } from '../chat/composer/double-enter.ts'
import { parseFileLocation, pathAtPosition } from '../chat/workspace/file-preview.ts'
import type { FilePreview as FilePreviewInstance, PreviewOptions } from '../chat/workspace/file-preview-panel.ts'
import { clipboardIsLocal } from '../core/clipboard.ts'
import { readClipboardImage, readClipboardText } from '../chat/composer/paste-attachments.ts'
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
  type SessionEvent,
  type UserMessage,
} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-data'
import { foldGoal } from '@deepseek-ai/dsh-goal'
import { foldSessionTitle } from '@deepseek-ai/dsh-session-title'
// Type import also declaration-merges the optional `sessionPersistence`
// service onto `Context` so `ctx.get('sessionPersistence')` is typed.
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { SessionQueryEngine } from '@deepseek-ai/dsh-session-query'
import { renderSkillContent, type SkillRegistry } from '@deepseek-ai/dsh-skill'
import {
  TuiExtensionServiceImpl,
  TuiOverlayManager,
} from '../extension/overlay-manager.ts'
import { PromptPredictor } from '../chat/composer/prompt-prediction.ts'

import {
  parseTuiPromptTemplate,
  renderTuiPromptTemplate,
  type TuiPromptValueHandle,
} from '../core/prompt.ts'
import type {
  TuiOverlayRequest,
  TuiOverlaySession,
  TuiTheme,
} from '../extension/types.ts'
import { displayInlineText, displayText } from '../core/text.ts'
import { ThemedTUI } from './color-scheme.ts'
import { InlineFrames } from '../components/transcript/inline-frames.ts'
import { FullscreenLayout } from '../components/layout/fullscreen-layout.ts'
import { accentOverride, brandText, createPalette, markdownTheme, parseHexColor, renderPalette, editorTheme, setAccentOverride, type PaletteFlavor } from '../core/theme.ts'
import { contentText, transcriptUserText } from '../components/transcript/content.ts'
import { ChildActivity } from '../components/transcript/child-activity.ts'
import {
  cacheHitRate,
  formatTokens,
  recordEventUsage,
  sessionTokens,
} from '../core/tokens.ts'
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
  StepTimingTracker,
  TIMING_BUCKET_GLYPHS,
  type TimingBucket,
  type StepPosition,
} from '../core/timing.ts'
import {
  DEFAULT_INIT_SKILL,
  DEFAULT_INPUT_PLACEHOLDER,
  DEFAULT_LEFT_PROMPT,
  DEFAULT_RIGHT_PROMPT,
  resolveTuiConfig,
  type Config,
} from '../core/config.ts'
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
} from '../components/transcript/transcript.ts'
import { toolCallLabel } from '../components/transcript/tool-label.ts'
import {
  compactTargetLabel,
  DetailsDialog,
  ConfirmPrompt,
  FindPrompt,
  formatDiagnosticNumber,
  formatDiagnosticTime,
  PromptContextComponent,
  targetLabel,
  type DetailsSelection,
} from '../components/dialogs/dialogs.ts'
import type { AuxiliaryTaskId } from '../../shared/contracts/provider-options.js'
import { SKILL_COMMAND_PREFIX } from '../chat/workspace/skill-invocation.ts'
import { ReferenceAutocompleteProvider } from '../chat/composer/autocomplete.ts'
import {
  currentPermissionPreset,
  nextPermissionPreset,
  permissionPresetCompletions,
  type PermissionPresetsLike,
} from '../chat/settings/permissions.ts'
import { searchTranscript } from '../chat/workspace/search.ts'
import { FIND_ROLES, parseFindRequest, type FindRole } from '../chat/workspace/find-request.ts'
import { assistantAnswerAt, assistantAnswerText, classifyMultiplexer, clipboardFacts, clipboardSequences, codeExtension, codeLanguages, MAX_CLIPBOARD_CHARS, nativeClipboardCommands, normalizeLanguage, recordAssistantAnswer, selectCodeBlock, writeTmuxClipboard } from '../core/clipboard.ts'

import { subagentTargetCompletions, type SubagentCompletionRow } from '../chat/composer/agent-completions.ts'
import type { StatusReport } from '../core/status-report.ts'
import { turnViewRange, withinTurnView, type TurnViewRange } from '../chat/session/turn-view.ts'

import { pathArgumentCompletions } from '../chat/composer/path-completion.ts'
import { filterPromptHistory, PromptHistory, promptHistoryPosition, rememberPrompt } from '../chat/composer/prompt-history.ts'
import { eventsAfterSeq, lastSeq } from '../chat/session/window.ts'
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
} from '../core/slash.ts'
import { formatSkillRows, parseSkillRequest, searchSkills } from '../chat/marketplace/skill-search.ts'
import { CommandHelpComponent } from '../components/dialogs/help.ts'
import { createTranscriptScrollState, ScrollIndicator, TranscriptViewport, underlineTextInStyledLine } from '../components/transcript/transcript-viewport.ts'
import { SidePanel, SplitTranscript } from '../components/layout/side-panel.ts'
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
} from '../core/helpers.ts'
import {
  createModelController,
  type ModelController,
} from '../chat/commands/model-command.ts'
import { createQuestionQueue } from '../chat/session/questions.ts'
import { checkpointSessionCache } from '../chat/session/checkpoint.ts'
import { handoffFileFromEnv, writeRestoreHandoff, writeResumeHandoff, writeUpdateHandoff } from '../chat/session/handoff.ts'
import { openDataCenter } from '../chat/settings/data-center.ts'
import { runSessionSecretsCommand } from '../chat/session/session-secrets.ts'
import { installPause } from '../chat/session/pause.ts'
import { ChatAutomation } from '../chat/automation/automation.ts'
import { GoalInterview } from '../chat/session/guided-goal.ts'
import { registerCommitRecorder, parseCommitRequest, draftCommitMessage } from '../chat/git/commit.ts'
import { executeUpdateCommand, updateCheckEnv } from '../chat/commands/update.ts'
import { startNewSession } from '../chat/session/new-session.ts'
import { familyEntries, familyRows, rewindBoundary, turnChoices } from '../chat/session/session-family.ts'
import { clockLabel, RECAP_PROMPT, timelineRows, tipLines, tokenSummary } from '../chat/session/session-views.ts'

import { createGitRunner, GitError, gitViewRows, parseGitRequest } from '../chat/git/git.ts'
import { watchGitBranch } from '../chat/git/git-branch.ts'
import { createUrlOpener, lastSessionLink } from '../chat/workspace/links.ts'
import { withSuspendedUi } from '../chat/session/suspend.ts'
import { askSideQuestion, recentConversation, SIDE_QUESTION_TIMEOUT_MS } from '../chat/session/side-question.ts'
import { retryablePrompt } from '../chat/session/retry.ts'
import { reloadPlugins } from '../chat/marketplace/reload-plugins.ts'
import { planModeActive } from '../core/plan-mode.ts'
import { setupRows } from '../chat/host/setup.ts'
import { latestTodos, todoRows } from '../core/todo.ts'
import type { ChangelogView } from '../chat/commands/changelog.ts'
import type { ScreenRecorder } from '../chat/automation/recorder.ts'
import { currentLocale, isLocale, LOCALES, messages, panelName, setLocale, type Locale } from '../core/i18n.ts'
import { terminalSetupLines } from '../chat/settings/host-views.ts'
import { isPinnableId, pinSession, pinsFilePath, unpinSession } from '../chat/workspace/pins.ts'
import { createResumeController } from '../chat/session/resume.ts'
import {
  settingsFilePath,
  writeTuiSettings,
} from '../core/settings-file.ts'
import {
  openSettingsCenter,
  type SettingsCenterTabId,
} from '../chat/settings/settings-center.ts'
import type { TuiResumeHost, TuiRuntime } from '../core/runtime.ts'
import { ScrollbackSafeTerminal, createScreenController } from '../core/screen.ts'
import { WorkspaceFileSearch } from '../chat/composer/file-autocomplete.ts'
import type { MainSessionIdentity, PreparedSkillInvocation, TuiController } from './contracts.ts'
import { createSubmissionHandler, type RecalledQueue } from './submission.ts'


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
const worktreeModule = lazyModule(() => import('../chat/git/worktree.ts'))
const filePreviewModule = lazyModule(() => import('../chat/workspace/file-preview-panel.ts'))
const localFilesModule = lazyModule(() => import('../chat/workspace/local-file.ts'))
const moveModule = lazyModule(() => import('../chat/workspace/move.ts'))
const costModule = lazyModule(() => import('../../shared/runtime/cost.ts'))
const joinModule = lazyModule(() => import('../chat/host/join.ts'))
const contextActions = lazyModule(() => import('../chat/session/context-actions.ts'))
const changelogModule = lazyModule(() => import('../chat/commands/changelog.ts'))
const hotkeysModule = lazyModule(() => import('../chat/composer/hotkeys.ts'))
const recorderModule = lazyModule(() => import('../chat/automation/recorder.ts'))
const marketplaceModule = lazyModule(() => import('../chat/marketplace/marketplace.ts'))
const pluginMarketplaceModule = lazyModule(() => import('../chat/marketplace/plugin-marketplace.ts'))
const dshPluginMarketModule = lazyModule(() => import('../chat/marketplace/dsh-plugin-market.ts'))
const sessionMarkdownModule = lazyModule(() => import('../chat/session/session-markdown.ts'))
const sessionJsonlModule = lazyModule(() => import('../chat/session/session-jsonl.ts'))
const sessionJsonModule = lazyModule(() => import('../chat/session/session-json.ts'))
const saveRequestModule = lazyModule(() => import('../chat/session/save-request.ts'))
const copyRequestModule = lazyModule(() => import('../chat/composer/copy-request.ts'))
const contextModule = lazyModule(() => import('../chat/session/context.ts'))
const statusRowsModule = lazyModule(() => import('../chat/session/status.ts'))
const statusDialogModule = lazyModule(() => import('../components/dialogs/status-info.ts'))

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

export const name = 'ui-tui'
export const inject = ['agents', 'sessions', 'commands', 'userQuestions', 'tools', 'llm', 'systemPrompt', 'tokenMeter', 'tuiPrompt', 'jobs', 'goals']

/** Model guidance for path-only file references selected through the TUI. */
export const FILE_REFERENCE_PROMPT = loadPrompt('file-reference')

/**
 * Transcript row standing in for one compacted range. The conversation the
 * compaction replaced stays rendered above it: the marker reports where the
 * model stopped seeing that history, not that the history is gone.
 */
const COMPACTION_MARKER = COMPACTION_MARKER_FROM_HELPERS

/** Upper bound one chat resource gets to close before a swap moves on. */
const SESSION_CLEANUP_TIMEOUT_MS = 2_000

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
  const hooksBridge = ctx.bail('dsh-pi/hooks-settings')
  const customToolsBridge = ctx.bail('dsh-pi/custom-tools')
  const securityBridge = ctx.bail('dsh-pi/security')
  const updateBridge = ctx.bail('dsh-pi/update')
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
      if (disposed) return false
      if (payload.kind === 'text') {
        if (!editor.focused) {
          editor.finishRemotePasteProbe()
          return false
        }
        editor.enterInsertModeAfterPaste()
        editor.pasteText(payload.text)
        editor.finishRemotePasteProbe()
        requestRender()
        return true
      }
      if (editor.focused) editor.enterInsertModeAfterPaste()
      editor.attachPayload(payload)
      editor.finishRemotePasteProbe()
      if (!editor.focused) appendNotice(messages().notices.remotePasteAttached)
      requestRender()
      return true
    }
    terminal.onRemoteFailure = () => {
      editor.finishRemotePasteProbe()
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
  let recalledQueue: RecalledQueue | undefined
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
  let detachedToolCards = new WeakSet<ToolCardComponent>()
  const contextCards = new Set<ContextCardComponent>()
  const liveErrors = new Set<number>()
  let reloadInFlight: 'plugins' | 'config' | undefined
  let committing = false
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
  /** Task-notification transport; `/settings` owns it after mount. */
  let notificationMode: 'off' | 'osc9' | 'bell' = resolved.notify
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
      : editor.vimMode === 'insert' ? palette.dim('[INSERT]') : palette.warning(`[${editor.vimMode.toUpperCase()}]`))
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
  // Keep the cursor row for the draft. Dock only complete shortcuts on pi-tui's rule.
  const composerDivider: Component = {
    invalidate() {},
    render(width) {
      const progressPhase: TimingBucket | undefined = runningStatus !== undefined
        ? activityPhase === 'thinking' || activityPhase === 'responding' || activityPhase === 'tools' ? activityPhase : 'ttft'
        : compacting !== undefined ? 'thinking' : undefined
      if (progressPhase !== undefined && width > 0) {
        const frameTime = process.env.REDUCE_MOTION === '1' ? 0 : now()
        const { frame, color } = activityFrame(activityFlavor, progressPhase, frameTime)
        const chip = ` ${palette.bold(palette[color](frame))} `
        return [renderTopRule({
          width, paddingX: 0, box: inputTheme.symbols.boxRound,
          borderColor: inputTheme.borderColor, accentColor: palette.accent, surfaceColor: palette.text,
          topBorder: { content: chip, width: visibleWidth(chip) },
        })]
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
  const inlineFrames = fullscreenLayout ? undefined : new InlineFrames(ui)
  if (inlineFrames) ui.setFrameProvider(inlineFrames)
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
   * Pull pending messages out of the inbox and into the editor for editing.
   * Removing first means the agent cannot claim an old copy while the user
   * rewrites it; submission then re-delivers it to the same queue boundary.
   * Multiple messages keep their queue order ahead of the existing draft.
   */
  const recallQueuedMessages = (entries: readonly QueuedUserMessage[]): number => {
    if (disposed || entries.length === 0) return 0
    const current = new Map(queuedUserMessages(agent.inbox).map(candidate => [candidate.id, candidate]))
    const recalled: QueuedUserMessage[] = []
    for (const entry of entries) {
      const message = current.get(entry.id)
      if (message === undefined || !agent.inbox.remove(message.id)) continue
      recalled.push(message)
    }
    if (recalled.length === 0) {
      appendNotice(messages().notices.queueGone, 'warning')
      return 0
    }
    if (recalled.length < entries.length) appendNotice(messages().notices.queueGone, 'warning')
    recalledQueue ??= { targets: new Set<InboxTarget>(), extras: [] }
    for (const message of recalled) {
      recalledQueue.targets.add(message.target)
      recalledQueue.extras.push(...recalledExtraBlocks(message.message.content))
    }
    for (const message of recalled) {
      editor.reservePasteIds(queuedAttachmentIds(message.message.content))
    }
    editor.setText(recalledQueueDraft(recalled.map(message => message.text), editor.getText()))
    requestRender()
    appendNotice(recalled.length === 1 && entries.length === 1
      ? messages().notices.queueRecalled
      : messages().notices.queueRecalledMany(recalled.length))
    return recalled.length
  }

  /**
   * Pull one pending message out of the inbox and into the editor for editing.
   * @returns whether the message was still pending and is now in the editor.
   */
  const recallQueuedMessage = (entry: QueuedUserMessage): boolean => recallQueuedMessages([entry]) > 0

  /**
   * Esc while a turn runs: keep pending user messages, cancel the turn, and
   * put those messages back in the editor. Disabled by `escRecallsQueue`.
   */
  const cancelRunningTurn = (): void => {
    if (resolved.escRecallsQueue) {
      const queued = queuedUserMessages(agent.inbox)
      if (queued.length > 0) recallQueuedMessages(queued)
    }
    agent.cancel({ kind: 'user' })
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
        } else if (detachedToolCards.delete(card)) {
          setActivityPhase('tools')
          ensureActivity().add(card)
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
            if (options.live === true) notifyTurnComplete()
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
    detachedToolCards = new WeakSet()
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

  const redrawTranscript = (replayHistory = true): void => {
    selection?.clear()
    transcriptViewport.clearFocus()
    if (replayHistory) inlineFrames?.beginHistoryReplay()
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
    redrawTranscript(false)
    return true
  }

  /** Rebuild the transcript around one turn and show its first row. */
  const showTurnView = (range: TurnViewRange): void => {
    viewRange = range
    lastSearchNeedle = undefined
    transcriptViewport.clearFocus()
    viewStatus.setText(palette.dim(messages().notices.viewingTurn(range.turn)))
    redrawTranscript(false)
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
    appendNotice,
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
    // A palette change leaves the document intact. Replaying it would append
    // another copy of every previously committed row to native scrollback.
    redrawTranscript(false)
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
    redrawTranscript(false)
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
    lastSearchNeedle = query
    const shown = displayInlineText(query)
    const { matches, total } = searchTranscript(agent.session.snapshotEvents(), query, 80, role)
    if (total === 0) {
      appendNotice(messages().notices.noTranscriptMatch(shown, role))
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
      rows, FULL_PAGE_OVERLAY,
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
          const needle = query.trim().replace(/\s+/gu, ' ')
          const at = plain.toLowerCase().indexOf(needle.toLowerCase())
          const focus = at < 0
            ? needle
            : plain.slice(Math.max(0, at - 24), at + needle.length + 24)
          const found = transcriptViewport.scrollToText(focus, query) || transcriptViewport.scrollToText(query)
          if (!found) {
            appendNotice(`Turn ${String(match.turn)} opened, but the matched text is not visible in the transcript.`, 'warning')
          }
          lastSearchNeedle = needle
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
        role === undefined ? messages().pickers.find.title : `${messages().pickers.find.title} · ${role}`,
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
    const pendingCards: { callId: string; card: ToolCardComponent; info: { name: string; callId: string; turn: number } }[] = []
    for (const [callId, card] of toolCards) {
      const info = toolCardInfo.get(card)
      if (info !== undefined) pendingCards.push({ callId, card, info })
    }
    const savedPendingReport = pendingReport
    clearedThroughSeq = lastSeq(agent.session.snapshotEvents())
    redrawTranscript()
    pendingReport = savedPendingReport
    for (const { callId, card, info } of pendingCards) {
      toolCards.set(callId, card)
      allToolCards.add(card)
      toolCardInfo.set(card, info)
      detachedToolCards.add(card)
    }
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
      const toolName = displayInlineText(toolCallLabel(name))
      const label = title === displayInlineText(name) || title === toolName ? toolName : `${title} [${toolName}]`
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
          rows.push(sectionRow(zh ? `第 ${String(entry.turn)} 轮` : `Turn ${String(entry.turn)}`))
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
      view.rows, FULL_PAGE_OVERLAY,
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
      entries.slice(0, 30).map(rowFor), FULL_PAGE_OVERLAY,
      {
        actionLabel: 'insert',
        activate: (controller) => {
          const text = entries[controller.index]
          controller.close()
          if (text === undefined) return
          editor.setText(text)
          recalledQueue = undefined
          requestRender()
        },
        run: (controller) => {
          const text = entries[controller.index]
          controller.close()
          if (text === undefined) return
          editor.setText(text)
          recalledQueue = undefined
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
    openRowsPanel(piPanelDeps, `⬢ ${panelName('localFiles')} · ${String(files.length)}`, files.map(file => ({ text: file })), FULL_PAGE_OVERLAY, {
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
      openRowsPanel(piPanelDeps, `⬢ ${panelName('rewind')} · ${String(choices.length)}`, rows, FULL_PAGE_OVERLAY )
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
      openRowsPanel(piPanelDeps, `⬢ ${panelName('sessionTree')} · ${String(entries.length)}`, rows, FULL_PAGE_OVERLAY )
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
    openRowsPanel(piPanelDeps, contextTitle(report), contextRows(report), FULL_PAGE_OVERLAY )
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
      openRowsPanel(piPanelDeps, view.title, view.rows, FULL_PAGE_OVERLAY )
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
    openRowsPanel(piPanelDeps, `⬢ ${panelName('btw')} · ${answer.model}`, answer.rows, FULL_PAGE_OVERLAY )
  }
  const runBtw = async (rawInput: string): Promise<CommandResult> => {
    const question = rawInput.trim()
    if (question === '') {
      if (!sideAnswers.length) return { kind: 'success', text: messages().notices.btwEmpty }
      const answers = sideAnswers.slice()
      openRowsPanel(piPanelDeps, `⬢ ${panelName('btw')} · ${answers.length}`,
        answers.map(entry => ({ text: entry.question })), FULL_PAGE_OVERLAY, {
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
      openRowsPanel(piPanelDeps, title, rows, FULL_PAGE_OVERLAY, {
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
    }, false), FULL_PAGE_OVERLAY )
    return { kind: 'success' }
  }

  const hostCommands = createHostCommands({
    ctx,
    cwd,
    agent,
    piPanelDeps,
    hooks: hooksBridge,
    customTools: customToolsBridge,
    security: securityBridge,
    appendNotice,
  })

  const dshPluginSearchDeps = () => ({
    panel: piPanelDeps,
    confirm: openConfirm,
    notice: appendNotice,
    report: appendTranscript,
  })
  const openOnlinePluginSearch = async (query: string): Promise<void> => {
    const { openDshPluginSearch } = await dshPluginMarketModule()
    openDshPluginSearch(dshPluginSearchDeps(), query)
  }
  const promptOnlinePluginSearch = async (): Promise<void> => {
    const { promptDshPluginSearch } = await dshPluginMarketModule()
    promptDshPluginSearch(dshPluginSearchDeps())
  }

  /** `/marketplace`: open the plugin marketplace and manage external packages. */
  const runMarketplace = async (rawInput: string): Promise<CommandResult> => {
    const {
      parseMarketplaceRequest,
      profileCommand,
      profileCommandReport,
    } = await marketplaceModule()
    const request = parseMarketplaceRequest(rawInput)
    if ('error' in request) return { kind: 'error', text: request.error }
    if (request.verb === 'list') {
      const { openPluginMarketplace } = await pluginMarketplaceModule()
      openPluginMarketplace(piPanelDeps, appendNotice, {
        searchOnline: () => { void promptOnlinePluginSearch() },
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
        openRowsPanel(piPanelDeps, `⬢ ${panelName('marketplace')} · ${String(indexes.length)}`, rows, FULL_PAGE_OVERLAY )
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
      void openOnlinePluginSearch(request.text)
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

  const { runCollab, currentCollabUrl } = createCollabCommands({
    ctx,
    agent,
    cwd,
    columns: () => runtime.terminal.columns,
    planMode: () => planActive,
    sessionTitle: () => sessionTitle,
    transcriptLines: width => chat.render(width),
    isDisposed: () => disposed,
    registerCleanup: cleanup => { sessionCleanups.push(cleanup) },
  })

  const { runBg, hasRunningJobs } = createBackgroundCommands({
    enabled: resolved.background,
    cwd,
    piPanelDeps,
    isDisposed: () => disposed,
    appendTranscript,
    requestRender,
    registerCleanup: cleanup => { sessionCleanups.push(cleanup) },
  })

  /**
   * Shell lines are a keyboard affordance: a launcher-seeded prompt is text
   * nobody typed at the prompt, so it may not start a child process.
   */
  let acceptingShellLines = true

  const runShellLine = createShellLineRunner({
    ctx,
    sessionId: () => String(agent.session.id),
    cwd,
    palette,
    overlayManager,
    terminalRows: () => runtime.terminal.rows,
    terminalColumns: () => runtime.terminal.columns,
    maxToolOutputLines: resolved.maxToolOutputLines,
    addTranscriptChild: component => { chat.addChild(component) },
    requestRender,
    isDisposed: () => disposed,
    registerCleanup: cleanup => { sessionCleanups.push(cleanup) },
  })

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
    openRowsPanel(piPanelDeps, `⬢ ${panelName('todo')} · ${String(todos.length)}`, todoRows(todos), FULL_PAGE_OVERLAY )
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

  const { runStats } = createStatsCommands({
    agent,
    tokens,
    piPanelDeps,
    isDisposed: () => disposed,
    registerCleanup: cleanup => { sessionCleanups.push(cleanup) },
  })

  const runQueue = createQueueCommands({
    agent,
    piPanelDeps,
    isDisposed: () => disposed,
    appendNotice,
    recallQueuedMessage,
  })

  /** `/hotkeys`: every bound shortcut, grouped and localized. */
  const showHotkeys = async (): Promise<CommandResult> => {
    const { hotkeyRows } = await hotkeysModule()
    openRowsPanel(piPanelDeps, `⬢ ${messages().hotkeys.title}`, hotkeyRows([...messages().hotkeys.groups, ...hotkeyRegistry.groups()]), FULL_PAGE_OVERLAY )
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
    openRowsPanel(piPanelDeps, `⬢ ${panelName('changelog')} · ${String(result.releases)}`, result.rows, FULL_PAGE_OVERLAY )
    return { kind: 'success' }
  }

  /** `/join`: check a shared viewer link, then hand it to the browser. */
  const runJoin = async (rawInput: string): Promise<CommandResult> => {
    const argument = rawInput.trim()
    if (argument === '') {
      const url = currentCollabUrl()
      return { kind: 'success', text: url === undefined ? messages().notices.joinNoLocal : `Collab link: ${url}` }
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
    openRowsPanel(piPanelDeps, `⬢ ${panelName('timeline')} · ${String(choices.length)}`, timelineRows(choices, clockLabel), FULL_PAGE_OVERLAY, {
      actionLabel: 'view',
      activate: (controller) => {
        const choice = choices[controller.index]
        controller.close()
        if (choice !== undefined) runView(String(choice.turn))
      },
    })
    return { kind: 'success' }
  }

  const {
    readTuiSettingsSnapshot,
    applyTuiSetting,
    hostSettingsEntries,
    runSettings,
    runActivity,
  } = createSettingsCommands({
    ctx,
    resolved,
    piPanelDeps,
    openConfirm,
    appendNotice,
    requestRender,
    promptPredictor,
    getAutoPreview: () => autoPreview,
    setAutoPreview: value => { autoPreview = value },
    getNotificationMode: () => notificationMode,
    setNotificationMode: value => { notificationMode = value },
    getActivityFlavor: () => activityFlavor,
    setActivityFlavor: value => { activityFlavor = value },
    getShowReasoning: () => showReasoning,
    setShowReasoning: value => { setReasoning(value) },
    getVimEnabled: () => editor.vimEnabled,
    setVimEnabled: value => {
      editor.setVimEnabled(value)
      appendNotice(value
        ? 'Vim mode on. Esc returns to normal; i/a/I/A/o/O insert; h j k l w b 0 $ x X d d D C u G g g.'
        : 'Vim mode off. The editor uses its default keybindings.')
    },
    currentFlavor: () => currentFlavor,
    applyThemeFlavor,
    switchLanguage,
  })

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

  const {
    runProvider,
    showProviders,
    openProviderPicker,
    editProvider,
    openProviderKeyPrompt,
    presetForRoute,
    configuredProviderPresets,
  } = createProviderCommands({
    ctx,
    agent,
    palette,
    overlayManager,
    piPanelDeps,
    providers: ctx.bail('dsh-pi/providers'),
    openConfirm,
    appendNotice,
    requestRender,
    selectRoute: (provider, model) => modelController.selectRoute(provider, model),
  })

  const {
    showTeam,
    showBalance,
    showMcp,
    showPlugins,
    showPresets,
    showWorkspaces,
    readSandbox,
    showSandbox,
    showDirs,
    showJobs,
    showTrace,
  } = createHostInfoCommands({
    ctx,
    agent,
    cwd,
    piPanelDeps,
    isDisposed: () => disposed,
    appendNotice,
    sessionQueryService,
  })

  /** Configure the shared auxiliary model or one built-in task preference row. */
  const openAuxiliaryModels = (task?: AuxiliaryTaskId): Promise<void> => openAuxiliaryModelEditor({
    ctx,
    agent,
    piPanelDeps,
    appendNotice,
    requestRender,
    isDisposed: () => disposed,
  }, task)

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

  const { runTheme } = createThemeCommands({
    piPanelDeps,
    colorEnabled: resolved.theme.color,
    currentFlavor: () => currentFlavor,
    applyThemeFlavor,
    appendNotice,
  })

  const showStatus = async (signal: AbortSignal, mode: 'panel' | 'print'): Promise<void> => {
    const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent, signal))
    /* v8 ignore next -- disposal during the awaited assembly is covered by command-owner teardown tests. */
    if (disposed) return
    const zh = currentLocale() === 'zh'
    const t = (en: string, cn: string) => zh ? cn : en
    const systemPrompt = displayText(renderPrompt(assembly))
    const toolNames = assembly.tools.map(tool => displayText(tool.name))
    const events = agent.session.snapshotEvents()
    const latestActivity = events.at(-1)?.time ?? agent.session.header.createdAt
    const usedContext = Math.max(0, Math.round(ctx.tokenMeter.measure(agent.session).totalTokens))
    const contextWindow = modelController.contextWindow()
    const contextPercent = contextWindow === undefined ? undefined : Math.round(usedContext / contextWindow * 100)
    const contextSummary = contextWindow === undefined
      ? zh
        ? `已用 ${formatDiagnosticNumber(usedContext)} · 容量未知`
        : `${formatDiagnosticNumber(usedContext)} used · capacity unknown`
      : `${formatDiagnosticNumber(usedContext)} / ${formatDiagnosticNumber(contextWindow)}`
    const rate = cacheHitRate(tokens)
    const turns = events.filter(event => event.type === 'turn/start').length
    const steps = events.filter(event => event.type === 'step/start').length
    const toolCalls = events.filter(event => event.type === 'tool/call').length
    const selection = currentSelection()
    const model = selection === undefined ? t('unset', '未设置') : displayText(targetLabel(selection))
    const effort = selection === undefined
      ? t('unset', '未设置')
      : selection.reasoningEffort === undefined
        ? t('default', '默认')
        : displayText(selection.reasoningEffort)
    const report: StatusReport = {
      identity: [
        { label: t('Session', '会话'), value: displayText(agent.session.id) },
        { label: t('Title', '标题'), value: displayText(sessionTitle ?? t('untitled', '未命名')) },
        { label: t('Directory', '工作区'), value: displayText(cwd) },
        { label: t('Created', '创建于'), value: formatDiagnosticTime(agent.session.header.createdAt) },
        { label: t('Active', '最近活跃'), value: formatDiagnosticTime(latestActivity) },
      ],
      context: {
        label: t('Context window', '上下文窗口'),
        summary: contextSummary,
        ...contextPercent === undefined ? {} : { percentText: `${String(contextPercent)}%`, percent: contextPercent },
      },
      groups: [
        {
          heading: t('Provider', '供应商'),
          layout: 'fields',
          fields: [
            { label: t('Model', '模型'), value: model },
            { label: t('Effort', '推理档位'), value: effort },
            {
              label: t('Reasoning phase', '推理阶段提示'),
              value: showReasoning ? t('shown', '显示') : t('hidden', '隐藏'),
            },
          ],
        },
        {
          heading: t('Modes', '模式'),
          layout: 'fields',
          fields: [
            {
              label: t('Agent', '代理'),
              value: agent.status === 'running' ? t('running', '运行中') : t('idle', '空闲'),
            },
            {
              label: t('Mode', '模式'),
              value: planActive
                ? t('plan (exit_plan_mode presents the plan for approval)', '规划模式（exit_plan_mode 提交审批）')
                : t('execute', '执行模式'),
            },
          ],
        },
        {
          heading: t('Activity', '活动'),
          layout: 'stats',
          fields: [
            { label: t('Events', '事件'), value: formatDiagnosticNumber(events.length) },
            { label: t('Turns', '轮次'), value: formatDiagnosticNumber(turns) },
            { label: t('Steps', '步骤'), value: formatDiagnosticNumber(steps) },
            { label: t('Tool calls', '工具调用'), value: formatDiagnosticNumber(toolCalls) },
          ],
        },
        {
          heading: t('Tokens', '用量'),
          layout: 'stats',
          fields: [
            { label: t('Input', '输入'), value: formatDiagnosticNumber(tokens.input) },
            { label: t('Output', '输出'), value: formatDiagnosticNumber(tokens.output) },
            { label: t('Total', '合计'), value: formatDiagnosticNumber(tokens.input + tokens.output) },
          ],
        },
        {
          heading: t('KV cache', 'KV 缓存'),
          layout: 'stats',
          fields: [
            { label: t('Cache read', '读取'), value: formatDiagnosticNumber(tokens.cacheRead) },
            { label: t('Cache write', '写入'), value: formatDiagnosticNumber(tokens.cacheWrite) },
            { label: t('Hit rate', '命中率'), value: rate === undefined ? t('n/a', '无') : `${String(rate)}%` },
          ],
        },
      ],
      systemPrompt: {
        heading: t('System prompt', '系统提示词'),
        text: systemPrompt,
        empty: t('(empty)', '（空）'),
      },
      tools: {
        heading: t('Registered tools', '已注册工具'),
        names: toolNames,
        empty: t('(none)', '（无）'),
      },
    }
    const { statusReportLines } = await statusRowsModule()
    if (mode === 'print') {
      chat.addChild(new Spacer(1))
      chat.addChild(new Text(palette.bold(palette.accent('Session status')), 0, 0))
      chat.addChild(new Text(statusReportLines(report).join('\n'), 0, 0))
      requestRender()
      return
    }
    const { StatusInfoDialog } = await statusDialogModule()
    overlayManager.open({
      create: host => new StatusInfoDialog({
        palette,
        report,
        strings: {
          title: `⬢ ${panelName('sessionStatus')}`,
          footer: t('↑/↓ PgUp/PgDn scroll · Esc close', '↑/↓ PgUp/PgDn 滚动 · Esc 关闭'),
        },
        cancel: () => { host.close() },
        availableRows: () => Math.max(8, host.viewport.rows - 2),
      }),
      options: { width: '80%', minWidth: 64, maxHeight: '100%', anchor: 'center', margin: 1 },
    })
    requestRender()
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
                    const subagents = getService<{ listDescendants(agentId: string): Promise<readonly SubagentCompletionRow[]> }>(ctx, 'subagents')
                    if (subagents === undefined) return null
                    const rows = await subagents.listDescendants(agent.id)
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
    || hasRunningJobs()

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
    register({
      name: 'config',
      description: currentLocale() === 'zh'
        ? '统一配置中心 · 设置、供应商、模型、插件、管理面板'
        : 'Configuration center · settings, providers, models, plugins and management panels',
      input: { hint: '[settings|providers|models|plugins|advanced]' },
      handler: ({ rawInput }) => {
        const argument = rawInput.trim().toLowerCase()
        const tabs: readonly SettingsCenterTabId[] = ['settings', 'providers', 'models', 'plugins', 'advanced']
        if (argument !== '' && !(tabs as readonly string[]).includes(argument)) {
          return { kind: 'error', text: 'Usage: /config [settings|providers|models|plugins|advanced]' }
        }
        openSettingsCenter({
          panel: piPanelDeps,
          readSettingsSnapshot: readTuiSettingsSnapshot,
          applySetting: applyTuiSetting,
          hostSettings: hostSettingsEntries,
          configurableProviderIds: () => new Set(configuredProviderPresets().map(preset => preset.id)),
          openProviderPicker,
          openProviderRoute: (name, profile) => {
            if (profile !== undefined) {
              editProvider(name, profile)
              return
            }
            openProviderKeyPrompt(presetForRoute(name, {}))
          },
          openOcrSettings: () => { void openOcrSettings(piPanelDeps, openConfirm, appendNotice) },
          openWebSearchSettings: () => { void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice) },
          openAuxiliaryModels: task => { void openAuxiliaryModels(task) },
          openDshPluginSearch: () => { void promptOnlinePluginSearch() },
          selectModel: (provider, model, reasoningEffort) =>
            modelController.selectRoute(provider, model, reasoningEffort),
          providerEditable: (name, profile) => presetForRoute(name, profile).apiKeyEnv !== '',
          notify: appendNotice,
          openDataCenter: () => { void dataCenter('') },
          openSessionSecrets: () => {
            runSessionSecretsCommand(piPanelDeps, { notice: appendNotice, confirm: openConfirm }, '')
          },
          openMcp: () => { showMcp() },
          openPresets: () => { void showPresets() },
          openLoaderPlugins: () => { void showPlugins() },
          openWorkspaces: () => { void showWorkspaces() },
        }, argument === '' ? {} : { tab: argument as SettingsCenterTabId })
        return { kind: 'success' }
      },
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
      handler: ({ rawInput }) => hostCommands.runCustomTools(rawInput),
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
      handler: ({ rawInput }) => hostCommands.runSecurity(rawInput),
    })
    register({
      name: 'marketplace',
      description: 'Open the plugin marketplace; install or remove external profile packages',
      input: { hint: '[list|search <text>|install <package>|remove <package>]' },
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
      name: 'hooks',
      description: 'Show, trust or revoke .dsh-pi/hooks.json shell hooks',
      input: { hint: '[status|trust|untrust]' },
      handler: ({ rawInput }) => hostCommands.runHooks(rawInput),
    })
    register({
      name: 'update',
      description: 'Check for or install a newer dsh-pi release',
      input: { hint: '[--check]' },
      handler: ({ rawInput }) => updateBridge === undefined
        ? { kind: 'error', text: 'Update checks are unavailable in this profile.' }
        : executeUpdateCommand(rawInput, {
          currentVersion: pluginVersion(),
          root: pluginRoot(),
          handoff: handoffFileFromEnv() !== undefined,
          check: input => updateBridge.check(input, updateCheckEnv()),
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
  const notifyTurnComplete = (): void => {
    if (notificationMode === 'off') return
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
  editor.onSubmit = createSubmissionHandler({
    ctx,
    agent,
    editor,
    promptPredictor,
    automation,
    interview,
    historyStore,
    terminalSlashCommands,
    referenceControllers,
    getViewRange: () => viewRange,
    setSubmittedViewRange: range => { submittedViewRange = range },
    getPromptHistory: () => promptHistory,
    setPromptHistory: history => { promptHistory = history },
    getRecalledQueue: () => recalledQueue,
    setRecalledQueue: queue => { recalledQueue = queue },
    isDisposed: () => disposed,
    isCommitting: () => committing,
    isRestarting: () => restarting,
    getReloadInFlight: () => reloadInFlight,
    isAcceptingShellLines: () => acceptingShellLines,
    currentSelection,
    resetTurnView,
    scrollTranscriptTo,
    appendNotice,
    appendTranscript,
    requestRender,
    dispatchMessage,
    loadSkillInvocation,
    invokeSkill,
    runCommand,
    runShellLine,
  })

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
        appendNotice(messages().notices.noTranscriptMatch(displayInlineText(lastSearchNeedle)))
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
  registerBuiltinHotkey('question.reopen', 'Shift+←', 'Reopen the newest unanswered question',
    data => questionContainer.children.length === 0 && !editor.isShowingAutocomplete()
      && matchesKey(data, Key.shift('left'))
      && questions.hasPending(),
    () => { questions.reopen() })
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
    () => { if (!dialogOwnsCancel()) cancelRunningTurn() })
  registerBuiltinHotkey('turn.interrupt', 'Ctrl+C', 'Copy selection, cancel or exit',
    data => (data.length > 1 && isInterruptBurst(data)) || matchesKey(data, Key.ctrl('c')),
    data => { handleCtrlC(interruptEvent(data)) })
  registerBuiltinHotkey('session.exit', 'Ctrl+D', 'Exit from an empty prompt',
    data => matchesKey(data, Key.ctrl('d')),
    () => {
      if (agent.status === 'running') appendNotice(messages().notices.cancelBeforeExit, 'warning')
      else if (editor.getText() === '') requestExit()
    })

  /**
   * Double Enter while running: abort the reply and wake the driver so every
   * pending inbox message is delivered immediately. The last pending user
   * message is briefly re-enqueued with `send(..., wakeup)` after `keepInbox`
   * cancellation; while the abort is still settling, `send` routes the wake to
   * the next turn without discarding the remaining queue.
   */
  const flushQueuedAndInterrupt = (): void => {
    if (disposed || agent.status !== 'running') return
    if (overlayManager.hasActiveOverlay() || questionContainer.children.length > 0
      || (preview !== undefined && ui.getFocused() === preview)) return
    const last = lastQueuedUserMessage(agent.inbox)
    if (last === undefined || !agent.inbox.remove(last.id)) {
      agent.cancel({ kind: 'user' })
      return
    }
    agent.cancel({ kind: 'user' }, { keepInbox: true })
    agent.send(last.message, last.target, true)
  }
  const doubleEnter = new DoubleEnter(() => {
    if (disposed) return
    try {
      flushQueuedAndInterrupt()
    } catch (error: unknown) {
      if (!disposed) appendNotice(`Could not interrupt the running turn: ${errorChain(error)}`, 'error')
    }
  }, { windowMs: resolved.doubleEnterMs })

  let copyingSelection = false
  const commandKey = selection && resolved.mouseTracking ? new CommandKey() : undefined
  const removeInputListener = ui.addInputListener((data) => {
    if (commandKey?.observe(data)) {
      doubleEnter.reset()
      return { consume: true }
    }
    const pointer = pointerReport(data, commandKey)
    if (pointer) {
      doubleEnter.reset()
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
          doubleEnter.reset()
          return { consume: true }
        }
      } else if (copyingSelection || selection.active) {
        if (event === 'release') copyingSelection = false
        doubleEnter.reset()
        return { consume: true }
      }
    }
    if (selection?.active && (isTerminalReport(data) || /^\x1b\[574(?:42|48)(?:;[\d:]+)?u$/u.test(data))) {
      doubleEnter.reset()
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
      doubleEnter.reset()
      lastDialogKeyAt = now()
      return undefined
    }
    if (preview !== undefined && ui.getFocused() === preview) {
      doubleEnter.reset()
      if (matchesKey(data, Key.f4) || matchesKey(data, Key.ctrl('b')) || matchesKey(data, Key.ctrl('l'))) {
        if (hotkeyRegistry.dispatch(data)) return { consume: true }
      }
      preview.handleInput(data)
      return { consume: true }
    }
    if (hotkeyRegistry.dispatch(data)) {
      doubleEnter.reset()
      return { consume: true }
    }
    if (agent.status === 'running' && !editor.disableSubmit && !editor.isShowingAutocomplete() && editor.vimMode === 'insert') {
      if (doubleEnter.handle(data)) return { consume: true }
    } else {
      doubleEnter.reset()
    }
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
  const disposeModelFailover = ctx.on('dsh-pi/model-failover', (notice) => {
    if (notice.agent !== agent) return
    appendNotice(
      `Model quota exhausted on ${notice.from.provider}/${notice.from.model}; switched to ${notice.to.provider}/${notice.to.model} and continuing.`,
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
    doubleEnter.dispose()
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
    disposeModelFailover()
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
