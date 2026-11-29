/**
 * Structural views of the DSH services this plugin consumes.
 *
 * They intentionally mirror the published service contracts instead of
 * importing the host packages, so the bundle stays a thin, independent layer:
 * a missing service degrades to a no-op, and the plugin never owns a second
 * copy of DSH's runtime classes.
 *
 * @module dsh-pi/contracts
 */

import type * as ReactNamespace from 'react'

/** One system-prompt section registration. */
export interface PromptSectionLike {
  readonly name: string
  readonly order: number
  readonly text: string | ((context: AssembleContextLike) => string)
  readonly interpolate?: boolean
}

/** Minimal shape of the assembly context the section provider receives. */
export interface AssembleContextLike {
  readonly session?: {
    readonly header?: { readonly cwd?: string }
  }
}

/** `ctx.systemPrompt` surface used by dsh-pi. */
export interface SystemPromptLike {
  section(section: PromptSectionLike): () => void
}

/** Runtime skill contribution accepted by `ctx.skills.register()`. */
export interface SkillRegistrationLike {
  readonly name: string
  readonly description: string
  readonly content: string
  readonly path: string
  readonly provider: string
  readonly source: string
}

/** One invocation-neutral skill row from `ctx.skills.list()`. */
export interface SkillSummaryLike {
  readonly name: string
  readonly description: string
  readonly provider?: string
  readonly source?: string
  readonly path?: string
  readonly invocation?: {
    readonly modelInvocable?: boolean
    readonly userInvocable?: boolean
  }
}

/** Lookup options for the skill catalog. */
export interface SkillViewOptionsLike {
  readonly cwd?: string
  readonly scope?: unknown
}

/** `ctx.skills` surface used by dsh-pi. */
export interface SkillsLike {
  register(skill: SkillRegistrationLike): () => void
  /** Optional catalog read; older hosts expose only `register`. */
  list?(options?: SkillViewOptionsLike): Promise<readonly SkillSummaryLike[]>
}

/** One slash-command result. */
export type CommandResultLike =
  | { readonly kind: 'success'; readonly text?: string }
  | { readonly kind: 'error'; readonly text: string }

/** Minimal invocation shape a command handler receives. */
export interface CommandInvocationLike {
  readonly agent?: {
    readonly session?: {
      /** Stable Session identity used to scope subagent tree operations. */
      readonly id?: string
      readonly header?: { readonly cwd?: string }
    }
    /** Queue one ordinary follow-up turn on the calling agent. */
    followup?(message: unknown): void
  }
  readonly rawInput: string
  readonly signal: AbortSignal
}

/** Command definition accepted by `ctx.commands.register()`. */
export interface CommandDefinitionLike {
  readonly name: string
  readonly description: string
  readonly input?: { readonly hint: string }
  readonly recordInput?: boolean
  readonly handler: (invocation: CommandInvocationLike) => CommandResultLike | Promise<CommandResultLike>
}

/** `ctx.commands` surface used by dsh-pi. */
export interface CommandsLike {
  register(definition: CommandDefinitionLike): () => void
}

/** One recursive subagent catalog row, as far as the command needs. */
export interface SubagentDescendantLike {
  readonly kind: string
  readonly id: string
  readonly activity: string
  readonly mode: string
  readonly label?: string
  readonly name?: string
  readonly depth: number
  readonly path?: string
  readonly hasChildren: boolean
}

/** `ctx.subagents` surface used by the human agent controls. */
export interface SubagentsLike {
  listDescendants(rootSessionId: string, signal?: AbortSignal): Promise<readonly SubagentDescendantLike[]>
  resolveName(caller: unknown, name: string, signal: AbortSignal): Promise<string>
  sendMessage(
    sender: unknown,
    targetId: string,
    content: readonly { readonly type: 'text'; readonly text: string }[],
    options: { readonly signal: AbortSignal },
  ): Promise<string>
  interrupt(targetSessionId: string, authority: { readonly kind: 'ancestor'; readonly agent: unknown }): void
}

