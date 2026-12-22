/**
 * Plugin configuration: every knob has a default, so a bundle installed
 * without config still degrades to a useful baseline.
 *
 * A single declarative `CONFIG_SPEC` table drives both the Schemastery schema
 * and `resolveConfig`, keeping defaults, bounds, and volatility in one place.
 *
 * @module dsh-pi/config
 */

import z from '@deepseek-ai/schemastery'
import { HOOK_EVENT_NAMES, type HookEventName } from './hook-events.js'
import {
  DEFAULT_WEBHOOK_MAX_SKEW_SECONDS,
  DEFAULT_WEBHOOK_PATH,
  DEFAULT_WEBHOOK_PORT,
} from './webhook.js'
import {
  DEFAULT_NOTIFY_WEBHOOK_TIMEOUT_MS,
  DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV,
} from './notify-webhook.js'
import {
  DEFAULT_NOTIFY_WEBSOCKET_CHANNEL,
  DEFAULT_NOTIFY_WEBSOCKET_URL,
} from './notify-websocket.js'
import {
  DEFAULT_FEISHU_APP_SECRET_ENV,
  DEFAULT_FEISHU_EVENTS_PATH,
  DEFAULT_FEISHU_EVENTS_PORT,
  DEFAULT_FEISHU_MAX_SKEW_SECONDS,
  DEFAULT_FEISHU_TRANSPORT,
} from './feishu-events.js'
import {
  TRIGGER_ACTIONS,
  type TriggerAction,
  type TriggerRuleConfig,
  type TriggerWhenConfig,
} from './triggers.js'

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
/** Where dsh-pi reads workspace and user system-prompt overrides. */
export const DEFAULT_PROJECT_PROMPTS = '.dsh-pi/prompts'
export const DEFAULT_USER_PROMPTS = '~/.dsh-pi/prompts'

/** Per-operation in-flight caps for the opt-in swarm scheduler. */
export interface SwarmPoolsConfig {
  readonly modelRequests: number
  readonly fileReads: number
  readonly searches: number
  readonly shellProcesses: number
  readonly heavyProcesses: number
}

/** Byte caps for retained previews, pending output and shared cache entries. */
export interface SwarmBuffersConfig {
  readonly previewKiB: number
  readonly pendingOutputMiB: number
  readonly sharedCacheMiB: number
}

/** Fully resolved opt-in swarm admission policy. */
export interface SwarmConfig {
  readonly enabled: boolean
  readonly initialConcurrency: number
  readonly maxActiveAgents: number
  readonly readyQueueSize: number
  readonly memoryBudgetMiB: number
  readonly headroomMiB: number
  readonly pools: SwarmPoolsConfig
  readonly buffers: SwarmBuffersConfig
}

/** Raw nested row input; every leaf falls back to its documented default. */
export interface SwarmConfigInput {
  enabled?: boolean
  initialConcurrency?: number
  maxActiveAgents?: number
  readyQueueSize?: number
  memoryBudgetMiB?: number
  headroomMiB?: number
  pools?: Partial<SwarmPoolsConfig>
  buffers?: Partial<SwarmBuffersConfig>
}

/** Documented defaults; the feature stays off until explicitly enabled. */
export const DEFAULT_SWARM_CONFIG: SwarmConfig = Object.freeze({
  enabled: false,
  initialConcurrency: 4,
  maxActiveAgents: 8,
  readyQueueSize: 32,
  memoryBudgetMiB: 8_192,
  headroomMiB: 1_024,
  pools: Object.freeze({ modelRequests: 8, fileReads: 12, searches: 4, shellProcesses: 3, heavyProcesses: 1 }),
  buffers: Object.freeze({ previewKiB: 32, pendingOutputMiB: 64, sharedCacheMiB: 256 }),
})

export const MEMORY_EMBEDDING_PROVIDERS = ['off', 'local', 'remote'] as const
/** Memory vector provider: built-in offline hash embedding, remote embeddings, or off. */
export type MemoryEmbeddingProvider = typeof MEMORY_EMBEDDING_PROVIDERS[number]
export const OCR_PROVIDERS = ['auto', 'native', 'mineru', 'paddle', 'off'] as const
/** MinerU API presets: self-hosted, official precise cloud or keyless agent cloud. */
export const OCR_MINERU_PRESETS = ['custom', 'precise', 'agent'] as const
/** PaddleOCR API presets: self-hosted endpoint or official cloud jobs API. */
export const OCR_PADDLE_PRESETS = ['custom', 'cloud'] as const
export const MEDIA_MODES = ['auto', 'ocr', 'off'] as const
export const FILE_PURPOSES = ['text_recognition', 'rich_layout_recognition'] as const
export const WEB_SEARCH_MODES = ['auto', 'native', 'external', 'off'] as const
export const WEB_SEARCH_ENGINES = [
  'exa',
  'tavily',
  'serpapi',
  'semantic-scholar',
  'openalex',
  'startpage',
  'duckduckgo',
  'ecosia',
  'google',
  'mojeek',
  'bing',
] as const
const SAFETY_LEVELS = ['off', 'low', 'high'] as const

