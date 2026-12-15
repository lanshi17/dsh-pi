/**
 * Shared provider/settings names so policy literals live in one place.
 *
 * @module dsh-pi/provider-namespaces
 */

/** DSH settings namespace owned by the pi-ai provider adapter. */
export const PI_AI_NAMESPACE = 'llm-pi-ai'
/** DSH settings namespace for the default model selection. */
export const DEFAULT_MODEL_NAMESPACE = 'agent-default-model'
/** DSH settings namespace for the official DeepSeek route. */
export const DEEPSEEK_NAMESPACE = 'llm-deepseek'
/** Credential reference the official DeepSeek route defaults to. */
export const DEEPSEEK_API_KEY_REF = 'DEEPSEEK_API_KEY'
/** Official DeepSeek route id used as the credential-list fallback. */
export const DEEPSEEK_PROVIDER_ID = 'deepseek'

/** Protocols the pi-ai adapter offers, in picker cycle order. */
export const PROVIDER_PROTOCOLS = ['openai-responses', 'openai-completions', 'anthropic-messages'] as const
/** Protocol used when a new route does not name one. */
export const DEFAULT_PROVIDER_PROTOCOL = 'openai-completions'
