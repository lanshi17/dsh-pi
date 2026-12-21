/**
 * Terminal interface language.
 *
 * The terminal starts in English unless the user has chosen another language
 * through `/settings` or `/lang`. This preference only affects the interface.
 *
 * @module dsh-pi/terminal/i18n
 */

/** Every supported language, in picker order. */
export const LOCALES = ['en', 'zh'] as const
export type Locale = typeof LOCALES[number]
const DEFAULT_LOCALE: Locale = 'en'

/** One language's strings. */
export interface Messages {
  readonly transcript: {
    readonly you: string
    readonly result: (outcome: string) => string
    readonly completed: string
    readonly ended: string
  }
  readonly usage: {
    readonly tokens: (input: string, output: string, reasoning: string) => string
    readonly cache: (read: string, write: string, hit?: number) => string
    readonly server: (search: number, fetch: number, images: number) => string
    readonly context: (used: string, window?: string, percent?: number) => string
    readonly unknown: string
  }
  readonly composer: {
    readonly task: string
    readonly commands: string
    readonly files: string
    readonly shortcuts: string
    readonly insert: string
    readonly complete: string
    readonly submit: string
    readonly move: string
    readonly steer: string
    readonly cancel: string
    readonly exit: string
    readonly context: string
    readonly cache: string
    readonly unset: string
    readonly queued: string
    readonly queueSteering: string
    readonly queueNext: string
    readonly queueAttachment: string
    readonly queueHint: (key: string) => string
    readonly scrolled: string
    readonly below: (count: number) => string
    readonly latest: string
    readonly quick: Readonly<Record<'model' | 'resume' | 'history' | 'settings' | 'help' | 'reload-plugins' | 'retry', string>>
    readonly status: {
      readonly retry: (turn: number) => string
      readonly reloadBusy: string
      readonly context: (percent: number) => string
      readonly queue: (count: number) => string
      readonly todo: (done: number, total: number) => string
      readonly jobs: (running: number) => string
      readonly tools: (count: number) => string
    }
  }
  readonly plugins: {
    readonly busy: string
    readonly noProfile: string
    readonly noHost: string
    readonly commands: (count: number, bundled: number) => string
    readonly presets: (count: number) => string
    readonly noPresets: string
    readonly mcp: (count: number) => string
    readonly noMcp: string
    readonly restart: (count: number, reason?: string) => string
    readonly hooks: string
    readonly skills: (count: number) => string
    readonly incomplete: string
    readonly failed: (error: string) => string
  }
  readonly controls: {
    readonly paused: string
    readonly running: string
    readonly pauseBadge: string
    readonly restartBusy: string
    readonly restartUnsupported: string
    readonly restartVolatile: string
    readonly restartSave: string
    readonly restartPending: string
    readonly guided: string
  }
  readonly retryTurn: {
    readonly hint: string
    readonly busy: string
    readonly queued: (turn: number) => string
    readonly confirm: string
    readonly changed: string
  }
  readonly tips: readonly string[]
  readonly tipsTitle: string
  readonly sessionPanel: {
    readonly session: string
    readonly hide: string
    readonly model: string
    readonly cwd: string
    readonly tokens: string
    readonly goal: string
    readonly jobs: string
    readonly none: string
    readonly counts: (running: number, total: number) => string
  }
  /** `/help` heading. */
  readonly commands: string
  /** `/help` usage hint under the heading. */
  readonly helpHint: string
  /** Section names rendered by `/help`. */
  readonly sections: Readonly<Record<'Terminal' | 'dsh-pi' | 'Skills' | 'Host', string>>
  /** `/lang` usage line. */
  readonly languageUsage: string
  /** `/lang` confirmation after a successful switch. */
  readonly languageSet: string
  readonly languageSaveFailed: (reason: string) => string
  /** `/setup` panel strings. */
  readonly setup: {
    readonly title: string
    readonly providers: string
    readonly model: string
    readonly workspace: string
    readonly branch: string
    readonly sandbox: string
    readonly editor: string
    readonly color: string
    readonly hyperlinks: string
    readonly images: string
    readonly commands: string
    readonly skills: string
    readonly sessions: string
    readonly planMode: string
    readonly version: string
    readonly nextSteps: string
    readonly noneRegistered: string
    readonly registered: (count: number) => string
    readonly noRoute: string
    readonly effort: (effort: string) => string
    readonly notGit: string
    readonly noSandbox: string
    readonly sandboxRoot: (mode: string, root: string) => string
    readonly sandboxExtra: (extras: string) => string
    readonly noEditor: string
    readonly truecolor: string
    readonly ansi256: string
    readonly imagesNone: string
    readonly unknown: string
    readonly registeredCount: (count: number) => string
    readonly availableCount: (count: number) => string
    readonly sessionStore: string
    readonly noSessionStore: string
    readonly hints: Readonly<Record<'provider' | 'model' | 'editor' | 'sessions', string>> & {
      readonly route: (provider: string) => string
    }
  }
  /** Overlay panel names. */
  readonly panels: Readonly<Record<
    'context' | 'git' | 'worktrees' | 'security' | 'securityScans' | 'timeline' | 'sessionTree'
    | 'localFiles' | 'theme' | 'marketplace' | 'piHub' | 'piStats' | 'rewind' | 'btw'
    | 'providers' | 'mcp' | 'plugins' | 'presets' | 'workspaces' | 'credentials' | 'jobs' | 'sessionStatus' | 'todo' | 'changelog' | 'stats' | 'tools' | 'queue' | 'events',
    string
  >>
  /** Short values shared by panels. */
  readonly values: {
    readonly on: string
    readonly off: string
    readonly shown: string
    readonly hidden: string
  }
  /** Footer hints for `PiPanel` overlays. */
  readonly panelHints: {
    readonly select: string
    readonly view: string
    readonly close: string
    readonly remove: string
    readonly toggleHidden: string
    readonly run: string
    readonly empty: string
  }
  /** Notices emitted by commands. */
  readonly notices: {
    readonly collabDisabled: string
    readonly collabOff: string
    readonly collabAlready: (url: string) => string
    readonly collabStarted: (url: string) => string
    readonly collabStopped: string
    readonly webhookStarted: (url: string) => string
    readonly webhookNoSecret: string
    readonly webhookStartFailed: (message: string) => string
    readonly webhookTaskQueued: (event: string, id: string) => string
    readonly feishuStarted: (url: string) => string
    readonly feishuLongConnectionStarted: string
    readonly feishuNoKey: string
    readonly feishuNoCredentials: string
    readonly feishuStartFailed: (message: string) => string
    readonly feishuTaskQueued: (event: string, id: string) => string
    readonly notifyWsStarted: (host: string) => string
    readonly notifyWsNoToken: string
    readonly notifyWsStartFailed: (message: string) => string
    readonly notifyWsTaskQueued: (title: string, id: string) => string
    readonly securityDisabled: string
    readonly securityScanning: (names: string) => string
    readonly securityNoScans: string
    readonly localNoEditor: string
    readonly localEdited: (name: string) => string
    readonly openOpening: (url: string) => string
    readonly openNoLink: string
    readonly copiedCode: (label: string) => string
    readonly copiedReply: (position: number) => string
    readonly clipboardProbe: (marker: string) => string
    readonly dumpCopied: (lines: number, bytes: number, truncatedAt: number | undefined) => string
    readonly themeSession: (flavor: string) => string
    readonly themeInvisible: string
    readonly saveVerbSaved: string
    readonly saveVerbOverwrote: string
    readonly saveScopeSession: string
    readonly saveScopeTurn: (turn: number) => string
    readonly saveCode: (verb: string, label: string, language: string, target: string, bytes: number) => string
    readonly saveSession: (verb: string, scope: string, format: string, events: number, target: string, bytes: number) => string
    readonly saveError: (what: string, message: string) => string
    readonly saveLast: string
    readonly saveWhatCode: string
    readonly saveWhatTranscript: string
    readonly turnLimit: string
    readonly turnBlocked: string
    readonly turnInterrupted: string
    readonly turnForkBoundary: string
    readonly cancellingExit: string
    readonly findPredates: string
    readonly transcriptCleared: string
    readonly transcriptBottom: string
    readonly clearCancelled: string
    readonly saveCancelled: string
    readonly forkBusy: string
    readonly rewindBusy: string
    readonly alreadyInWorktree: string
    readonly worktreeRemovalCancelled: string
    readonly marketplaceCancelled: string
    readonly noTurns: string
    readonly viewingLive: string
    readonly skillsUnavailable: string
    readonly btwEmpty: string
    readonly reloadRunning: string
    readonly reloadNoLoader: string
    readonly reloadComplete: string
    readonly skillUsage: string
    readonly skillsSearchUsage: string
    readonly skillsVerbUnavailable: (verb: string) => string
    readonly noModel: string
    readonly permissionUnavailable: string
    readonly sessionRefUnavailable: string
    readonly sessionRefNeedsModel: string
    readonly noFindQuery: string
    readonly cancelBeforeExit: string
    readonly bgDisabled: string
    readonly bgStarted: (id: string, command: string, log: string) => string
    readonly bgExited: (id: string, code: number) => string
    readonly bgStopped: (id: string) => string
    readonly bgNone: string
    readonly bgUsage: string
    readonly bgNoSuchTask: (id: string) => string
    readonly bgTail: string
    readonly bgEmptyLog: (id: string) => string
    readonly bgRestarted: (from: string, to: string) => string
    readonly teamDisabled: string
    readonly commitConfirmTitle: (message: string) => string
    readonly commitDone: (hash: string, subject: string) => string
    readonly commitFailed: (message: string) => string
    readonly commitCancelled: string
    readonly commitNoDraft: string
    readonly changelogNotFound: string
    readonly changelogUsage: string
    readonly queueUsage: string
    readonly queueQueued: string
    readonly queueDisposed: (agent: string) => string
    readonly queueEmpty: string
    readonly queueGone: string
    readonly queueRecalled: string
    readonly queueRemoved: string
    readonly recordStarted: (path: string) => string
    readonly recordStopped: (path: string) => string
    readonly recordFailed: (message: string) => string
    readonly confirmExit: string
    readonly recordStatus: (path: string) => string
    readonly recordIdle: string
    readonly pasteEmpty: string
    readonly remotePasteFailed: string
    readonly attachmentCommand: string
    readonly pasteNoStore: string
    readonly pasteImageError: (reason: string) => string
    readonly pasteImageSave: (message: string) => string
    readonly statsViewStarted: (url: string) => string
    readonly statsViewStopped: string
    readonly statsViewNotRunning: string
    readonly statsViewAlready: (url: string) => string
    /** `/provider add` preset picker. */
    readonly providerPicker: {
      readonly title: string
      readonly custom: string
      readonly customHint: string
      readonly noMatch: string
      readonly footer: string
      readonly filterLabel?: string
      readonly count?: (shown: number, total: number) => string
      readonly builtInCatalog?: string
    }
    /** `/provider add` built-in key-only onboarding. */
    readonly providerKey: {
      readonly title: (label: string) => string
      readonly endpoint: (baseUrl: string, api: string) => string
      readonly defaultModel: (model: string) => string
      readonly keyLabel: string
      readonly hint: string
      readonly existingKey: (variable: string) => string
      readonly needKey: (variable: string) => string
      readonly saving: string
      readonly saveFailed: string
    }
    /** `/provider add` advanced/custom wizard: labels, hints and validation. */
    readonly providerWizard: {
      readonly title: string
      readonly labels: {
        readonly name: string
        readonly baseUrl: string
        readonly api: string
        readonly model: string
        readonly context: string
        readonly asDefault: string
      }
      readonly navHint: string
      readonly probeHint: string
      readonly modelNoMatch?: string
      readonly yes?: string
      readonly no?: string
      readonly cycleHint?: string
      readonly toggleHint?: string
      readonly gatewayCount?: (count: number) => string
      readonly probing: string
      readonly saving: string
      readonly saveFailed: string
      /** `Ctrl+K` key entry: masked dialog, its footer and the form hint. */
      readonly secret: {
        readonly label: string
        readonly dialogHint: string
        readonly openHint: string
      }
      readonly probeOk: (count: number) => string
      readonly probeFailed: (message: string) => string
      readonly probeNoKey: (variable: string) => string
      readonly errors: {
        readonly name: string
        readonly baseUrl: string
        readonly model: string
        readonly context: string
      }
    }
    readonly providerAddTitle: (name: string) => string
    readonly providerAddSaved: (name: string) => string
    readonly providerAddSavedDefault: (name: string, model: string) => string
    readonly providerAddCancelled: string
    readonly providerAddNoSettings: string
    readonly providerEditTitle: (name: string) => string
    readonly providerNotEditable: (name: string) => string
    readonly providerCredentialUnavailable: string
    readonly providerDiscoveryEmpty: string
    readonly providerOpenAction: string
    readonly providerAddFailed: (message: string) => string
    readonly providerRemoveTitle: (name: string) => string
    readonly providerRemoved: (name: string) => string
    readonly providerRemovedDefault: (name: string) => string
    readonly providerRemoveCancelled: string
    readonly teamModeOn: string
    readonly teamModeOff: string
    readonly teamNotMounted: string
    readonly balanceNotMounted: string
    readonly balanceSignedOut: string
    readonly balanceFailed: (message: string) => string
    readonly joinNoLocal: string
    readonly joinUnreachable: (url: string) => string
    readonly joinNotViewer: (url: string) => string
    readonly joinOpened: (url: string) => string
    readonly marketNotMounted: string
    readonly marketNoIndexes: string
    readonly marketQueryUsage: string
    readonly marketIndexAdded: (url: string) => string
    readonly marketIndexRemoved: (url: string) => string
    readonly marketIndexMissing: (url: string) => string
  }
  /** Keyboard shortcut panel. */
  readonly hotkeys: {
    readonly title: string
    readonly groups: readonly {
      readonly title: string
      readonly items: readonly { readonly keys: string, readonly action: string }[]
    }[]
  }
  readonly filePreview: Readonly<Record<
    'files' | 'changes' | 'chat' | 'task' | 'preview' | 'diff' | 'file' | 'expand' | 'back' | 'refresh' | 'scroll' | 'close'
    | 'clean' | 'noEdits' | 'empty' | 'noDiff' | 'loading' | 'binary' | 'unavailable' | 'outside'
    | 'truncated' | 'invalid' | 'staged' | 'unstaged' | 'untracked' | 'conflicts' | 'noGit',
    string
  >>
  /** Resume picker strings. */
  readonly resume: {
    readonly title: string
    readonly titlePosition: (position: number, total: number) => string
    readonly searchLabel: string
    readonly count: (shown: number, total: number) => string
    readonly loading: string
    readonly noMatches: string
    readonly noSelection: string
    readonly preview: string
    readonly previewTitle: (title: string) => string
    readonly loadingPreview: string
    readonly noMessages: string
    readonly unavailable: (reason: string) => string
    readonly workspace: (label: string) => string
    readonly thisWorkspace: string
    readonly allWorkspaces: string
    readonly untitled: string
    readonly previewUnavailable: string
    readonly previewTall: string
    readonly footer: Readonly<Record<
      'search' | 'move' | 'scope' | 'preview' | 'previewHide' | 'refresh' | 'page' | 'latest' | 'pin' | 'enterResume' | 'escape' | 'escapeClear',
      string
    >>
    readonly reasons: Readonly<Record<'current' | 'live' | 'noWorkspace', string>>
  }
  /** Model picker, find prompt and question dialog strings. */
  readonly pickers: {
    readonly model: {
      readonly title: string
      readonly filterLabel: string
      readonly count: (shown: number, total: number) => string
      readonly noMatch: (query: string) => string
      readonly current: string
      readonly refreshing: string
      readonly footer: string
    }
    readonly find: {
      readonly title: string
      readonly empty: string
      readonly footer: string
    }
    readonly question: {
      readonly header: (position: number, total: number, unanswered: number, label: string | undefined) => string
      readonly rejectCountdown: (seconds: number) => string
      readonly selected: (count: number) => string
      readonly submit: string
      readonly escOptions: string
      readonly escCancel: string
      readonly tabCustom: string
      readonly navigate: string
      readonly toggle: string
      readonly interrupt: string
      readonly selectOne: string
      readonly enterAnswer: string
    }
  }
  /** `/settings` panel strings. */
  readonly settings: {
    readonly title: string
    readonly languageName: string
    readonly nextLaunch: string
    readonly labels: Readonly<Record<'lang' | 'fullscreen' | 'mouseTracking' | 'fullscreenExitTranscript' | 'showReasoning' | 'palette' | 'showHardwareCursor' | 'vim' | 'promptPrediction' | 'autoPreview' | 'notify' | 'activity', string>>
  }
}