export type OcrProvider = typeof OCR_PROVIDERS[number]
export type OcrMineruPreset = typeof OCR_MINERU_PRESETS[number]
export type OcrPaddlePreset = typeof OCR_PADDLE_PRESETS[number]
export type MediaMode = typeof MEDIA_MODES[number]
export type FilePurpose = typeof FILE_PURPOSES[number]
export type WebSearchMode = typeof WEB_SEARCH_MODES[number]
export type WebSearchEngineId = typeof WEB_SEARCH_ENGINES[number]
/** TypeSafe judge master switch: `auto` enables it for configured OpenCode judge routes. */
export type TypesafeMode = boolean | 'auto'
type SafetyLevel = typeof SAFETY_LEVELS[number]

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
  /** Memory vector search provider: deterministic local embedding, remote `/embeddings`, or off. */
  memoryEmbeddingProvider?: MemoryEmbeddingProvider
  /** OpenAI-compatible `/embeddings` endpoint for `memoryEmbeddingProvider: remote`. */
  memoryEmbeddingEndpoint?: string
  /** Embedding model id for `memoryEmbeddingProvider: remote`. */
  memoryEmbeddingModel?: string
  /** Credential reference for the remote embedding endpoint. */
  memoryEmbeddingApiKeyEnv?: string
  /** Network timeout for one embedding request, in milliseconds. */
  memoryEmbeddingTimeoutMs?: number
  /** Minimum cosine similarity for a semantic-only memory row. */
  memoryEmbeddingMinScore?: number
  /** Register Markdown prompt commands from the project and user command dirs. */
  commands?: boolean
  /** Prefix applied to prompt-command names; empty registers the bare file name. */
  promptCommandPrefix?: string
  /** Register the model-callable `dsh_rule` tool. */
  ruleTool?: boolean
  /** Register the self-evolution service (`/dsh evolve`, `dsh_evolve`, optional loop). */
  evolution?: boolean
  /** SkillRegistry checkout that supplies usage signals and validation. */
  evolutionServicePath?: string
  /** Override the SkillRegistry CLI command prefix (argv, no shell). */
  evolutionCommand?: string
  /** Skill library root; empty discovers workspace and shared `.agents/skills`. */
  evolutionSkillsRoot?: string
  /** External optimizer command; empty proposes with the current model route. */
  evolutionOptimizerCommand?: string
  /** External candidate evaluator; empty records evaluation as not configured. */
  evolutionEvaluatorCommand?: string
  /** Start the background evolution loop at activation. */
  evolutionAuto?: boolean
  /** Delay between background evolution cycles, in milliseconds. */
  evolutionIntervalMs?: number
  /** Candidates proposed per background cycle. */
  evolutionAutoBatch?: number
  /** Restrict background cycles to target ids or kind prefixes (`skill:*`, `prompt:*`); empty means all. */
  evolutionAutoTargets?: string[]
  /** Auto-approve and apply measured-like candidates in the background loop. */
  evolutionAutoApprove?: boolean
  /** Reviewer recorded on approval decisions. */
  evolutionReviewer?: string
  /** Timeout for one optimizer, evaluator or SkillRegistry call. */
  evolutionTimeoutMs?: number
  /** Largest candidate bundle, in bytes. */
  evolutionMaxBytes?: number
  /** Largest single candidate file, in bytes. */
  evolutionMaxFileBytes?: number
  /** Most files in one candidate bundle. */
  evolutionMaxFiles?: number
  /** Automatic selection prefers the model deployment, then configured external services. */
  ocrProvider?: OcrProvider
  /** MinerU API preset: custom self-hosted endpoint, official precise API, or keyless agent API. */
  ocrMineruPreset?: OcrMineruPreset
  /** PaddleOCR API preset: custom self-hosted endpoint or official cloud jobs API. */
  ocrPaddlePreset?: OcrPaddlePreset
  /** Full service URLs. An empty credential reference selects keyless access. */
  ocrMineruEndpoint?: string
  ocrMineruApiKeyEnv?: string
  ocrPaddleEndpoint?: string
  ocrPaddleApiKeyEnv?: string
  /** Media and tool settings for DeepSeek over openai-responses. */
  responsesMedia?: MediaMode
  responsesFilePurpose?: FilePurpose
  responsesWebSearch?: WebSearchMode
  responsesToolSearch?: boolean
  responsesCustomPatch?: boolean
  /** Media and tool settings for DeepSeek over Anthropic Messages. */
  anthropicMedia?: MediaMode
  anthropicFilePurpose?: FilePurpose
  anthropicWebSearch?: WebSearchMode
  anthropicDeferLoading?: boolean
  /** DeepSeek content-safety extension level: `off` omits the field, `low` is the API default. */
  anthropicSafetyCheck?: SafetyLevel
  /** Request the DeepSeek conversation title extension on Anthropic Messages calls. */
  anthropicTitle?: boolean
  /** Start with the advisor enabled (`/dsh advisor` toggles it). */
  advisor?: boolean
  /** Structured decisions and native, parent-delivered delegation. */
  orchestration?: boolean
  /** Maximum new assignments per user request, including replacements. */
  delegationBudget?: number
  /** Opt-in bounded admission and resource pools for larger task graphs. */
  swarm?: SwarmConfigInput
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
  /** Ordered list of enabled engines in the `dsh-pi-public` fallback chain. */
  webSearchEngines?: string[]
  /** Optional contact email for OpenAlex's polite pool (`OPENALEX_MAILTO` fallback). */
  webSearchOpenAlexMailto?: string
  /** Enable `/collab` read-only viewer links. */
  collab?: boolean
  /** Start the loopback HTTP webhook receiver that queues signed events as chat tasks. */
  webhook?: boolean
  /** Loopback port for the webhook receiver (1–65535). */
  webhookPort?: number
  /** HTTP path for the webhook receiver, for example `/hooks/notify`. */
  webhookPath?: string
  /** HMAC-SHA256 secret for webhook signatures; empty reads `DSH_PI_WEBHOOK_SECRET`. */
  webhookSecret?: string
  /** Static bearer token for trusted webhook senders (for example a MagicPush Webhook channel); empty reads `DSH_PI_WEBHOOK_TOKEN`. */
  webhookToken?: string
  /** Require the inbound webhook `Host` header to be loopback; set false behind a tunnel without host rewrite. */
  webhookRequireLoopbackHost?: boolean
  /** Maximum accepted clock skew for `X-Notify-Timestamp`, in seconds. */
  webhookMaxSkewSeconds?: number
  /** Outbound task-completion webhook URL (HTTPS or loopback HTTP); empty disables delivery. */
  notifyWebhookUrl?: string
  /** Credential reference holding the outbound webhook bearer token; empty uses `DSH_PI_NOTIFY_WEBHOOK_TOKEN`. */
  notifyWebhookTokenEnv?: string
  /** Network bound for one outbound webhook notification, in milliseconds. */
  notifyWebhookTimeoutMs?: number
  /** Subscribe to notification-hub's WebSocket channel and queue notifications as chat tasks. */
  notifyWebsocket?: boolean
  /** notification-hub WebSocket endpoint; token and channel are appended as query parameters. */
  notifyWebsocketUrl?: string
  /** Channel filter for the WebSocket subscription; empty receives all WebSocket channels. */
  notifyWebsocketChannel?: string
  /** Ordered declarative routing rules for inbound tasks; first matching enabled rule wins. */
  triggers?: TriggerRuleConfig[]
  /** Outcome when no trigger rule matches: `enqueue` raw prompt (default) or `ignore`. */
  triggersDefaultAction?: TriggerAction
  /** Start the loopback Feishu event receiver that queues verified messages as chat tasks. */
  feishuEvents?: boolean
  /** Feishu event transport: loopback webhook receiver or SDK WebSocket long connection. */
  feishuEventsTransport?: 'webhook' | 'long-connection'
  /** Feishu App ID for long connection mode; empty reads `DSH_PI_FEISHU_APP_ID`. */
  feishuAppId?: string
  /** Credential reference holding the Feishu App Secret; empty uses `DSH_PI_FEISHU_APP_SECRET`. */
  feishuAppSecretEnv?: string
  /** Loopback port for the Feishu event receiver (1–65535). */
  feishuEventsPort?: number
  /** HTTP path for the Feishu event callback, for example `/feishu/events`. */
  feishuEventsPath?: string
  /** Feishu Encrypt Key for event signature checks and AES decryption; empty reads `DSH_PI_FEISHU_ENCRYPT_KEY`. */
  feishuEncryptKey?: string
  /** Optional Feishu Verification Token; empty reads `DSH_PI_FEISHU_VERIFICATION_TOKEN`. */
  feishuVerificationToken?: string
  /** Chat ids allowed to trigger tasks; empty allows p2p chats and @-mentioned group chats. */
  feishuAllowedChats?: string[]
  /** Maximum accepted clock skew for `X-Lark-Request-Timestamp`, in seconds. */
  feishuEventsMaxSkewSeconds?: number
  /**
   * Use the TypeSafe judge to answer approvals and choice questions.
   * `auto` (default) enables it when a provider route with a packaged judge
   * entry is configured; `true` forces the configured TypeSafe endpoint;
   * `false` turns it off.
   */
  typesafe?: TypesafeMode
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
  /** Workspace system-prompt override directory, relative to the session cwd. */
  projectPromptsDir?: string
  /** User system-prompt override directory; a leading `~` expands to the home directory. */
  userPromptsDir?: string
  /** Extra slow-backoff recovery attempts for transient TLS/socket transport drops (0 disables). */
  transportRecoveryRetries?: number
  /** Base wait in milliseconds between extended transport recovery attempts. */
  transportRecoveryDelayMs?: number
  /** Extra slow waits for upstream queue/overload responses (RATE_LIMIT, SERVER; 0 disables). */
  queueWaitRetries?: number
  /** Base wait in milliseconds between upstream queue waits. */
  queueWaitDelayMs?: number
  /** Maximum one upstream queue wait in milliseconds, including provider Retry-After. */
  queueWaitMaxDelayMs?: number
}