/** One text block rendered as a tool result. */
export interface ToolTextBlockLike {
  readonly type: 'text'
  readonly text: string
}

/** A registry-ready DSH tool definition.
 *
 * The fields mirror `@deepseek-ai/dsh-tools`'s `ToolDefinition`; the plugin
 * declares its own minimal structural contract so it does not need a second
 * copy of the host package at runtime.
 */
export interface ToolDefinitionLike {
  readonly name: string
  readonly description: string
  /** JSON Schema for the arguments. */
  readonly parameters: Record<string, unknown>
  readonly output: {
    /** JSON Schema for the canonical value. */
    readonly schema: Record<string, unknown>
    render(args: unknown, value: unknown): readonly ToolTextBlockLike[]
  }
  execute(args: unknown, exec?: unknown): Promise<unknown>
}

/** `ctx.tools` surface used by dsh-pi. */
export interface ToolsLike {
  register(definition: ToolDefinitionLike): () => void
}

/** One visible tool schema, as far as the orchestration probe needs. */
export interface ToolSchemaLike {
  readonly name?: string
}

/** Read-only view of the tools one agent can call. */
export interface ToolCatalogLike {
  schemas(scope?: unknown): readonly ToolSchemaLike[]
}

/** Logger surface used for soft-degradation warnings. */
export interface LoggerLike {
  debug?(...args: unknown[]): void
  info?(...args: unknown[]): void
  warn?(...args: unknown[]): void
  error?(...args: unknown[]): void
}

/** Runtime theme descriptor accepted by `ctx.tuiThemes.register()`. */
export interface ThemeDescriptorLike {
  readonly name: string
  readonly displayName?: string
  readonly base: string
  readonly colors?: Readonly<Record<string, string>>
}

/** `ctx.tuiThemes` surface used by dsh-pi. */
export interface ThemeServiceLike {
  register(descriptor: ThemeDescriptorLike): () => void
}

/** Footer field options accepted by `ctx.tuiStatus.setField()`. */
export interface StatusFieldOptionsLike {
  readonly slot?: 'left-tail' | 'right-head' | 'right-tail'
  readonly tone?: 'dim' | 'accent' | 'success' | 'warning' | 'error'
  readonly maxCells?: number
  readonly minColumns?: number
  readonly detail?: string
  readonly onClick?: () => void
}

/** `ctx.tuiStatus` surface used by dsh-pi. */
export interface StatusServiceLike {
  setField(key: string, text: string, options?: StatusFieldOptionsLike, identity?: unknown): () => void
}

/** Curated side-panel snapshot from dsh-TUI. */
export interface PanelSnapshotLike {
  readonly sessionId: string
  readonly cwd: string
  readonly lang: string
  readonly working: boolean
  readonly spinnerMode: string
  readonly version: number
  readonly goal?: {
    readonly objective: string
    readonly phase: string
    readonly roundsStarted: number
    readonly maxGoalRounds: number
  }
  readonly todos: readonly { readonly content: string; readonly status: string }[]
  readonly backgroundJobs: readonly {
    readonly id: string
    readonly kind: string
    readonly label: string
    readonly status: string
    readonly progress?: string
    readonly detail?: string
    readonly startedAt: number
  }[]
  readonly subagents: readonly {
    readonly agentId: string
    readonly description: string
    readonly status: string
    readonly mode?: string
    readonly model?: string
    readonly startedAt: number
    readonly completedAt?: number
  }[]
  readonly attention: { readonly approvals: number; readonly questions: number }
  readonly activity?: Readonly<Record<string, unknown>>
}

/** Narrow host API passed to plugin panels. */
export interface PanelHostApiLike {
  snapshot(): PanelSnapshotLike
  readonly focused: boolean
  notify(level: 'info' | 'warning' | 'error', unread?: number): void
  clearBadge(): void
  toast(text: string): boolean
  readonly storage?: unknown
  onKey(listener: (event: { readonly input: string; readonly key: Record<string, boolean>; preventDefault(): void }) => void): () => void
  focus(): boolean
}

