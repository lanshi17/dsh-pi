/**
 * Pre-registered provider routes: the built-in gateways, plans and
 * aggregators most users add by hand, with their endpoint, protocol and
 * credential variable filled in.
 *
 * Every field stays editable; the presets do not install routes or fetch models
 * until the user takes an action in the form.
 *
 * @module dsh-pi/terminal/chat/provider-presets
 */

/** Grouping of a built-in provider, matching the catalog's onboarding sections. */
export type ProviderCategory =
  | 'major-api'
  | 'subscription-oauth'
  | 'coding-plan'
  | 'git-hosting'
  | 'hosted-inference'
  | 'judge'
  | 'gateway'
  | 'cloud'
  | 'local'

/** One pre-registered route. */
export interface ProviderPreset {
  /** Route name written into `llm-pi-ai.providers`. */
  readonly id: string
  /** Human label shown in the picker. */
  readonly label: string
  /** Onboarding section this provider belongs to. */
  readonly category?: ProviderCategory
  /** Base URL the adapter appends the protocol path to. */
  readonly baseUrl: string
  /** API protocol selected in the route form. */
  readonly api: string
  /** Credential reference resolved in the launching environment, or empty for keyless/OAuth-only routes. */
  readonly apiKeyEnv: string
  /** Extra search terms beyond the id and label. */
  readonly keywords: readonly string[]
}

function route(
  id: string,
  label: string,
  category: ProviderCategory,
  baseUrl: string,
  api: string,
  apiKeyEnv: string,
  keywords: readonly string[] = [],
): ProviderPreset {
  return { id, label, category, baseUrl, api, apiKeyEnv, keywords }
}