/** Fully resolved config; all defaults applied. */
export type ResolvedConfig = {
  readonly [K in keyof Config]-?: K extends 'hookEvents'
    ? readonly string[]
    : K extends 'webSearchEngines'
      ? readonly WebSearchEngineId[]
      : K extends 'swarm'
        ? SwarmConfig
      : K extends 'triggers'
        ? readonly TriggerRuleConfig[]
      : NonNullable<Config[K]>
}

type FieldSpec =
  | { readonly kind: 'bool', readonly fallback: boolean, readonly volatile: boolean }
  | { readonly kind: 'typesafe', readonly fallback: TypesafeMode, readonly volatile: boolean }
  | { readonly kind: 'string', readonly fallback: string, readonly volatile: boolean }
  | { readonly kind: 'trimmed', readonly fallback: string, readonly volatile: boolean }
  | { readonly kind: 'path', readonly fallback: string, readonly volatile: boolean }
  | { readonly kind: 'enum', readonly values: readonly string[], readonly fallback: string, readonly volatile: boolean }
  | { readonly kind: 'positive', readonly fallback: number, readonly volatile: boolean, readonly min?: number, readonly max?: number }
  | { readonly kind: 'nonNegative', readonly fallback: number, readonly volatile: boolean, readonly max?: number }
  | { readonly kind: 'ratio', readonly fallback: number, readonly volatile: boolean }
  | { readonly kind: 'hookEvents', readonly fallback: readonly HookEventName[], readonly volatile: boolean }
  | { readonly kind: 'webSearchEngines', readonly fallback: readonly WebSearchEngineId[], readonly volatile: boolean }
  | { readonly kind: 'strings', readonly fallback: readonly string[], readonly volatile: boolean }
  | { readonly kind: 'swarm', readonly fallback: SwarmConfig, readonly volatile: boolean }
  | { readonly kind: 'triggers', readonly fallback: readonly TriggerRuleConfig[], readonly volatile: boolean }