/** Renderer kit passed to plugin panels. */
export interface PanelUiLike {
  readonly Box: ReactNamespace.ComponentType<Record<string, unknown>>
  readonly Text: ReactNamespace.ComponentType<Record<string, unknown>>
  readonly Image: ReactNamespace.ComponentType<Record<string, unknown>>
  readonly ScrollBox: ReactNamespace.ComponentType<Record<string, unknown>>
  readonly Divider: ReactNamespace.ComponentType<Record<string, unknown>>
  readonly Markdown: ReactNamespace.ComponentType<Record<string, unknown>>
  readonly CodeBlock: ReactNamespace.ComponentType<Record<string, unknown>>
  readonly useTerminalSize: () => { readonly columns: number; readonly rows: number }
  readonly useAnimationTime: (intervalMs: number | null) => number
  readonly useTheme: () => unknown
}

/** Props for a plugin side-panel component. */
export interface PanelPropsLike {
  readonly React: typeof ReactNamespace
  readonly ui: PanelUiLike
  readonly host: PanelHostApiLike
  readonly width: number
  readonly height: number
  readonly focused: boolean
  readonly visible: boolean
  readonly mode: 'split' | 'zoom' | 'fullscreen'
}

/** Props for the optional compact row. */
export interface PanelCompactPropsLike {
  readonly React: typeof ReactNamespace
  readonly ui: Pick<PanelUiLike, 'Box' | 'Text'>
  readonly width: number
  readonly badge: { readonly level: 'info' | 'warning' | 'error'; readonly unread: number } | null
}

/** Side-panel descriptor accepted by `ctx.tuiPanels.register()`. */
export interface PanelDescriptorLike {
  readonly apiVersion: 1
  readonly id: string
  readonly title: string
  readonly icon?: string
  readonly minColumns?: number
  readonly order?: number
  readonly component?: ReactNamespace.ComponentType<PanelPropsLike>
  readonly compact?: {
    readonly maxRows: 1 | 2 | 3
    readonly component: ReactNamespace.ComponentType<PanelCompactPropsLike>
  }
}

/** `ctx.tuiPanels` surface used by dsh-pi. */
export interface PanelsServiceLike {
  register(descriptor: PanelDescriptorLike, identity?: unknown): (() => void) | undefined
  list(): readonly { readonly id: string; readonly title: string; readonly source: string }[]
  open(id: string): boolean
}

/** One inline group inside a `/settings` section. */
export interface SettingsGroupLike {
  readonly id: string
  readonly title: string
  readonly descriptions?: Readonly<Record<string, string>>
  readonly mode?: 'inline' | 'page'
}

/** One editable `/settings` field. */
export interface SettingsFieldLike {
  readonly path: readonly string[]
  readonly label: string
  /** Provider-owned translations for the label. */
  readonly descriptions?: Readonly<Record<string, string>>
  readonly kind: 'text' | 'number' | 'boolean' | 'select'
  /** Inline group id this field belongs to. */
  readonly group?: string
  readonly hint?: string
  /** Provider-owned translations for the hint. */
  readonly hintDescriptions?: Readonly<Record<string, string>>
  readonly options?: readonly { readonly value: string; readonly label: string }[]
  readonly secret?: { readonly ref: string }
}

/** `/settings` page contribution. */
export interface SettingsSectionLike {
  readonly ns: string
  readonly title: string
  readonly descriptions?: Readonly<Record<string, string>>
  readonly page?: {
    readonly id: string
    readonly title: string
    readonly descriptions?: Readonly<Record<string, string>>
  }
  readonly groups?: readonly SettingsGroupLike[]
  readonly fields: readonly SettingsFieldLike[]
}

/** `ctx.tuiSettingsSections` surface used by dsh-pi. */
export interface SettingsSectionsServiceLike {
  register(section: SettingsSectionLike): () => void
}

