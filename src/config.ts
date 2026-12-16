/**
 * Plugin configuration: every knob has a default, so a bundle installed
 * without config still degrades to a useful baseline.
 *
 * @module dsh-pi/config
 */

import z from '@deepseek-ai/schemastery'
import { HOOK_EVENT_NAMES } from './hook-events.js'

/** Where dsh-pi stores the default rule files. */
export const DEFAULT_PROJECT_RULES = 'rules.md'
export const DEFAULT_USER_RULES = '~/.dsh-pi/rules.md'
/** Where dsh-pi stores the default memory files. */
export const DEFAULT_PROJECT_MEMORY = 'memory.jsonl'
export const DEFAULT_USER_MEMORY = '~/.dsh-pi/memory.jsonl'
/** Default endpoint for the keyless Bing RSS search provider. */
export const DEFAULT_WEB_SEARCH_ENDPOINT = 'https://www.bing.com/search'
/** Where dsh-pi looks for prompt-command Markdown files. */
export const DEFAULT_PROJECT_COMMANDS = '.dsh-pi/commands'
export const DEFAULT_USER_COMMANDS = '~/.dsh-pi/commands'
export const DEFAULT_PROMPT_COMMAND_PREFIX = 'dsh-'

const OCR_PROVIDERS = ['auto', 'native', 'mineru', 'paddle', 'off'] as const
type OcrProvider = typeof OCR_PROVIDERS[number]