const bool = (fallback: boolean, volatile = true): FieldSpec => ({ kind: 'bool', fallback, volatile })
const str = (fallback: string, volatile = true): FieldSpec => ({ kind: 'string', fallback, volatile })
const trimmed = (fallback = '', volatile = true): FieldSpec => ({ kind: 'trimmed', fallback, volatile })
const pathSpec = (fallback: string, volatile = true): FieldSpec => ({ kind: 'path', fallback, volatile })
const oneOf = (values: readonly string[], fallback: string, volatile = false): FieldSpec => ({ kind: 'enum', values, fallback, volatile })
const pos = (fallback: number, volatile = true, bounds?: { readonly min?: number, readonly max?: number }): FieldSpec => (
  { kind: 'positive', fallback, volatile, ...bounds }
)
const nonNeg = (fallback: number, volatile = true, max?: number): FieldSpec => (
  { kind: 'nonNegative', fallback, volatile, ...max === undefined ? {} : { max } }
)
const ratio = (fallback: number, volatile = true): FieldSpec => ({ kind: 'ratio', fallback, volatile })

/** Single source of truth for every config key's type, default, bounds, and volatility. */
const CONFIG_SPEC: Record<keyof Config, FieldSpec> = {
  persona: bool(true),
  personaText: trimmed(''),
  rules: bool(true),
  skills: bool(true),
  memory: bool(true),
  memoryEmbeddingProvider: oneOf(MEMORY_EMBEDDING_PROVIDERS, 'local', true),
  memoryEmbeddingEndpoint: trimmed(''),
  memoryEmbeddingModel: trimmed(''),
  memoryEmbeddingApiKeyEnv: pathSpec('MEMORY_EMBEDDING_API_KEY'),
  memoryEmbeddingTimeoutMs: pos(10_000, true, { min: 100, max: 120_000 }),
  memoryEmbeddingMinScore: ratio(0.25),
  commands: bool(true),
  promptCommandPrefix: str(DEFAULT_PROMPT_COMMAND_PREFIX),
  ruleTool: bool(true),
  ocrProvider: oneOf(OCR_PROVIDERS, 'auto', true),
  ocrMineruPreset: oneOf(OCR_MINERU_PRESETS, 'custom', true),
  ocrPaddlePreset: oneOf(OCR_PADDLE_PRESETS, 'custom', true),
  ocrMineruEndpoint: pathSpec(''),
  ocrMineruApiKeyEnv: pathSpec(''),
  ocrPaddleEndpoint: pathSpec(''),
  ocrPaddleApiKeyEnv: pathSpec(''),
  responsesMedia: oneOf(MEDIA_MODES, 'auto', true),
  responsesFilePurpose: oneOf(FILE_PURPOSES, 'text_recognition', true),
  responsesWebSearch: oneOf(WEB_SEARCH_MODES, 'auto', true),
  responsesToolSearch: bool(true),
  responsesCustomPatch: bool(true),
  anthropicMedia: oneOf(MEDIA_MODES, 'auto', true),
  anthropicFilePurpose: oneOf(FILE_PURPOSES, 'text_recognition', true),
  anthropicWebSearch: oneOf(WEB_SEARCH_MODES, 'auto', true),
  anthropicDeferLoading: bool(true),
  anthropicSafetyCheck: oneOf(SAFETY_LEVELS, 'off'),
  anthropicTitle: bool(false, false),
  advisor: bool(false, false),
  orchestration: bool(true, false),
  // The documented 96-check + 4-summary experiment uses 100; keep the old default.
  delegationBudget: pos(12, false, { min: 1, max: 256 }),
  swarm: { kind: 'swarm', fallback: DEFAULT_SWARM_CONFIG, volatile: false },
  hooks: bool(false, true),
  customTools: bool(false, false),
  lsp: bool(false, false),
  dap: bool(false, false),
  security: bool(false, false),
  browser: bool(false, false),
  webSearch: bool(true),
  webSearchGuidance: bool(true),
  webSearchEndpoint: pathSpec(DEFAULT_WEB_SEARCH_ENDPOINT),
  webSearchEngines: { kind: 'webSearchEngines', fallback: WEB_SEARCH_ENGINES, volatile: true },
  webSearchOpenAlexMailto: trimmed(''),
  collab: bool(false, false),
  webhook: bool(false, true),
  webhookPort: pos(DEFAULT_WEBHOOK_PORT, false, { min: 1, max: 65_535 }),
  webhookPath: trimmed(DEFAULT_WEBHOOK_PATH, true),
  webhookSecret: trimmed('', false),
  webhookToken: trimmed('', false),
  webhookRequireLoopbackHost: bool(true, false),
  webhookMaxSkewSeconds: pos(DEFAULT_WEBHOOK_MAX_SKEW_SECONDS, false, { min: 1, max: 3_600 }),
  notifyWebhookUrl: pathSpec(''),
  notifyWebhookTokenEnv: pathSpec(DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV),
  notifyWebhookTimeoutMs: pos(DEFAULT_NOTIFY_WEBHOOK_TIMEOUT_MS, true, { min: 100, max: 60_000 }),
  notifyWebsocket: bool(false, true),
  notifyWebsocketUrl: trimmed(DEFAULT_NOTIFY_WEBSOCKET_URL, true),
  notifyWebsocketChannel: trimmed(DEFAULT_NOTIFY_WEBSOCKET_CHANNEL, true),
  triggers: { kind: 'triggers', fallback: [], volatile: true },
  triggersDefaultAction: oneOf(TRIGGER_ACTIONS, 'enqueue', true),
  feishuEvents: bool(false, true),
  feishuEventsTransport: oneOf(['webhook', 'long-connection'], DEFAULT_FEISHU_TRANSPORT, true),
  feishuAppId: trimmed('', false),
  feishuAppSecretEnv: pathSpec(DEFAULT_FEISHU_APP_SECRET_ENV, false),
  feishuEventsPort: pos(DEFAULT_FEISHU_EVENTS_PORT, false, { min: 1, max: 65_535 }),
  feishuEventsPath: trimmed(DEFAULT_FEISHU_EVENTS_PATH, false),
  feishuEncryptKey: trimmed('', false),
  feishuVerificationToken: trimmed('', false),
  feishuAllowedChats: { kind: 'strings', fallback: [], volatile: false },
  feishuEventsMaxSkewSeconds: pos(DEFAULT_FEISHU_MAX_SKEW_SECONDS, false, { min: 1, max: 3_600 }),
  typesafe: { kind: 'typesafe', fallback: 'auto', volatile: true },
  typesafeApprovals: bool(true),
  typesafeQuestions: bool(true),
  typesafeBaseUrl: trimmed(''),
  typesafeModel: trimmed(''),
  typesafeApiKeyEnv: pathSpec('TYPESAFE_API_KEY'),
  typesafeApprovalThreshold: ratio(0.9),
  typesafeQuestionThreshold: ratio(0.8),
  typesafeTimeoutMs: pos(10_000),
  customToolMaxFiles: pos(20),
  customToolMaxBytes: pos(128 * 1024),
  customCommandMaxFiles: pos(32),
  customCommandMaxBytes: pos(64_000),
  customCommandMaxBodyChars: pos(32_000),
  customCommandMaxArgChars: pos(2_000),
  hookTimeoutMs: pos(10_000),
  hookMaxTimeoutMs: pos(60_000),
  hookMaxOutputChars: pos(64_000),
  hookDenyExitCode: pos(2),
  projectHooksPath: trimmed(''),
  userHooksPath: trimmed(''),
  hooksTrustPath: trimmed(''),
  hookEvents: { kind: 'hookEvents', fallback: HOOK_EVENT_NAMES, volatile: true },
  toolsTrustPath: trimmed(''),
  magicKeywords: bool(true),
  magicKeywordsUltrathink: bool(true),
  magicKeywordsChillax: bool(true),
  magicKeywordsOrchestrate: bool(true),
  magicKeywordsWorkflowz: bool(true),
  magicKeywordsJevify: bool(true),
  projectRulesPath: pathSpec(DEFAULT_PROJECT_RULES),
  userRulesPath: pathSpec(DEFAULT_USER_RULES),
  projectMemoryPath: pathSpec(DEFAULT_PROJECT_MEMORY),
  userMemoryPath: pathSpec(DEFAULT_USER_MEMORY),
  projectCommandsDir: pathSpec(DEFAULT_PROJECT_COMMANDS),
  userCommandsDir: pathSpec(DEFAULT_USER_COMMANDS),
  projectPromptsDir: pathSpec(DEFAULT_PROJECT_PROMPTS),
  userPromptsDir: pathSpec(DEFAULT_USER_PROMPTS),
  evolution: bool(false, false),
  evolutionServicePath: pathSpec('', false),
  evolutionCommand: trimmed('', false),
  evolutionSkillsRoot: pathSpec('', false),
  evolutionOptimizerCommand: trimmed('', false),
  evolutionEvaluatorCommand: trimmed('', false),
  evolutionAuto: bool(false),
  evolutionIntervalMs: pos(3_600_000, true, { min: 50, max: 86_400_000 }),
  evolutionAutoBatch: pos(1, true, { min: 1, max: 16 }),
  evolutionAutoApprove: bool(false),
  evolutionAutoTargets: { kind: 'strings', fallback: [], volatile: true },
  evolutionReviewer: trimmed('dsh-pi-evolution', true),
  evolutionTimeoutMs: pos(600_000, true, { min: 100, max: 3_600_000 }),
  evolutionMaxBytes: pos(512 * 1024, true, { min: 1024 }),
  evolutionMaxFileBytes: pos(128 * 1024, true, { min: 256 }),
  evolutionMaxFiles: pos(64, true, { min: 1, max: 256 }),
  transportRecoveryRetries: nonNeg(3, true, 10),
  transportRecoveryDelayMs: pos(12_000, true, { min: 1_000, max: 60_000 }),
  queueWaitRetries: nonNeg(4, true, 20),
  queueWaitDelayMs: pos(20_000, true, { min: 1_000, max: 60_000 }),
  queueWaitMaxDelayMs: pos(300_000, true, { min: 1_000, max: 3_600_000 }),
}

