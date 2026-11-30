/**
 * Interactive pi-tui front door for DeepSeek Harness agents. It renders the
 * durable session transcript, drives one configured agent, and provides
 * keyboard-driven user-interaction dialogs without owning agent lifecycle.
 * @module dsh-pi/terminal
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  CombinedAutocompleteProvider,
  Container,
  Key,
  Spacer,
  Text,
  TUI,
  ProcessTerminal,
  matchesKey,
  visibleWidth,
  type Component,
  type EditorTheme,
  type SlashCommand,
  type TerminalColorScheme,
} from '@earendil-works/pi-tui'
import { Service, type Context, type Fiber, type FiberState } from '@deepseek-ai/cordis'
import { resetContributionState, setContributionState } from '../registry-state.js'
import { pluginVersion } from '../version.js'
import { closestMatches, joinChoices } from '../suggest.js'
import { PI_COMPLETION_HINT } from '../pi-grammar.js'
import { matchesConfiguredIdentity } from './identity.ts'
import { openPiHub, openPiStats, openRowsPanel, type PanelRow } from './pi.ts'
import {
  assembleContextFor,
  type Agent,
  type AgentHandle,
  type AgentStatus,
  type ModelSelection,
} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-loop'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-token-meter'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { createUserMessage, errorChain } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, MessageId } from '@deepseek-ai/dsh-llm'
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
import type { SkillRegistry } from '@deepseek-ai/dsh-skill'
import {
  TuiExtensionServiceImpl,
  TuiOverlayManager,
} from './extension/overlay-manager.ts'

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
import { brandText, createPalette, markdownTheme, renderPalette, selectTheme, type PaletteFlavor } from './components/theme.ts'
import { contentText, parseArguments } from './components/content.ts'
import {
  cacheHitRate,
  formatTokens,
  recordEventUsage,
  sessionTokens,
} from './chat/tokens.ts'
import {
  ACTIVITY_FLAVORS,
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
  type StepPosition,
} from './chat/timing.ts'
import {
  resolveTuiConfig,
  type Config,
} from './config.ts'
import {
  ContextCardComponent,
  type ToolCardVisibility,
  HeaderComponent,
  OMP_TIPS,
  StreamingAssistantComponent,
  ToolCardComponent,
  matchesToolCardFilter,
  validateToolCardQuery,
  type ToolCardFilter,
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
import {
  parseSkillCommand,
  renderSkillInvocation,
  SKILL_COMMAND_PREFIX,
} from './chat/skill-invocation.ts'
import { ReferenceAutocompleteProvider } from './chat/autocomplete.ts'
import { isMouseReport, mouseWheelDirection } from './chat/mouse.ts'
import { searchTranscript } from './chat/search.ts'
import { FIND_ROLES, parseFindRequest, type FindRole } from './chat/find-request.ts'
import { assistantAnswerAt, assistantAnswerText, codeExtension, codeLanguages, normalizeLanguage, osc52Sequence, recordAssistantAnswer, selectCodeBlock } from './chat/clipboard.ts'
import { parseCopyRequest } from './chat/copy-request.ts'
import { subagentTargetCompletions } from './chat/agent-completions.ts'
import { statusPanelRows, type StatusField } from './chat/status.ts'
import { turnViewRange, withinTurnView, type TurnViewRange } from './chat/turn-view.ts'
import { renderSessionMarkdown } from './chat/session-markdown.ts'
import { renderSessionJsonl } from './chat/session-jsonl.ts'
import { renderSessionJson } from './chat/session-json.ts'
import { parseSaveRequest } from './chat/save-request.ts'
import { pathArgumentCompletions } from './chat/path-completion.ts'
import { appendPromptHistory, clearPromptHistory, deletePromptHistoryEntry, filterPromptHistory, loadPromptHistory, promptHistoryFilePath, promptHistoryPosition, rememberPrompt } from './chat/prompt-history.ts'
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
  skillArgumentCompletions,
  SKILL_COMMAND,
  toSlashCompletion,
  unknownCommandNotice,
  type HelpCommand,
} from './chat/slash.ts'
import { CommandHelpComponent } from './components/help.ts'
import { createTranscriptScrollState, ScrollIndicator, TranscriptViewport, underlineTextInStyledLine } from './components/transcript-viewport.ts'
import { SidePanel, SplitTranscript } from './components/side-panel.ts'
import {
  BANNER_REVEAL_INTERVAL_MS,
  BANNER_REVEAL_STEPS,
  formatCwd,
  gitBranch,
  HintEditor,
  isCompactCheckpoint,
  sessionReferenceCard,
  transcriptToolCallIds,
} from './chat/helpers.ts'
import {
  createModelController,
  type ModelController,
} from './chat/model-command.ts'
import { createQuestionQueue } from './chat/questions.ts'
import { checkpointSessionCache } from './chat/checkpoint.ts'
import { startNewSession } from './chat/new-session.ts'
import { familyEntries, familyRows, forkSeed, rewindBoundary, turnChoices } from './chat/session-family.ts'
import { clockLabel, INIT_PROMPT, jobRows, RECAP_PROMPT, timelineRows, tipLines, tokenSummary, traceEntries, traceRows } from './chat/session-views.ts'
import { credentialRows, mcpRows, pluginRows, presetRows, providerRows, terminalSetupLines, workspaceRows } from './chat/host-views.ts'
import type { McpLike, PluginLike, PresetLike } from './chat/host-views.ts'
import { createResumeController } from './chat/resume.ts'
import {
  mergeTuiSettings,
  readTuiSettings,
  settingsFilePath,
  settingsRows,
  settingsSnapshot,
  toggleSetting,
  writeTuiSettings,
  type TuiSettings,
} from './settings-file.ts'
import type { TuiResumeHost, TuiRuntime } from './runtime.ts'
import { createScreenController } from './screen.ts'
import { WorkspaceFileSearch } from './chat/file-autocomplete.ts'

export { TuiPromptService } from './prompt.ts'
export { renderSkillInvocation } from './chat/skill-invocation.ts'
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
  TuiTheme,
  TuiViewport,
} from './extension/types.ts'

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
}

export const name = 'ui-tui'
export const inject = ['agents', 'sessions', 'commands', 'userQuestions', 'tools', 'llm', 'systemPrompt', 'tokenMeter', 'tuiPrompt', 'subagents', 'jobs', 'goals']

/** Model guidance for path-only file references selected through the TUI. */
export const FILE_REFERENCE_PROMPT = 'Paths prefixed with @ are files explicitly referenced by the user. Use the read tool when their contents are needed; do not claim to have inspected a file before reading it.'

/**
 * Transcript row standing in for one compacted range. The conversation the
 * compaction replaced stays rendered above it: the marker reports where the
 * model stopped seeing that history, not that the history is gone.
 */
