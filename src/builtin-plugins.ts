/**
 * Built-in plugin catalog and the host bridge the terminal marketplace uses.
 *
 * Built-ins ship with the bundle, are installed in every profile and are
 * enabled by default. Each entry is backed by one host-row config field for
 * per-profile settings; the TUI marketplace writes that field and a
 * launcher-wide `~/.dsh-pi/builtin-plugins.json` override file so interactive,
 * headless and ACP surfaces share the same enablement.
 *
 * @module dsh-pi/builtin-plugins
 */

import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type {} from '@deepseek-ai/cordis'
import type { Config, ResolvedConfig } from './config.js'
import { writeAtomic } from './data-paths.js'
import { homeDirectory } from './utils.js'

/** Stable built-in plugin identity. */
export type BuiltinPluginId =
  | 'advisor'
  | 'judge'
  | 'orchestration'
  | 'provider-extensions'
  | 'model-failover'
  | 'lsp'
  | 'dap'
  | 'browser'
  | 'devlex'
  | 'web-search'
  | 'ocr'
  | 'security'
  | 'collab'
  | 'evolution'
  | 'hooks'
  | 'custom-tools'
  | 'prompt-commands'
  | 'magic-keywords'

/** Localized title and description shown by the marketplace page. */
export interface BuiltinPluginText {
  readonly en: string
  readonly zh: string
}

/** One built-in plugin definition. */
export interface BuiltinPluginDefinition {
  readonly id: BuiltinPluginId
  readonly title: BuiltinPluginText
  readonly description: BuiltinPluginText
  /** Host-row config field that carries this plugin's enablement. */
  readonly configKey: keyof Config
  /** Whether the live config currently enables the plugin. */
  enabled(config: ResolvedConfig): boolean
  /** Value written to {@link configKey} when the marketplace toggles it. */
  write(enabled: boolean): unknown
}

/** One built-in plugin state returned to the terminal. */
export interface BuiltinPluginState {
  readonly id: BuiltinPluginId
  readonly title: BuiltinPluginText
  readonly description: BuiltinPluginText
  /** Live persisted state from the profile settings. */
  readonly enabled: boolean
  /** State loaded by the current host activation; differs until restart. */
  readonly active: boolean
}

/** Host bridge exposed on the `dsh-pi/builtin-plugins` event. */
export interface BuiltinPluginBridge {
  list(): readonly BuiltinPluginState[]
  setEnabled(id: BuiltinPluginId, enabled: boolean): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** Read or change built-in plugin enablement from the terminal. */
    'dsh-pi/builtin-plugins'(): BuiltinPluginBridge
  }
}

const boolPlugin = (
  id: BuiltinPluginId,
  configKey: keyof Config,
  title: BuiltinPluginText,
  description: BuiltinPluginText,
): BuiltinPluginDefinition => ({
  id,
  configKey,
  title,
  description,
  enabled: config => Boolean(config[configKey as keyof ResolvedConfig]),
  write: enabled => enabled,
})