function buildFieldSchema(spec: FieldSpec) {
  const apply = <T extends { volatile(): unknown }>(schema: T) => (spec.volatile ? schema.volatile() : schema)
  switch (spec.kind) {
    case 'bool':
      return apply(z.boolean().default(spec.fallback))
    case 'typesafe':
      return apply(z.union([z.boolean(), z.const('auto')]).default(spec.fallback))
    case 'string':
    case 'trimmed':
    case 'path':
      return apply(z.string().default(spec.fallback))
    case 'enum':
      return apply(z.union([...spec.values]).default(spec.fallback))
    case 'positive': {
      let num = z.number().min(spec.min ?? 1).step(1)
      if (spec.max !== undefined) num = num.max(spec.max)
      return apply(num.default(spec.fallback))
    }
    case 'nonNegative': {
      let num = z.number().min(0).step(1)
      if (spec.max !== undefined) num = num.max(spec.max)
      return apply(num.default(spec.fallback))
    }
    case 'ratio':
      return apply(z.number().max(1).default(spec.fallback))
    case 'hookEvents':
      return apply(z.array(z.union([...HOOK_EVENT_NAMES])).default([...spec.fallback]))
    case 'webSearchEngines':
      return apply(z.array(z.union([...WEB_SEARCH_ENGINES])).default([...spec.fallback]))
    case 'strings':
      return apply(z.array(z.string()).default([...spec.fallback]))
    case 'swarm': {
      const fallback = spec.fallback
      const pool = (name: keyof SwarmPoolsConfig) => z.number().min(1).step(1).default(fallback.pools[name])
      const buffer = (name: keyof SwarmBuffersConfig) => z.number().min(1).step(1).default(fallback.buffers[name])
      return apply(z.object({
        enabled: z.boolean().default(fallback.enabled),
        initialConcurrency: z.number().min(1).step(1).default(fallback.initialConcurrency),
        maxActiveAgents: z.number().min(1).step(1).default(fallback.maxActiveAgents),
        readyQueueSize: z.number().min(1).step(1).default(fallback.readyQueueSize),
        memoryBudgetMiB: z.number().min(1).step(1).default(fallback.memoryBudgetMiB),
        headroomMiB: z.number().min(1).step(1).default(fallback.headroomMiB),
        pools: z.object({
          modelRequests: pool('modelRequests'),
          fileReads: pool('fileReads'),
          searches: pool('searches'),
          shellProcesses: pool('shellProcesses'),
          heavyProcesses: pool('heavyProcesses'),
        }),
        buffers: z.object({
          previewKiB: buffer('previewKiB'),
          pendingOutputMiB: buffer('pendingOutputMiB'),
          sharedCacheMiB: buffer('sharedCacheMiB'),
        }),
      }).default(fallback))
    }
    case 'triggers': {
      // Rule objects are normalized by resolveConfig's trigger parser; keeping
      // the loader schema permissive lets future match fields land without a
      // schema bump while volatile reads still project an array into settings.
      return apply(z.array(z.any()).default([]))
    }
  }
}