/** The catalog. */
export const MESSAGES: Readonly<Record<Locale, Messages>> = Object.freeze({
  en: {
    commands: 'Commands',
    transcript: {
      you: 'You',
      result: outcome => outcome === 'completed' ? 'Final result · Completed' : `Final result · Stopped: ${outcome}`,
      completed: 'Completed', ended: 'Ended',
    },
    usage: {
      tokens: (input, output, reasoning) => `Tokens   input ${input} · output ${output} (reasoning ${reasoning})`,
      cache: (read, write, hit) => `Cache    read ${read} · write ${write}${hit === undefined ? '' : ` · hit ${hit}%`}`,
      server: (search, fetch, images) => `Server   web search ${search} · fetch ${fetch} · image search ${images}`,
      context: (used, window, percent) => `Context  ${used}${window === undefined ? ' (window unknown)' : ` / ${window} (${percent}%)`}`,
      unknown: 'unknown',
    },
    composer: {
      task: 'Describe a task', commands: 'commands', files: 'files', shortcuts: 'shortcuts',
      insert: 'press i to insert', complete: 'complete', submit: 'submit typed text', move: 'move',
      steer: 'steer', cancel: 'cancel', exit: 'exit', context: 'context', cache: 'cache', unset: 'model unset',
      queued: 'queued', queueSteering: 'steering', queueNext: 'after turn', queueAttachment: '[attachment]',
      queueHint: key => `${key} to edit`, scrolled: 'scrolled back', below: count => `${count} more line${count === 1 ? '' : 's'}`, latest: 'latest',
      quick: {
        model: 'Switch model', resume: 'Resume chat', 'reload-plugins': 'Reload plugins',
        history: 'Reuse prompt', settings: 'Preferences', help: 'All commands', retry: 'Retry failed turn',
      },
      status: {
        retry: turn => `Retry turn ${turn}`,
        reloadBusy: 'Reloading…',
        context: percent => `${percent}% used`,
        queue: count => `${count} queued`,
        todo: (done, total) => `${done}/${total} done`,
        jobs: running => `${running} running`,
        tools: count => `${count} tool${count === 1 ? '' : 's'}`,
      },
    },
    plugins: {
      busy: 'Wait for all agents to finish before reloading plugins.',
      noProfile: 'Profile reload unavailable. Restart to pick up profile changes.',
      noHost: 'The dsh-pi plugin is unavailable.',
      commands: (count, bundled) => `Reloaded ${count} prompt commands and ${bundled} bundled skills.`,
      presets: count => `Agent presets: ${count}. Existing agents keep their current revision.`,
      noPresets: 'Agent presets: not mounted.',
      mcp: count => `MCP servers restarted: ${count}.`, noMcp: 'MCP manager: not mounted.',
      restart: (count, reason) => `Restart needed for ${reason ?? `${count} pending modules`}.`,
      hooks: 'Restart for changes to extension hooks and tools.',
      skills: count => `Available skills: ${count}.`, incomplete: 'Skill discovery was incomplete.',
      failed: error => `Plugin reload failed: ${error}`,
    },
    controls: {
      paused: 'Agents paused. /pause off to resume. Already dispatched tools may finish.',
      running: 'Agents running. Pause is off.',
      pauseBadge: 'Paused · /pause off',
      restartBusy: 'Finish or cancel active turns, queued messages and background jobs before /restart.',
      restartUnsupported: 'Restart requires the dsh-pi launcher. Reopen this session with dsh-pi --resume',
      restartVolatile: 'No session persistence is available. This chat was not closed.',
      restartSave: 'Saving this session for restart…',
      restartPending: 'Resume first and finish or cancel schedules, loops and interviews before restarting.',
      guided: 'Goal interview · /guided-goal cancel',
    },
    retryTurn: {
      hint: 'Use /retry or F5 to resend the original prompt as a new turn.',
      busy: 'Wait for the current operation to finish before retrying.',
      queued: turn => `Re-queued the prompt from turn ${turn}.`,
      confirm: 'The failed turn called tools. Retrying may repeat changes. Resend the original prompt?',
      changed: 'The session has moved on. Run /retry again to check the latest turn.',
    },
    tipsTitle: 'Tips',
    tips: [
      'Ctrl+O cycles tool details. /keys lists all shortcuts.',
      '/dsh manages rules, memory and workflows.',
      'Add ultrathink to a prompt for deeper reasoning.',
      'Start a line with ! to run a shell command.',
      '/dsh stats shows token usage and session activity.',
      '/dsh rule saves a preference for this project.',
      'In /model, Shift+Tab changes reasoning effort.',
      'Ctrl+V pastes an image or text. Over SSH, use your terminal’s paste shortcut.',
    ],
    sessionPanel: {
      session: 'Session', hide: 'hide', model: 'model', cwd: 'cwd', tokens: 'tokens',
      goal: 'Goal', jobs: 'Jobs', none: 'none', counts: (running, total) => `${running} running · ${total} total`,
    },
    helpHint: 'Type / to filter. /help <text> searches. Tab completes names, arguments, @files and /skill: names.',
    sections: { Terminal: 'Terminal', 'dsh-pi': 'dsh-pi', Skills: 'Skills', Host: 'Host' },
    languageUsage: 'Language: en · /lang en|zh',
    languageSet: 'Language: en (saved).',
    languageSaveFailed: reason => `Switched to English for this session. Could not save the language preference: ${reason}`,
    setup: {
      title: 'Setup',
      providers: 'Providers',
      model: 'Model',
      workspace: 'Workspace',
      branch: 'Branch',
      sandbox: 'Sandbox',
      editor: 'Editor',
      color: 'Color',
      hyperlinks: 'Hyperlinks',
      images: 'Images',
      commands: 'Commands',
      skills: 'Skills',
      sessions: 'Sessions',
      planMode: 'Plan mode',
      version: 'Version',
      nextSteps: 'Next steps',
      noneRegistered: 'none registered',
      registered: count => `${String(count)} registered`,
      noRoute: 'no route selected',
      effort: effort => ` · effort ${effort}`,
      notGit: 'not a git repository',
      noSandbox: 'no sandbox policy mounted',
      sandboxRoot: (mode, root) => `${mode} · root ${root}`,
      sandboxExtra: extras => ` · extra ${extras}`,
      noEditor: 'no $VISUAL/$EDITOR',
      truecolor: 'truecolor',
      ansi256: '256-color',
      imagesNone: 'none',
      unknown: 'unknown',
      registeredCount: count => `${String(count)} registered`,
      availableCount: count => `${String(count)} available`,
      sessionStore: 'session store mounted',
      noSessionStore: 'no session store',
      hints: {
        provider: 'Add a provider route to the profile patch (see docs/ARCHITECTURE.md).',
        model: 'Use /model to pick a provider and model.',
        route: provider => `The route "${provider}" is not registered; pick another with /model.`,
        editor: 'Set $VISUAL or $EDITOR to use /local.',
        sessions: 'Resume and listing need the host session-query service.',
      },
    },
    panels: {
      context: 'Context',
      git: 'Git',
      worktrees: 'Worktrees',
      security: 'Security',
      securityScans: 'Security scans',
      timeline: 'Timeline',
      sessionTree: 'Session tree',
      localFiles: 'Local files',
      theme: 'Theme',
      marketplace: 'Marketplace',
      piHub: 'DSH Hub',
      piStats: 'DSH stats',
      rewind: 'Rewind',
      btw: 'btw',
      providers: 'Providers',
      mcp: 'MCP',
      plugins: 'Plugins',
      presets: 'Presets',
      workspaces: 'Workspaces',
      credentials: 'Credentials',
      queue: 'Message queue',
      jobs: 'Background jobs',
      sessionStatus: 'Session status',
      todo: 'Todo',
      changelog: 'Changelog',
      stats: 'Session stats',
      tools: 'Tools',
      events: 'Events',
    },
    values: { on: 'on', off: 'off', shown: 'shown', hidden: 'hidden' },
    panelHints: {
      select: 'select',
      view: 'view',
      close: 'close',
      remove: 'd remove',
      toggleHidden: 'h hide/show',
      run: 'r run',
      empty: 'No items',
    },
    notices: {
      collabDisabled: 'Collaboration is disabled (set collab: true in the profile patch).',
      collabOff: 'Collab: off · /collab view starts a read-only link',
      collabAlready: url => `Collab already running: ${url}`,
      collabStarted: url => `Collab link: ${url}\nRead-only, loopback only. Guests can watch; they cannot prompt, steer or approve.`,
      collabStopped: 'Collab stopped.',
      webhookStarted: url => `Webhook receiver: ${url}\nLoopback only · signed events queue operations tasks into this chat.`,
      webhookNoSecret: 'Webhook receiver is enabled but no signing secret or trigger token is configured (set webhookSecret/DSH_PI_WEBHOOK_SECRET or webhookToken/DSH_PI_WEBHOOK_TOKEN).',
      webhookStartFailed: message => `Webhook receiver failed to start: ${message}`,
      webhookTaskQueued: (event, id) => `Webhook event ${event} accepted (${id}); operations task queued.`,
      feishuStarted: url => `Feishu events receiver: ${url}\nLoopback only · verified Feishu events queue tasks into this chat.`,
      feishuLongConnectionStarted: 'Feishu long connection ready · verified messages queue tasks into this chat.',
      feishuNoKey: 'Feishu events receiver is enabled but no Encrypt Key is configured (set feishuEncryptKey or DSH_PI_FEISHU_ENCRYPT_KEY).',
      feishuNoCredentials: 'Feishu long connection is enabled but App ID or App Secret is missing (set feishuAppId/DSH_PI_FEISHU_APP_ID and DSH_PI_FEISHU_APP_SECRET).',
      feishuStartFailed: message => `Feishu events receiver failed to start: ${message}`,
      feishuTaskQueued: (event, id) => `Feishu event ${event} accepted (${id}); operations task queued.`,
      notifyWsStarted: host => `Notify WebSocket connected: ${host}\nNotifications queue tasks into this chat.`,
      notifyWsNoToken: 'Notify WebSocket is enabled but no notification token is configured (set DSH_PI_NOTIFY_WEBHOOK_TOKEN).',
      notifyWsStartFailed: message => `Notify WebSocket failed to start: ${message}`,
      notifyWsTaskQueued: (title, id) => `Notify notification "${title}" accepted (${id}); operations task queued.`,
      securityDisabled: 'Security scanning is disabled (set security: true in the profile patch).',
      securityScanning: names => `Security scan running (${names})…`,
      securityNoScans: 'No stored scans yet; run /security scan.',
      localNoEditor: 'No editor configured: set $VISUAL or $EDITOR.',
      localEdited: name => `Edited ${name}.`,
      openOpening: url => `Opening ${url}`,
      openNoLink: 'No web link in this session yet.',
      copiedCode: label => `Copied ${label} code block. Run /copy test if nothing arrives.`,
      copiedReply: position => `Copied assistant reply #${String(position)}. Run /copy test if nothing arrives.`,
      clipboardProbe: marker => `Paste in a local window. Expected: ${marker}. If it didn’t arrive, check that your terminal allows OSC 52 clipboard writes and your multiplexer forwards them.`,
      dumpCopied: (lines, bytes, truncatedAt) => `Copied the transcript (${String(lines)} lines, ${String(bytes)} bytes)${truncatedAt === undefined ? '' : `, truncated to the first ${String(truncatedAt)} characters`}. Run /copy test if nothing arrives.`,
      themeSession: flavor => `Theme: ${flavor}. Session only; set theme.palette in the profile to keep it across launches.`,
      themeInvisible: 'Color is off in this profile, so the switch is not visible.',
      saveVerbSaved: 'Saved',
      saveVerbOverwrote: 'Overwrote',
      saveScopeSession: 'session',
      saveScopeTurn: turn => `turn ${String(turn)}`,
      saveCode: (verb, label, language, target, bytes) => `${verb} ${label} code block (${language}) to ${target} (${String(bytes)} bytes).`,
      saveSession: (verb, scope, format, events, target, bytes) => `${verb} ${scope}${format}: ${String(events)} events to ${target} (${String(bytes)} bytes).`,
      saveError: (what, message) => `Could not save ${what}: ${message}`,
      turnLimit: 'The model reached its output-token limit.',
      turnBlocked: 'The turn was blocked before a step started.',
      turnInterrupted: 'The previous process ended during this turn.',
      turnForkBoundary: 'The turn was closed at the fork boundary.',
      cancellingExit: 'Cancelling the active turn before exit…',
      findPredates: 'This match predates the first recorded turn.',
      transcriptCleared: 'Transcript cleared. Session history is unchanged; /find still searches it.',
      transcriptBottom: 'Transcript at bottom.',
      clearCancelled: 'Clear cancelled.',
      saveCancelled: 'Save cancelled.',
      forkBusy: 'Fork requires the current turn to finish or be cancelled first.',
      rewindBusy: 'Rewind requires the current turn to finish or be cancelled first.',
      alreadyInWorktree: 'Already in this worktree.',
      worktreeRemovalCancelled: 'Worktree removal cancelled.',
      marketplaceCancelled: 'Marketplace change cancelled.',
      noTurns: 'No turns in this session yet.',
      viewingLive: 'Viewing the live transcript.',
      skillsUnavailable: 'Skills are not available in this session.',
      btwEmpty: 'No side questions yet. Ask one with /btw <question>.',
      reloadRunning: 'A reload is already running. Your input is still in the editor.',
      reloadNoLoader: '/reload needs the cordis Loader; this runtime has none.',
      reloadComplete: 'Config reload complete. Unchanged files were skipped; invalid files keep the running tree (see logs).',
      skillUsage: 'Usage: /skill:<name> [instructions]',
      skillsSearchUsage: 'Usage: /skills search <query>',
      skillsVerbUnavailable: verb => `/skills ${verb} needs a remote skill registry; DSH resolves skills from local roots. Use /skills, /skills search <query> or /skills <name>.`,
      noModel: 'No model is selected for this session. Run /model to choose one.',
      permissionUnavailable: 'Permission presets are not available in this session.',
      sessionRefUnavailable: 'Session reference capability unavailable.',
      sessionRefNeedsModel: 'Session references need a selected model route; send /model first.',
      noFindQuery: 'No previous /find query; run /find first.',
      cancelBeforeExit: 'Cancel the active turn before exiting.',
      bgDisabled: 'Background commands are disabled (set background: true in the profile patch).',
      bgStarted: (id, command, log) => `Started ${id}: ${command} · log ${log}`,
      bgExited: (id, code) => `Background ${id} exited with code ${String(code)}.`,
      bgStopped: id => `Stopped ${id}.`,
      bgNone: 'No background commands.',
      bgUsage: 'Usage: /bg [list|stop <id>] or /bg <command>',
      bgNoSuchTask: id => `No running background command ${id}.`,
      bgTail: 'tail',
      bgEmptyLog: id => `${id}: the log is empty or missing.`,
      bgRestarted: (from, to) => `Restarted ${from} as ${to}.`,
      teamDisabled: 'Team mode is off; /team on enables it.',
      commitConfirmTitle: message => `Commit with "${message}"?`,
      commitDone: (hash, subject) => `Committed ${hash} ${subject}.`,
      commitFailed: message => `Commit failed: ${message}`,
      commitCancelled: 'Commit cancelled.',
      commitNoDraft: 'Could not draft a message; pass one: /commit <message>',
      changelogNotFound: 'No CHANGELOG.md found from this workspace.',
      changelogUsage: 'Usage: /changelog [full|last [N]]',
      queueUsage: 'Usage: /queue [message]',
      queueQueued: 'Queued for after the current turn.',
      queueDisposed: agent => `Agent "${agent}" is disposed.`,
      queueEmpty: 'No queued messages.',
      queueGone: 'That queued message was already delivered or removed.',
      queueRecalled: 'Restored the queued message to the input for editing.',
      queueRemoved: 'Removed the queued message.',
      recordStarted: path => `Recording to ${path} (replay with asciinema play).`,
      recordStopped: path => `Recording stopped: ${path}.`,
      recordFailed: message => `Could not start recording: ${message}`,
      confirmExit: 'Press Ctrl+C again to exit.',
      recordStatus: path => `Recording to ${path}.`,
      recordIdle: 'Not recording.',
      pasteEmpty: 'No readable image or text on the clipboard. Try your terminal’s paste shortcut.',
      remotePasteFailed: 'Use your terminal’s paste shortcut (Ctrl+Shift+V or Cmd+V). For images over SSH, run dsh-pi attach on your computer first.',
      attachmentCommand: 'Send attachments in a chat message. Commands cannot carry attachments.',
      pasteNoStore: 'This deployment cannot store attachments.',
      pasteImageError: reason => `Could not read attachment: ${reason}.`,
      pasteImageSave: message => `Could not store attachment: ${message}`,
      statsViewStarted: url => `Stats dashboard: ${url}`,
      statsViewStopped: 'Stats dashboard stopped.',
      statsViewNotRunning: 'No stats dashboard is running.',
      statsViewAlready: url => `Stats dashboard already running: ${url}`,
      providerPicker: {
        title: 'Choose a model provider',
        custom: '＋ Custom route…',
        customHint: 'start from an empty form',
        noMatch: 'No preset matches; use the custom route.',
        footer: 'Type to search · ↑/↓ choose · Enter opens/expands · ←/→ collapse/expand · Esc clears search or closes',
        filterLabel: 'Filter',
        count: (shown, total) => shown === total
          ? `${String(total)} ${total === 1 ? 'provider' : 'providers'}`
          : `${String(shown)} of ${String(total)} providers`,
        builtInCatalog: 'built-in catalog',
      },
      providerKey: {
        title: label => `Add provider · ${label}`,
        endpoint: (baseUrl, api) => `Endpoint  ${baseUrl}${api === '' ? '' : ` · ${api}`}`,
        defaultModel: model => `Default model  ${model}`,
        keyLabel: 'API key',
        hint: 'Enter saves and selects a model · Tab opens the full form · Esc cancels',
        existingKey: variable => `Key for ${variable} is already set; leave blank to reuse`,
        needKey: variable => `Enter the API key for ${variable}`,
        saving: 'Saving and selecting a model…',
        saveFailed: 'Could not save the provider.',
      },
      providerWizard: {
        title: 'Add a model provider',
        labels: {
          name: 'Name', baseUrl: 'Base URL', api: 'Protocol',
          model: 'Model', context: 'Context window', asDefault: 'Default route',
        },
        navHint: 'Tab/Shift+Tab move · Enter on the last row saves · Esc cancels',
        probeHint: 'Ctrl+T fetches the model list',
        modelNoMatch: 'No matching models · type another query or Esc closes the list',
        yes: 'yes',
        no: 'no',
        cycleHint: 'space cycles',
        toggleHint: 'space toggles',
        gatewayCount: count => `${String(count)} from gateway`,
        probing: 'fetching models…',
        saving: 'Saving provider…',
        saveFailed: 'Could not save the provider.',
        secret: {
          label: 'API key',
          dialogHint: 'Enter accepts · Esc clears',
          openHint: 'Ctrl+K API key',
        },
        probeOk: count => `✓ ${String(count)} models found; pick one below`,
        probeFailed: message => `✗ could not fetch models: ${message}`,
        probeNoKey: variable => `✗ No key for ${variable}. Enter it with Ctrl+K.`,
        errors: {
          name: 'Name must be lower-case letters, digits and dashes.',
          baseUrl: 'Base URL must start with http:// or https://.',
          model: 'Pick or type a model id.',
          context: 'Context window must be a positive integer.',
        },
      },
      providerAddTitle: name => `Add provider "${name}"?`,
      providerAddSaved: name => `Provider "${name}" saved; the next request can use it.`,
      providerAddSavedDefault: (name, model) => `Provider "${name}" saved and set as the default (${name}/${model}).`,
      providerAddCancelled: 'Provider add cancelled.',
      providerAddNoSettings: 'The settings service is not mounted; add the route to the profile patch instead.',
      providerEditTitle: name => `Edit provider "${name}"`,
      providerNotEditable: name => `Provider "${name}" has no editable provider profile.`,
      providerCredentialUnavailable: 'Could not save the API key. Check the credential reference and DSH credential store.',
      providerDiscoveryEmpty: 'No models discovered. Check the endpoint and key, or enter a model ID.',
      providerOpenAction: 'open',
      providerAddFailed: message => `Could not save the provider: ${message}`,
      providerRemoveTitle: name => `Remove provider "${name}"?`,
      providerRemoved: name => `Provider "${name}" removed.`,
      providerRemovedDefault: name => `Provider "${name}" removed, but it was the new-session default; pick another with /model.`,
      providerRemoveCancelled: 'Provider removal cancelled.',
      teamModeOn: 'Team mode on.',
      teamModeOff: 'Team mode off.',
      teamNotMounted: 'The agent-team service is not mounted in this profile.',
      balanceNotMounted: 'The DeepSeek account service is not mounted in this profile.',
      balanceSignedOut: 'Signed out; run /login to store a credential.',
      balanceFailed: message => `Balance query failed: ${message}`,
      joinNoLocal: 'No local collab is running; /collab view starts one.',
      joinUnreachable: url => `Could not reach ${url}.`,
      joinNotViewer: url => `${url} does not look like a dsh-pi collaboration viewer.`,
      joinOpened: url => `Joined ${url} (opened in the browser).`,
      marketNotMounted: 'The plugin market service is not mounted; add the experimental market bundle to this profile to search indexes.',
      marketNoIndexes: 'No usable plugin market indexes are configured.',
      marketQueryUsage: 'Usage: /marketplace search <text>',
      marketIndexAdded: url => `Added market index ${url}.`,
      marketIndexRemoved: url => `Removed market index ${url}.`,
      marketIndexMissing: url => `No configured market index ${url}.`,
      saveLast: 'last',
      saveWhatCode: 'the code block',
      saveWhatTranscript: 'the transcript',
    },
    hotkeys: {
      title: 'Keyboard shortcuts',
      groups: [
        { title: 'Editing', items: [
          { keys: 'Enter', action: 'Submit typed text in the command menu, confirm in dialogs' },
          { keys: 'Tab', action: 'Complete names, arguments, @files and /skill: names' },
          { keys: 'Esc', action: 'Close an overlay, clear the draft, cancel a turn' },
          { keys: '↑ / ↓', action: 'Prompt history; move in menus' },
          { keys: 'Alt+Up', action: 'Restore the last queued message to the input for editing' },
          { keys: 'Shift+Tab', action: 'Cycle the permission preset' },
          { keys: 'F5', action: 'Retry the last failed turn' },
        ] },
        { title: 'Transcript', items: [
          { keys: 'Wheel', action: 'Scroll the transcript when mouse capture is enabled in /settings' },
          { keys: '⌘/Ctrl + click', action: 'Preview a local path with mouse capture enabled, or use /preview <path>' },
          { keys: 'Left drag', action: 'Select with your terminal by default. With mouse capture on, press Ctrl+C to copy' },
          { keys: 'PageUp / PageDown', action: 'Scroll the transcript' },
          { keys: 'Ctrl+Home / Ctrl+End', action: 'Jump to the top or bottom' },
          { keys: 'Ctrl+O', action: 'Cycle the tool-detail level' },
          { keys: 'Ctrl+F', action: 'Find in the transcript' },
          { keys: 'F3 / Shift+F3', action: 'Next or previous match' },
          { keys: 'Ctrl+L', action: 'Repaint the screen' },
        ] },
        { title: 'Panels and pickers', items: [
          { keys: 'Ctrl+B', action: 'Toggle the right-hand session panel' },
          { keys: 'Ctrl+T', action: 'Open the tool panel' },
          { keys: 'F4', action: 'Preview changed files in /changes' },
          { keys: 'Ctrl+P', action: 'Browse prompt history, or preview a session in /resume' },
          { keys: 'Alt+P', action: 'Pin or unpin the highlighted session' },
          { keys: 'Ctrl+R', action: 'Toggle the reasoning phase indicator' },
          { keys: 'Ctrl+E', action: 'Jump back to the latest preview lines' },
          { keys: 'Shift+Tab', action: 'Cycle reasoning effort in the model picker' },
        ] },
        { title: 'Session', items: [
          { keys: 'Ctrl+C', action: 'Copy an in-app selection, cancel the turn, clear input or press twice when idle to exit' },
          { keys: 'Ctrl+D', action: 'Exit from an empty prompt' },
        ] },
      ],
    },
    filePreview: {
      files: 'Files', changes: 'Changes', chat: 'Chat edits', task: 'Task edits', preview: 'Preview', diff: 'Diff', file: 'File',
      expand: 'expand', back: 'back', refresh: 'refresh', scroll: 'scroll', close: 'close',
      clean: 'Working tree clean.', noEdits: 'No completed file edits in this chat view.',
      empty: 'Empty file.', noDiff: 'No patch for this file.', loading: 'Loading preview…',
      binary: 'Cannot preview binary or non-UTF-8 data.', unavailable: 'File unavailable or not a regular file.',
      outside: 'Preview is limited to files inside this workspace.', truncated: 'Preview truncated.',
      invalid: 'Use /preview <local path>[:line].', staged: 'Staged', unstaged: 'Unstaged',
      untracked: 'Untracked', conflicts: 'Conflicts', noGit: 'No Git repository. Try /changes chat.',
    },
    resume: {
      title: 'Resume session',
      titlePosition: (position, total) => `Resume session (${String(position)} of ${String(total)})`,
      searchLabel: 'Search',
      count: (shown, total) => shown === total
        ? `${String(total)} ${total === 1 ? 'session' : 'sessions'}`
        : `${String(shown)} of ${String(total)} sessions`,
      loading: 'Loading sessions…',
      noMatches: 'No matching sessions.',
      noSelection: 'No session selected.',
      preview: 'Preview',
      previewTitle: title => `Preview · ${title}`,
      loadingPreview: 'Loading preview…',
      noMessages: 'No messages in this session.',
      unavailable: reason => `unavailable: ${reason}`,
      workspace: label => `workspace ${label}`,
      thisWorkspace: 'this workspace',
      allWorkspaces: 'all workspaces',
      untitled: 'Untitled session',
      previewUnavailable: 'Preview is not available in this session.',
      previewTall: 'Preview needs a taller terminal.',
      footer: {
        search: 'Type to search',
        move: '↑/↓',
        scope: 'Tab scope',
        preview: 'Ctrl+P preview',
        previewHide: 'Ctrl+P hide',
        refresh: 'Ctrl+R refresh',
        page: 'PgUp/PgDn page',
        latest: 'Ctrl+E latest',
        pin: 'Alt+P pin',
        enterResume: 'Enter resume',
        escape: 'Esc',
        escapeClear: 'Esc clear/cancel',
      },
      reasons: {
        current: 'current session',
        live: 'session is already live in this runtime',
        noWorkspace: 'session has no recorded workspace',
      },
    },
    pickers: {
      model: {
        title: 'Select model',
        filterLabel: 'Filter',
        count: (shown, total) => shown === total
          ? `${String(total)} ${total === 1 ? 'model' : 'models'}`
          : `${String(shown)} of ${String(total)} models`,
        noMatch: query => query === '' ? 'No models match the filter' : `No models match the filter “${query}”`,
        current: 'current',
        refreshing: 'Refreshing…',
        footer: 'Type to filter · ↑/↓ move · Shift+Tab reasoning · Enter select · Esc clear/close',
      },
      find: {
        title: 'Search transcript',
        empty: 'Type text to search the transcript.',
        footer: 'Enter search · Esc close',
      },
      question: {
        header: (position, total, unanswered, label) => `Question ${String(position)}/${String(total)} (${String(unanswered)} unanswered)${label === undefined ? '' : ` · ${label}`}`,
        rejectCountdown: seconds => `Rejecting in ${String(seconds)}s`,
        selected: count => `${String(count)} selected`,
        submit: 'Enter submit',
        escOptions: 'Esc options',
        escCancel: 'Esc cancel',
        tabCustom: 'Tab custom answer',
        navigate: '↑/↓ navigate',
        toggle: 'Space toggle',
        interrupt: 'Esc interrupt',
        selectOne: 'Select at least one option, or press Tab for a custom answer.',
        enterAnswer: 'Enter an answer before submitting.',
      },
    },
    settings: {
      title: 'Settings',
      languageName: 'English',
      nextLaunch: 'next launch',
      labels: {
        lang: 'Language',
        fullscreen: 'Full screen (alternate buffer)',
        mouseTracking: 'Capture mouse in full screen',
        fullscreenExitTranscript: 'Replay transcript on exit',
        showReasoning: 'Reasoning phase indicator',
        palette: 'Palette flavor',
        showHardwareCursor: 'Hardware cursor',
        vim: 'Vim keybindings',
        promptPrediction: 'Prompt prediction',
        autoPreview: 'Auto-open changed files',
        notify: 'Task notifications',
        activity: 'Working indicator',
      },
    },
  },
  zh: {
    commands: '命令',
    transcript: {
      you: '你',
      result: outcome => outcome === 'completed' ? '最终结果 · 已完成' : `最终结果 · 已停止：${outcome}`,
      completed: '完成于', ended: '结束于',
    },
    usage: {
      tokens: (input, output, reasoning) => `用量     输入 ${input} · 输出 ${output}（含推理 ${reasoning}）`,
      cache: (read, write, hit) => `缓存     读取 ${read} · 写入 ${write}${hit === undefined ? '' : ` · 命中率 ${hit}%`}`,
      server: (search, fetch, images) => `服务端   网页搜索 ${search} · 网页抓取 ${fetch} · 图片搜索 ${images}`,
      context: (used, window, percent) => `上下文   ${used}${window === undefined ? '（窗口未知）' : ` / ${window} (${percent}%)`}`,
      unknown: '未知',
    },
    composer: {
      task: '描述你的任务', commands: '命令', files: '引用文件', shortcuts: '快捷键',
      insert: '按 i 输入', complete: '补全', submit: '提交原文', move: '选择',
      steer: '追加指令', cancel: '取消', exit: '退出', context: '上下文', cache: '缓存', unset: '未选模型',
      queued: '条排队中', queueSteering: '引导', queueNext: '回合后', queueAttachment: '[附件]',
      queueHint: key => `${key} 编辑`, scrolled: '正在回看', below: count => `下方还有 ${count} 行`, latest: '回到底部',
      quick: {
        model: '切换模型', resume: '恢复会话', 'reload-plugins': '重载插件',
        history: '复用历史输入', settings: '调整设置', help: '查看全部命令', retry: '重试失败轮次',
      },
      status: {
        retry: turn => `重试第 ${turn} 轮`,
        reloadBusy: '正在重载…',
        context: percent => `上下文 ${percent}%`,
        queue: count => `${count} 条排队中`,
        todo: (done, total) => `已完成 ${done}/${total}`,
        jobs: running => `${running} 个运行中`,
        tools: count => `${count} 个工具`,
      },
    },
    plugins: {
      busy: '请等所有智能体空闲后再重载插件。',
      noProfile: '当前环境不支持重载配置。配置变更需重启后生效。',
      noHost: '未挂载 dsh-pi 插件。',
      commands: (count, bundled) => `已重载 ${count} 个提示命令和 ${bundled} 个内置技能。`,
      presets: count => `智能体预设 ${count} 个，现有智能体保留原版本。`,
      noPresets: '未挂载智能体预设服务。',
      mcp: count => `已重启 ${count} 个 MCP 服务。`, noMcp: '未挂载 MCP 管理器。',
      restart: (count, reason) => `需重启才能应用变更（${reason ?? `${count} 个待更新模块`}）。`,
      hooks: '扩展钩子和工具的代码变更请重启后使用。',
      skills: count => `可用技能 ${count} 个。`, incomplete: '部分技能未能加载。',
      failed: error => `插件重载失败：${error}`,
    },
    controls: {
      paused: '已暂停智能体，输入 /pause off 继续。已经启动的工具仍可能执行完毕。',
      running: '智能体未暂停。',
      pauseBadge: '已暂停 · /pause off',
      restartBusy: '重启前，请先完成或取消正在执行的回合、排队消息和后台任务。',
      restartUnsupported: '重启需要使用 dsh-pi 启动器。手动恢复本会话：dsh-pi --resume',
      restartVolatile: '没有可用的会话持久化服务，已保留当前窗口。',
      restartSave: '正在保存会话，准备重启…',
      restartPending: '重启前请先解除暂停，完成或取消定时任务、循环和目标访谈。',
      guided: '目标访谈 · /guided-goal cancel',
    },
    retryTurn: {
      hint: '输入 /retry 或按 F5 可在新一轮中重发原始请求。',
      busy: '请等当前操作结束后再重试。',
      queued: turn => `已重新提交第 ${turn} 轮的原始请求。`,
      confirm: '失败的轮次已调用工具，重试可能重复修改。是否重新发送原始请求？',
      changed: '会话已变化，请重新运行 /retry 检查最近一轮。',
    },
    tipsTitle: '使用提示',
    tips: [
      '按 Ctrl+O 切换工具详情，输入 /keys 查看全部快捷键。',
      '输入 /dsh 管理规则、记忆和工作流。',
      '在消息中加入 ultrathink，启用更深入的推理。',
      '以 ! 开头，直接运行终端命令。',
      '输入 /dsh stats 查看用量和会话动态。',
      '用 /dsh rule 保存当前项目的偏好。',
      '在 /model 中按 Shift+Tab 切换推理强度。',
      'Ctrl+V 粘贴图片或文本。通过 SSH 连接时，请使用本机终端的粘贴快捷键。',
    ],
    sessionPanel: {
      session: '会话', hide: '收起', model: '模型', cwd: '目录', tokens: '用量',
      goal: '目标', jobs: '任务', none: '无', counts: (running, total) => `${running} 个运行中 · 共 ${total} 个`,
    },
    helpHint: '输入 / 过滤。`/help <文字>` 搜索。Tab 补全命令名、参数、@文件 与 /skill: 名称。',
    sections: { Terminal: '终端', 'dsh-pi': 'dsh-pi', Skills: '技能', Host: '宿主' },
    languageUsage: '语言：zh · /lang en|zh',
    languageSet: '语言：中文（已保存）。',
    languageSaveFailed: reason => `本次会话已切换为中文。无法保存语言设置：${reason}`,
    setup: {
      title: '就绪检查',
      providers: '供应商',
      model: '模型',
      workspace: '工作区',
      branch: '分支',
      sandbox: '沙箱',
      editor: '编辑器',
      color: '颜色',
      hyperlinks: '超链接',
      images: '图片',
      commands: '命令',
      skills: '技能',
      sessions: '会话',
      planMode: 'Plan 模式',
      version: '版本',
      nextSteps: '下一步',
      noneRegistered: '未注册',
      registered: count => `已注册 ${String(count)} 个`,
      noRoute: '未选择路由',
      effort: effort => ` · 推理档位 ${effort}`,
      notGit: '不是 git 仓库',
      noSandbox: '未挂载沙箱策略',
      sandboxRoot: (mode, root) => `${mode} · 根目录 ${root}`,
      sandboxExtra: extras => ` · 额外 ${extras}`,
      noEditor: '未设置 $VISUAL/$EDITOR',
      truecolor: '真彩色',
      ansi256: '256 色',
      imagesNone: '无',
      unknown: '未知',
      registeredCount: count => `已注册 ${String(count)} 个`,
      availableCount: count => `可用 ${String(count)} 个`,
      sessionStore: '会话存储已挂载',
      noSessionStore: '无会话存储',
      hints: {
        provider: '在 profile patch 中添加 provider 路由（见 docs/ARCHITECTURE.md）。',
        model: '用 /model 选择 provider 与模型。',
        route: provider => `路由 "${provider}" 未注册；用 /model 另选一个。`,
        editor: '设置 $VISUAL 或 $EDITOR 以使用 /local。',
        sessions: '恢复与列表需要宿主的 session-query 服务。',
      },
    },
    panels: {
      context: '上下文',
      git: 'Git',
      worktrees: '工作树',
      security: '安全检查',
      securityScans: '扫描记录',
      timeline: '时间线',
      sessionTree: '会话树',
      localFiles: '本地文件',
      theme: '主题',
      marketplace: '插件市场',
      piHub: 'DSH Hub',
      piStats: 'DSH 统计',
      rewind: '回退',
      btw: '旁问',
      providers: '供应商',
      mcp: 'MCP',
      plugins: '插件',
      presets: '预设',
      workspaces: '工作区',
      credentials: '凭据',
      queue: '消息队列',
      jobs: '后台任务',
      sessionStatus: '会话状态',
      todo: '待办',
      changelog: '更新日志',
      stats: '会话统计',
      tools: '工具',
      events: '事件',
    },
    values: { on: '开', off: '关', shown: '显示', hidden: '隐藏' },
    panelHints: {
      select: '移动',
      view: '查看',
      close: '关闭',
      remove: 'd 删除',
      toggleHidden: 'h 隐藏/显示',
      run: 'r 运行',
      empty: '暂无内容',
    },
    notices: {
      collabDisabled: '协作已禁用（在 profile patch 中设置 collab: true）。',
      collabOff: '协作：关闭 · /collab view 生成只读链接',
      collabAlready: url => `协作已在运行：${url}`,
      collabStarted: url => `协作链接：${url}\n只读、仅回环地址。访客只能观看，不能提问、引导或审批。`,
      collabStopped: '协作已停止。',
      webhookStarted: url => `Webhook 接收端：${url}\n仅回环地址 · 签名事件会作为运维任务加入当前会话。`,
      webhookNoSecret: '已启用 Webhook 接收端但未配置签名密钥或触发令牌（设置 webhookSecret/DSH_PI_WEBHOOK_SECRET 或 webhookToken/DSH_PI_WEBHOOK_TOKEN）。',
      webhookStartFailed: message => `Webhook 接收端启动失败：${message}`,
      webhookTaskQueued: (event, id) => `已接收 Webhook 事件 ${event}（${id}），运维任务已入队。`,
      feishuStarted: url => `飞书事件接收端：${url}\n仅回环地址 · 验证通过的飞书事件会作为任务加入当前会话。`,
      feishuLongConnectionStarted: '飞书长连接已就绪 · 验证通过的消息会作为任务加入当前会话。',
      feishuNoKey: '已启用飞书事件接收端但未配置 Encrypt Key（设置 feishuEncryptKey 或 DSH_PI_FEISHU_ENCRYPT_KEY）。',
      feishuNoCredentials: '已启用飞书长连接但缺少 App ID 或 App Secret（设置 feishuAppId/DSH_PI_FEISHU_APP_ID 与 DSH_PI_FEISHU_APP_SECRET）。',
      feishuStartFailed: message => `飞书事件接收端启动失败：${message}`,
      feishuTaskQueued: (event, id) => `已接收飞书事件 ${event}（${id}），任务已入队。`,
      notifyWsStarted: host => `Notify WebSocket 已连接：${host}\n通知会作为任务加入当前会话。`,
      notifyWsNoToken: '已启用 Notify WebSocket 但未配置通知 Token（设置 DSH_PI_NOTIFY_WEBHOOK_TOKEN）。',
      notifyWsStartFailed: message => `Notify WebSocket 启动失败：${message}`,
      notifyWsTaskQueued: (title, id) => `已接收 Notify 通知「${title}」（${id}），任务已入队。`,
      securityDisabled: '安全扫描已禁用（在 profile patch 中设置 security: true）。',
      securityScanning: names => `安全扫描进行中（${names}）…`,
      securityNoScans: '还没有已保存的扫描；先运行 /security scan。',
      localNoEditor: '未配置编辑器：请设置 $VISUAL 或 $EDITOR。',
      localEdited: name => `已编辑 ${name}。`,
      openOpening: url => `正在打开 ${url}`,
      openNoLink: '本会话还没有网页链接。',
      copiedCode: label => `已复制 ${label} 代码块。若粘贴不到，运行 /copy test 定位。`,
      copiedReply: position => `已复制第 ${String(position)} 条助手回复。若粘贴不到，运行 /copy test 定位。`,
      clipboardProbe: marker => `请在本机窗口粘贴，预期为 ${marker}。若内容没变，请检查终端是否允许 OSC 52 写入，以及 tmux 等是否转发。`,
      dumpCopied: (lines, bytes, truncatedAt) => `已复制整段会话（${String(lines)} 行，${String(bytes)} 字节）${truncatedAt === undefined ? '' : `，截断到前 ${String(truncatedAt)} 个字符`}。若粘贴不到，运行 /copy test 定位。`,
      themeSession: flavor => `主题：${flavor}。仅本会话生效；写入 profile 的 theme.palette 可跨启动保留。`,
      themeInvisible: '本 profile 关闭了颜色，切换主题不可见。',
      saveVerbSaved: '已保存',
      saveVerbOverwrote: '已覆盖',
      saveScopeSession: '会话',
      saveScopeTurn: turn => `第 ${String(turn)} 轮`,
      saveCode: (verb, label, language, target, bytes) => `${verb} ${label} 代码块（${language}）到 ${target}（${String(bytes)} 字节）。`,
      saveSession: (verb, scope, format, events, target, bytes) => `${verb} ${scope}${format}：${String(events)} 个事件到 ${target}（${String(bytes)} 字节）。`,
      saveError: (what, message) => `无法保存 ${what}：${message}`,
      turnLimit: '模型达到输出 token 上限。',
      turnBlocked: '本轮在开始步骤前被阻止。',
      turnInterrupted: '上一进程在本轮中途退出。',
      turnForkBoundary: '本轮在 fork 边界处结束。',
      cancellingExit: '退出前正在取消当前轮…',
      findPredates: '该匹配早于第一条已记录轮次。',
      transcriptCleared: '已清空显示。会话历史未变；/find 仍可搜索。',
      transcriptBottom: '已回到会话底部。',
      clearCancelled: '已取消清空。',
      saveCancelled: '已取消保存。',
      forkBusy: '需要先完成或取消当前轮才能 fork。',
      rewindBusy: '需要先完成或取消当前轮才能回退。',
      alreadyInWorktree: '已在当前工作树中。',
      worktreeRemovalCancelled: '已取消删除工作树。',
      marketplaceCancelled: '已取消插件市场变更。',
      noTurns: '本会话还没有轮次。',
      viewingLive: '正在查看实时会话。',
      skillsUnavailable: '本会话不可用技能。',
      btwEmpty: '暂无旁支问答。使用 /btw <问题> 提问。',
      reloadRunning: '正在重载，输入内容已保留在编辑器中。',
      reloadNoLoader: '/reload 需要 cordis Loader；当前运行时没有。',
      reloadComplete: '配置重载完成。未变化的文件已跳过；无效文件保留运行中的树（见日志）。',
      skillUsage: '用法：/skill:<名称> [指令]',
      skillsSearchUsage: '用法：/skills search <查询>',
      skillsVerbUnavailable: verb => `/skills ${verb} 需要远程技能仓库；DSH 只从本地根目录解析技能。请使用 /skills、/skills search <查询> 或 /skills <名称>。`,
      noModel: '本会话未选择模型。运行 /model 选择。',
      permissionUnavailable: '当前会话没有可用的权限预设。',
      sessionRefUnavailable: '会话引用能力不可用。',
      sessionRefNeedsModel: '会话引用需要已选模型路由；先发送 /model。',
      noFindQuery: '没有上一次 /find 查询；先运行 /find。',
      cancelBeforeExit: '退出前请先取消当前轮。',
      bgDisabled: '后台命令已禁用（在 profile patch 中设置 background: true）。',
      bgStarted: (id, command, log) => `已启动 ${id}：${command} · 日志 ${log}`,
      bgExited: (id, code) => `后台任务 ${id} 退出，退出码 ${String(code)}。`,
      bgStopped: id => `已停止 ${id}。`,
      bgNone: '没有后台命令。',
      bgUsage: '用法：/bg [list|stop <id>] 或 /bg <命令>',
      bgNoSuchTask: id => `没有正在运行的后台任务 ${id}。`,
      bgTail: '尾部',
      bgEmptyLog: id => `${id}：日志为空或不存在。`,
      bgRestarted: (from, to) => `已将 ${from} 重新启动为 ${to}。`,
      teamDisabled: 'Team 模式已关闭；/team on 可开启。',
      commitConfirmTitle: message => `用 "${message}" 提交？`,
      commitDone: (hash, subject) => `已提交 ${hash} ${subject}。`,
      commitFailed: message => `提交失败：${message}`,
      commitCancelled: '已取消提交。',
      commitNoDraft: '无法生成提交信息；请手动传入：/commit <信息>',
      changelogNotFound: '从当前工作区未找到 CHANGELOG.md。',
      changelogUsage: '用法：/changelog [full|last [N]]',
      queueUsage: '用法：/queue [消息]',
      queueQueued: '已排队，将在当前轮之后处理。',
      queueDisposed: agent => `Agent "${agent}" 已释放。`,
      queueEmpty: '没有排队中的消息。',
      queueGone: '该排队消息已被处理或移除。',
      queueRecalled: '已将排队消息放回输入框重新编辑。',
      queueRemoved: '已移除排队消息。',
      recordStarted: path => `正在录制到 ${path}（可用 asciinema play 回放）。`,
      recordStopped: path => `录制已停止：${path}。`,
      recordFailed: message => `无法开始录制：${message}`,
      confirmExit: '再按一次 Ctrl+C 退出。',
      recordStatus: path => `正在录制到 ${path}。`,
      recordIdle: '当前未录制。',
      pasteEmpty: '剪贴板中没有可读取的图片或文本。请尝试终端的粘贴快捷键。',
      remotePasteFailed: '请用本机终端的粘贴快捷键（Ctrl+Shift+V 或 Cmd+V）。通过 SSH 传图片时，可先在本机运行 dsh-pi attach。',
      attachmentCommand: '请在聊天消息中发送附件，命令不支持附件。',
      pasteNoStore: '当前部署不支持存储附件。',
      pasteImageError: reason => `无法读取附件：${reason}。`,
      pasteImageSave: message => `无法存储附件：${message}`,
      statsViewStarted: url => `统计面板：${url}`,
      statsViewStopped: '统计面板已停止。',
      statsViewNotRunning: '没有运行中的统计面板。',
      statsViewAlready: url => `统计面板已在运行：${url}`,
      providerPicker: {
        title: '选择模型供应商',
        custom: '＋ 自定义路由…',
        customHint: '从空白表单开始',
        noMatch: '没有匹配的预置，请使用自定义路由。',
        footer: '输入搜索 · ↑/↓ 选择 · Enter 打开/展开 · ←/→ 折叠/展开 · Esc 清空搜索或关闭',
        filterLabel: '筛选',
        count: (shown, total) => shown === total
          ? `${String(total)} 个供应商`
          : `${String(shown)}/${String(total)} 个供应商`,
        builtInCatalog: '内置目录',
      },
      providerKey: {
        title: label => `添加供应商 · ${label}`,
        endpoint: (baseUrl, api) => `接口地址  ${baseUrl}${api === '' ? '' : ` · ${api}`}`,
        defaultModel: model => `默认模型  ${model}`,
        keyLabel: 'API 密钥',
        hint: 'Enter 保存并自动选择模型 · Tab 打开完整表单 · Esc 取消',
        existingKey: variable => `已设置 ${variable} 的密钥，可留空复用`,
        needKey: variable => `请输入 ${variable} 的 API 密钥`,
        saving: '正在保存并选择模型…',
        saveFailed: '无法保存供应商。',
      },
      providerWizard: {
        title: '添加模型供应商',
        labels: {
          name: '名称', baseUrl: '接口地址', api: '协议',
          model: '模型', context: '上下文窗口', asDefault: '设为默认',
        },
        navHint: 'Tab/Shift+Tab 切换 · 最后一行按 Enter 保存 · Esc 取消',
        probeHint: 'Ctrl+T 获取模型列表',
        modelNoMatch: '没有匹配的模型 · 换个关键词，或按 Esc 关闭列表',
        yes: '是',
        no: '否',
        cycleHint: '空格切换',
        toggleHint: '空格切换',
        gatewayCount: count => `已获取 ${String(count)} 个`,
        probing: '正在获取模型…',
        saving: '正在保存供应商…',
        saveFailed: '无法保存供应商。',
        secret: {
          label: 'API 密钥',
          dialogHint: 'Enter 确认 · Esc 清空',
          openHint: 'Ctrl+K 输入密钥',
        },
        probeOk: count => `✓ 找到 ${String(count)} 个模型，可在下方选择`,
        probeFailed: message => `✗ 获取模型失败：${message}`,
        probeNoKey: variable => `✗ ${variable} 没有可用密钥，按 Ctrl+K 输入。`,
        errors: {
          name: '名称只能包含小写字母、数字和短横线。',
          baseUrl: '接口地址必须以 http:// 或 https:// 开头。',
          model: '请选择或输入模型 ID。',
          context: '上下文窗口必须是正整数。',
        },
      },
      providerAddTitle: name => `添加 provider "${name}"？`,
      providerAddSaved: name => `Provider "${name}" 已保存；下一次请求即可使用。`,
      providerAddSavedDefault: (name, model) => `Provider "${name}" 已保存，并设为默认（${name}/${model}）。`,
      providerAddCancelled: '已取消添加 provider。',
      providerAddNoSettings: 'settings 服务未挂载；请改为把路由写入 profile patch。',
      providerEditTitle: name => `编辑供应商「${name}」`,
      providerNotEditable: name => `供应商「${name}」没有可编辑的供应商配置。`,
      providerCredentialUnavailable: '无法保存 API 密钥，请检查凭证引用和 DSH 凭证库。',
      providerDiscoveryEmpty: '未获取到模型，请检查接口地址和密钥，或手动填写模型 ID。',
      providerOpenAction: '打开',
      providerAddFailed: message => `无法保存 provider：${message}`,
      providerRemoveTitle: name => `删除 provider "${name}"？`,
      providerRemoved: name => `Provider "${name}" 已删除。`,
      providerRemovedDefault: name => `Provider "${name}" 已删除，但它原本是新会话默认模型；请用 /model 另选。`,
      providerRemoveCancelled: '已取消删除 provider。',
      teamModeOn: 'Team 模式已开启。',
      teamModeOff: 'Team 模式已关闭。',
      teamNotMounted: '本 profile 未挂载 agent-team 服务。',
      balanceNotMounted: '本 profile 未挂载 DeepSeek 账户服务。',
      balanceSignedOut: '未登录；运行 /login 保存凭据。',
      balanceFailed: message => `余额查询失败：${message}`,
      joinNoLocal: '本地没有运行中的协作；/collab view 可启动一个。',
      joinUnreachable: url => `无法访问 ${url}。`,
      joinNotViewer: url => `${url} 看起来不是 dsh-pi 协作观看页。`,
      joinOpened: url => `已加入 ${url}（已在浏览器中打开）。`,
      marketNotMounted: '未挂载插件市场服务；在本 profile 中加入实验性市场 bundle 后可搜索索引。',
      marketNoIndexes: '没有可用的插件市场索引。',
      marketQueryUsage: '用法：/marketplace search <文字>',
      marketIndexAdded: url => `已添加市场索引 ${url}。`,
      marketIndexRemoved: url => `已移除市场索引 ${url}。`,
      marketIndexMissing: url => `没有配置市场索引 ${url}。`,
      saveLast: '最近',
      saveWhatCode: '代码块',
      saveWhatTranscript: '会话记录',
    },
    hotkeys: {
      title: '键盘快捷键',
      groups: [
        { title: '编辑', items: [
          { keys: 'Enter', action: '命令补全时提交原文，弹窗中确认选择' },
          { keys: 'Tab', action: '补全命令名、参数、@文件 与 /skill: 名称' },
          { keys: 'Esc', action: '关闭面板、清空草稿、取消当前轮' },
          { keys: '↑ / ↓', action: '输入历史；菜单中移动' },
          { keys: 'Alt+Up', action: '将最后一条排队消息放回输入框重新编辑' },
          { keys: 'Shift+Tab', action: '切换权限预设' },
          { keys: 'F5', action: '重试最近一次失败的请求' },
        ] },
        { title: '会话记录', items: [
          { keys: 'Wheel', action: '在 /settings 开启「全屏时接管鼠标」后可滚动会话' },
          { keys: '⌘/Ctrl + click', action: '开启鼠标接管后左键点击路径可预览文件，也可使用 /preview <路径>' },
          { keys: 'Left drag', action: '默认使用终端原生选区和复制快捷键。开启鼠标接管后按 Ctrl+C 复制' },
          { keys: 'PageUp / PageDown', action: '滚动会话' },
          { keys: 'Ctrl+Home / Ctrl+End', action: '跳到顶部或底部' },
          { keys: 'Ctrl+O', action: '切换工具详情级别' },
          { keys: 'Ctrl+F', action: '在会话中查找' },
          { keys: 'F3 / Shift+F3', action: '下一个或上一个匹配' },
          { keys: 'Ctrl+L', action: '重绘屏幕' },
        ] },
        { title: '面板与选择器', items: [
          { keys: 'Ctrl+B', action: '切换右侧会话面板' },
          { keys: 'Ctrl+T', action: '打开工具面板' },
          { keys: 'F4', action: '打开 /changes 预览文件改动' },
          { keys: 'Ctrl+P', action: '打开输入历史，在 /resume 中预览会话' },
          { keys: 'Alt+P', action: '置顶或取消置顶高亮会话' },
          { keys: 'Ctrl+R', action: '显示或隐藏推理阶段提示' },
          { keys: 'Ctrl+E', action: '回到最新预览内容' },
          { keys: 'Shift+Tab', action: '在模型选择器中切换推理档位' },
        ] },
        { title: '会话控制', items: [
          { keys: 'Ctrl+C', action: '复制应用内选区，取消轮次、清空输入或空闲时连按两次退出' },
          { keys: 'Ctrl+D', action: '空输入时退出' },
        ] },
      ],
    },
    filePreview: {
      files: '文件', changes: '文件改动', chat: '会话改动', task: '任务改动', preview: '预览', diff: '差异', file: '原文',
      expand: '展开', back: '返回', refresh: '刷新', scroll: '滚动', close: '关闭',
      clean: '工作区没有改动。', noEdits: '当前会话视图中没有已完成的文件编辑。',
      empty: '空文件。', noDiff: '这个文件没有可显示的差异。', loading: '正在加载预览…',
      binary: '无法预览二进制或非 UTF-8 文件。', unavailable: '文件不可读、不存在或不是普通文件。',
      outside: '只能预览当前工作区内的文件。', truncated: '预览已截断。',
      invalid: '用法：/preview <本地路径>[:行号]。', staged: '已暂存', unstaged: '未暂存',
      untracked: '未跟踪', conflicts: '冲突', noGit: '当前目录不是 Git 仓库，可使用 /changes chat 查看会话改动。',
    },
    resume: {
      title: '恢复会话',
      titlePosition: (position, total) => `恢复会话（${String(position)}/${String(total)}）`,
      searchLabel: '搜索',
      count: (shown, total) => shown === total
        ? `${String(total)} 个会话`
        : `${String(shown)}/${String(total)} 个会话`,
      loading: '正在加载会话…',
      noMatches: '没有匹配的会话。',
      noSelection: '未选择会话。',
      preview: '预览',
      previewTitle: title => `预览 · ${title}`,
      loadingPreview: '正在加载预览…',
      noMessages: '本会话没有消息。',
      unavailable: reason => `不可用：${reason}`,
      workspace: label => `工作区 ${label}`,
      thisWorkspace: '当前工作区',
      allWorkspaces: '全部工作区',
      untitled: '未命名会话',
      previewUnavailable: '本会话不可用预览。',
      previewTall: '预览需要更高的终端窗口。',
      footer: {
        search: '输入以搜索',
        move: '↑/↓',
        scope: 'Tab 切换范围',
        preview: 'Ctrl+P 预览',
        previewHide: 'Ctrl+P 隐藏',
        refresh: 'Ctrl+R 刷新',
        page: 'PgUp/PgDn 翻页',
        latest: 'Ctrl+E 最新',
        pin: 'Alt+P 置顶',
        enterResume: 'Enter 恢复',
        escape: 'Esc',
        escapeClear: 'Esc 清除/取消',
      },
      reasons: {
        current: '当前会话',
        live: '会话已在本进程中运行',
        noWorkspace: '会话没有记录工作区',
      },
    },
    pickers: {
      model: {
        title: '选择模型',
        filterLabel: '筛选',
        count: (shown, total) => shown === total
          ? `${String(total)} 个模型`
          : `${String(shown)}/${String(total)} 个模型`,
        noMatch: query => query === '' ? '没有匹配的模型' : `没有匹配的模型：“${query}”`,
        current: '当前',
        refreshing: '正在刷新…',
        footer: '输入以过滤 · ↑/↓ 移动 · Shift+Tab 推理档位 · Enter 选择 · Esc 清除/关闭',
      },
      find: {
        title: '搜索会话',
        empty: '输入要搜索的文字。',
        footer: 'Enter 搜索 · Esc 关闭',
      },
      question: {
        header: (position, total, unanswered, label) => `问题 ${String(position)}/${String(total)}（${String(unanswered)} 个未回答）${label === undefined ? '' : ` · ${label}`}`,
        rejectCountdown: seconds => `${String(seconds)} 秒后超时拒绝`,
        selected: count => `已选 ${String(count)} 项`,
        submit: 'Enter 提交',
        escOptions: 'Esc 返回选项',
        escCancel: 'Esc 取消',
        tabCustom: 'Tab 自定义回答',
        navigate: '↑/↓ 选择',
        toggle: '空格 切换',
        interrupt: 'Esc 中断',
        selectOne: '至少选择一项，或按 Tab 输入自定义回答。',
        enterAnswer: '提交前请输入回答。',
      },
    },
    settings: {
      title: '设置',
      languageName: '中文',
      nextLaunch: '下次启动',
      labels: {
        lang: '语言',
        fullscreen: '全屏（备用屏幕）',
        mouseTracking: '全屏时接管鼠标',
        fullscreenExitTranscript: '退出时回放会话',
        showReasoning: '推理阶段提示',
        palette: '调色板',
        showHardwareCursor: '硬件光标',
        vim: 'Vim 键位',
        promptPrediction: '输入预测补全',
        autoPreview: '任务完成后自动打开改动',
        notify: '任务通知',
        activity: '工作指示器',
      },
    },
  },
})