/** Every built-in plugin, in marketplace display order. */
export const BUILTIN_PLUGINS: readonly BuiltinPluginDefinition[] = [
  {
    id: 'orchestration',
    configKey: 'orchestration',
    title: { en: 'Orchestration & swarm', zh: '编排与集群' },
    description: {
      en: 'Structured decisions, bounded delegation, swarm admission and the supervisor workflow.',
      zh: '结构化决策、受限委派、集群准入与 supervisor 工作流。',
    },
    enabled: config => config.orchestration,
    write: enabled => enabled,
  },
  {
    id: 'judge',
    configKey: 'typesafe',
    title: { en: 'TypeSafe judge', zh: 'TypeSafe 自动判断' },
    description: {
      en: 'Automatic approval and choice-question answers through the configured TypeSafe route.',
      zh: '通过已配置的 TypeSafe 路由自动处理审批与选择题。',
    },
    enabled: config => config.typesafe !== false,
    write: enabled => (enabled ? 'auto' : false),
  },
  {
    id: 'provider-extensions',
    configKey: 'providerExtensions',
    title: { en: 'DeepSeek provider extensions', zh: 'DeepSeek 供应商扩展' },
    description: {
      en: 'DeepSeek media, web-search and recovery behavior over Anthropic Messages and OpenAI Responses routes.',
      zh: '在 Anthropic Messages 与 OpenAI Responses 路由上的 DeepSeek 媒体、搜索与恢复行为。',
    },
    enabled: config => config.providerExtensions,
    write: enabled => enabled,
  },
  boolPlugin(
    'model-failover',
    'modelFailover',
    { en: 'Model quota failover', zh: '模型额度自动切换' },
    {
      en: 'Switch to the next available model when the current model quota is exhausted, preferring the same model on another provider.',
      zh: '当前模型额度用尽时自动切换到下一个可用模型，优先切换到其他提供商的同一模型。',
    },
  ),
  {
    id: 'lsp',
    configKey: 'lsp',
    title: { en: 'LSP tool', zh: 'LSP 工具' },
    description: {
      en: 'Model-callable language-server navigation and diagnostics configured in ~/.dsh-pi/lsp.json.',
      zh: '通过 ~/.dsh-pi/lsp.json 配置的模型可调用语言服务器导航与诊断。',
    },
    enabled: config => config.lsp,
    write: enabled => enabled,
  },
  {
    id: 'dap',
    configKey: 'dap',
    title: { en: 'DAP tool', zh: 'DAP 调试工具' },
    description: {
      en: 'Model-callable debug adapters configured in ~/.dsh-pi/dap.json.',
      zh: '通过 ~/.dsh-pi/dap.json 配置的模型可调用调试适配器。',
    },
    enabled: config => config.dap,
    write: enabled => enabled,
  },
  {
    id: 'browser',
    configKey: 'browser',
    title: { en: 'Browser tool', zh: '浏览器工具' },
    description: {
      en: 'Local Chrome control over CDP configured in ~/.dsh-pi/browser.json.',
      zh: '通过 ~/.dsh-pi/browser.json 配置的本地 Chrome CDP 控制工具。',
    },
    enabled: config => config.browser,
    write: enabled => enabled,
  },
  {
    id: 'devlex',
    configKey: 'devlex',
    title: { en: 'DevLex terminology', zh: 'DevLex 术语检索' },
    description: {
      en: 'Code search and Q&A support through the DevLex MCP terminology service: resolve jargon, colloquial descriptions and UI symptoms to canonical concepts and search keywords.',
      zh: '通过 DevLex MCP 术语服务辅助代码检索与问答：将开发者黑话、口语描述与界面现象解析为规范概念和检索关键词。',
    },
    enabled: config => config.devlex,
    write: enabled => enabled,
  },
  {
    id: 'hooks',
    configKey: 'hooks',
    title: { en: 'Hooks', zh: 'Hooks' },
    description: {
      en: 'Trusted shell hooks from .dsh-pi/hooks.json around session, tool and turn events.',
      zh: '来自 .dsh-pi/hooks.json 的可信 shell hooks，覆盖会话、工具与轮次事件。',
    },
    enabled: config => config.hooks,
    write: enabled => enabled,
  },
  {
    id: 'custom-tools',
    configKey: 'customTools',
    title: { en: 'Custom tools', zh: '自定义工具' },
    description: {
      en: 'Trusted .dsh-pi/tools/*.js modules registered in the DSH tool registry.',
      zh: '来自 .dsh-pi/tools/*.js 的可信模块，注册进 DSH 工具表。',
    },
    enabled: config => config.customTools,
    write: enabled => enabled,
  },
  {
    id: 'web-search',
    configKey: 'webSearch',
    title: { en: 'Web search fallback', zh: '备用联网搜索' },
    description: {
      en: 'The dsh-pi-public fallback search provider.',
      zh: 'dsh-pi-public 备用搜索提供商。',
    },
    enabled: config => config.webSearch,
    write: enabled => enabled,
  },
  {
    id: 'ocr',
    configKey: 'ocrProvider',
    title: { en: 'OCR', zh: 'OCR 文档识别' },
    description: {
      en: 'dsh_ocr and the DeepSeek, MinerU and PaddleOCR provider settings.',
      zh: 'dsh_ocr 与 DeepSeek、MinerU、PaddleOCR 供应商设置。',
    },
    enabled: config => config.ocrProvider !== 'off',
    write: enabled => (enabled ? 'auto' : 'off'),
  },
  {
    id: 'security',
    configKey: 'security',
    title: { en: 'Security scans', zh: '安全扫描' },
    description: {
      en: 'Local semgrep/trivy scanner runs and stored findings.',
      zh: '本地 semgrep/trivy 扫描与发现结果存储。',
    },
    enabled: config => config.security,
    write: enabled => enabled,
  },
  {
    id: 'collab',
    configKey: 'collab',
    title: { en: 'Collab viewer', zh: '协作查看器' },
    description: {
      en: 'Loopback read-only transcript viewer links and /join.',
      zh: '本机回环只读会话查看器链接与 /join。',
    },
    enabled: config => config.collab,
    write: enabled => enabled,
  },
  {
    id: 'evolution',
    configKey: 'evolution',
    title: { en: 'Self-evolution', zh: '自演化' },
    description: {
      en: 'SkillRegistry candidate proposals, evaluation and background evolution cycles.',
      zh: 'SkillRegistry 候选提案、评估与后台自演化循环。',
    },
    enabled: config => config.evolution,
    write: enabled => enabled,
  },
  {
    id: 'advisor',
    configKey: 'advisor',
    title: { en: 'Advisor', zh: '顾问审查' },
    description: {
      en: 'A second-model review of each finished turn injected at the next step.',
      zh: '由第二个模型审查已结束的轮次，并在下一步注入建议。',
    },
    enabled: config => config.advisor,
    write: enabled => enabled,
  },
  {
    id: 'prompt-commands',
    configKey: 'commands',
    title: { en: 'Prompt commands', zh: '提示词命令' },
    description: {
      en: 'Markdown /dsh-<name> commands from .dsh-pi/commands and ~/.dsh-pi/commands.',
      zh: '来自 .dsh-pi/commands 与 ~/.dsh-pi/commands 的 Markdown /dsh-<name> 命令。',
    },
    enabled: config => config.commands,
    write: enabled => enabled,
  },
  boolPlugin(
    'magic-keywords',
    'magicKeywords',
    { en: 'Magic keywords', zh: '魔法关键词' },
    {
      en: 'Hidden per-turn notices for ultrathink, chillax, orchestrate, workflowz and jevify.',
      zh: '为 ultrathink、chillax、orchestrate、workflowz、jevify 注入每轮隐藏提示。',
    },
  ),
]