function parseField(spec: FieldSpec, rawValue: unknown): unknown {
  const value = unwrap(rawValue)
  switch (spec.kind) {
    case 'bool':
      return typeof value === 'boolean' ? value : spec.fallback
    case 'typesafe':
      return typeof value === 'boolean' || value === 'auto' ? value : spec.fallback
    case 'string':
      return typeof value === 'string' ? value : spec.fallback
    case 'trimmed':
      return typeof value === 'string' ? value.trim() : spec.fallback
    case 'path': {
      if (typeof value !== 'string') return spec.fallback
      const cleaned = value.trim()
      return cleaned === '' ? spec.fallback : cleaned
    }
    case 'enum':
      return typeof value === 'string' && spec.values.includes(value) ? value : spec.fallback
    case 'positive': {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return spec.fallback
      let rounded = Math.round(value)
      if (spec.min !== undefined) rounded = Math.max(spec.min, rounded)
      if (spec.max !== undefined) rounded = Math.min(spec.max, rounded)
      return rounded
    }
    case 'nonNegative': {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return spec.fallback
      let rounded = Math.round(value)
      if (spec.max !== undefined) rounded = Math.min(spec.max, rounded)
      return rounded
    }
    case 'ratio':
      return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1 ? value : spec.fallback
    case 'hookEvents': {
      if (!Array.isArray(value)) return spec.fallback
      return value.every(item => typeof item === 'string' && (HOOK_EVENT_NAMES as readonly string[]).includes(item))
        ? value
        : spec.fallback
    }
    case 'webSearchEngines': {
      if (!Array.isArray(value)) return spec.fallback
      const allowed = new Set<string>(WEB_SEARCH_ENGINES)
      const unique: WebSearchEngineId[] = []
      for (const item of value) {
        if (typeof item === 'string' && allowed.has(item) && !unique.includes(item as WebSearchEngineId)) {
          unique.push(item as WebSearchEngineId)
        }
      }
      return unique.length > 0 ? unique : spec.fallback
    }
    case 'strings': {
      if (!Array.isArray(value)) return spec.fallback
      const unique: string[] = []
      for (const item of value) {
        if (typeof item !== 'string') continue
        const cleaned = item.trim()
        if (cleaned !== '' && !unique.includes(cleaned)) unique.push(cleaned)
      }
      return unique
    }
    case 'swarm':
      return parseSwarmConfig(value, spec.fallback)
    case 'triggers':
      return parseTriggerRules(value)
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function positive(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback
  return Math.max(1, Math.round(value))
}

function triggerStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed !== '' && !result.includes(trimmed)) result.push(trimmed)
  }
  return result
}