let current: Locale = DEFAULT_LOCALE

/** Whether a value names a supported language. */
export function isLocale(value: unknown): value is Locale {
  return LOCALES.some(locale => locale === value)
}

/** Use the saved preference or English, independently of the system locale. */
export function resolveLocale(stored: unknown): Locale {
  return isLocale(stored) ? stored : DEFAULT_LOCALE
}

/** The active language. */
export function currentLocale(): Locale {
  return current
}

/**
 * Switch the active language.
 * @param locale - supported language.
 */
export function setLocale(locale: Locale): void {
  current = locale
}

/** The active language's strings. */
export function messages(): Messages {
  return MESSAGES[current]
}

/**
 * One overlay panel's name.
 * @param key - panel identifier.
 * @returns the localized name.
 */
export function panelName(key: keyof Messages['panels']): string {
  return messages().panels[key]
}

/**
 * Translate one `/help` section title.
 * @param title - the section title produced by `groupCommands`.
 * @returns the localized name, or the input for an unknown section.
 */
export function sectionTitle(title: string): string {
  const sections = messages().sections
  if (title === 'Terminal') return sections.Terminal
  if (title === 'dsh-pi') return sections['dsh-pi']
  if (title === 'Skills') return sections.Skills
  if (title === 'Host') return sections.Host
  return title
}