/** Raw plugin config as accepted from a Cordis row. */
export interface Config {
  /** Inject the dsh-pi working style into the system prompt. */
  persona?: boolean
  /** Override the built-in persona text. Empty keeps the packaged prompt. */
  personaText?: string
  /** Inject project and user rules into the system prompt. */
  rules?: boolean
  /** Register the bundled skills. */
  skills?: boolean
  /** Inject agent-curated project and user memory into the system prompt. */
  memory?: boolean
  /** Register Markdown prompt commands from the project and user command dirs. */
  commands?: boolean
  /** Prefix applied to prompt-command names; empty registers the bare file name. */
  promptCommandPrefix?: string
  /** Register the model-callable `dsh_rule` tool. */
  ruleTool?: boolean
  /** Automatic selection prefers the model deployment, then configured external services. */
  ocrProvider?: OcrProvider
  /** Full service URLs. An empty credential reference selects keyless access. */
  ocrMineruEndpoint?: string
  ocrMineruApiKeyEnv?: string
  ocrPaddleEndpoint?: string
  ocrPaddleApiKeyEnv?: string
  /** Media and tool settings for DeepSeek over openai-responses. */
  responsesMedia?: 'auto' | 'ocr' | 'off'
  responsesFilePurpose?: 'text_recognition' | 'rich_layout_recognition'
  responsesWebSearch?: 'auto' | 'native' | 'external' | 'off'
  responsesToolSearch?: boolean
  responsesCustomPatch?: boolean
  /** Media and tool settings for DeepSeek over Anthropic Messages. */
  anthropicMedia?: 'auto' | 'ocr' | 'off'
  anthropicFilePurpose?: 'text_recognition' | 'rich_layout_recognition'
  anthropicWebSearch?: 'auto' | 'native' | 'external' | 'off'
  anthropicDeferLoading?: boolean
  /** DeepSeek content-safety extension level: `off` omits the field, `low` is the API default. */
  anthropicSafetyCheck?: 'off' | 'low' | 'high'
  /** Request the DeepSeek conversation title extension on Anthropic Messages calls. */
  anthropicTitle?: boolean
  /** Start with the advisor enabled (`/dsh advisor` toggles it). */
  advisor?: boolean
  /** Structured decisions and native, parent-delivered delegation. */
  orchestration?: boolean
  /** Maximum new assignments per user request, including replacements. */
  delegationBudget?: number
  /** Install the `.dsh-pi/hooks.json` shell-hook listeners (trust is still required). */
  hooks?: boolean
  /** Load `.dsh-pi/tools/*.js` tool modules (trust is still required). */
  customTools?: boolean
  /** Register the `lsp` tool (language servers from ~/.dsh-pi/lsp.json). */
  lsp?: boolean
  /** Register the `dap` tool (debug adapters from ~/.dsh-pi/dap.json). */
  dap?: boolean
  /** Enable `/security` scanner runs (scanners from ~/.dsh-pi/security.json). */
  security?: boolean
  /** Register the `browser` tool (CDP endpoint from ~/.dsh-pi/browser.json). */
  browser?: boolean
  /** Register the keyless Bing RSS web search provider as the fallback for DSH `web_search`. */
  webSearch?: boolean
  /** Inject prompt guidance encouraging web search for current information. */
  webSearchGuidance?: boolean
  /** Bing RSS endpoint used by the fallback web search provider. */
  webSearchEndpoint?: string
  /** Enable `/collab` read-only viewer links. */
  collab?: boolean
  /** Use the TypeSafe judge to answer approvals and choice questions. */
  typesafe?: boolean
  /** Let the judge grant or refuse approvals below human attention. */
  typesafeApprovals?: boolean
  /** Let the judge answer `ask_user_question` batches. */
  typesafeQuestions?: boolean
  /** System One base URL; empty reads `TYPESAFE_BASE_URL`, then the public root. */
  typesafeBaseUrl?: string
  /** Judge model id; empty reads `TYPESAFE_DEFAULT_MODEL`, then `jev-latest`. */
  typesafeModel?: string
  /** Credential variable; empty reads `TYPESAFE_API_KEY`. */
  typesafeApiKeyEnv?: string
  /** Minimum confidence before the judge settles an approval (0, 1]. */
  typesafeApprovalThreshold?: number
  /** Minimum confidence before the judge answers a question (0, 1]. */
  typesafeQuestionThreshold?: number
  /** Per-attempt network bound for one judgment, in milliseconds. */
  typesafeTimeoutMs?: number
  /** Most custom tool files loaded from both roots. */
  customToolMaxFiles?: number
  /** Largest custom tool module accepted, in bytes. */
  customToolMaxBytes?: number
  /** Most prompt-command files registered from both roots. */
  customCommandMaxFiles?: number
  /** Largest prompt-command file accepted, in bytes. */
  customCommandMaxBytes?: number
  /** Longest expanded prompt-command body, in characters. */
  customCommandMaxBodyChars?: number
  /** Longest argument string substituted into a prompt command, in characters. */
  customCommandMaxArgChars?: number
  /** Default hook command timeout, in milliseconds. */
  hookTimeoutMs?: number
  /** Maximum hook command timeout, in milliseconds. */
  hookMaxTimeoutMs?: number
  /** Longest stdout/stderr retained from one hook, in characters. */
  hookMaxOutputChars?: number
  /** Hook exit code that denies a pre-tool call. */
  hookDenyExitCode?: number
  /** Project hook file override; empty keeps `.dsh-pi/hooks.json` in the workspace. */
  projectHooksPath?: string
  /** User hook file override; empty keeps `~/.dsh-pi/hooks.json`. */
  userHooksPath?: string
  /** Hook trust record override; empty keeps `~/.dsh-pi/hooks-trust.json`. */
  hooksTrustPath?: string
  /** Enabled hook events from the supported host seams. */
  hookEvents?: string[]
  /** Custom-tool trust record override; empty keeps `~/.dsh-pi/tools-trust.json`. */
  toolsTrustPath?: string
  /** Inject hidden per-turn notices for the magic keywords. */
  magicKeywords?: boolean
  /** Recognize `ultrathink` in a user prompt. */
  magicKeywordsUltrathink?: boolean
  /** Recognize `chillax` in a user prompt. */
  magicKeywordsChillax?: boolean
  /** Recognize `orchestrate` when delegation tools are available. */
  magicKeywordsOrchestrate?: boolean
  /** Recognize `workflowz` when the workflow tool is available. */
  magicKeywordsWorkflowz?: boolean
  /** Recognize `jevify` when batch-classification tooling is available. */
  magicKeywordsJevify?: boolean
  /** Rules file in this workspace's private data directory. */
  projectRulesPath?: string
  /** User rules file; a leading `~` expands to the home directory. */
  userRulesPath?: string
  /** Memory file in this workspace's private data directory. */
  projectMemoryPath?: string
  /** User memory file; a leading `~` expands to the home directory. */
  userMemoryPath?: string
  /** Project prompt-command directory, relative to the boot directory. */
  projectCommandsDir?: string
  /** User prompt-command directory; a leading `~` expands to the home directory. */
  userCommandsDir?: string
}

