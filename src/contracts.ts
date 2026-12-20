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
    readonly id?: unknown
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
    /** The route this session runs on; `/supervisor` plans the split with it. */
    readonly model?: {
      current(): {
        readonly provider: string
        readonly model: string
        readonly reasoningEffort?: string
      } | undefined
    }
  }
  readonly rawInput: string
  readonly signal: AbortSignal
}

/** Runtime control the `/dsh advisor` command drives. */
export interface AdvisorControlLike {
  /** Whether reviews are enabled right now. */
  readonly enabled: boolean
  /** Turn reviews on or off for this process. */
  setEnabled(enabled: boolean): void
  /** One-line status for the calling session, when it is known. */
  statusText(agent?: unknown): string
}

/** Runtime control the `/dsh judge` command drives. */
export interface JudgeControlLike {
  /** Whether the judge answers requests right now. */
  readonly enabled: boolean
  /** Turn the judge on or off for this process. */
  setEnabled(enabled: boolean): void
  /** Refresh the credential before reporting live judge status. */
  refreshCredential?(): Promise<void>
  /** Multi-line status: provider, model, credential and counters. */
  statusText(): string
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
  /** Optional catalog inspection; lets bundled tools defer to a host-provided tool of the same name. */
  getAll?(scope?: unknown): readonly ToolSchemaLike[]
}

/** One normalized search source returned by the web seam. */
export interface WebSearchSourceLike {
  readonly url: string
  readonly title?: string
  readonly snippet?: string
  readonly summary?: string
  readonly publishedAt?: string
}

/** One search request passed to a web search provider. */
export interface WebSearchRequestLike {
  readonly query: string
  readonly maxResults?: number
  readonly llmProvider?: string
}

/** Normalized result of one search through the web seam. */
export interface WebSearchResultLike {
  readonly content?: string
  readonly sources: readonly WebSearchSourceLike[]
  readonly truncated: boolean
}

/** Search-capable backend registered with `ctx.web.registerSearchProvider`. */
export interface WebSearchProviderLike {
  readonly id: string
  readonly title?: string
  available(): boolean
  ready?(llmProvider: string | undefined): Promise<boolean>
  search(request: WebSearchRequestLike, signal?: AbortSignal): Promise<WebSearchResultLike>
}

/** `ctx.web` surface used by dsh-pi. */
export interface WebLike {
  registerSearchProvider(provider: WebSearchProviderLike): () => void
}

/** One visible tool schema, as far as the orchestration probe needs. */
export interface ToolSchemaLike {
  readonly name?: string
  readonly description?: string
}

/** Read-only view of the tools one agent can call. */
export interface ToolCatalogLike {
  getAll(scope?: unknown): readonly ToolSchemaLike[]
}

/** Logger surface used for soft-degradation warnings. */
export interface LoggerLike {
  debug?(...args: unknown[]): void
  info?(...args: unknown[]): void
  warn?(...args: unknown[]): void
  error?(...args: unknown[]): void
}

/** One rendered panel row: text plus the semantic role used by UI surfaces. */
export interface PanelRow {
  readonly text: string
  readonly tone?: 'accent' | 'success' | 'warning' | 'error' | 'dim'
  readonly bold?: boolean
  /** Case-insensitive text to underline inside the row (search hits). */
  readonly highlight?: string
  /** Whether interactive navigation may land on this row. Defaults to true. */
  readonly selectable?: boolean
}
