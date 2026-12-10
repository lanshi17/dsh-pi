/**
 * Pre-registered provider routes: the gateways most users add by hand, with
 * their endpoint, protocol and credential variable filled in.
 *
 * Every field stays editable; the presets do not install routes or fetch models
 * until the user takes an action in the form.
 *
 * @module dsh-pi/terminal/chat/provider-presets
 */

/** One pre-registered route. */
export interface ProviderPreset {
  /** Route name written into `llm-pi-ai.providers`. */
  readonly id: string
  /** Human label shown in the picker. */
  readonly label: string
  /** Base URL the adapter appends the protocol path to. */
  readonly baseUrl: string
  /** API protocol selected in the route form. */
  readonly api: string
  /** Credential reference resolved in the launching environment. */
  readonly apiKeyEnv: string
  /** Extra search terms beyond the id and label. */
  readonly keywords: readonly string[]
}

/** The routes dsh-pi ships as one-click presets. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = Object.freeze([
  {
    id: 'tokensplus', label: 'TokenPlus', baseUrl: 'https://api.tokenplus.cn/v1',
    api: 'openai-responses', apiKeyEnv: 'TOKENSPLUS_API_KEY', keywords: ['token plus', 'tokens plus', 'teleai', '聚合'],
  },
  {
    id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1',
    api: 'openai-responses', apiKeyEnv: 'OPENAI_API_KEY', keywords: ['gpt', 'chatgpt'],
  },
  {
    id: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com',
    api: 'anthropic-messages', apiKeyEnv: 'ANTHROPIC_API_KEY', keywords: ['claude'],
  },
  {
    id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1',
    api: 'openai-completions', apiKeyEnv: 'DEEPSEEK_API_KEY', keywords: ['深度求索'],
  },
  {
    id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1',
    api: 'openai-completions', apiKeyEnv: 'OPENROUTER_API_KEY', keywords: ['router', '聚合'],
  },
  {
    id: 'moonshot', label: 'Moonshot', baseUrl: 'https://api.moonshot.cn/v1',
    api: 'openai-completions', apiKeyEnv: 'MOONSHOT_API_KEY', keywords: ['kimi', '月之暗面'],
  },
  {
    id: 'zhipu', label: 'Zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    api: 'openai-completions', apiKeyEnv: 'ZHIPU_API_KEY', keywords: ['glm', '智谱', 'bigmodel'],
  },
  {
    id: 'siliconflow', label: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1',
    api: 'openai-completions', apiKeyEnv: 'SILICONFLOW_API_KEY', keywords: ['硅基流动'],
  },
])

/**
 * Filter the catalog for one query: case-insensitive substring over the id,
 * label, endpoint, credential variable and keywords, in catalog order.
 * @param query - whatever the user typed.
 * @param presets - catalog to search; defaults to the shipped list.
 * @returns matching presets.
 */
export function searchProviderPresets(
  query: string,
  presets: readonly ProviderPreset[] = PROVIDER_PRESETS,
): readonly ProviderPreset[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return presets
  return presets.filter(preset => [preset.id, preset.label, preset.baseUrl, preset.apiKeyEnv, ...preset.keywords]
    .some(field => field.toLowerCase().includes(needle)))
}