/** Fully resolved config; all defaults applied. */
export interface ResolvedConfig {
  readonly persona: boolean
  readonly personaText: string
  readonly rules: boolean
  readonly skills: boolean
  readonly memory: boolean
  readonly commands: boolean
  readonly promptCommandPrefix: string
  readonly ruleTool: boolean
  readonly ocrProvider: OcrProvider
  readonly ocrMineruEndpoint: string
  readonly ocrMineruApiKeyEnv: string
  readonly ocrPaddleEndpoint: string
  readonly ocrPaddleApiKeyEnv: string
  readonly responsesMedia: NonNullable<Config['responsesMedia']>
  readonly responsesFilePurpose: NonNullable<Config['responsesFilePurpose']>
  readonly responsesWebSearch: NonNullable<Config['responsesWebSearch']>
  readonly responsesToolSearch: boolean
  readonly responsesCustomPatch: boolean
  readonly anthropicMedia: NonNullable<Config['anthropicMedia']>
  readonly anthropicFilePurpose: NonNullable<Config['anthropicFilePurpose']>
  readonly anthropicWebSearch: NonNullable<Config['anthropicWebSearch']>
  readonly anthropicDeferLoading: boolean
  readonly anthropicSafetyCheck: NonNullable<Config['anthropicSafetyCheck']>
  readonly anthropicTitle: boolean
  readonly advisor: boolean
  readonly orchestration: boolean
  readonly delegationBudget: number
  readonly hooks: boolean
  readonly customTools: boolean
  readonly lsp: boolean
  readonly dap: boolean
  readonly security: boolean
  readonly browser: boolean
  readonly webSearch: boolean
  readonly webSearchGuidance: boolean
  readonly webSearchEndpoint: string
  readonly collab: boolean
  readonly typesafe: boolean
  readonly typesafeApprovals: boolean
  readonly typesafeQuestions: boolean
  readonly typesafeBaseUrl: string
  readonly typesafeModel: string
  readonly typesafeApiKeyEnv: string
  readonly typesafeApprovalThreshold: number
  readonly typesafeQuestionThreshold: number
  readonly typesafeTimeoutMs: number
  readonly customToolMaxFiles: number
  readonly customToolMaxBytes: number
  readonly customCommandMaxFiles: number
  readonly customCommandMaxBytes: number
  readonly customCommandMaxBodyChars: number
  readonly customCommandMaxArgChars: number
  readonly hookTimeoutMs: number
  readonly hookMaxTimeoutMs: number
  readonly hookMaxOutputChars: number
  readonly hookDenyExitCode: number
  readonly projectHooksPath: string
  readonly userHooksPath: string
  readonly hooksTrustPath: string
  readonly hookEvents: readonly string[]
  readonly toolsTrustPath: string
  readonly magicKeywords: boolean
  readonly magicKeywordsUltrathink: boolean
  readonly magicKeywordsChillax: boolean
  readonly magicKeywordsOrchestrate: boolean
  readonly magicKeywordsWorkflowz: boolean
  readonly magicKeywordsJevify: boolean
  readonly projectRulesPath: string
  readonly userRulesPath: string
  readonly projectMemoryPath: string
  readonly userMemoryPath: string
  readonly projectCommandsDir: string
  readonly userCommandsDir: string
}

/**
 * Schema used by the DSH settings service.
 *
 * Every field a `/settings` page edits is marked `.volatile()`: DSH only
 * projects volatile fields into a live form, and a namespace without one is
 * rendered as "namespace not served". `settingsSection` stays non-volatile on
 * purpose — the page is registered by this schema, so removing it at runtime
 * would orphan the page that edits it.
 *
 * A volatile field is a stable reference at runtime (`{ get() }`), not a
 * plain value; `resolveConfig` unwraps it on every read so a live edit is
 * picked up by the next prompt assembly, keyword match, or `/dsh` call. The
 * public `Config` type keeps the snapshot type a row author writes.
 */