function parseTriggerWhen(value: unknown): TriggerWhenConfig | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const raw = record(value)
  const when: { -readonly [K in keyof TriggerWhenConfig]: TriggerWhenConfig[K] } = {}
  let present = false
  for (const key of ['sources', 'events', 'levels', 'tagsAny', 'tagsAll', 'mentionsAny', 'chatIds', 'chatTypes'] as const) {
    const list = triggerStringList(raw[key])
    if (list !== undefined) {
      when[key] = list
      if (list.length > 0) present = true
    }
  }
  for (const key of ['titleContains', 'promptContains', 'idPrefix'] as const) {
    if (typeof raw[key] === 'string') {
      const trimmed = raw[key].trim()
      if (trimmed !== '') {
        when[key] = trimmed
        present = true
      }
    }
  }
  if (typeof raw['metadata'] === 'object' && raw['metadata'] !== null && !Array.isArray(raw['metadata'])) {
    const metadata: Record<string, string> = {}
    for (const [key, item] of Object.entries(record(raw['metadata']))) {
      if (key.trim() === '') continue
      if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
        metadata[key.trim()] = String(item)
      }
    }
    if (Object.keys(metadata).length > 0) {
      when.metadata = metadata
      present = true
    }
  }
  return present ? when : undefined
}

function parseTriggerRules(value: unknown): TriggerRuleConfig[] {
  if (!Array.isArray(value)) return []
  const rules: TriggerRuleConfig[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
    const raw = record(item)
    const rule: { -readonly [K in keyof TriggerRuleConfig]: TriggerRuleConfig[K] } = {}
    if (typeof raw['id'] === 'string' && raw['id'].trim() !== '') rule.id = raw['id'].trim()
    if (raw['enabled'] === false) rule.enabled = false
    const when = parseTriggerWhen(raw['when'])
    if (when !== undefined) rule.when = when
    if (raw['action'] === 'ignore') rule.action = 'ignore'
    else rule.action = 'enqueue'
    if (raw['reply'] === 'origin' || raw['reply'] === 'none' || raw['reply'] === 'notify') rule.reply = raw['reply']
    if (typeof raw['promptTemplate'] === 'string' && raw['promptTemplate'].trim() !== '') {
      rule.promptTemplate = raw['promptTemplate'].trim()
    }
    rules.push(rule)
  }
  return rules
}