/** Look up one built-in definition by id. */
export function builtinPlugin(id: BuiltinPluginId): BuiltinPluginDefinition | undefined {
  return BUILTIN_PLUGINS.find(plugin => plugin.id === id)
}

/** Launcher-wide explicit enable/disable overrides for built-in plugins. */
export interface SharedBuiltinPlugins {
  readonly enabled: Set<BuiltinPluginId>
  readonly disabled: Set<BuiltinPluginId>
}

/** Shared, launcher-wide built-in plugin choices: `~/.dsh-pi/builtin-plugins.json`. */
export function sharedPluginStatePath(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'builtin-plugins.json')
}

/** Empty override state, used when the launcher-wide file is absent. */
export function emptySharedPlugins(): SharedBuiltinPlugins {
  return { enabled: new Set(), disabled: new Set() }
}

/** Read the launcher-wide overrides, tolerating absence, corruption and legacy enabled-only files. */
export function readSharedPlugins(home: string = homeDirectory()): SharedBuiltinPlugins {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(sharedPluginStatePath(home), 'utf8'))
  } catch {
    return emptySharedPlugins()
  }
  const record = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : undefined
  const known = new Set<string>(BUILTIN_PLUGINS.map(plugin => plugin.id))
  const readIds = (value: unknown): Set<BuiltinPluginId> => new Set(Array.isArray(value)
    ? value.filter((id): id is BuiltinPluginId => typeof id === 'string' && known.has(id))
    : [])
  const enabled = readIds(record?.['enabled'])
  const disabled = readIds(record?.['disabled'])
  for (const id of disabled) enabled.delete(id)
  return { enabled, disabled }
}

/** Persist the launcher-wide overrides. */
export function writeSharedPlugins(state: SharedBuiltinPlugins, home: string = homeDirectory()): void {
  mkdirSync(join(home, '.dsh-pi'), { recursive: true, mode: 0o700 })
  const disabled = new Set(state.disabled)
  const enabled = [...state.enabled].filter(id => !disabled.has(id)).sort()
  writeAtomic(sharedPluginStatePath(home), JSON.stringify({
    enabled,
    disabled: [...disabled].sort(),
  }, null, 2))
}

function effectiveEnabled(
  plugin: BuiltinPluginDefinition,
  config: ResolvedConfig,
  shared: SharedBuiltinPlugins,
): boolean {
  if (shared.disabled.has(plugin.id)) return false
  if (shared.enabled.has(plugin.id)) return true
  return plugin.enabled(config)
}

/** Snapshot the plugins enabled when the host row activates. */
export function activeBuiltinPlugins(
  config: ResolvedConfig,
  shared: SharedBuiltinPlugins = emptySharedPlugins(),
): ReadonlySet<BuiltinPluginId> {
  return new Set(BUILTIN_PLUGINS
    .filter(plugin => effectiveEnabled(plugin, config, shared))
    .map(plugin => plugin.id))
}

/** Build the state list the marketplace renders, separating saved and active state. */
export function builtinPluginStates(
  config: ResolvedConfig,
  active: ReadonlySet<BuiltinPluginId>,
  shared: SharedBuiltinPlugins = emptySharedPlugins(),
): readonly BuiltinPluginState[] {
  return BUILTIN_PLUGINS.map(plugin => ({
    id: plugin.id,
    title: plugin.title,
    description: plugin.description,
    enabled: effectiveEnabled(plugin, config, shared),
    active: active.has(plugin.id),
  }))
}