export const Config: Schemastery<Config> = z.object({
  persona: z.boolean().default(true).volatile(),
  personaText: z.string().default('').volatile(),
  rules: z.boolean().default(true).volatile(),
  skills: z.boolean().default(true).volatile(),
  memory: z.boolean().default(true).volatile(),
  commands: z.boolean().default(true).volatile(),
  promptCommandPrefix: z.string().default(DEFAULT_PROMPT_COMMAND_PREFIX).volatile(),
  ruleTool: z.boolean().default(true).volatile(),
  ocrProvider: z.union([...OCR_PROVIDERS] as const).default('auto'),
  ocrMineruEndpoint: z.string().default('').volatile(),
  ocrMineruApiKeyEnv: z.string().default('').volatile(),
  ocrPaddleEndpoint: z.string().default('').volatile(),
  ocrPaddleApiKeyEnv: z.string().default('').volatile(),
  responsesMedia: z.union(['auto', 'ocr', 'off'] as const).default('auto'),
  responsesFilePurpose: z.union(['text_recognition', 'rich_layout_recognition'] as const).default('text_recognition'),
  responsesWebSearch: z.union(['auto', 'native', 'external', 'off'] as const).default('auto'),
  responsesToolSearch: z.boolean().default(true).volatile(),
  responsesCustomPatch: z.boolean().default(true).volatile(),
  anthropicMedia: z.union(['auto', 'ocr', 'off'] as const).default('auto'),
  anthropicFilePurpose: z.union(['text_recognition', 'rich_layout_recognition'] as const).default('text_recognition'),
  anthropicWebSearch: z.union(['auto', 'native', 'external', 'off'] as const).default('auto'),
  anthropicDeferLoading: z.boolean().default(true).volatile(),
  anthropicSafetyCheck: z.union(['off', 'low', 'high'] as const).default('off'),
  anthropicTitle: z.boolean().default(false),
  advisor: z.boolean().default(false),
  orchestration: z.boolean().default(true),
  delegationBudget: z.number().min(1).max(64).step(1).default(12),
  hooks: z.boolean().default(false),
  customTools: z.boolean().default(false),
  lsp: z.boolean().default(false),
  dap: z.boolean().default(false),
  security: z.boolean().default(false),
  browser: z.boolean().default(false),
  webSearch: z.boolean().default(true).volatile(),
  webSearchGuidance: z.boolean().default(true).volatile(),
  webSearchEndpoint: z.string().default(DEFAULT_WEB_SEARCH_ENDPOINT).volatile(),
  collab: z.boolean().default(false),
  typesafe: z.boolean().default(false).volatile(),
  typesafeApprovals: z.boolean().default(true).volatile(),
  typesafeQuestions: z.boolean().default(true).volatile(),
  typesafeBaseUrl: z.string().default('').volatile(),
  typesafeModel: z.string().default('').volatile(),
  typesafeApiKeyEnv: z.string().default('TYPESAFE_API_KEY').volatile(),
  typesafeApprovalThreshold: z.number().default(0.9).volatile(),
  typesafeQuestionThreshold: z.number().default(0.8).volatile(),
  typesafeTimeoutMs: z.number().default(10_000).volatile(),
  customToolMaxFiles: z.number().default(20).volatile(),
  customToolMaxBytes: z.number().default(128 * 1024).volatile(),
  customCommandMaxFiles: z.number().default(32).volatile(),
  customCommandMaxBytes: z.number().default(64_000).volatile(),
  customCommandMaxBodyChars: z.number().default(32_000).volatile(),
  customCommandMaxArgChars: z.number().default(2_000).volatile(),
  hookTimeoutMs: z.number().default(10_000).volatile(),
  hookMaxTimeoutMs: z.number().default(60_000).volatile(),
  hookMaxOutputChars: z.number().default(64_000).volatile(),
  hookDenyExitCode: z.number().default(2).volatile(),
  projectHooksPath: z.string().default('').volatile(),
  userHooksPath: z.string().default('').volatile(),
  hooksTrustPath: z.string().default('').volatile(),
  hookEvents: z.array(z.string()).default([...HOOK_EVENT_NAMES]).volatile(),
  toolsTrustPath: z.string().default('').volatile(),
  magicKeywords: z.boolean().default(true).volatile(),
  magicKeywordsUltrathink: z.boolean().default(true).volatile(),
  magicKeywordsChillax: z.boolean().default(true).volatile(),
  magicKeywordsOrchestrate: z.boolean().default(true).volatile(),
  magicKeywordsWorkflowz: z.boolean().default(true).volatile(),
  magicKeywordsJevify: z.boolean().default(true).volatile(),
  projectRulesPath: z.string().default(DEFAULT_PROJECT_RULES).volatile(),
  userRulesPath: z.string().default(DEFAULT_USER_RULES).volatile(),
  projectMemoryPath: z.string().default(DEFAULT_PROJECT_MEMORY).volatile(),
  userMemoryPath: z.string().default(DEFAULT_USER_MEMORY).volatile(),
  projectCommandsDir: z.string().default(DEFAULT_PROJECT_COMMANDS).volatile(),
  userCommandsDir: z.string().default(DEFAULT_USER_COMMANDS).volatile(),
}) as unknown as Schemastery<Config>