const COMPACTION_MARKER = '… earlier context was compacted …'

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
  const ui = new TUI(runtime.terminal, resolved.showHardwareCursor)
  // oh-my-pi's `fullscreen` screen mode: the layout is already budgeted to the
  // terminal's rows, so the only missing piece is owning the alternate screen.
  // Inline deployments (`fullscreen: false`) keep the renderer's own output in
  // the terminal's scrollback and never enter it.
  const screen = createScreenController(runtime.terminal, {
    fullscreen: resolved.fullscreen,
    exitTranscript: resolved.fullscreenExitTranscript,
  })
  const chat = new Container()
  let promptHistory: string[] = []
  let assistantAnswers: string[] = []
  const todoContainer = new Container()
  const questionContainer = new Container()
  const inputTemplate = parseTuiPromptTemplate(displayInlineText(resolved.theme.inputPrompt))
  const renderInputPrompt = (): string => renderTuiPromptTemplate(inputTemplate, valueName => ctx.tuiPrompt.get(valueName))
  const initialInputPrompt = renderInputPrompt()
  const editor = new HintEditor(ui, {
    borderColor: palette.dim,
    selectList: selectTheme(palette),
  } satisfies EditorTheme, {
    paddingX: 1,
    frame: 'none',
    prompt: {
      first: initialInputPrompt,
      continuation: ' '.repeat(visibleWidth(initialInputPrompt)),
    },
    vim: resolved.vim,
  })
  editor.hintPrefix = initialInputPrompt
  const todo = new TodoComponent(palette)
  const compactionStatusLine = new Text('', 0, 0)
  let showReasoning = resolved.showReasoning
  // Ctrl+O cycles collapsed -> expanded -> hidden. Codex-style: hidden drops
  // tool cards entirely, collapsed previews, expanded shows full bodies.
  let toolsVisibility: ToolCardVisibility = 'collapsed'
  let streaming: StreamingAssistantComponent | undefined
  let completedStreaming: StreamingAssistantComponent | undefined
  // One shared accumulator serves every step's timing footer; per-footer
  // replay of the whole log is quadratic on a long resumed session.
  const stepTimingTracker = new StepTimingTracker()
  // Assistant step components in model order per turn, for hidden-mode folding:
  // with tool cards hidden, a turn keeps one Assistant header and later steps
  // render as headerless continuations (see applyTurnFolding).
  const assistantSteps = new Map<number, StreamingAssistantComponent[]>()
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
  // TUI steering submissions that the inbox has not yet claimed or discarded.
  // Correlation ids avoid guessing whether a running-state submission actually
  // joined steering or fell back to the queued-turn FIFO during turn close.
  const pendingSteering = new Set<MessageId>()
  let disposed = false
  let shuttingDown: Promise<void> | undefined
  // Optional: skills mount conditionally, so read the global service store
  // rather than declaring an injection that would make the TUI require them.
  const skills = ctx.get('skills')
  const cwd = agent.session.header.cwd ?? process.cwd()
  // Persisted prompts seed both `/history` and the editor's up-arrow history;
  // new submissions append redacted records asynchronously.
  const promptHistoryFile = promptHistoryFilePath(cwd)
  promptHistory = loadPromptHistory(promptHistoryFile)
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
  const commandControllers = new Set<AbortController>()
  const referenceControllers = new Set<AbortController>()
  let tuiServiceFiber: Fiber | undefined
  /** Current durable model selection (recorded choice, last request, or route options). */
  const currentSelection = (): ModelSelection | undefined => agent.model.current()
  // `updatePromptValues` (defined below) closes over the model controller, but
  // the controller needs `appendNotice`/`overlayManager`, defined after that
  // closure. Declare here, assign once after those exist, and defer the first
  // `updatePromptValues()` call until after the assignment so no read precedes it.
  // oxlint-disable-next-line prefer-const -- single assignment is a forward-reference, not a const.
  let modelController!: ModelController
  const now = (): number => runtime.now?.() ?? Date.now()
  const agentStatus = (): AgentStatus => agent.status
  const isDisposed = (): boolean => disposed

  // A configured subtitle renders as a banner line; when absent, the banner has
  // no subtitle. The banner itself sweeps in on start (see startBannerReveal).
  let sessionTitle = foldSessionTitle(agent.session.snapshotEvents())?.title
  /** Desktop-notification transport; `/settings` owns it after mount. */
  let notificationMode: 'off' | 'osc9' | 'bell' = resolved.notify
  /** Working-indicator preset; `/activity` and `/settings` own it after mount. */
  let activityFlavor: 'ohm' | 'dots' | 'braille' = resolved.activity
  const statusGlyphs = (): Record<'ttft' | 'thinking' | 'responding' | 'tools', string> => ACTIVITY_GLYPHS[activityFlavor]
  const header = new HeaderComponent(
    () => sessionTitle ?? config.welcome,
    palette,
    resolved.theme.color && resolved.theme.truecolor,
  )
  const formattedCwd = displayText(runtime.formatCwd?.(agent.session.header.cwd) ?? formatCwd(agent.session.header.cwd))
  const branch = runtime.gitBranch?.(cwd) ?? gitBranch(cwd)
  const promptValues: TuiPromptValueHandle[] = [
    ctx.tuiPrompt.register('cwd', `  ${palette.bold(palette.accent(formattedCwd))}`),
    ctx.tuiPrompt.register('git/worktree', branch === undefined ? undefined : palette.dim(` (${displayText(branch)})`)),
    ctx.tuiPrompt.register('token_meter/cache_hit_rate'),
    ctx.tuiPrompt.register('model'),
    ctx.tuiPrompt.register('context'),
    ctx.tuiPrompt.register('queued'),
    ctx.tuiPrompt.register('symbol', palette.bold(palette.accent('dsh'))),
    ctx.tuiPrompt.register('indicator', palette.dim('> ')),
  ]
  const [cwdValue, gitValue, tokenValue, modelValue, contextValue, queuedValue, symbolValue, indicatorValue] = promptValues
  /* v8 ignore next -- the fixed built-in registration list always supplies each handle. */
  if (cwdValue === undefined || gitValue === undefined || tokenValue === undefined || modelValue === undefined
    || contextValue === undefined || queuedValue === undefined || symbolValue === undefined || indicatorValue === undefined) {
    throw new Error('TUI prompt built-ins failed to initialize')
  }
  const updatePromptValues = (): void => {
    const renderTime = now()
    cwdValue.set(`  ${palette.bold(palette.accent(formattedCwd))}`)
    gitValue.set(branch === undefined ? undefined : palette.dim(` (${displayText(branch)})`))
    const rate = cacheHitRate(tokens)
    const usage = `↑${formatTokens(tokens.input)} ↓${formatTokens(tokens.output)}`
    const selection = currentSelection()
    modelValue.set(`${palette.accent('⬢')} ${palette.dim(displayText(selection === undefined ? 'model unset' : compactTargetLabel(selection)))}`)
    tokenValue.set(`  ${palette.dim(rate === undefined ? usage : `${usage}  cache ${rate}%`)}`)
    const contextWindow = modelController.contextWindow()
    contextValue.set(contextWindow === undefined ? undefined : `  ${palette.dim(
      `${Math.min(100, Math.round(ctx.tokenMeter.measure(agent.session).totalTokens / contextWindow * 100))}% context`,
    )}`)
    const queued = runningStatus === undefined ? undefined : formatQueuedStatus(pendingSteering.size)
    queuedValue.set(queued === undefined ? undefined : palette.dim(queued))
    symbolValue.set(palette.bold(palette.accent('dsh')))
    compactionStatusLine.setText(compacting === undefined
      ? ''
      : palette.dim(`Context being compacted ${formatStatusDuration(renderTime - compacting.startedAt)}`))
    // `${indicator}` owns the caret column and its trailing gap before the
    // cursor. The active status glyph replaces the `>` caret in place — same
    // width every frame — fading in when work starts, throbbing while it runs,
    // and fading out after it ends before the plain `>` returns. Only the gray
    // brightness changes, so the cursor never shifts.
    const events = agent.session.snapshotEvents()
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
  /** Transcript lines one wheel notch moves; a page per notch overshoots. */
const WHEEL_LINES = 3

/** Inspection commands that should not drop the turn in view. */
  const VIEW_PRESERVING_COMMANDS = new Set([
    'copy', 'details', 'find', 'help', 'hist', 'history', 'keys', 'model', 'save', 'scroll', 'search', 'status', 'theme', 'title', 'tool', 'view',
  ])
  const fixedTranscriptRows = (width: number): number =>
    header.render(width).length
    + viewStatus.render(width).length
    + scrollIndicator.render(width).length
    + 1
    + todoContainer.render(width).length
    + compactionStatusLine.render(width).length
    + promptContext.render(width).length
    + questionContainer.render(width).length
    + editor.render(width).length
  const transcriptViewport = new TranscriptViewport(
    chat,
    width => Math.max(1, runtime.terminal.rows - fixedTranscriptRows(width)),
    scrollState,
    (line, needle, occurrence) =>
      underlineTextInStyledLine(line, needle, text => palette.underline(text), occurrence),
  )
  const scrollIndicator = new ScrollIndicator(transcriptViewport, palette)
  let sidePanelOpen = false
  /** Live facts for the side panel, recomputed on render. */
  const sidePanelLines = (): string[] => {
    const selection = agent.model.current()
    const totals = sessionTokens(agent.session)
    const hit = cacheHitRate(totals)
    const goal = foldGoal(agent.session.snapshotEvents()).goal
    const jobs = ctx.jobs.list(agent.session.id)
    let used: number | undefined
    try {
      used = ctx.tokenMeter.measure(agent.session).totalTokens
    } catch {
      used = undefined
    }
    const window = modelController.contextWindow()
    const percent = used === undefined || window === undefined ? undefined : Math.round(used / window * 100)
    return [
      '⬢ Session',
      `model ${selection === undefined ? 'unset' : `${selection.provider}/${selection.model}`}`,
      `cwd ${formatCwd(cwd)}`,
      `tokens ↑${formatTokens(totals.input)} ↓${formatTokens(totals.output)}`,
      `cache ${hit === undefined ? '—' : `${String(hit)}%`}${percent === undefined ? '' : ` · ctx ${String(percent)}%`}`,
      '',
      '⬢ Goal',
      goal === undefined ? 'none' : `${goal.phase}: ${goal.objective}`,
      '',
      '⬢ Jobs',
      jobs.length === 0 ? 'none' : `${String(jobs.filter(job => job.status === 'running').length)} running · ${String(jobs.length)} total`,
      '',
      palette.dim('Ctrl+B hide · /panel'),
    ]
  }
  const sidePanelHeight = (): number => Math.max(1, runtime.terminal.rows - fixedTranscriptRows(runtime.terminal.columns))
  const sidePanel = new SidePanel(sidePanelLines, sidePanelHeight, palette)
  const splitTranscript = new SplitTranscript(transcriptViewport, sidePanel, sidePanelHeight, text => palette.dim(text), () => sidePanelOpen)
  ui.addChild(header)
  ui.addChild(viewStatus)
  ui.addChild(splitTranscript)
  ui.addChild(scrollIndicator)
  ui.addChild(new Spacer(1))
  todoContainer.addChild(todo)
  ui.addChild(todoContainer)
  ui.addChild(compactionStatusLine)
  ui.addChild(promptContext)
  ui.addChild(questionContainer)
  ui.addChild(editor)
  ui.setFocus(editor)
  // Ctrl+B opens/closes the session panel before the editor sees it (the
  // editor's own ctrl+b is a left-arrow binding).
  const disposePanelKey = ui.addInputListener((data) => {
    if (data !== '\x02') return undefined
    sidePanelOpen = !sidePanelOpen
    ui.requestRender(true)
    return { consume: true }
  })
  const updateTerminalTitle = (): void => {
    runtime.terminal.setTitle(displayText(
      sessionTitle === undefined ? resolved.title : `${sessionTitle} — ${resolved.title}`,
    ))
  }
  updateTerminalTitle()

  const requestRender = (): void => {
    if (disposed) return
    updatePromptValues()
    const inputPrompt = renderInputPrompt()
    editor.setPrompt({ first: inputPrompt, continuation: ' '.repeat(visibleWidth(inputPrompt)) })
    editor.hintPrefix = inputPrompt
    promptContext.invalidate()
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

  const appendNotice = (message: string, kind: 'info' | 'warning' | 'error' = 'info'): void => {
    const color = kind === 'error' ? palette.error : kind === 'warning' ? palette.warning : palette.dim
    chat.addChild(new Spacer(1))
    chat.addChild(new Text(color(displayText(message)), 0, 0))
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
        return ui.showOverlay(component, options === undefined
          ? undefined
          : {
            ...options,
            ...typeof options.margin === 'object'
              ? { margin: { ...options.margin } }
              : {},
          })
      }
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
          questionContainer.clear()
          ui.setFocus(editor)
        },
      }
    },
    invalidate: requestRender,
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

  // `/pi hub` and `/pi stats` are host-row commands; the row emits and the
  // terminal renders, so the panels stay in the terminal's modal queue.
  const piPanelDeps = {
    ctx,
    agent,
    overlayManager,
    palette,
    cwd,
    ...branch === undefined ? {} : { branch },
    tokens: () => tokens,
    contextWindow: () => modelController.contextWindow(),
    isDisposed,
    requestRender,
  }
  const disposePiPanels = [
    ctx.on('dsh-pi/open-hub', () => {
      void openPiHub(piPanelDeps).catch((error: unknown) => {
        ctx.logger.warn(`ui-tui: Pi Hub failed: ${errorChain(error)}`)
      })
    }),
    ctx.on('dsh-pi/open-stats', () => {
      openPiStats(piPanelDeps)
    }),
  ]

  const renderStatus = (): void => {
    streaming?.invalidate()
    requestRender()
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
    runtime.terminal.setProgress(compacting !== undefined)
  }

  /** Hard clear: drop every indicator, including a live compaction bracket. */
  const clearStatus = (): void => {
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
    editor.hint = status === 'running' ? palette.dim(displayInlineText(resolved.theme.inputPlaceholder)) : undefined
    if (status === 'running') {
      const events = agent.session.snapshotEvents()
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
      runtime.terminal.setProgress(true)
    }
    requestRender()
  }

  const refreshStatus = (): void => {
    renderStatus()
  }

  const parsedTool = (event: Extract<SessionEvent, { type: 'tool/call' }>): ToolCardComponent => {
    const parsed = parseArguments(event.data.arguments)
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

  /**
   * Re-derive hidden-mode folding for one turn: the first step with a visible
   * body owns the turn's single Assistant header, every other step renders as a
   * headerless continuation (empty ones render nothing). Any other visibility
   * restores the per-step headers.
   */
  const applyTurnFolding = (turn: number): void => {
    const steps = assistantSteps.get(turn)
    if (steps === undefined) return
    let headerSeen = false
    for (const step of steps) {
      if (toolsVisibility !== 'hidden') {
        step.setFoldedContinuation(false)
      } else if (!headerSeen && step.hasVisibleBody()) {
        headerSeen = true
        step.setFoldedContinuation(false)
      } else {
        step.setFoldedContinuation(true)
      }
    }
  }

  const registerAssistantStep = (component: StreamingAssistantComponent): void => {
    const steps = assistantSteps.get(component.position.turn) ?? []
    steps.push(component)
    assistantSteps.set(component.position.turn, steps)
    applyTurnFolding(component.position.turn)
  }

  const removeStreaming = (current: StreamingAssistantComponent | undefined): void => {
    if (current === undefined) return
    for (const child of [current, current.timing]) {
      const index = chat.children.indexOf(child)
      /* v8 ignore next -- streaming components and their timing footers are retained only while attached to the chat. */
      if (index >= 0) chat.children.splice(index, 1)
    }
    const steps = assistantSteps.get(current.position.turn)
    /* v8 ignore next -- every attached streaming component is registered in the fold map. */
    if (steps === undefined) return
    const index = steps.indexOf(current)
    /* v8 ignore next -- registration precedes attachment, so the component is present until this removal. */
    if (index < 0) return
    steps.splice(index, 1)
    // A retracted step may have owned the turn's hidden-mode header.
    applyTurnFolding(current.position.turn)
  }

  /**
   * Move the running step's timing footer to the tail of the chat so it trails
   * the tool cards the step just appended. A completed footer (its step ended,
   * so `streaming` is cleared) stays pinned where it is.
   */
  const trailStreamingTiming = (): void => {
    /* v8 ignore next -- every replayed tool event follows its step/start, so an open step always owns an attached footer here. */
    if (streaming === undefined) return
    const footer = streaming.timing
    const index = chat.children.indexOf(footer)
    /* v8 ignore next -- the open step's footer is attached to the chat whenever a tool event of that step renders. */
    if (index < 0) return
    chat.children.splice(index, 1)
    chat.addChild(footer)
  }

  const clearStreaming = (): void => {
    removeStreaming(streaming)
    streaming = undefined
  }

  const retractFailedStreaming = (): void => {
    removeStreaming(streaming ?? completedStreaming)
    streaming = undefined
    completedStreaming = undefined
  }

  const startAssistantStep = (position: StepPosition): void => {
    streaming = new StreamingAssistantComponent(
      position,
      () => agent.session.snapshotEvents(),
      stepTimingTracker,
      now,
      showReasoning,
      palette,
      mdTheme,
      cwd,
    )
    registerAssistantStep(streaming)
    chat.addChild(streaming)
    chat.addChild(streaming.timing)
  }

  /**
   * Steering submissions render as soon as the agent's inbox accepts them, so
   * the running turn shows the interruption before it claims it. The entry is
   * removed when the inbox claims or discards the message: a claimed steering
   * submission becomes a normal `user/message` transcript entry at that step
   * boundary, and the log has no separate steering record anymore.
   */
  const steeringCards = new Map<MessageId, { spacer: Spacer; card: UserMessageComponent }>()

  const renderSteering = (message: UserMessage): void => {
    if (steeringCards.has(message.id)) return
    const text = displayText(contentText(message.content).trim())
    if (text === '') return
    const spacer = new Spacer(1)
    const card = new UserMessageComponent(text, palette, mdTheme, 'Steering', cwd)
    steeringCards.set(message.id, { spacer, card })
    chat.addChild(spacer)
    chat.addChild(card)
    requestRender()
  }

  const removeSteering = (id: MessageId): void => {
    const entry = steeringCards.get(id)
    if (entry === undefined) return
    steeringCards.delete(id)
    for (const child of [entry.spacer, entry.card]) {
      const index = chat.children.indexOf(child)
      if (index >= 0) chat.children.splice(index, 1)
    }
    requestRender()
  }

  const renderEvent = (
    event: SessionEvent,
    options: {
      addHistory: boolean
    },
  ): void => {
    switch (event.type) {
      case 'user/message': {
        // Injected context (plugin/goal source) renders as a dim context card,
        // not a human bubble; only a direct human prompt is a user message. The
        // boolean avoids narrowing `source`, so the label keeps its full union.
        const source = event.data.source
        if (source.kind !== 'user') {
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
            const card = new ContextCardComponent(label, text, resolved.maxToolOutputLines, palette)
            card.setExpanded(toolsVisibility === 'expanded')
            contextCards.add(card)
            chat.addChild(new Spacer(1))
            chat.addChild(card)
          }
          break
        }
        const text = displayText(contentText(event.data.content).trim())
        if (text) {
          chat.addChild(new Spacer(1))
          chat.addChild(new UserMessageComponent(text, palette, mdTheme, 'You', cwd))
          if (options.addHistory) {
            editor.addToHistory(text)
            promptHistory = rememberPrompt(promptHistory, text)
          }
        }
        break
      }
      case 'step/start':
        startAssistantStep(event.data)
        break
      case 'assistant/message': {
        const answer = assistantAnswerText(event.data.message.content)
        if (answer.trim() !== '') assistantAnswers = recordAssistantAnswer(assistantAnswers, answer)
        completedStreaming = undefined
        // A settled component stays attached but never absorbs a later message
        // of the same step; both the live and replay paths start a new one.
        if (streaming === undefined || streaming.isSettled() || !chat.children.includes(streaming)) startAssistantStep(event.data)
        if (streaming !== undefined) {
          streaming.settle(event.data.message.content)
          applyTurnFolding(streaming.position.turn)
        }
        break
      }
      case 'llm/retry': {
        retractFailedStreaming()
        const retryLimit = event.data.mode === 'always' ? '∞' : String(event.data.maxRetries)
        appendNotice(
          `Retrying model request (${event.data.retry}/${retryLimit}) in ${event.data.delayMs}ms: ${event.data.failure.message}`,
          'warning',
        )
        break
      }
      // No external Spacer for tool cards: the card renders its own leading
      // gap, so the hidden state removes the row and the gap together.
      case 'tool/call':
        chat.addChild(parsedTool(event))
        trailStreamingTiming()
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
          chat.addChild(card)
          allToolCards.add(card)
          toolCardInfo.set(card, { name: 'tool', callId, turn: event.data.turn })
        }
        card.updateResult(event.data)
        toolCards.delete(callId)
        trailStreamingTiming()
        break
      }
      case 'todo/write':
        todo.update(event.data.todos)
        break
      case 'turn/start':
        // Plan strip is turn-scoped: keep it after turn/end for reading, clear on the next turn.
        todo.update([])
        break
      case 'session/title':
        sessionTitle = event.data.title
        header.invalidate()
        updateTerminalTitle()
        break
      case 'step/end':
        if (streaming === undefined) startAssistantStep(event.data)
        streaming?.complete(event.time)
        completedStreaming = streaming
        streaming = undefined
        break
      // Every turn/end kind presents why the agent stopped: `completed` is
      // presented by the settled assistant message and its Completed timing
      // header; every other kind appends an explicit notice.
      case 'turn/end': {
        clearStreaming()
        const reason = event.data.reason
        switch (reason.kind) {
          case 'completed':
            notifyTurnComplete()
            break
          case 'error': {
            if (!liveErrors.delete(event.data.turn)) appendNotice(reason.error.message, 'error')
            break
          }
          case 'aborted':
            appendNotice(reason.reason.kind === 'disposed'
              ? 'Turn stopped: the agent was disposed.'
              : 'Turn cancelled.', 'warning')
            break
          case 'max-tokens':
            appendNotice('The model reached its output-token limit.', 'warning')
            break
          case 'blocked':
            appendNotice('The turn was blocked before a step started.', 'warning')
            break
          case 'interrupted':
            appendNotice('The previous process ended during this turn.', 'warning')
            break
          case 'forked':
            appendNotice('The turn was closed at the fork boundary.', 'warning')
            break
          default:
            // TurnEndReasonMap is merge-extensible: a plugin-added outcome
            // still names why the agent stopped rather than ending silently.
            appendNotice(`Turn ended: ${(reason as { kind: string }).kind}.`, 'warning')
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
    chat.clear()
    toolCards.clear()
    allToolCards.clear()
    toolCardInfo.clear()
    contextCards.clear()
    assistantSteps.clear()
    steeringCards.clear()
    streaming = undefined
    todo.update([])
    const transcriptCalls = transcriptToolCallIds(agent.session)
    const snapshot = agent.session.snapshotEvents()
    // A turn view supersedes the `/clear` marker: looking at a past turn is an
    // explicit request to bring that part of the history back.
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
    // Pending steering lives in the durable inbox, not the log, so re-derive
    // its cards after every transcript rebuild (theme/reasoning toggles too).
    for (const pending of agent.inbox.nextStep) {
      if (pending.source.kind !== 'user') continue
      pendingSteering.add(pending.id)
      renderSteering(pending)
    }
    requestRender()
  }

  /**
   * Rebuild the view without dropping an in-flight assistant stream. Replay
   * cannot recreate a partially streamed message (it is not in the log yet), so
   * the live component is detached before the rebuild and re-attached after it.
   */
  const rebuildTranscriptPreservingStream = (populateHistory: boolean): void => {
    const activeStreaming = streaming
    transcriptViewport.clearFocus()
    rebuildTranscript(populateHistory)
    transcriptViewport.scrollToBottom()
    if (activeStreaming === undefined) return
    streaming = activeStreaming
    registerAssistantStep(activeStreaming)
    chat.addChild(activeStreaming)
    chat.addChild(activeStreaming.timing)
  }

  /** Leave any single-turn view and restore the live transcript. */
  const resetTurnView = (): boolean => {
    if (viewRange === undefined) return false
    viewRange = undefined
    lastSearchNeedle = undefined
    transcriptViewport.clearFocus()
    viewStatus.setText('')
    rebuildTranscriptPreservingStream(false)
    return true
  }

  /** Rebuild the transcript around one turn and show its first row. */
  const showTurnView = (range: TurnViewRange): void => {
    viewRange = range
    lastSearchNeedle = undefined
    transcriptViewport.clearFocus()
    viewStatus.setText(palette.dim(`viewing turn ${String(range.turn)} · /view all to return live`))
    rebuildTranscriptPreservingStream(false)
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
   * A component that throws must not strand the terminal in the alternate
   * screen, so a failed render simply replays nothing.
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
    if (agent.status === 'running') {
      agent.cancel({ kind: 'user' })
      appendNotice('Cancelling the active turn before exit…', 'warning')
      void agent.whenIdle().then(() => shutdown(true))
      return
    }
    void shutdown(true)
  }

  let currentScheme: TerminalColorScheme = 'dark'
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
    rebuildTranscriptPreservingStream(false)
    setStatus(agent.status)
    requestRender()
  }

  /** Swap the palette and all derived themes for the given terminal color scheme. */
  const applyColorScheme = (scheme: TerminalColorScheme): void => {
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

  // Apply any color scheme the terminal reports. Registering before the query
  // below means even a synchronous reply reaches `applyColorScheme`; in practice
  // the startup query's reply is the only report, since the terminal leaves
  // unsolicited color-scheme notifications disabled.
  const disposeSchemeListener = ui.onTerminalColorSchemeChange(applyColorScheme)

  // Ask the terminal for its color scheme via device-status report; the reply,
  // if any, arrives through the listener above. Most terminals do not respond,
  // so we keep the dark-optimised palette. Swallow a query-write failure for the
  // same reason.
  ui.queryTerminalColorScheme({ timeoutMs: 2000 }).catch(() => {})

  const setToolsVisibility = (next: ToolCardVisibility): void => {
    toolsVisibility = next
    for (const card of allToolCards) card.setVisibility(toolsVisibility)
    // Context cards carry injected instructions rather than tool traffic, so
    // they never hide: the hidden phase reads as their collapsed preview.
    for (const card of contextCards) card.setExpanded(toolsVisibility === 'expanded')
    // Hidden mode folds each turn's steps into one assistant message; other
    // modes restore the per-step Assistant headers.
    for (const turn of assistantSteps.keys()) applyTurnFolding(turn)
    appendNotice(toolsVisibility === 'hidden' ? 'Tool cards hidden.' : `Tool and context cards ${toolsVisibility}.`)
  }

  const toggleTools = (): void => {
    // The cycle order puts the two common reading modes adjacent: preview ->
    // full detail -> conversation-only, then back to the preview default.
    setToolsVisibility(toolsVisibility === 'collapsed' ? 'expanded'
      : toolsVisibility === 'expanded' ? 'hidden' : 'collapsed')
  }

  const setReasoning = (show: boolean): void => {
    showReasoning = show
    rebuildTranscriptPreservingStream(false)
    streaming?.setShowReasoning(showReasoning)
    appendNotice(`Reasoning blocks ${showReasoning ? 'shown' : 'hidden'}.`)
  }

  const toggleReasoning = (): void => { setReasoning(!showReasoning) }

  // The selector and the argument grammar mutate the same closure state the
  // Ctrl+O cycle and Ctrl+R toggle drive, so every entry converges.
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

  const helpCommands = (): HelpCommand[] => ctx.commands.list(agent).map(command => ({
    name: command.name,
    description: command.description,
    ...(command.input === undefined ? {} : { hint: command.input.hint }),
  }))

  const showHelp = (rawInput: string): void => {
    const commands = helpCommands()
    const query = rawInput.trim()
    if (query !== '') {
      const name = query.replace(/^\/+/u, '').split(/\s+/u)[0] ?? ''
      const command = findHelpCommand(commands, name)
        ?? (name.startsWith(SKILL_COMMAND_PREFIX) ? SKILL_COMMAND : undefined)
      if (command === undefined) {
        const searchable = skills === undefined ? commands : [...commands, SKILL_COMMAND]
        const matches = searchHelpCommands(searchable, name)
        if (matches.length > 0) {
          chat.addChild(new Spacer(1))
          chat.addChild(new Text(palette.dim(`Commands matching "${displayInlineText(name)}"`), 0, 0))
          chat.addChild(new CommandHelpComponent(groupCommands(matches, { skills: false }), palette))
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
        { title: commandGroupTitle(command.name), entries: [helpEntry(command)] },
      ], palette))
      const completable = command.name === 'help'
        || command.name === 'model'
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
      groupCommands(commands, { skills: skills !== undefined }),
      palette,
    ))
    chat.addChild(new Spacer(1))
    chat.addChild(new Text([
      'Enter send • Shift/Alt+Enter newline • Up/Down prompt history',
      'Wheel/PgUp/PgDn scroll the transcript • Ctrl+Home/End top/bottom • Esc cancel turn • Ctrl+O cards',
      'Shift+drag selects text while the wheel is reported • /scroll reaches it from the prompt',
      'Ctrl+R reasoning • Ctrl+F transcript search • F3/Shift+F3 next/prev hit • Ctrl+T tool cards • Ctrl+P prompt history • Ctrl+L redraw',
      'Aliases: /search /hist /cls /keys',
      'Ctrl+C cancel while running; clear input or exit while idle • Ctrl+D exit',
    ].map(line => palette.dim(line)).join('\n'), 0, 0))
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
            appendNotice('This match predates the first recorded turn.')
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
    viewRange = undefined
    lastSearchNeedle = undefined
    transcriptViewport.clearFocus()
    viewStatus.setText('')
    clearedThroughSeq = lastSeq(agent.session.snapshotEvents())
    rebuildTranscriptPreservingStream(false)
    appendNotice('Transcript cleared. Session history is unchanged; /find still searches it.')
  }

  const runScroll = (rawInput: string): CommandResult => {
    const [verb = '', countText] = rawInput.trim().toLowerCase().split(/\s+/u)
    const usage = 'Usage: /scroll [top|bottom|up [n]|down [n]]'
    if (verb === '' || verb === 'bottom') {
      scrollTranscriptTo('bottom')
      appendNotice('Transcript at bottom.')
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
    if (entries.length === 0) {
      if (query !== '') {
        appendNotice(`No tool cards match "${displayInlineText(query)}"${filter === 'all' ? '' : ` among ${filter}`}.`)
      } else {
        appendNotice(filter === 'all'
          ? 'No tool cards in this view.'
          : `No ${filter} tool cards in this view.`)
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
      const status = !card.hasResult ? '○ running' : card.isError ? '✗ failed' : '● ok'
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
    const titleParts = ['⬢ Tool cards']
    if (filter === 'all' && query === '') {
      titleParts.push(String(totalCards))
      if (runningCards > 0) titleParts.push(`${String(runningCards)} running`)
      if (failedCards > 0) titleParts.push(`${String(failedCards)} failed`)
      if (hiddenCards > 0) titleParts.push(`${String(hiddenCards)} hidden`)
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
          rows.push({ text: `— turn ${String(entry.turn)} —`, tone: 'accent', bold: true, selectable: false })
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
          promptHistory = promptHistory.filter(item => item !== text)
          void deletePromptHistoryEntry(promptHistoryFile, text)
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
      promptHistory = promptHistory.filter(item => item !== entry)
      void deletePromptHistoryEntry(promptHistoryFile, entry)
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
      `${String(count)} persisted entr${count === 1 ? 'y' : 'ies'} in ${displayText(promptHistoryFile)} will be removed. Session up-arrow history stays until exit.`,
      () => {
        promptHistory = []
        void clearPromptHistory(promptHistoryFile)
        appendNotice(`Cleared prompt history (${String(count)} persisted entries).`)
      },
      () => appendNotice('Clear cancelled.'),
      'clear',
    )
    return { kind: 'success' }
  }

  const runCopy = (rawInput: string): CommandResult => {
    const request = parseCopyRequest(rawInput)
    if ('error' in request) return { kind: 'error', text: request.error }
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
        runtime.terminal.write(osc52Sequence(selected.block.body))
        appendNotice(`Copied ${selected.label} code block via OSC 52 (the terminal must support clipboard writes).`)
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
      runtime.terminal.write(osc52Sequence(text))
      appendNotice(`Copied assistant reply #${String(request.position)} via OSC 52 (the terminal must support clipboard writes).`)
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not copy the reply: ${errorChain(error)}` }
    }
  }

  const runSave = (rawInput: string): CommandResult => {
    const request = parseSaveRequest(rawInput)
    if ('error' in request) return { kind: 'error', text: request.error }
    const selectedCode = request.code === true
      ? selectCodeBlock(assistantAnswers, request.codeSelector ?? '')
      : undefined
    const codeBlock = selectedCode?.block
    if (request.code === true && codeBlock === undefined) {
      const languages = codeLanguages(assistantAnswers)
      const selector = request.codeSelector ?? ''
      return {
        kind: 'error',
        text: `No ${selector === '' ? 'code' : selector} code block to save${languages.length === 0 ? '' : ` (have ${languages.join(', ')})`}.`,
      }
    }
    const snapshot = agent.session.snapshotEvents()
    let events = snapshot
    let title = sessionTitle ?? ''
    let scope = ''
    const range = request.turn !== undefined
      ? turnViewRange(snapshot, request.turn)
      : request.view === true ? submittedViewRange : undefined
    if (request.turn !== undefined && range === undefined) {
      return { kind: 'error', text: `No turn ${String(request.turn)} in this session.` }
    }
    if (request.view === true && range === undefined) {
      return { kind: 'error', text: 'No single-turn view is active; /view <turn> first or use --turn <n>.' }
    }
    if (range !== undefined) {
      events = snapshot.filter(event => withinTurnView(event, range))
      title = `${title === '' ? `Session ${String(agent.session.id)}` : title} · turn ${String(range.turn)}`
      scope = `-turn-${String(range.turn)}`
    }
    const format = request.format ?? 'markdown'
    const extension = request.code === true && codeBlock !== undefined
      ? `.${codeExtension(codeBlock.language)}`
      : format === 'jsonl' ? '.jsonl' : format === 'json' ? '.json' : '.md'
    const stamp = new Date(now()).toISOString().replace(/[-:]/gu, '').replace(/\..+$/u, '').replace('T', '-')
    const sessionSlug = String(agent.session.id).replace(/[^a-zA-Z0-9._-]/gu, '_')
    const codeLanguage = request.code === true && codeBlock !== undefined
      ? normalizeLanguage(codeBlock.language) || 'txt'
      : ''
    const base = join(
      cwd,
      '.dsh-pi',
      'exports',
      `${sessionSlug}${request.code === true ? `-code-${codeLanguage}` : scope}-${stamp}`,
    )
    const expandedPath = request.path.startsWith('~/')
      ? join(homedir(), request.path.slice(2))
      : request.path
    let target = request.path === ''
      ? `${base}${extension}`
      : resolve(cwd, expandedPath)
    const existed = existsSync(target)
    if (request.path !== '' && existed) {
      if (statSync(target, { throwIfNoEntry: false })?.isDirectory() === true) {
        return { kind: 'error', text: `${displayText(target)} is a directory; include a file name.` }
      }
      if (request.force !== true) {
        openConfirm(
          'Overwrite existing file?',
          displayText(target),
          () => {
            const result = runSave(`--force ${rawInput}`)
            if (result.kind === 'error' && result.text !== undefined && result.text !== '') {
              appendNotice(result.text, 'error')
            }
          },
          () => appendNotice('Save cancelled.'),
        )
        return { kind: 'success' }
      }
    }
    if (request.path === '') {
      for (let suffix = 1; existsSync(target); suffix += 1) target = `${base}-${String(suffix)}${extension}`
    }
    try {
      const meta = {
        sessionId: String(agent.session.id),
        title,
        cwd,
        createdAt: agent.session.header.createdAt,
        exportedAt: now(),
      }
      const body = request.code === true && codeBlock !== undefined
        ? `${codeBlock.body}\n`
        : format === 'jsonl'
          ? renderSessionJsonl(events)
          : format === 'json'
            ? renderSessionJson(events, meta)
            : renderSessionMarkdown(events, meta)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, body, 'utf8')
      const verb = request.path !== '' && existed && request.force === true ? 'Overwrote' : 'Saved'
      if (request.code === true && codeBlock !== undefined) {
        const language = normalizeLanguage(codeBlock.language) || 'txt'
        appendNotice(`${verb} ${selectedCode?.label ?? 'last'} code block (${language}) to ${displayText(target)} (${String(Buffer.byteLength(body, 'utf8'))} bytes).`)
        return { kind: 'success' }
      }
      const scopeLabel = range === undefined ? 'session' : `turn ${String(range.turn)}`
      const formatLabel = format === 'jsonl' ? ' (JSONL)' : format === 'json' ? ' (JSON)' : ''
      appendNotice(`${verb} ${scopeLabel}${formatLabel}: ${String(events.length)} events to ${displayText(target)} (${String(Buffer.byteLength(body, 'utf8'))} bytes).`)
      return { kind: 'success' }
    } catch (error: unknown) {
      return {
        kind: 'error',
        text: `Could not save ${request.code === true ? 'the code block' : 'the transcript'}: ${errorChain(error)}`,
      }
    }
  }

  const runTitle = (rawInput: string): CommandResult => {
    const title = rawInput.trim()
    if (title === '') {
      appendNotice(`Session title: ${displayText(sessionTitle ?? 'untitled')}. Usage: /title <text>`)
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

  /** `/rename`: the same pinning as `/title`, with its own usage hint. */
  const runRename = (rawInput: string): CommandResult => {
    if (rawInput.trim() === '') {
      appendNotice(`Session title: ${displayText(sessionTitle ?? 'untitled')}. Usage: /rename <text>`)
      return { kind: 'success' }
    }
    return runTitle(rawInput)
  }

  /** `/fork`: copy the whole conversation into a new session and switch to it. */
  const runFork = (): CommandResult => {
    if (runtime.forkSession === undefined) return { kind: 'error', text: 'Forking is unavailable in this host.' }
    if (agent.status !== 'idle') {
      appendNotice('Fork requires the current turn to finish or be cancelled first.', 'warning')
      return { kind: 'success' }
    }
    void runtime.forkSession({ title: `Fork: ${sessionTitle ?? 'session'}` }).catch((error: unknown) => {
      if (!disposed) appendNotice(`Fork failed: ${errorChain(error)}`, 'error')
    })
    return { kind: 'success' }
  }

  /** `/rewind`: fork the log up to just before one turn and switch to it. */
  const runRewind = (rawInput: string): CommandResult => {
    if (runtime.forkSession === undefined) return { kind: 'error', text: 'Rewinding is unavailable in this host.' }
    if (agent.status !== 'idle') {
      appendNotice('Rewind requires the current turn to finish or be cancelled first.', 'warning')
      return { kind: 'success' }
    }
    const argument = rawInput.trim()
    if (argument === '') {
      const choices = turnChoices(agent.session.snapshotEvents())
      const rows: PanelRow[] = choices.length === 0
        ? [{ text: 'No turns to rewind to.', tone: 'dim', selectable: false }]
        : choices.map(choice => ({ text: `turn ${choice.turn} · ${choice.snippet}`, selectable: false }))
      rows.push({ text: 'Rewind with /rewind <turn>; the current session stays intact.', tone: 'dim', selectable: false })
      openRowsPanel(piPanelDeps, `⬢ Rewind · ${choices.length} turns`, rows, { anchor: 'center', width: '76%', minWidth: 48, maxHeight: '90%', margin: 1 })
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
      openRowsPanel(piPanelDeps, `⬢ Session tree · ${entries.length} related`, rows, { anchor: 'center', width: '86%', minWidth: 48, maxHeight: '90%', margin: 1 })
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
      appendNotice('No turns in this session yet.')
      return { kind: 'success' }
    }
    openRowsPanel(piPanelDeps, `⬢ Timeline · ${choices.length} turns`, timelineRows(choices, clockLabel), {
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

  /** `/settings`: layer the user's presentation choices over the profile row. */
  const runSettings = (): CommandResult => {
    const file = settingsFilePath()
    let state = settingsSnapshot({
      fullscreen: resolved.fullscreen,
      fullscreenExitTranscript: resolved.fullscreenExitTranscript,
      showReasoning: resolved.showReasoning,
      showHardwareCursor: resolved.showHardwareCursor,
      vim: resolved.vim,
      notify: resolved.notify,
      activity: resolved.activity,
      theme: { palette: resolved.theme.palette },
    })
    const renderRows = (): PanelRow[] => settingsRows(state).map(row => ({
      text: `${row.label}  ${row.value}${row.live ? '' : '  (next launch)'}`,
      selectable: true,
    }))
    openRowsPanel(piPanelDeps, '⬢ Settings', renderRows(), {
      anchor: 'center',
      width: '76%',
      minWidth: 44,
      maxHeight: '90%',
      margin: 1,
    }, {
      actionLabel: 'toggle',
      activate: (controller) => {
        const row = settingsRows(state)[controller.index]
        if (row === undefined) return
        const patch = toggleSetting(state, row.key)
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
          runDetails(`reasoning ${patch.showReasoning ? 'on' : 'off'}`)
        } else if (row.key === 'notify' && patch.notify !== undefined) {
          notificationMode = patch.notify
          appendNotice(`Task notifications: ${patch.notify}.`)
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
    }
    appendNotice(`Working indicator: ${activityFlavor}.`)
    requestRender()
    return { kind: 'success' }
  }

  /** `/panel`: toggle the persistent right-hand session panel. */
  const runPanel = (rawInput: string): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument !== '' && argument !== 'on' && argument !== 'off') return { kind: 'error', text: 'Usage: /panel [on|off]' }
    sidePanelOpen = argument === '' ? !sidePanelOpen : argument === 'on'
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
  const showProviders = (): CommandResult => {
    const providers = ctx.llm.listProviders()
    const current = agent.model.current()
    const rows: PanelRow[] = providers.length === 0
      ? [{ text: 'No providers are registered in this profile.', tone: 'dim', selectable: false }]
      : providerRows(providers, current?.provider)
    rows.push({ text: 'Configure providers in the profile patch (llm-pi-ai.providers); pick a route with /model.', tone: 'dim', selectable: false })
    openRowsPanel(piPanelDeps, `⬢ Providers · ${providers.length}`, rows, { anchor: 'center', width: '72%', minWidth: 44, maxHeight: '90%', margin: 1 })
    return { kind: 'success' }
  }

  /** `/mcp`: managed Model Context Protocol servers and their state. */
  const showMcp = (): CommandResult => {
    const manager = ctx.get('mcpManager', false) as unknown as McpManagerLike | undefined
    if (manager === undefined) return { kind: 'success', text: 'The MCP manager is not mounted in this profile.' }
    const servers = manager.list()
    const rows: PanelRow[] = servers.length === 0
      ? [{ text: 'No MCP servers are configured or registered.', tone: 'dim', selectable: false }]
      : mcpRows(servers)
    openRowsPanel(piPanelDeps, `⬢ MCP · ${servers.length} servers`, rows, { anchor: 'center', width: '82%', minWidth: 44, maxHeight: '90%', margin: 1 })
    return { kind: 'success' }
  }

  /** `/plugin`: Loader entries in this profile with their effective state. */
  const showPlugins = async (): Promise<CommandResult> => {
    const inventory = ctx.get('pluginInventory', false) as unknown as PluginInventoryLike | undefined
    if (inventory === undefined) return { kind: 'success', text: 'The plugin inventory is not mounted in this profile.' }
    try {
      const snapshot = await inventory.list()
      const rows: PanelRow[] = snapshot.entries.length === 0
        ? [{ text: 'No Loader entries in this profile.', tone: 'dim', selectable: false }]
        : pluginRows(snapshot.entries)
      openRowsPanel(piPanelDeps, `⬢ Plugins · ${snapshot.entries.length}`, rows, { anchor: 'center', width: '86%', minWidth: 48, maxHeight: '90%', margin: 1 })
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read the plugin inventory: ${errorChain(error)}` }
    }
  }

  /** `/preset`: agent presets declared by this profile (read-only). */
  const showPresets = async (): Promise<CommandResult> => {
    const registry = ctx.get('agentPresets', false) as unknown as PresetRegistryLike | undefined
    if (registry === undefined) return { kind: 'success', text: 'No agent-preset registry is mounted in this profile.' }
    try {
      const presets = await registry.list()
      const rows: PanelRow[] = presets.length === 0
        ? [{ text: 'No agent presets are declared.', tone: 'dim', selectable: false }]
        : presetRows(presets)
      rows.push({ text: 'Presets compose at session creation; this profile uses its configured default.', tone: 'dim', selectable: false })
      openRowsPanel(piPanelDeps, `⬢ Presets · ${presets.length}`, rows, { anchor: 'center', width: '76%', minWidth: 44, maxHeight: '90%', margin: 1 })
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
      openRowsPanel(piPanelDeps, `⬢ Workspaces · ${groups.length}`, rows, { anchor: 'center', width: '82%', minWidth: 44, maxHeight: '90%', margin: 1 })
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read workspaces: ${errorChain(error)}` }
    }
  }

  /** `/add-dir`: the sandbox policy this session's tools run under. */
  const showSandbox = (): CommandResult => {
    const policy = ctx.get('sandboxPolicy', false) as unknown as
      | {
        defaultMode: string
        workspaceRoot: string
        additionalWritableRoots?: readonly string[]
        resolve(request?: { session?: unknown }): { mode: string; workspaceRoot: string }
      }
      | undefined
    if (policy === undefined) return { kind: 'success', text: 'No sandbox policy is mounted in this profile.' }
    let resolved: { mode: string; workspaceRoot: string }
    try {
      resolved = policy.resolve({ session: agent.session })
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not resolve the sandbox policy: ${errorChain(error)}` }
    }
    const extras = policy.additionalWritableRoots ?? []
    return {
      kind: 'success',
      text: [
        `Sandbox mode: ${resolved.mode} (deployment default: ${policy.defaultMode})`,
        `Workspace root: ${resolved.workspaceRoot}`,
        `Extra writable roots: ${extras.length === 0 ? 'none' : extras.join(', ')}`,
        'Directory grants belong to the host sandbox policy; this terminal only displays them.',
      ].join('\n'),
    }
  }

  /** `/login`: stored credential records by address and kind (never secrets). */
  const showCredentials = async (): Promise<CommandResult> => {
    const credentials = ctx.get('credentials', false) as unknown as
      | { listRecords(): Promise<readonly { key: unknown; kind: string }[]> }
      | undefined
    if (credentials === undefined) return { kind: 'success', text: 'The credential service is not mounted in this profile.' }
    try {
      const records = await credentials.listRecords()
      const rows: PanelRow[] = records.length === 0
        ? [{ text: 'No stored credentials; providers resolve apiKeyEnv from the environment.', tone: 'dim', selectable: false }]
        : credentialRows(records)
      openRowsPanel(piPanelDeps, `⬢ Credentials · ${records.length}`, rows, { anchor: 'center', width: '76%', minWidth: 42, maxHeight: '90%', margin: 1 })
      return { kind: 'success' }
    } catch (error: unknown) {
      return { kind: 'error', text: `Could not read credentials: ${errorChain(error)}` }
    }
  }

  /** `/jobs`: this session's background jobs, as the registry projects them. */
  const showJobs = (): CommandResult => {
    const jobs = ctx.jobs.list(agent.session.id)
    const rows = jobs.length === 0
      ? [{ text: 'No background jobs in this session.', tone: 'dim' as const, selectable: false }]
      : jobRows(jobs, clockLabel)
    openRowsPanel(piPanelDeps, `⬢ Background jobs · ${jobs.length}`, rows, { anchor: 'center', width: '76%', minWidth: 48, maxHeight: '90%', margin: 1 })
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
      appendNotice('Viewing the live transcript.')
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
    const options: { id: PaletteFlavor; label: string; description: string }[] = [
      { id: 'omp', label: 'omp', description: 'oh-my-pi accent/status hues' },
      { id: 'ansi', label: 'ansi', description: "the terminal's 16 colors" },
    ]
    const rows: PanelRow[] = options.map(option => ({
      text: `${currentFlavor === option.id ? '●' : '○'} ${option.label} · ${option.description}`,
      ...currentFlavor === option.id ? { tone: 'accent' as const } : {},
    }))
    if (!resolved.theme.color) {
      rows.push({ text: '' }, { text: 'color is off in this profile; switching has no visible effect', tone: 'dim' })
    }
    openRowsPanel(
      piPanelDeps,
      `⬢ Theme · ${currentFlavor}`,
      rows,
      { anchor: 'center', width: '60%', minWidth: 44, maxHeight: '40%', margin: 1 },
      {
        actionLabel: 'apply',
        initialIndex: Math.max(0, options.findIndex(option => option.id === currentFlavor)),
        activate: (controller) => {
          const option = options[controller.index]
          controller.close()
          if (option === undefined) {
            appendNotice('Color is off in this profile, so the theme switch is not visible.')
            return
          }
          applyThemeFlavor(option.id)
          appendNotice(`Theme: ${option.id}. Session only; set theme.palette in the profile to keep it across launches.`)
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
    if (argument !== 'omp' && argument !== 'ansi') {
      const suggestions = closestMatches(argument, ['omp', 'ansi'])
      const hint = suggestions.length === 0 ? '' : ` Did you mean "${suggestions[0]!}"?`
      return { kind: 'error', text: `Unknown theme "${rawInput.trim()}".${hint} Usage: /theme [omp|ansi]` }
    }
    applyThemeFlavor(argument)
    appendNotice([
      `Theme: ${argument}. Session only; set theme.palette in the profile to keep it across launches.`,
      ...(resolved.theme.color ? [] : ['Color is off in this profile, so the switch is not visible.']),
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
    const selection = currentSelection()
    const model = selection === undefined ? 'unset' : displayText(targetLabel(selection))
    const effort = selection === undefined
      ? 'unset'
      : selection.reasoningEffort === undefined
        ? 'default'
        : displayText(selection.reasoningEffort)
    const fields: StatusField[] = [
      { label: 'Session', value: displayText(agent.session.id) },
      { label: 'Title', value: displayText(sessionTitle ?? 'untitled') },
      { label: 'Directory', value: displayText(cwd) },
      { label: 'Model', value: `${model} (effort ${effort}; reasoning blocks ${showReasoning ? 'shown' : 'hidden'})` },
      {
        label: 'Agent',
        value: [
          agent.status,
          formatDiagnosticCount(events.length, 'event'),
          formatDiagnosticCount(turns, 'turn'),
          formatDiagnosticCount(steps, 'step'),
          formatDiagnosticCount(toolCalls, 'tool call'),
        ].join(' · '),
      },
      { label: 'Tokens', value: `${formatDiagnosticNumber(tokens.input)} input + ${formatDiagnosticNumber(tokens.output)} output` },
      {
        label: 'KV cache',
        value: rate === undefined
          ? `n/a (${formatDiagnosticNumber(tokens.cacheRead)} read + ${formatDiagnosticNumber(tokens.cacheWrite)} write)`
          : `${String(rate)}% hit (${formatDiagnosticNumber(tokens.cacheRead)} read + ${formatDiagnosticNumber(tokens.cacheWrite)} write)`,
      },
      { label: 'Context', value: context },
      { label: 'Created', value: formatDiagnosticTime(agent.session.header.createdAt) },
      { label: 'Active', value: formatDiagnosticTime(latestActivity) },
    ]
    const rows = statusPanelRows(fields, systemPrompt, registeredTools)
    if (mode === 'print') {
      chat.addChild(new Spacer(1))
      chat.addChild(new Text(palette.bold(palette.accent('Session status')), 0, 0))
      chat.addChild(new Text(rows.map(row => row.text).join('\n'), 0, 0))
      requestRender()
      return
    }
    openRowsPanel(piPanelDeps, '⬢ Session status', rows, {
      anchor: 'center', width: '88%', minWidth: 56, maxHeight: '92%', margin: 1,
    })
  }

  // Skill listing is async while `createTuiChat` is synchronous, so the TUI
  // retains the last complete invocation-neutral catalog for synchronous
  // editor completion, filters it for user invocation, and refreshes it after
  // registry invalidation.
  let skillCommands: SlashCommand[] = []
  let skillCommandScan = 0
  const refreshCommandAutocomplete = (): void => {
    const listed = ctx.commands.list(agent)
    const helpCommands = listed
      .filter(command => !isAliasCommand(command.name))
      .map(command => ({
        name: command.name,
        description: command.description,
        ...(command.input === undefined ? {} : { hint: command.input.hint }),
      }))
    const base = new CombinedAutocompleteProvider(
      [
        ...helpCommands.map((command) => {
          const completion = toSlashCompletion(command)
          if (command.name === 'pi') {
            // The advertised hint stays short; completion uses the full nested
            // grammar so `/pi memory ` and `/pi rule ` reach their own arguments.
            return {
              ...completion,
              getArgumentCompletions: (argumentPrefix: string) => {
                const skillMatch = /^skills\s+(.*)$/u.exec(argumentPrefix)
                if (skillMatch !== null) {
                  const items = skillArgumentCompletions(skillCommands, skillMatch[1] ?? '')
                  return items.length === 0 ? null : items
                }
                const items = argumentCompletions(PI_COMPLETION_HINT, argumentPrefix)
                return items.length === 0 ? null : items
              },
            }
          }
          if (command.name === 'pi-agents') {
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
                let names: readonly string[] = []
                try {
                  names = (ctx.get('permissionPresets', false) as { names?: readonly string[] } | undefined)?.names ?? []
                } catch {
                  // The preset service is optional; no suggestions without it.
                }
                const needle = argumentPrefix.trim().toLowerCase()
                if (/\s/u.test(needle)) return null
                const items = names
                  .filter(name => name.toLowerCase().startsWith(needle))
                  .map(name => ({ value: name, label: name, description: 'permission preset' }))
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
                const items = pathArgumentCompletions(pathPrefix, cwd)
                const combined = [...flags, ...items.map(item => ({ ...item, value: `${scope}${item.value}` }))]
                return combined.length === 0 ? null : combined
              },
            }
          }
          if (command.name === 'model') {
            // The catalog is async; the editor awaits this provider per keystroke.
            return {
              ...completion,
              getArgumentCompletions: async (argumentPrefix: string) => {
                const items = await modelController.argumentCompletions(argumentPrefix)
                return items.length === 0 ? null : items
              },
            }
          }
          // `/help ` completes command names, not the placeholder in its hint.
          if (command.name !== 'help') return completion
          return {
            ...completion,
            getArgumentCompletions: (argumentPrefix: string) => {
              const items = helpCommandCompletions(helpCommands, argumentPrefix)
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
    ))
  }
  const refreshVisibleSlashAutocomplete = (): void => {
    const cursor = editor.getCursor()
    const textBeforeCursor = editor.getLines().slice(cursor.line, cursor.line + 1).join('').slice(0, cursor.col)
    if (cursor.line === 0 && textBeforeCursor.startsWith('/') && !textBeforeCursor.includes(' ')) {
      // pi-tui's provider setter closes an existing menu but does not query
      // the replacement for the current draft. Tab in a slash-name context
      // only requests suggestions, so it refreshes without editing the text.
      editor.handleInput('\t')
    }
  }
  const disposeCommandChanges = ctx.on('commands/change', refreshCommandAutocomplete)
  refreshCommandAutocomplete()

  const refreshSkillCommands = (service: SkillRegistry): void => {
    const scan = ++skillCommandScan
    service.snapshot({ cwd, signal: skillAbort.signal, scope: agent }).then(
      (snapshot) => {
        if (disposed || scan !== skillCommandScan || !snapshot.complete) return
        const invocable = snapshot.skills.filter(skill => skill.invocation.userInvocable)
        // The argument-hint slot shows in the menu but is never inserted on
        // selection, so it carries the skill's scope instead of an
        // instructions placeholder. `SkillSource` is open-ended; every
        // non-project source (user, custom, bundled, runtime, …) collapses
        // to `(user)`.
        skillCommands = invocable.map(skill => ({
          name: `skill:${skill.name}`,
          description: skill.description,
          argumentHint: skill.source.startsWith('project-') ? '(project)' : '(user)',
        }))
        refreshCommandAutocomplete()
        refreshVisibleSlashAutocomplete()
        requestRender()
      },
      () => {
        // Discovery failed or was aborted on dispose; keep the base slash
        // commands so autocomplete still works without skill entries.
      },
    )
  }
  const disposeSkillChanges = skills === undefined
    ? () => {}
    : ctx.on('skills/change', () => { refreshSkillCommands(skills) })
  if (skills !== undefined) refreshSkillCommands(skills)

  // The agent scope is minted by agent-loop and intentionally inherits only
  // that core plugin's dependencies. A child command producer declares its own
  // UI-service dependency while retaining the parent agent scope and lifetime.
  const commandFiber = agent.ctx.inject(['commands'], (commandCtx) => {
    commandCtx.commands.register({
      name: 'keys',
      description: 'Alias for /help',
      handler: () => { showHelp(''); return { kind: 'success' } },
    })
    commandCtx.commands.register({
      name: 'help',
      description: 'List commands and keyboard shortcuts; /help <command> shows one',
      input: { hint: '[command]' },
      handler: ({ rawInput }) => { showHelp(rawInput); return { kind: 'success' } },
    })
    commandCtx.commands.register({
      name: 'model',
      description: 'Show or switch this session\'s model',
      input: { hint: '[[provider/]model]' },
      handler: ({ rawInput }) => {
        modelController.queueModelCommand(rawInput)
        return { kind: 'success' }
      },
    })
    commandCtx.commands.register({
      name: 'clear',
      description: 'Clear the transcript view (session history is unchanged)',
      handler: () => { clearTranscript(); return { kind: 'success' } },
    })
    commandCtx.commands.register({
      name: 'cls',
      description: 'Alias for /clear',
      handler: () => { clearTranscript(); return { kind: 'success' } },
    })
    commandCtx.commands.register({
      name: 'hist',
      description: 'Alias for /history',
      input: { hint: '[--clear|--delete <n>|<query>]' },
      handler: ({ rawInput }) => runHistory(rawInput),
    })
    commandCtx.commands.register({
      name: 'history',
      description: 'Search and insert a previous prompt, or clear persisted history',
      input: { hint: '[--clear|--delete <n>|<query>]' },
      handler: ({ rawInput }) => runHistory(rawInput),
    })
    commandCtx.commands.register({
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
    commandCtx.commands.register({
      name: 'copy',
      description: 'Copy an assistant reply or a code block to the clipboard',
      input: { hint: '[<n>|code <n|lang>]' },
      handler: ({ rawInput }) => runCopy(rawInput),
    })
    commandCtx.commands.register({
      name: 'save',
      description: 'Save this session, one turn, or the current view as Markdown, JSONL or JSON',
      input: { hint: '[--turn <n> | --view] [--json | --json-doc] [--force] [path]' },
      handler: ({ rawInput }) => runSave(rawInput),
    })
    commandCtx.commands.register({
      name: 'title',
      description: 'Show or rename this session',
      input: { hint: '[text]' },
      handler: ({ rawInput }) => runTitle(rawInput),
    })
    commandCtx.commands.register({
      name: 'rename',
      description: 'Rename this session (alias of /title)',
      input: { hint: '<text>' },
      handler: ({ rawInput }) => runRename(rawInput),
    })
    commandCtx.commands.register({
      name: 'export',
      description: 'Save this session as Markdown (alias of /save)',
      input: { hint: '[path]' },
      handler: ({ rawInput }) => runSave(rawInput),
    })
    commandCtx.commands.register({
      name: 'view',
      description: 'Show one past turn; /view all restores the live transcript',
      input: { hint: '[all|<turn>]' },
      handler: ({ rawInput }) => runView(rawInput),
    })
    commandCtx.commands.register({
      name: 'scroll',
      description: 'Scroll the transcript; /scroll bottom follows live output',
      input: { hint: '[top|bottom|up <n>|down <n>]' },
      handler: ({ rawInput }) => runScroll(rawInput),
    })
    commandCtx.commands.register({
      name: 'details',
      description: 'Select tool-card visibility and reasoning display',
      input: { hint: '[collapsed|expanded|hidden|reasoning [on|off]]' },
      handler: ({ rawInput }) => runDetails(rawInput),
    })
    commandCtx.commands.register({
      name: 'palette',
      description: 'Show every color and attribute role this terminal renders',
      handler: () => { showPalette(); return { kind: 'success' } },
    })
    commandCtx.commands.register({
      name: 'search',
      description: 'Alias for /find',
      input: { hint: '[--role <role>] <text>' },
      handler: ({ rawInput }) => runFind(rawInput),
    })
    commandCtx.commands.register({
      name: 'find',
      description: 'Search this session transcript; --role restricts the speaker',
      input: { hint: '[--role <role>] <text>' },
      handler: ({ rawInput }) => runFind(rawInput),
    })
    commandCtx.commands.register({
      name: 'theme',
      description: 'Show or switch this session\'s palette flavor',
      input: { hint: '[omp|ansi]' },
      handler: ({ rawInput }) => runTheme(rawInput),
    })
    commandCtx.commands.register({
      name: 'tokens',
      description: 'Show this session\'s token usage and context occupancy',
      handler: () => showTokens(),
    })
    commandCtx.commands.register({
      name: 'trace',
      description: 'Show the tail of this session\'s event trace in a panel',
      handler: () => showTrace(),
    })
    commandCtx.commands.register({
      name: 'tips',
      description: 'Show keyboard and workflow tips',
      handler: () => ({ kind: 'success', text: ['Tips:', ...tipLines(OMP_TIPS)].join('\n') }),
    })
    commandCtx.commands.register({
      name: 'recap',
      description: 'Queue a recap turn over this session so far',
      handler: () => {
        deliver(RECAP_PROMPT)
        return { kind: 'success', text: 'Queued a recap of this session.' }
      },
    })
    commandCtx.commands.register({
      name: 'init',
      description: 'Queue a turn that writes this workspace\'s AGENTS.md',
      handler: () => {
        deliver(INIT_PROMPT)
        return { kind: 'success', text: 'Queued AGENTS.md initialization.' }
      },
    })
    commandCtx.commands.register({
      name: 'effort',
      description: 'Show or set this model\'s reasoning effort',
      input: { hint: '[id]' },
      handler: ({ rawInput }) => {
        modelController.setEffort(rawInput)
        return { kind: 'success' }
      },
    })
    commandCtx.commands.register({
      name: 'activity',
      description: 'Switch the working-indicator glyph preset',
      input: { hint: `[${ACTIVITY_FLAVORS.join('|')}]` },
      handler: ({ rawInput }) => runActivity(rawInput),
    })
    commandCtx.commands.register({
      name: 'panel',
      description: 'Toggle the right-hand session panel (Ctrl+B)',
      input: { hint: '[on|off]' },
      handler: ({ rawInput }) => runPanel(rawInput),
    })
    commandCtx.commands.register({
      name: 'vim',
      description: 'Toggle Vim keybindings in the prompt editor',
      input: { hint: '[on|off]' },
      handler: ({ rawInput }) => runVim(rawInput),
    })
    commandCtx.commands.register({
      name: 'settings',
      description: 'View and toggle terminal presentation settings (saved for later launches)',
      handler: () => runSettings(),
    })
    commandCtx.commands.register({
      name: 'timeline',
      description: 'Jump to a turn; bare opens the turn timeline',
      input: { hint: '[turn]' },
      handler: ({ rawInput }) => runTimeline(rawInput),
    })
    commandCtx.commands.register({
      name: 'provider',
      description: 'List registered LLM providers and the current route',
      handler: () => showProviders(),
    })
    commandCtx.commands.register({
      name: 'mcp',
      description: 'Show managed MCP servers and their state',
      handler: () => showMcp(),
    })
    commandCtx.commands.register({
      name: 'plugin',
      description: 'Show this profile\'s Loader entries and their state',
      handler: () => showPlugins(),
    })
    commandCtx.commands.register({
      name: 'preset',
      description: 'Show agent presets declared by this profile',
      handler: () => showPresets(),
    })
    commandCtx.commands.register({
      name: 'agentview',
      description: 'Browse sessions across all workspaces',
      handler: () => {
        resume.showResume({ scope: 'all' })
        return { kind: 'success' }
      },
    })
    commandCtx.commands.register({
      name: 'home',
      description: 'List workspaces and their session counts',
      handler: () => showWorkspaces(),
    })
    commandCtx.commands.register({
      name: 'workspace',
      description: 'List workspaces; resuming a session switches workspace',
      handler: () => showWorkspaces(),
    })
    commandCtx.commands.register({
      name: 'add-dir',
      description: 'Show the sandbox policy scope for this session',
      handler: () => showSandbox(),
    })
    commandCtx.commands.register({
      name: 'login',
      description: 'Show stored credential records (addresses and kinds only)',
      handler: () => showCredentials(),
    })
    commandCtx.commands.register({
      name: 'hooks',
      description: 'Explain where hooks run for this profile',
      handler: () => ({
        kind: 'success',
        text: 'Hooks run inside the DSH host (agent pre-step, approval and tool seams); this terminal does not own a hook registry. Configure them in the profile composition.',
      }),
    })
    commandCtx.commands.register({
      name: 'update',
      description: 'Show how to update this installation',
      handler: () => ({
        kind: 'success',
        text: `dsh-pi ${pluginVersion()} is installed as a dsh profile bundle. Update with: npm install -g @deepseek-harness-pi/dsh-pi@latest, then dsh-pi setup and restart.`,
      }),
    })
    commandCtx.commands.register({
      name: 'migrate',
      description: 'Explain conversation import status',
      handler: () => ({
        kind: 'success',
        text: 'Importing conversations from other agents is not bundled: dsh-pi reads DSH sessions only. Use the host migration tooling (dsh migrate) when the deployment provides it.',
      }),
    })
    commandCtx.commands.register({
      name: 'terminal-setup',
      description: 'Show the terminal capabilities this front door expects',
      handler: () => ({ kind: 'success', text: ['Terminal setup:', ...terminalSetupLines()].join('\n') }),
    })
    commandCtx.commands.register({
      name: 'jobs',
      description: 'Show this session\'s background jobs',
      handler: () => showJobs(),
    })
    commandCtx.commands.register({
      name: 'agents',
      description: 'Open the agent hub: live roster, background jobs, goal and plan',
      handler: () => {
        void openPiHub(piPanelDeps).catch((error: unknown) => {
          ctx.logger.warn(`ui-tui: Pi Hub failed: ${errorChain(error)}`)
        })
        return { kind: 'success' }
      },
    })
    commandCtx.commands.register({
      name: 'reload',
      description: 'EXPERIMENTAL (dev): re-read loader config files and apply the diff (idle only)',
      handler: () => { runReload(); return { kind: 'success' } },
    })
    commandCtx.commands.register({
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
    commandCtx.commands.register({
      name: 'fork',
      description: 'Fork this conversation into a new session and switch to it',
      handler: () => runFork(),
    })
    commandCtx.commands.register({
      name: 'rewind',
      description: 'Fork the log up to just before one turn; /rewind lists turns',
      input: { hint: '[turn]' },
      handler: ({ rawInput }) => runRewind(rawInput),
    })
    commandCtx.commands.register({
      name: 'tree',
      description: 'Show this session\'s lineage: ancestors and forks',
      handler: () => showTree(),
    })
    commandCtx.commands.register({
      name: 'resume',
      description: 'List resumable sessions; Ctrl+P previews the highlighted one',
      handler: () => { resume.showResume(); return { kind: 'success' } },
    })
    commandCtx.commands.register({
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
    const exitHandler = (): CommandResult => {
      requestExit()
      return { kind: 'success' }
    }
    commandCtx.commands.register({
      name: 'exit',
      description: 'Exit after the active turn reaches idle',
      handler: exitHandler,
    })
    commandCtx.commands.register({
      name: 'quit',
      description: 'Exit after the active turn reaches idle',
      handler: exitHandler,
    })
    commandCtx.commands.register({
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
      text: () => agent.ctx.tools.get('read', agent) === undefined ? '' : FILE_REFERENCE_PROMPT,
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
          appendNotice(execution.result.text, execution.result.kind === 'error' ? 'error' : 'info')
        }
      },
      (error: unknown) => {
        if (!disposed) {
          appendNotice(`Command failed: ${errorChain(error)}`, 'error')
        }
      },
    ).finally(() => { commandControllers.delete(controller) })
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

  const dispatchMessage = (content: ContentBlock[], attachedContext?: UserMessage): void => {
    if (disposed) {
      appendNotice(`Agent "${agent.id}" is disposed.`, 'error')
      return
    }
    if (agent.status === 'running') {
      // Steering is never subject to prompt admission; an attached snapshot
      // drains beside it at the same step boundary through the outbox.
      if (attachedContext !== undefined) {
        agent.inject(attachedContext)
      }
      const message = createUserMessage({ content, source: { kind: 'user' } })
      // Tracked before steering: an idle driver claims the next-step message
      // synchronously, so its `agent/inbox/claimed` can run before steer returns.
      pendingSteering.add(message.id)
      try {
        agent.steer(message)
      } catch (error: unknown) {
        pendingSteering.delete(message.id)
        throw error
      }
      refreshStatus()
      return
    }
    if (attachedContext === undefined) {
      agent.followup(createUserMessage({ content, source: { kind: 'user' } }))
      return
    }
    // Idle: the snapshot rides the prompt's admission transaction so a
    // blocking hook discards both together.
    let cleanedUp = false
    let discarded = false
    const message: UserMessage = createUserMessage({ content, source: { kind: 'user' } })
    const cleanup = (): void => {
      // Every completion path detaches both listeners. Keep this
      // idempotent so later cleanup paths cannot double-release them.
      /* v8 ignore next -- unreachable idempotence guard, see above */
      if (cleanedUp) return
      cleanedUp = true
      detachPreStep()
      detachDiscard()
    }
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

  /** Deliver a user turn to the agent: steer while running, send while idle, or report a disposed agent. */
  const deliver = (payload: string): void => {
    dispatchMessage([{ type: 'text', text: payload }])
  }

  /** Load a manually invoked skill and deliver its rendered body as a user turn, reporting lookup outcomes as notices. */
  const invokeSkill = (name: string, instructions: string): void => {
    if (skills === undefined) {
      appendNotice('Skills are not available in this session.', 'warning')
      return
    }
    const lookup = { cwd, signal: skillAbort.signal, scope: agent }
    const reportFailure = (error: unknown): void => {
      if (disposed) return
      appendNotice(`Skill "${name}" failed to load: ${errorChain(error)}`, 'error')
    }
    skills.list(lookup).then(
      (summaries) => {
        if (disposed) return
        const summary = summaries.find(skill => skill.name === name)
        if (summary === undefined) {
          const suggestions = closestMatches(name, summaries.map(skill => skill.name))
          appendNotice(suggestions.length === 0
            ? `Unknown skill: ${name}`
            : `Unknown skill: ${name}. Did you mean ${joinChoices(suggestions.map(candidate => `/skill:${candidate}`))}?`, 'warning')
          return
        }
        if (!summary.invocation.userInvocable) {
          appendNotice(`Skill "${name}" is not available for user invocation.`, 'warning')
          return
        }
        skills.get(name, lookup).then(
          (skill) => {
            if (disposed) return
            if (skill === undefined) {
              appendNotice(`Unknown skill: ${name}`, 'warning')
              return
            }
            if (!skill.invocation.userInvocable) {
              appendNotice(`Skill "${name}" is not available for user invocation.`, 'warning')
              return
            }
            deliver(renderSkillInvocation(skill, instructions))
          },
          reportFailure,
        )
      },
      reportFailure,
    )
  }

  // EXPERIMENTAL, dev-only: manually re-read every file-backed loader config
  // tree and apply the diff to the running app — the same path the HMR
  // watcher's config-change branch drives, minus the watcher. Useful when the
  // watcher misses an edit (replace-by-rename saves) or HMR is not mounted.
  // Module-source hot reload stays watcher-owned; this refreshes configs only.
  let reloadInFlight = false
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
      appendNotice('A config reload is already running.', 'warning')
      return
    }

    // Optional-service lookup: the TUI must not depend on the Loader (tests
    // and embedders run without one), so `loader` stays out of `inject` and
    // is read through the non-throwing `ctx.get` accessor — a bare `ctx.loader`
    // proxy read would throw `cannot get property without inject` in a fiber.
    const loader = ctx.get('loader') as { entries(): Iterable<{ subtree?: { refresh?(): Promise<void> } }> } | undefined
    if (loader === undefined) {
      appendNotice('/reload needs the cordis Loader; this runtime has none.', 'warning')
      return
    }
    const refreshes: Promise<void>[] = []
    for (const entry of loader.entries()) {
      if (entry.subtree?.refresh !== undefined) refreshes.push(entry.subtree.refresh())
    }
    reloadInFlight = true
    appendNotice(`Reloading ${refreshes.length} config tree(s)… (experimental)`)
    // refresh() never rejects (it warns and keeps the running tree), so the
    // join can only fulfill; the catch arm guards a future contract change.
    void Promise.all(refreshes).then(() => {
      appendNotice('Config reload complete. Unchanged files were skipped; invalid files keep the running tree (see logs).')
    }).catch((error: unknown) => {
      appendNotice(`Config reload failed: ${errorChain(error)}`, 'error')
    }).finally(() => {
      reloadInFlight = false
    })
  }

  editor.onSubmit = (value: string) => {
    const text = value.trim()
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
    const restoreSubmittedInput = (): void => {
      if (editor.getText() === '') editor.setText(value)
    }
    // `/skill:<name>` carries a colon, which the command registry's name
    // grammar rejects, so it is intercepted before generic command routing.
    if (text.startsWith(SKILL_COMMAND_PREFIX)) {
      editor.addToHistory(text)
      editor.setText('')
      const { name: skillName, instructions } = parseSkillCommand(text)
      if (skillName === '') appendNotice('Usage: /skill:<name> [instructions]', 'warning')
      else invokeSkill(skillName, instructions)
      return
    }
    if (value.startsWith('/')) {
      editor.addToHistory(text)
      editor.setText('')
      runCommand(value)
      return
    }
    if (currentSelection() === undefined) {
      // Without a route the host rejects the turn with an internal
      // provider/model error; name the fix instead and keep the text.
      restoreSubmittedInput()
      appendNotice('No model is selected for this session. Run /model to choose one.', 'warning')
      return
    }
    promptHistory = rememberPrompt(promptHistory, text)
    void appendPromptHistory(promptHistoryFile, text)
    let parsed: ReturnType<typeof parseSessionReferenceText>
    try {
      parsed = parseSessionReferenceText(text)
    } catch (error: unknown) {
      restoreSubmittedInput()
      appendNotice(`Invalid session reference: ${errorChain(error)}`, 'error')
      return
    }
    if (parsed.references.length === 0) {
      editor.addToHistory(text)
      editor.setText('')
      dispatchMessage([{ type: 'text', text: parsed.text }])
      return
    }
    const sessionReferences = ctx.get('sessionReferenceResolver')
    if (sessionReferences === undefined) {
      restoreSubmittedInput()
      appendNotice('Session reference capability unavailable.', 'error')
      return
    }
    // The service sizes and truncates referenced snapshots against the model
    // route of the step this prompt will enter.
    const route = currentSelection()
    if (route === undefined) {
      restoreSubmittedInput()
      appendNotice('Session references need a selected model route; send /model first.', 'error')
      return
    }
    const controller = new AbortController()
    referenceControllers.add(controller)
    editor.disableSubmit = true
    void sessionReferences.prepare(
      agent,
      [{ type: 'text', text: parsed.text }],
      parsed.references,
      { provider: route.provider, model: route.model },
      controller.signal,
    ).then((prepared) => {
      if (disposed) return
      editor.addToHistory(text)
      if (editor.getText() === value) editor.setText('')
      // The snapshot travels with the prompt so a blocking admission hook
      // discards them together — see dispatchMessage's attached-context path.
      dispatchMessage(prepared.content, prepared.additionalContext)
    }, (error: unknown) => {
      if (!disposed && !controller.signal.aborted) {
        restoreSubmittedInput()
        appendNotice(`Session reference failed: ${errorChain(error)}`, 'error')
      }
    }).finally(() => {
      referenceControllers.delete(controller)
      editor.disableSubmit = false
      requestRender()
    })
  }

  const removeInputListener = ui.addInputListener((data) => {
    // The alternate screen owns no scrollback, so the wheel is ours to route:
    // one notch moves three lines through the transcript. Every other mouse
    // report is swallowed here — a click must never reach the editor as text —
    // and, with a panel open, the wheel does not scroll behind it.
    const wheel = mouseWheelDirection(data)
    if (wheel !== undefined) {
      if (!overlayManager.hasActiveOverlay()
        && questionContainer.children.length === 0
        && transcriptViewport.scrollBy(wheel * WHEEL_LINES)) {
        requestRender()
      }
      return { consume: true }
    }
    if (isMouseReport(data)) return { consume: true }
    if (overlayManager.hasActiveOverlay()) return undefined
    if (questionContainer.children.length === 0
      && !editor.isShowingAutocomplete()
      && (editor.getLines().length === 1 || transcriptViewport.scrolled)) {
      if (matchesKey(data, Key.pageUp)) {
        scrollTranscript(-1)
        return { consume: true }
      }
      if (matchesKey(data, Key.pageDown)) {
        scrollTranscript(1)
        return { consume: true }
      }
    }
    if (questionContainer.children.length === 0 && !editor.isShowingAutocomplete()) {
      if (matchesKey(data, Key.f3) || matchesKey(data, Key.shift('f3'))) {
        if (lastSearchNeedle === undefined) {
          appendNotice('No previous /find query; run /find first.', 'warning')
          return { consume: true }
        }
        const direction: -1 | 1 = matchesKey(data, Key.shift('f3')) ? -1 : 1
        if (!transcriptViewport.findNext(lastSearchNeedle, direction)) {
          appendNotice(`No transcript match for "${displayInlineText(lastSearchNeedle)}".`)
        } else {
          requestRender()
        }
        return { consume: true }
      }
      if (matchesKey(data, Key.ctrl('p'))) {
        openHistoryPanel('')
        return { consume: true }
      }
      if (matchesKey(data, Key.ctrl('home'))) {
        scrollTranscriptTo('top')
        return { consume: true }
      }
      if (matchesKey(data, Key.ctrl('end'))) {
        scrollTranscriptTo('bottom')
        return { consume: true }
      }
    }
    if (questionContainer.children.length === 0 && matchesKey(data, Key.ctrl('t'))) {
      openToolPanel()
      return { consume: true }
    }
    if (matchesKey(data, Key.ctrl('o'))) {
      toggleTools()
      return { consume: true }
    }
    if (matchesKey(data, Key.ctrl('r'))) {
      toggleReasoning()
      return { consume: true }
    }
    if (matchesKey(data, Key.ctrl('f'))) {
      openFindPrompt()
      return { consume: true }
    }
    if (matchesKey(data, Key.ctrl('l'))) {
      ui.invalidate()
      ui.requestRender(true)
      return { consume: true }
    }
    if (matchesKey(data, Key.escape) && agent.status === 'running') {
      agent.cancel({ kind: 'user' })
      return { consume: true }
    }
    if (matchesKey(data, Key.ctrl('c'))) {
      if (agent.status === 'running') {
        agent.cancel({ kind: 'user' })
      } else if (editor.getText() !== '') {
        // setText cancels the completion list too, but nothing schedules a
        // frame from inside an input listener: without this render the cleared
        // editor and its dismissed list stay on screen until the next key,
        // which reads as "Ctrl+C did nothing".
        editor.setText('')
        requestRender()
      } else {
        requestExit()
      }
      return { consume: true }
    }
    if (matchesKey(data, Key.ctrl('d'))) {
      if (agent.status === 'running') appendNotice('Cancel the active turn before exiting.', 'warning')
      else requestExit()
      return { consume: true }
    }
    return undefined
  })

  // The chunk frame carries no turn/step; remember the attempt's start frame
  // and prefer the step currently rendering when a start frame was missed.
  let streamedPosition: StepPosition | undefined
  const disposeAssistantStream = ctx.on('agent/assistant-stream', ({ agent: subject, frame }) => {
    if (subject !== agent) return
    if (viewRange !== undefined) return
    if (frame.type === 'start') {
      streamedPosition = { turn: frame.turn, step: frame.step }
      return
    }
    if (frame.type !== 'chunk') return
    const position = streaming?.position ?? streamedPosition
    if (position === undefined) return
    stepTimingTracker.observeChunk(position, frame.time, frame.chunk)
    if (streaming === undefined
      || streaming.position.turn !== position.turn
      || streaming.position.step !== position.step) {
      requestRender()
      return
    }
    streaming.update(frame.chunk)
    // The first streamed text/reasoning may make this step the turn's
    // hidden-mode header owner (or a continuation with a visible body).
    applyTurnFolding(streaming.position.turn)
    requestRender()
  })
  const disposeInboxInserted = ctx.on('agent/inbox/inserted', ({ agent: subject, message }) => {
    if (subject !== agent || message.source.kind !== 'user') return
    if (viewRange !== undefined) return
    // Only steering (next-step user input) belongs in the conversation now; a
    // queued follow-up appears when its turn claims it, and injected context
    // renders as its own context card.
    if (!agent.inbox.nextStep.some(item => item.id === message.id)) return
    renderSteering(message)
  })

  const disposeSessionEvents = ctx.on('session/event', (session, event) => {
    if (session !== agent.session) return
    if (event.type === 'tool/result') fileSearch.invalidate()
    recordEventUsage(tokens, event)
    if (event.type === 'turn/start' && runningStatus !== undefined) runningStatus.turn = event.data.turn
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
        runtime.terminal.setProgress(true)
      }
      requestRender()
      return
    }
    if (event.type === 'compaction/end' && event.data.turn === null && compacting !== undefined) {
      const fadeOutGlyph = runningPhaseGlyph(agent.session.snapshotEvents(), false, true, undefined, statusGlyphs())
      clearInterval(compacting.timer)
      compacting = undefined
      if (event.data.error !== undefined) {
        appendNotice(`Compaction failed: ${event.data.error}`, 'warning')
      }
      // A concurrently running turn owns the indicator. Keep its timer and
      // progress bit instead of letting the compaction fade clear that state.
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
    renderEvent(event, { addHistory: false })
    requestRender()
  })
  const settlePendingSteering = (id: MessageId): void => {
    if (pendingSteering.delete(id)) refreshStatus()
  }
  const disposeClaimed = ctx.on('agent/inbox/claimed', ({ agent: subject, message }) => {
    if (subject !== agent) return
    removeSteering(message.id)
    settlePendingSteering(message.id)
  })
  const disposeDiscarded = ctx.on('agent/inbox/discarded', ({ agent: subject, message }) => {
    if (subject !== agent) return
    removeSteering(message.id)
    settlePendingSteering(message.id)
  })
  const disposeStatus = ctx.on('agent/status', ({ agent: subject, status }) => {
    if (subject !== agent) return
    // Leaving 'running' ends the turn's status line; clear any badge so the
    // next running turn starts from zero (and a cancellation, which discards
    // the queue without logging drains, cannot strand a stale count).
    if (status !== 'running') pendingSteering.clear()
    setStatus(status)
  })
  const disposeError = ctx.on('agent/error', ({ agent: subject, turn, error }) => {
    if (subject !== agent) return
    liveErrors.add(turn)
    // Full cause chain: wrapper messages like `fetch failed` carry the
    // actionable transport detail on `cause`.
    appendNotice(errorChain(error), 'error')
  })
  const disposeAgent = ctx.on('agent/disposed', ({ agent: subject }) => {
    if (subject !== agent) return
    // The agent left the registry (e.g. an agent-loop-only reload) while the
    // TUI stays mounted. Retained agents accept deliveries after detachment, so
    // without this a later send would drive a zombie agent/session; mark
    // disposed so dispatchMessage reports it instead.
    // The hard clear also retires live compaction. A later compaction/end is
    // intentionally presentation-silent: this disposal notice owns the
    // terminal outcome, and no animation may survive agent detachment.
    clearStatus()
    appendNotice(`Agent "${agent.id}" was disposed.`, 'warning')
    disposed = true
  })

  const detachListeners = (): void => {
    skillAbort.abort()
    fileSearch.dispose()
    removeInputListener()
    disposeCommandChanges()
    disposeSkillChanges()
    disposePromptChanges()
    for (const value of promptValues) value.dispose()
    stopBannerReveal()
    disposeSessionEvents()
    disposeAssistantStream()
    disposeInboxInserted()
    disposeClaimed()
    disposeDiscarded()
    disposeStatus()
    disposeError()
    disposeAgent()
    disposeSchemeListener()
    for (const dispose of disposePiPanels) dispose()
    modelController.detach()
  }

  // Sweep reveal of the whole banner: the header wipes in left-to-right over
  // ~BANNER_REVEAL_STEPS frames (started after `ui.start()` succeeds).
  // Configured subtitles skip it so deployments (and snapshot fixtures) stay
  // frame-deterministic.
  let revealTimer: ReturnType<typeof setInterval> | undefined
  const stopBannerReveal = (): void => {
    if (revealTimer === undefined) return
    clearInterval(revealTimer)
    revealTimer = undefined
    header.setRevealWidth(undefined)
  }
  const startBannerReveal = (): void => {
    if (config.welcome !== undefined) return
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
  const restoredGoal = foldGoal(agent.session.snapshotEvents()).goal
  /* v8 ignore next -- goal replay coverage lives with the goal seam; the TUI only formats its startup notice. */
  if (restoredGoal !== undefined && restoredGoal.phase !== 'complete') {
    appendNotice(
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
    clearStatus()
    questions.unregister()
    ui.stop()
    screen.leave()
    throw error
  }
  tuiServiceFiber = ctx.inject([], (serviceCtx) => {
    new TuiExtensionServiceImpl(serviceCtx, agent, overlayManager)
  })
  startBannerReveal()

  // A launcher-seeded first turn (`dsh migrate`/`dsh upgrade`):
  // invoke the named skill exactly as a typed `/skill:<name>` would, once the
  // chat is live and the agent is idle. The launcher sets this only for a fresh
  // session, so there is no prior turn to collide with; invokeSkill reports an
  // unknown skill as a notice.
  if (config.initialSkill !== undefined) invokeSkill(config.initialSkill, '')

  return {
    async dispose(): Promise<void> {
      detachListeners()
      await shutdown(false)
      disposePanelKey()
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

  const stopWaiting = (): void => {
    disposeCreated()
    disposeFailure()
  }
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
      // In-process `/new` and live-session resume: the host owns agent creation
      // and the channel swap, so the chat only asks and keeps its boundary.
      newSession: () => replaceSession(),
      adoptSession: target => adoptSession(target),
      forkSession: options => forkSession(options),
    }, agent.id)
    // The host row's `/pi` probes read one in-process record of what the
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
  const start = (agent: Agent): void => {
    if (settled || !matchesTuiIdentity(agent)) return
    settled = true
    stopWaiting()
    present(agent)
  }
  const fail = (failedSessionId: SessionId, error: unknown): void => {
    if (settled || !isTarget(failedSessionId)) return
    settled = true
    stopWaiting()
    runtime.terminal.write(displayText(`ui-tui: session "${sessionId}" failed to start: ${errorChain(error)}\n`))
    runtime.exit(1)
  }

  const disposeCreated = ctx.on('agent/created', ({ agent }) => {
    start(agent)
    return undefined
  })
  const disposeFailure = ctx.on('agent-loop/config-start-failed', ({ sessionId: failedSessionId, error }) => {
    fail(failedSessionId, error)
  })
  ctx.effect(() => () => {
    const controller = mounted
    const handle = mountedHandle
    mounted = undefined
    mountedAgent = undefined
    mountedHandle = undefined
    resetContributionState()
    void controller?.dispose()
    void handle?.dispose()
  }, 'ui-tui')

  const existing = ctx.agents.get(sessionId)
  if (existing !== undefined) start(existing)
}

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
  void ctx.root.fiber.dispose().then(
    () => { clearTimeout(timeout); exitOnce() },
    () => { clearTimeout(timeout); exitOnce() },
  )
}

/** Cordis entry point using the process terminal; explicit TUI composition requires a TTY pair. */
/* v8 ignore start -- production process wiring; fake-terminal tests cover mountTui/createTuiChat,
   and apps/cli PTY smokes cover the real entry */
export function apply(ctx: Context, config: Config): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('ui-tui: both stdin and stdout must be TTYs; use the one-shot @deepseek-ai/dsh-cli-demo app for pipes')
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
  const layered = mergeTuiSettings(config, settings)
  mountTui(ctx, Object.assign(
    {},
    layered,
    { theme: Object.assign({}, layered.theme, { truecolor }) },
    initialSkill === undefined ? {} : { initialSkill },
  ), {
    terminal: new ProcessTerminal(),
    exit: (code) => { disposeRootAndExit(ctx, code) },
    ...resumeHost === undefined ? {} : { handoffResume: (sessionId, cwd) => resumeHost.handoff(sessionId, cwd) },
    ...goodbyeMessage === undefined ? {} : { goodbyeMessage },
  })
}
/* v8 ignore stop */