/** One subcommand row in the slash menu. */
export interface CompletionNodeLike {
  readonly name: string
  readonly description: string
  /** Provider-owned translations for the row description. */
  readonly descriptions?: Readonly<Record<string, string>>
  readonly aliases?: readonly string[]
  /** Mark a syntax example instead of a runnable candidate. */
  readonly example?: true
}

/** Provider-neutral subcommand completion for `/pi`. */
export interface CommandTreeProviderLike {
  /** Root command name without the slash. */
  readonly root: string
  readonly descriptions?: Readonly<Record<string, string>>
  children(canonicalPath: readonly string[]): readonly CompletionNodeLike[]
}

/** `ctx.tuiCommandTrees` surface used by dsh-pi. */
export interface CommandTreesServiceLike {
  register(provider: CommandTreeProviderLike): () => void
}

/** Narrow session view a plugin scene reads. Every field is optional so a
 *  host revising the channel shape degrades to missing rows, not a crash. */
export interface SceneChannelLike {
  readonly version: number
  subscribe(listener: () => void): () => void
  readonly cwd?: string
  readonly displayCwd?: string
  readonly workingDirectory?: string
  readonly gitBranch?: string
  readonly working?: boolean
  readonly modelDisplay?: string
  readonly reasoningEffort?: string
  readonly tokens?: {
    readonly input?: number
    readonly output?: number
    readonly cacheRead?: number
    readonly cacheWrite?: number
  }
  readonly contextOccupancy?: {
    readonly usedTokens?: number
    readonly contextWindow?: number
  }
  readonly activeToolCount?: number
  readonly tps?: number
  readonly subagents?: readonly { readonly status?: string }[]
  readonly backgroundJobs?: readonly { readonly status?: string }[]
  readonly goal?: {
    readonly objective?: string
    readonly phase?: string
    readonly roundsStarted?: number
    readonly maxGoalRounds?: number
    readonly budget?: {
      readonly tokensUsed?: number
      readonly tokenBudget?: number | null
      readonly timeUsedSeconds?: number
    }
  }
  readonly mode?: {
    readonly id?: string
    readonly label?: string
    readonly plan?: boolean
    readonly sandbox?: string
    readonly approval?: string
  }
  readonly compaction?: {
    readonly phase?: string
    readonly outputChars?: number
    readonly startedAt?: number
  }
  readonly contextBreakdown?: {
    readonly systemTokens?: number
    readonly toolsTokens?: number
    readonly messageTokens?: number
  }
  readonly todos?: readonly { readonly content?: string; readonly status?: string }[]
  readonly lastUsage?: {
    readonly input: number
    readonly output: number
    readonly cacheRead: number
    readonly cacheWrite: number
    readonly at: number
  }
  readonly costReport?: {
    readonly currency: string
    readonly amount: number
    readonly source: string
  }
  readonly turnOutcome?: string
  readonly turnUsage?: {
    readonly input: number
    readonly output: number
    readonly cacheRead: number
    readonly cacheWrite: number
    readonly retries?: number
    readonly durationMs?: number
    readonly model?: string
  }
}

/** Renderer pieces a scene uses. */
export interface SceneUiLike {
  readonly Box: ReactNamespace.ComponentType<Record<string, unknown>>
  readonly Text: ReactNamespace.ComponentType<Record<string, unknown>>
  readonly useInput: (handler: (input: string, key: Record<string, boolean>) => void) => void
  readonly useTerminalSize?: () => { readonly columns: number; readonly rows: number }
}

/** Props every dsh-TUI scene receives. */
export interface ScenePropsLike {
  readonly React: typeof ReactNamespace
  readonly ui: SceneUiLike
  readonly channel: SceneChannelLike
  close(): void
}

/** Full-screen scene descriptor accepted by `ctx.tuiScenes.register()`. */
export interface SceneDescriptorLike {
  readonly id: string
  readonly title?: string
  component: ReactNamespace.ComponentType<ScenePropsLike>
}

/** `ctx.tuiScenes` surface used by dsh-pi. */
export interface ScenesServiceLike {
  register(descriptor: SceneDescriptorLike): () => void
  open(id: string): boolean
}