/** The routes dsh-pi ships as one-click presets. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = Object.freeze([
  route('tokensplus', 'TokenPlus', 'gateway', 'https://api.tokenplus.cn/v1', 'openai-responses', 'TOKENSPLUS_API_KEY',
    ['token plus', 'tokens plus', 'teleai', '聚合']),

  // Major APIs
  route('anthropic', 'Anthropic', 'major-api', 'https://api.anthropic.com', 'anthropic-messages', 'ANTHROPIC_API_KEY',
    ['claude']),
  route('openai', 'OpenAI', 'major-api', 'https://api.openai.com/v1', 'openai-responses', 'OPENAI_API_KEY',
    ['gpt', 'chatgpt']),
  route('google', 'Google Gemini', 'major-api', 'https://generativelanguage.googleapis.com/v1beta', 'google-generative-ai',
    'GEMINI_API_KEY', ['gemini']),
  route('deepseek', 'DeepSeek', 'major-api', 'https://api.deepseek.com/v1', 'openai-completions', 'DEEPSEEK_API_KEY',
    ['深度求索']),
  route('groq', 'Groq', 'major-api', 'https://api.groq.com/openai/v1', 'openai-completions', 'GROQ_API_KEY'),
  route('mistral', 'Mistral', 'major-api', 'https://api.mistral.ai/v1', 'openai-completions', 'MISTRAL_API_KEY'),
  route('openrouter', 'OpenRouter', 'major-api', 'https://openrouter.ai/api/v1', 'openai-completions', 'OPENROUTER_API_KEY',
    ['router', '聚合']),
  route('xai', 'xAI', 'major-api', 'https://api.x.ai/v1', 'openai-responses', 'XAI_API_KEY', ['grok']),

  // Subscriptions and OAuth
  route('openai-codex', 'OpenAI Codex', 'subscription-oauth', 'https://chatgpt.com/backend-api',
    'openai-codex-responses', 'OPENAI_CODEX_OAUTH_TOKEN', ['chatgpt', 'codex']),
  route('google-ai-ultra', 'Google AI Ultra', 'subscription-oauth', 'https://generativelanguage.googleapis.com/v1beta',
    'google-interactions', 'GOOGLE_AI_ULTRA_OAUTH_TOKEN', ['gemini', 'ultra']),
  route('antigravity-cli', 'Antigravity CLI', 'subscription-oauth', 'https://antigravity.google', 'antigravity-acp',
    'ANTIGRAVITY_ACCESS_TOKEN', ['gemini', 'claude', 'gpt-oss']),
  route('github-copilot', 'GitHub Copilot', 'subscription-oauth', 'https://api.githubcopilot.com', 'openai-responses',
    'COPILOT_GITHUB_TOKEN', ['copilot']),
  route('cursor', 'Cursor', 'subscription-oauth', 'https://api2.cursor.sh', 'cursor-agent', 'CURSOR_ACCESS_TOKEN'),
  route('kiro', 'Kiro', 'subscription-oauth', 'https://runtime.us-east-1.kiro.dev', 'kiro-api', 'KIRO_API_KEY'),
  route('devin', 'Devin', 'subscription-oauth', 'https://server.codeium.com', 'devin-agent', 'DEVIN_API_KEY',
    ['codeium']),
  route('factory-droid', 'Factory Droid', 'subscription-oauth', 'https://api.factory.ai', 'factory-droid-agent',
    'FACTORY_API_KEY', ['droid']),
  route('cline-pass', 'ClinePass', 'subscription-oauth', 'https://api.cline.bot/api/v1', 'openai-completions',
    'CLINE_API_KEY', ['cline']),
  route('commandcode', 'Command Code', 'subscription-oauth', 'https://api.commandcode.ai/provider/v1', 'openai-responses',
    'COMMANDCODE_API_KEY', ['command code']),
  route('firepass', 'Fire Pass', 'subscription-oauth', 'https://api.fireworks.ai/inference/v1', 'openai-completions',
    'FIREPASS_API_KEY', ['fireworks']),
  route('kimi-code-global', 'Kimi Code (Global)', 'subscription-oauth', 'https://api.kimi.ai/coding/v1',
    'openai-completions', 'KIMI_CODE_GLOBAL_API_KEY', ['kimi', 'moonshot']),
  route('kimi-code', 'Kimi Code (China)', 'subscription-oauth', 'https://api.kimi.com/coding/v1', 'openai-completions',
    'KIMI_API_KEY', ['kimi', 'moonshot', '月之暗面']),
  route('muse-code', 'Muse Code', 'subscription-oauth', 'https://api.meta.ai/v1', 'openai-responses',
    'MUSE_CODE_OAUTH_TOKEN', ['meta', 'muse']),
  route('ollama-cloud', 'Ollama Cloud', 'subscription-oauth', 'https://ollama.com', 'ollama-chat',
    'OLLAMA_CLOUD_API_KEY', ['ollama']),
  route('qwen-portal', 'Qwen Portal', 'subscription-oauth', 'https://portal.qwen.ai/v1', 'openai-completions',
    'QWEN_OAUTH_TOKEN', ['qwen', '通义']),
  route('xai-oauth', 'xAI OAuth', 'subscription-oauth', 'https://api.x.ai/v1', 'openai-responses', 'XAI_OAUTH_TOKEN',
    ['grok', 'supergrok']),

  // Coding and token plans
  route('aiand', 'ai&', 'coding-plan', 'https://api.aiand.com/v1', 'openai-completions', 'AIAND_API_KEY'),
  route('alibaba-coding-plan', 'Alibaba Coding Plan', 'coding-plan',
    'https://coding-intl.dashscope.aliyuncs.com/v1', 'openai-completions', 'ALIBABA_CODING_PLAN_API_KEY',
    ['qwen', 'bailian', '通义']),
  route('alibaba-token-plan', 'QwenCloud Token Plan', 'coding-plan',
    'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1', 'openai-completions',
    'ALIBABA_TOKEN_PLAN_API_KEY', ['qwen', 'bailian', 'qwencloud']),
  route('minimax-code', 'MiniMax Token Plan (International)', 'coding-plan', 'https://api.minimax.io/anthropic',
    'anthropic-messages', 'MINIMAX_CODE_API_KEY', ['minimax']),
  route('minimax-code-cn', 'MiniMax Token Plan (China)', 'coding-plan', 'https://api.minimaxi.com/anthropic',
    'anthropic-messages', 'MINIMAX_CODE_CN_API_KEY', ['minimax']),
  route('umans', 'Umans AI', 'coding-plan', 'https://api.code.umans.ai', 'anthropic-messages',
    'UMANS_AI_CODING_PLAN_API_KEY'),
  route('xiaomi', 'Xiaomi MiMo', 'coding-plan', 'https://api.xiaomimimo.com/v1', 'openai-completions', 'XIAOMI_API_KEY',
    ['mimo']),
  route('xiaomi-token-plan-ams', 'Xiaomi Token Plan (Europe)', 'coding-plan',
    'https://token-plan-ams.xiaomimimo.com/v1', 'openai-completions', 'XIAOMI_TOKEN_PLAN_AMS_API_KEY', ['mimo', 'europe']),
  route('xiaomi-token-plan-cn', 'Xiaomi Token Plan (China)', 'coding-plan',
    'https://token-plan-cn.xiaomimimo.com/v1', 'openai-completions', 'XIAOMI_TOKEN_PLAN_CN_API_KEY', ['mimo', 'china']),
  route('xiaomi-token-plan-sgp', 'Xiaomi Token Plan (Singapore)', 'coding-plan',
    'https://token-plan-sgp.xiaomimimo.com/v1', 'openai-completions', 'XIAOMI_TOKEN_PLAN_SGP_API_KEY',
    ['mimo', 'singapore']),
  route('zai', 'Z.AI', 'coding-plan', 'https://api.z.ai/api/coding/paas/v4', 'openai-completions', 'ZAI_API_KEY',
    ['glm', 'z.ai']),
  route('zhipu', 'Zhipu', 'coding-plan', 'https://open.bigmodel.cn/api/paas/v4', 'openai-completions', 'ZHIPU_API_KEY',
    ['glm', '智谱', 'bigmodel']),
  route('zhipu-coding-plan', 'Zhipu Coding Plan', 'coding-plan', 'https://open.bigmodel.cn/api/coding/paas/v4',
    'openai-completions', 'ZHIPU_API_KEY', ['glm', '智谱', 'bigmodel']),
  route('coralbricks-subscription', 'CoralBricks Subscription', 'coding-plan', 'https://inference.coralbricks.ai/v1',
    'openai-completions', 'CORALBRICKS_SUBSCRIPTION_KEY', ['coral', 'subscription']),

  // Git hosting helpers
  route('gitlab-duo', 'GitLab Duo', 'git-hosting', 'https://cloud.gitlab.com/ai/v1/proxy/anthropic/',
    'anthropic-messages', 'GITLAB_TOKEN', ['gitlab']),
  route('gitlab-duo-agent', 'GitLab Duo Agent', 'git-hosting', 'https://gitlab.com', 'gitlab-duo-agent',
    'GITLAB_TOKEN', ['gitlab']),

  // Hosted inference APIs
  route('abliteration', 'Abliteration', 'hosted-inference', 'https://api.abliteration.ai/v1', 'openai-responses',
    'ABLITERATION_API_KEY'),
  route('aimlapi', 'AIML API', 'hosted-inference', 'https://api.aimlapi.com/v1', 'openai-completions', 'AIMLAPI_API_KEY',
    ['aiml']),
  route('arkanecloud', 'ArkaneCloud', 'hosted-inference', 'https://console.arkanecloud.com/api/v2', 'openai-completions',
    'ARKANECLOUD_API_KEY'),
  route('baseten', 'Baseten', 'hosted-inference', 'https://inference.baseten.co/v1', 'openai-completions',
    'BASETEN_API_KEY'),
  route('cerebras', 'Cerebras', 'hosted-inference', 'https://api.cerebras.ai/v1', 'openai-completions',
    'CEREBRAS_API_KEY'),
  route('charm-hyper', 'Charm Hyper', 'hosted-inference', 'https://hyper.charm.land/v1', 'openai-completions',
    'CHARM_HYPER_API_KEY', ['hyper']),
  route('chutes', 'Chutes', 'hosted-inference', 'https://llm.chutes.ai/v1', 'openai-completions', 'CHUTES_API_KEY'),
  route('coralbricks', 'CoralBricks', 'hosted-inference', 'https://inference.coralbricks.ai/v1', 'openai-completions',
    'CORAL_API_KEY', ['coral']),
  route('coreweave', 'CoreWeave Serverless Inference', 'hosted-inference', 'https://api.inference.wandb.ai/v1',
    'openai-completions', 'COREWEAVE_API_KEY', ['wandb']),
  route('deepinfra', 'DeepInfra', 'hosted-inference', 'https://api.deepinfra.com/v1/openai', 'openai-completions',
    'DEEPINFRA_API_KEY'),
  route('fireworks', 'Fireworks', 'hosted-inference', 'https://api.fireworks.ai/inference/v1', 'openai-completions',
    'FIREWORKS_API_KEY'),
  route('gmi-cloud', 'GMI Cloud', 'hosted-inference', 'https://api.gmi-serving.com/v1', 'openai-completions',
    'GMI_API_KEY'),
  route('helmcode', 'Helmcode', 'hosted-inference', 'https://api.helmcode.com/v1', 'openai-completions',
    'HELMCODE_API_KEY'),
  route('huggingface', 'Hugging Face', 'hosted-inference', 'https://router.huggingface.co/v1', 'openai-completions',
    'HUGGINGFACE_HUB_TOKEN', ['hf']),
  route('inception', 'Inception', 'hosted-inference', 'https://api.inceptionlabs.ai/v1', 'openai-completions',
    'INCEPTION_API_KEY', ['mercury']),
  route('meta', 'Meta Model API', 'hosted-inference', 'https://api.meta.ai/v1', 'openai-responses', 'META_API_KEY',
    ['muse']),
  route('minimax', 'MiniMax', 'hosted-inference', 'https://api.minimax.io/anthropic', 'anthropic-messages',
    'MINIMAX_API_KEY'),
  route('minimax-cn', 'MiniMax (China)', 'hosted-inference', 'https://api.minimaxi.com/anthropic', 'anthropic-messages',
    'MINIMAX_CN_API_KEY', ['minimax']),
  route('modal', 'Modal', 'hosted-inference', 'https://inference.us-west.modal.direct/v1', 'openai-completions',
    'MODAL_PROXY_TOKEN'),
  route('modular', 'Modular', 'hosted-inference', 'https://api.modular.com/v1', 'openai-completions', 'MODULAR_API_KEY'),
  route('moonshot', 'Moonshot', 'hosted-inference', 'https://api.moonshot.cn/v1', 'openai-completions', 'MOONSHOT_API_KEY',
    ['kimi', '月之暗面']),
  route('nanogpt', 'NanoGPT', 'hosted-inference', 'https://nano-gpt.com/api/v1', 'openai-completions',
    'NANO_GPT_API_KEY', ['nano-gpt']),
  route('novita', 'Novita', 'hosted-inference', 'https://api.novita.ai/openai/v1', 'openai-completions',
    'NOVITA_API_KEY'),
  route('nvidia', 'NVIDIA', 'hosted-inference', 'https://integrate.api.nvidia.com/v1', 'openai-completions',
    'NVIDIA_API_KEY', ['nvidia nim']),
  route('otari', 'Otari', 'hosted-inference', 'https://api.otari.ai/api/v1', 'openai-completions', 'OTARI_API_KEY'),
  route('qianfan', 'Qianfan', 'hosted-inference', 'https://qianfan.baidubce.com/v2', 'openai-completions',
    'QIANFAN_API_KEY', ['baidu', '文心']),
  route('refuseless', 'Refuseless', 'hosted-inference', 'https://api.refuseless.com/v1', 'openai-completions',
    'REFUSELESS_API_KEY'),
  route('sakana', 'Sakana AI', 'hosted-inference', 'https://api.sakana.ai/v1', 'openai-responses', 'SAKANA_API_KEY',
    ['fugu']),
  route('sambanova', 'SambaNova', 'hosted-inference', 'https://api.sambanova.ai/v1', 'openai-completions',
    'SAMBANOVA_API_KEY'),
  route('scaleway', 'Scaleway', 'hosted-inference', 'https://api.scaleway.ai/v1', 'openai-completions',
    'SCW_SECRET_KEY', ['scw']),
  route('siliconflow', 'SiliconFlow', 'hosted-inference', 'https://api.siliconflow.cn/v1', 'openai-completions',
    'SILICONFLOW_API_KEY', ['硅基流动']),
  route('siliconflow-cn', 'SiliconFlow (China)', 'hosted-inference', 'https://api.siliconflow.cn/v1',
    'openai-completions', 'SILICONFLOW_CN_API_KEY', ['硅基流动', 'china']),
  route('singularityapi-dev', 'SingularityAPI', 'hosted-inference', 'https://api.singularityapi.dev/v1',
    'openai-completions', 'SINGULARITYAPI_DEV_API_KEY', ['singularity']),
  route('singularityapi-tech', 'SingularityAPI Reserved Lanes', 'hosted-inference', 'https://api.singularityapi.tech/v1',
    'openai-completions', 'SINGULARITYAPI_TECH_API_KEY', ['singularity']),
  route('snowflake', 'Snowflake Cortex', 'hosted-inference', 'https://snowflake-account.invalid/api/v2/cortex',
    'anthropic-messages', 'SNOWFLAKE_PAT', ['cortex']),
  route('stepfun', 'StepFun', 'hosted-inference', 'https://api.stepfun.ai/v1', 'openai-completions', 'STEPFUN_API_KEY',
    ['阶跃星辰']),
  route('synthetic', 'Synthetic', 'hosted-inference', 'https://api.synthetic.new/openai/v1', 'openai-completions',
    'SYNTHETIC_API_KEY'),
  route('together', 'Together', 'hosted-inference', 'https://api.together.xyz/v1', 'openai-completions',
    'TOGETHER_API_KEY'),
  route('venice', 'Venice', 'hosted-inference', 'https://api.venice.ai/api/v1', 'openai-completions', 'VENICE_API_KEY'),
  route('verda', 'Verda', 'hosted-inference', 'https://inference.verda.com/v1', 'openai-completions',
    'VERDA_INFERENCE_API_KEY'),
  route('wafer-serverless', 'Wafer Serverless', 'hosted-inference', 'https://pass.wafer.ai/v1', 'openai-completions',
    'WAFER_SERVERLESS_API_KEY', ['wafer']),
  route('yolo-auto', 'Yolo-Auto', 'hosted-inference', 'https://yolo-auto.com/v1', 'openai-completions',
    'YOLO_AUTO_API_KEY'),

  // Judge providers
  route('cloudflare-workers-ai', 'Cloudflare Workers AI', 'judge',
    'https://api.cloudflare.com/client/v4/accounts/account/ai/run', 'workers-ai-systemone', 'CLOUDFLARE_API_TOKEN',
    ['workers ai', 'clef']),
  route('liquid', 'Liquid AI', 'judge', 'https://api.liquid.ai', 'liquid-systemone', 'LIQUID_API_KEY', ['drex']),
  route('nace', 'Nace', 'judge', 'https://console.nace.ai', 'nace-systemone', 'NACE_API_KEY', ['drex']),
  route('typesafe', 'TypeSafe', 'judge', 'https://api.typesafe.ai', 'typesafe', 'TYPESAFE_API_KEY', ['system one']),
  route('web', 'Web search engines', 'judge', 'web://search', 'web-search', '', ['search', '搜索']),

  // Gateways and aggregators
  route('bifrost', 'Bifrost', 'gateway', 'http://localhost:8080/v1', 'openai-completions', 'BIFROST_API_KEY'),
  route('cloudflare-ai-gateway', 'Cloudflare AI Gateway', 'gateway',
    'https://gateway.ai.cloudflare.com/v1/account/gateway/anthropic', 'anthropic-messages',
    'CLOUDFLARE_AI_GATEWAY_API_KEY', ['cloudflare']),
  route('kilo', 'Kilo Gateway', 'gateway', 'https://api.kilo.ai/api/gateway', 'openai-completions', 'KILO_API_KEY',
    ['kilo gateway']),
  route('litellm', 'LiteLLM', 'gateway', 'http://localhost:4000/v1', 'openai-completions', 'LITELLM_API_KEY', ['proxy']),
  route('opencode-go', 'OpenCode Go', 'gateway', 'https://opencode.ai/inference/go/v1', 'openai-completions',
    'OPENCODE_API_KEY', ['opencode']),
  route('opencode-zen', 'OpenCode Console', 'gateway', 'https://opencode.ai/zen/v1', 'openai-completions',
    'OPENCODE_API_KEY', ['opencode']),
  route('vercel-ai-gateway', 'Vercel AI Gateway', 'gateway', 'https://ai-gateway.vercel.sh', 'anthropic-messages',
    'AI_GATEWAY_API_KEY', ['vercel']),
  route('zenmux', 'ZenMux', 'gateway', 'https://zenmux.ai/api/v1', 'openai-completions', 'ZENMUX_API_KEY'),

  // Cloud identity routing
  route('amazon-bedrock', 'Amazon Bedrock', 'cloud', 'https://bedrock-runtime.us-east-1.amazonaws.com',
    'bedrock-converse-stream', 'AWS_BEARER_TOKEN_BEDROCK', ['aws', 'bedrock']),
  route('bedrock-mantle', 'Amazon Bedrock Mantle', 'cloud', 'https://bedrock-mantle.us-east-1.api.aws/openai/v1',
    'openai-responses', 'AWS_BEARER_TOKEN_BEDROCK', ['aws', 'bedrock']),
  route('azure', 'Azure OpenAI', 'cloud', 'https://resource.openai.azure.com/openai/v1', 'azure-openai-responses',
    'AZURE_OPENAI_API_KEY', ['azure openai']),
  route('google-vertex', 'Google Vertex AI', 'cloud', 'https://us-central1-aiplatform.googleapis.com', 'google-vertex',
    'GOOGLE_CLOUD_API_KEY', ['vertex', 'gcp']),

  // Local and on-device
  route('apple', 'Apple Foundation Models (on-device)', 'local', 'local://apple-foundation-models',
    'apple-foundation-models', '', ['on-device', 'foundation models']),
  route('llama.cpp', 'llama.cpp (Local OpenAI-compatible)', 'local', 'http://127.0.0.1:8080/v1', 'openai-completions',
    'LLAMA_CPP_API_KEY', ['llama server', 'local']),
  route('lm-studio', 'LM Studio (Local OpenAI-compatible)', 'local', 'http://127.0.0.1:1234/v1', 'openai-completions',
    'LM_STUDIO_API_KEY', ['local']),
  route('ollama', 'Ollama (Local OpenAI-compatible)', 'local', 'http://127.0.0.1:11434/v1', 'openai-responses',
    'OLLAMA_API_KEY', ['local']),
  route('vllm', 'vLLM', 'local', 'http://127.0.0.1:8000/v1', 'openai-completions', 'VLLM_API_KEY', ['local']),
  route('local', 'Local models', 'local', 'local://inference', 'local-inference', '', ['device', 'on-device']),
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