/**
 * Resolve a row config into a live view.
 *
 * Values are read through getters on every access: the DSH loader mutates the
 * volatile references in place for a settings edit, so a snapshot taken at
 * activation would freeze the first values forever.
 * @param input - raw row config; absent keys fall back to the schema defaults.
 * @returns a frozen view whose properties always read the current value.
 */
export function resolveConfig(input: Config = {}): ResolvedConfig {
  const raw = input as unknown as Record<string, unknown>
  const bool = (key: keyof Config, fallback: boolean): boolean => {
    const value = unwrap(raw[key])
    return typeof value === 'boolean' ? value : fallback
  }
  const ratio = (key: keyof Config, fallback: number): number => {
    const value = unwrap(raw[key])
    return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1 ? value : fallback
  }
  const positive = (key: keyof Config, fallback: number): number => {
    const value = unwrap(raw[key])
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : fallback
  }
  const path = (key: keyof Config, fallback: string): string => {
    const value = unwrap(raw[key])
    if (typeof value !== 'string') return fallback
    const trimmed = value.trim()
    return trimmed === '' ? fallback : trimmed
  }
  return Object.freeze({
    get persona() {
      return bool('persona', true)
    },
    get personaText() {
      const value = unwrap(raw.personaText)
      return typeof value === 'string' ? value.trim() : ''
    },
    get rules() {
      return bool('rules', true)
    },
    get skills() {
      return bool('skills', true)
    },
    get memory() {
      return bool('memory', true)
    },
    get commands() {
      return bool('commands', true)
    },
    get promptCommandPrefix() {
      const value = unwrap(raw.promptCommandPrefix)
      return typeof value === 'string' ? value : DEFAULT_PROMPT_COMMAND_PREFIX
    },
    get ruleTool() {
      return bool('ruleTool', true)
    },
    ocrProvider: input.ocrProvider ?? 'auto',
    get ocrMineruEndpoint() { return path('ocrMineruEndpoint', '') },
    get ocrMineruApiKeyEnv() { return path('ocrMineruApiKeyEnv', '') },
    get ocrPaddleEndpoint() { return path('ocrPaddleEndpoint', '') },
    get ocrPaddleApiKeyEnv() { return path('ocrPaddleApiKeyEnv', '') },
    responsesMedia: input.responsesMedia ?? 'auto',
    responsesFilePurpose: input.responsesFilePurpose ?? 'text_recognition',
    responsesWebSearch: input.responsesWebSearch ?? 'auto',
    get responsesToolSearch() { return bool('responsesToolSearch', true) },
    get responsesCustomPatch() { return bool('responsesCustomPatch', true) },
    anthropicMedia: input.anthropicMedia ?? 'auto',
    anthropicFilePurpose: input.anthropicFilePurpose ?? 'text_recognition',
    anthropicWebSearch: input.anthropicWebSearch ?? 'auto',
    get anthropicDeferLoading() { return bool('anthropicDeferLoading', true) },
    anthropicSafetyCheck: input.anthropicSafetyCheck ?? 'off',
    get anthropicTitle() { return bool('anthropicTitle', false) },
    get advisor() {
      return bool('advisor', false)
    },
    get orchestration() {
      return bool('orchestration', true)
    },
    get delegationBudget() {
      return Math.min(64, Math.max(1, positive('delegationBudget', 12)))
    },
    get hooks() {
      return bool('hooks', false)
    },
    get customTools() {
      return bool('customTools', false)
    },
    get lsp() {
      return bool('lsp', false)
    },
    get dap() {
      return bool('dap', false)
    },
    get security() {
      return bool('security', false)
    },
    get browser() {
      return bool('browser', false)
    },
    get webSearch() {
      return bool('webSearch', true)
    },
    get webSearchGuidance() {
      return bool('webSearchGuidance', true)
    },
    get webSearchEndpoint() {
      return path('webSearchEndpoint', DEFAULT_WEB_SEARCH_ENDPOINT)
    },
    get collab() {
      return bool('collab', false)
    },
    get typesafe() {
      return bool('typesafe', false)
    },
    get typesafeApprovals() {
      return bool('typesafeApprovals', true)
    },
    get typesafeQuestions() {
      return bool('typesafeQuestions', true)
    },
    get typesafeBaseUrl() {
      const value = unwrap(raw.typesafeBaseUrl)
      return typeof value === 'string' ? value.trim() : ''
    },
    get typesafeModel() {
      const value = unwrap(raw.typesafeModel)
      return typeof value === 'string' ? value.trim() : ''
    },
    get typesafeApiKeyEnv() {
      return path('typesafeApiKeyEnv', 'TYPESAFE_API_KEY')
    },
    get typesafeApprovalThreshold() {
      return ratio('typesafeApprovalThreshold', 0.9)
    },
    get typesafeQuestionThreshold() {
      return ratio('typesafeQuestionThreshold', 0.8)
    },
    get typesafeTimeoutMs() {
      return positive('typesafeTimeoutMs', 10_000)
    },
    get customToolMaxFiles() {
      return positive('customToolMaxFiles', 20)
    },
    get customToolMaxBytes() {
      return positive('customToolMaxBytes', 128 * 1024)
    },
    get customCommandMaxFiles() {
      return positive('customCommandMaxFiles', 32)
    },
    get customCommandMaxBytes() {
      return positive('customCommandMaxBytes', 64_000)
    },
    get customCommandMaxBodyChars() {
      return positive('customCommandMaxBodyChars', 32_000)
    },
    get customCommandMaxArgChars() {
      return positive('customCommandMaxArgChars', 2_000)
    },
    get hookTimeoutMs() {
      return positive('hookTimeoutMs', 10_000)
    },
    get hookMaxTimeoutMs() {
      return positive('hookMaxTimeoutMs', 60_000)
    },
    get hookMaxOutputChars() {
      return positive('hookMaxOutputChars', 64_000)
    },
    get hookDenyExitCode() {
      return positive('hookDenyExitCode', 2)
    },
    get projectHooksPath() {
      const value = unwrap(raw.projectHooksPath)
      return typeof value === 'string' ? value.trim() : ''
    },
    get userHooksPath() {
      const value = unwrap(raw.userHooksPath)
      return typeof value === 'string' ? value.trim() : ''
    },
    get hooksTrustPath() {
      const value = unwrap(raw.hooksTrustPath)
      return typeof value === 'string' ? value.trim() : ''
    },
    get hookEvents() {
      const value = unwrap(raw.hookEvents)
      if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) return HOOK_EVENT_NAMES
      return value
    },
    get toolsTrustPath() {
      const value = unwrap(raw.toolsTrustPath)
      return typeof value === 'string' ? value.trim() : ''
    },
    get magicKeywords() {
      return bool('magicKeywords', true)
    },
    get magicKeywordsUltrathink() {
      return bool('magicKeywordsUltrathink', true)
    },
    get magicKeywordsChillax() {
      return bool('magicKeywordsChillax', true)
    },
    get magicKeywordsOrchestrate() {
      return bool('magicKeywordsOrchestrate', true)
    },
    get magicKeywordsWorkflowz() {
      return bool('magicKeywordsWorkflowz', true)
    },
    get magicKeywordsJevify() {
      return bool('magicKeywordsJevify', true)
    },
    get projectRulesPath() {
      return path('projectRulesPath', DEFAULT_PROJECT_RULES)
    },
    get userRulesPath() {
      return path('userRulesPath', DEFAULT_USER_RULES)
    },
    get projectMemoryPath() {
      return path('projectMemoryPath', DEFAULT_PROJECT_MEMORY)
    },
    get userMemoryPath() {
      return path('userMemoryPath', DEFAULT_USER_MEMORY)
    },
    get projectCommandsDir() {
      return path('projectCommandsDir', DEFAULT_PROJECT_COMMANDS)
    },
    get userCommandsDir() {
      return path('userCommandsDir', DEFAULT_USER_COMMANDS)
    },
  })
}

/** Read a plain value or a DSH volatile reference. */
function unwrap(value: unknown): unknown {
  if (typeof value === 'object' && value !== null) {
    const reference = value as { get?: unknown }
    if (typeof reference.get === 'function') {
      try {
        return (reference.get as () => unknown)()
      } catch {
        return undefined
      }
    }
  }
  return value
}