function parseSwarmConfig(value: unknown, fallback: SwarmConfig): SwarmConfig {
  const raw = record(unwrap(value))
  const rawPools = record(raw.pools)
  const rawBuffers = record(raw.buffers)
  return Object.freeze({
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : fallback.enabled,
    initialConcurrency: positive(raw.initialConcurrency, fallback.initialConcurrency),
    maxActiveAgents: positive(raw.maxActiveAgents, fallback.maxActiveAgents),
    readyQueueSize: positive(raw.readyQueueSize, fallback.readyQueueSize),
    memoryBudgetMiB: positive(raw.memoryBudgetMiB, fallback.memoryBudgetMiB),
    headroomMiB: positive(raw.headroomMiB, fallback.headroomMiB),
    pools: Object.freeze({
      modelRequests: positive(rawPools.modelRequests, fallback.pools.modelRequests),
      fileReads: positive(rawPools.fileReads, fallback.pools.fileReads),
      searches: positive(rawPools.searches, fallback.pools.searches),
      shellProcesses: positive(rawPools.shellProcesses, fallback.pools.shellProcesses),
      heavyProcesses: positive(rawPools.heavyProcesses, fallback.pools.heavyProcesses),
    }),
    buffers: Object.freeze({
      previewKiB: positive(rawBuffers.previewKiB, fallback.buffers.previewKiB),
      pendingOutputMiB: positive(rawBuffers.pendingOutputMiB, fallback.buffers.pendingOutputMiB),
      sharedCacheMiB: positive(rawBuffers.sharedCacheMiB, fallback.buffers.sharedCacheMiB),
    }),
  })
}

/**
 * Validate cross-field invariants that per-key parsing cannot express.
 * @param config - resolved swarm policy.
 * @returns human-readable issues naming the offending fields, empty when valid.
 */
export function swarmConfigIssues(config: SwarmConfig): string[] {
  const issues: string[] = []
  if (config.initialConcurrency > config.maxActiveAgents) {
    issues.push(`swarm.initialConcurrency (${String(config.initialConcurrency)}) exceeds swarm.maxActiveAgents (${String(config.maxActiveAgents)})`)
  }
  if (config.headroomMiB >= config.memoryBudgetMiB) {
    issues.push(`swarm.headroomMiB (${String(config.headroomMiB)}) must be smaller than swarm.memoryBudgetMiB (${String(config.memoryBudgetMiB)})`)
  }
  for (const name of ['initialConcurrency', 'maxActiveAgents', 'readyQueueSize', 'memoryBudgetMiB', 'headroomMiB'] as const) {
    if (!Number.isInteger(config[name]) || config[name] <= 0) issues.push(`swarm.${name} must be a positive integer`)
  }
  for (const [name, value] of Object.entries(config.pools)) {
    if (!Number.isInteger(value) || value <= 0) issues.push(`swarm.pools.${name} must be a positive integer`)
  }
  for (const [name, value] of Object.entries(config.buffers)) {
    if (!Number.isInteger(value) || value <= 0) issues.push(`swarm.buffers.${name} must be a positive integer`)
  }
  return issues
}

/** Throw before the first dispatch when a resolved policy cannot be enforced. */
export function assertSwarmConfig(config: SwarmConfig): void {
  const issues = swarmConfigIssues(config)
  if (issues.length) throw new Error(`Invalid swarm config: ${issues.join('; ')}`)
}

type FieldSchema = ReturnType<typeof buildFieldSchema>
const schemaDict: Record<string, FieldSchema> = {}
for (const [key, spec] of Object.entries(CONFIG_SPEC)) {
  schemaDict[key] = buildFieldSchema(spec)
}

/**
 * Schema used by the DSH settings service.
 *
 * Every field a `/settings` page edits is marked `.volatile()`: DSH only
 * projects volatile fields into a live form, and a namespace without one is
 * rendered as "namespace not served".
 *
 * A volatile field is a stable reference at runtime (`{ get() }`), not a
 * plain value; `resolveConfig` unwraps it on read so a live edit is picked up
 * by the next prompt assembly, keyword match, or `/dsh` call.
 */
export const Config: z<Config> = z.object(schemaDict) as unknown as z<Config>

/**
 * Resolve a row config into a live view.
 *
 * Volatile fields are read through getters so in-place DSH settings updates
 * take effect live; non-volatile fields are validated once at resolution time.
 * @param input - raw row config; absent or invalid keys fall back to schema defaults.
 * @returns a frozen view with every config field validated.
 */
export function resolveConfig(input: Config = {}): ResolvedConfig {
  const raw = input as Record<string, unknown>
  const target: Record<string, unknown> = {}
  for (const [key, spec] of Object.entries(CONFIG_SPEC)) {
    if (spec.volatile) {
      Object.defineProperty(target, key, {
        enumerable: true,
        get: () => parseField(spec, raw[key]),
      })
    } else {
      target[key] = parseField(spec, raw[key])
    }
  }
  return Object.freeze(target) as unknown as ResolvedConfig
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
