/**
 * Provider option metadata shared by the host row and the terminal row.
 *
 * These values describe packaged OCR and web-search services, built-in
 * auxiliary model tasks and provider key limits. They carry no host state and
 * are imported by both sides so the terminal never reaches into a host feature
 * implementation module.
 *
 * @module dsh-pi/shared/provider-options
 */

import {
  DEFAULT_WEB_SEARCH_ENDPOINT,
  WEB_SEARCH_ENGINES,
  type FilePurpose,
  type MediaMode,
  type OcrMineruPreset,
  type OcrPaddlePreset,
  type OcrProvider,
  type WebSearchEngineId,
  type WebSearchMode,
} from '../config/config.js'
import { isRecord } from './guards.js'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
export const MINERU_DEFAULT_KEY_REF = 'MINERU_API_KEY'
export const PADDLE_DEFAULT_KEY_REF = 'PADDLEOCR_API_KEY'

/** Canonical external OCR service metadata shared by runtime, commands, and TUI. */
export interface OcrServiceSpec {
  readonly id: 'mineru' | 'paddle'
  readonly title: string
  readonly defaultApiKeyEnv: string
  readonly endpointHint: string
  readonly authScheme: 'Bearer' | 'token'
}

export const OCR_SERVICE_SPECS: readonly OcrServiceSpec[] = [
  {
    id: 'mineru',
    title: 'MinerU',
    defaultApiKeyEnv: MINERU_DEFAULT_KEY_REF,
    endpointHint: 'https://mineru.example/file_parse',
    authScheme: 'Bearer',
  },
  {
    id: 'paddle',
    title: 'PaddleOCR',
    defaultApiKeyEnv: PADDLE_DEFAULT_KEY_REF,
    endpointHint: 'https://paddle.example/layout-parsing',
    authScheme: 'token',
  },
]

/** Official MinerU cloud endpoints. Agent is keyless; precise needs a Bearer token. */
export const MINERU_PRESET_ENDPOINTS: Readonly<Record<Exclude<OcrMineruPreset, 'custom'>, string>> = {
  precise: 'https://mineru.net/api/v4/file-urls/batch',
  agent: 'https://mineru.net/api/v1/agent/parse/file',
}

/** Official PaddleOCR cloud jobs endpoint. The cloud preset requires a bearer token. */
export const PADDLE_PRESET_ENDPOINTS: Readonly<Record<Exclude<OcrPaddlePreset, 'custom'>, string>> = {
  cloud: 'https://paddleocr.aistudio-app.com/api/v2/ocr/jobs',
}

/** Live OCR and provider-media settings exposed to the terminal and `/dsh ocr`. */
export interface OcrSettingsValues {
  readonly ocrProvider: OcrProvider
  readonly ocrMineruPreset: OcrMineruPreset
  readonly ocrMineruEndpoint: string
  readonly ocrMineruApiKeyEnv: string
  readonly ocrPaddlePreset: OcrPaddlePreset
  readonly ocrPaddleEndpoint: string
  readonly ocrPaddleApiKeyEnv: string
  readonly responsesMedia: MediaMode
  readonly responsesFilePurpose: FilePurpose
  readonly anthropicMedia: MediaMode
  readonly anthropicFilePurpose: FilePurpose
}

/** Effective MinerU endpoint: explicit override wins over the preset default. */
export function mineruEffectiveEndpoint(values: Pick<OcrSettingsValues, 'ocrMineruPreset' | 'ocrMineruEndpoint'>): string {
  if (values.ocrMineruEndpoint) return values.ocrMineruEndpoint
  return values.ocrMineruPreset === 'custom' ? '' : MINERU_PRESET_ENDPOINTS[values.ocrMineruPreset]
}

/** Effective MinerU credential reference; the precise preset defaults to MINERU_API_KEY. */
export function mineruKeyRef(values: Pick<OcrSettingsValues, 'ocrMineruPreset' | 'ocrMineruEndpoint' | 'ocrMineruApiKeyEnv'>): string {
  if (values.ocrMineruPreset === 'agent') return ''
  if (values.ocrMineruPreset === 'precise') return values.ocrMineruApiKeyEnv || MINERU_DEFAULT_KEY_REF
  return values.ocrMineruApiKeyEnv
}

export function mineruConfigured(values: Pick<OcrSettingsValues, 'ocrMineruPreset' | 'ocrMineruEndpoint'>): boolean {
  return mineruEffectiveEndpoint(values) !== ''
}

/** Effective PaddleOCR endpoint: explicit override wins over the preset default. */
export function paddleEffectiveEndpoint(values: Pick<OcrSettingsValues, 'ocrPaddlePreset' | 'ocrPaddleEndpoint'>): string {
  if (values.ocrPaddleEndpoint) return values.ocrPaddleEndpoint
  return values.ocrPaddlePreset === 'custom' ? '' : PADDLE_PRESET_ENDPOINTS[values.ocrPaddlePreset]
}

/** Effective PaddleOCR credential reference; the cloud preset defaults to PADDLEOCR_API_KEY. */
export function paddleKeyRef(values: Pick<OcrSettingsValues, 'ocrPaddlePreset' | 'ocrPaddleEndpoint' | 'ocrPaddleApiKeyEnv'>): string {
  if (values.ocrPaddlePreset === 'cloud') return values.ocrPaddleApiKeyEnv || PADDLE_DEFAULT_KEY_REF
  return values.ocrPaddleApiKeyEnv
}

export function paddleConfigured(values: Pick<OcrSettingsValues, 'ocrPaddlePreset' | 'ocrPaddleEndpoint'>): boolean {
  return paddleEffectiveEndpoint(values) !== ''
}

/** Validate an external OCR URL: HTTPS or loopback HTTP without credentials, query, or fragment. */
export function isValidOcrEndpoint(endpoint: string): boolean {
  const url = URL.parse(endpoint)
  return !!url && !url.username && !url.password && !url.hash && !url.search
    && (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)))
}

/** Canonical metadata for every engine in the `dsh-pi-public` fallback chain. */
export interface WebSearchEngineSpec {
  readonly id: WebSearchEngineId
  readonly title: string
  readonly kind: 'api-key' | 'scholarly' | 'keyless'
  readonly apiKeyEnv?: string
  readonly requiresKey: boolean
  readonly defaultEndpoint: string
}

export const WEB_SEARCH_ENGINE_SPECS: readonly WebSearchEngineSpec[] = [
  { id: 'exa', title: 'Exa', kind: 'api-key', apiKeyEnv: 'EXA_API_KEY', requiresKey: true, defaultEndpoint: 'https://api.exa.ai/search' },
  { id: 'tavily', title: 'Tavily', kind: 'api-key', apiKeyEnv: 'TAVILY_API_KEY', requiresKey: true, defaultEndpoint: 'https://api.tavily.com/search' },
  { id: 'serpapi', title: 'SerpApi', kind: 'api-key', apiKeyEnv: 'SERPAPI_API_KEY', requiresKey: true, defaultEndpoint: 'https://serpapi.com/search.json' },
  { id: 'semantic-scholar', title: 'Semantic Scholar', kind: 'scholarly', apiKeyEnv: 'SEMANTIC_SCHOLAR_API_KEY', requiresKey: false, defaultEndpoint: 'https://api.semanticscholar.org/graph/v1/paper/search' },
  { id: 'openalex', title: 'OpenAlex', kind: 'scholarly', apiKeyEnv: 'OPENALEX_API_KEY', requiresKey: false, defaultEndpoint: 'https://api.openalex.org/works' },
  { id: 'startpage', title: 'Startpage', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://www.startpage.com' },
  { id: 'duckduckgo', title: 'DuckDuckGo', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://html.duckduckgo.com/html/' },
  { id: 'ecosia', title: 'Ecosia', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://www.ecosia.org' },
  { id: 'google', title: 'Google', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://www.google.com' },
  { id: 'mojeek', title: 'Mojeek', kind: 'keyless', requiresKey: false, defaultEndpoint: 'https://www.mojeek.de' },
  { id: 'bing', title: 'Bing RSS', kind: 'keyless', requiresKey: false, defaultEndpoint: DEFAULT_WEB_SEARCH_ENDPOINT },
]

export interface MountedWebSearchProvider {
  readonly id: string
  readonly title?: string
  readonly description?: string
}

export interface WebSearchSettingsValues {
  /** Pinned DSH `web.searchProvider` id, or `''` for automatic host selection. */
  readonly searchProvider: string
  readonly mountedProviders: readonly MountedWebSearchProvider[]
  readonly webSearch: boolean
  readonly webSearchGuidance: boolean
  readonly webSearchEndpoint: string
  readonly webSearchEngines: readonly WebSearchEngineId[]
  readonly webSearchOpenAlexMailto: string
  readonly responsesWebSearch: WebSearchMode
  readonly anthropicWebSearch: WebSearchMode
}

/** Upper bound on ordered keys per provider route. */
export const MAX_PROVIDER_KEYS = 10

/** Profile row id of the shared auxiliary default. */
export const AUXILIARY_MODEL_NAMESPACE = 'auxiliary-model'
/** Prefix of each built-in task preference row. */
export const AUXILIARY_SLOT_PREFIX = 'auxiliary-model-'

/** Built-in auxiliary task rows declared by the DSH base bundle. */
export const AUXILIARY_TASKS = [
  { id: 'session-title', defaultModel: 'auxiliary' },
  { id: 'timeline-report', defaultModel: 'auxiliary' },
  { id: 'translation', defaultModel: 'auxiliary' },
  { id: 'auto-review', defaultModel: 'primary' },
] as const

/** Stable identifier of one built-in auxiliary task. */
export type AuxiliaryTaskId = (typeof AUXILIARY_TASKS)[number]['id']

/** Exact provider/model route. */
export interface AuxiliaryRoute {
  readonly provider: string
  readonly model: string
}

/** Shared selection: automatic candidates, or one exact route. */
export type AuxiliarySharedSelection = 'automatic' | AuxiliaryRoute
/** Task selection: follow primary/shared, or one exact route. */
export type AuxiliaryTaskSelection = 'primary' | 'auxiliary' | AuxiliaryRoute
/** Selection accepted by the settings helpers. */
export type AuxiliarySelection = 'automatic' | 'primary' | 'auxiliary' | AuxiliaryRoute

/** One task row with its effective preference. */
export interface AuxiliaryTaskState {
  readonly id: AuxiliaryTaskId
  /** Whether the profile mounted this task's preference row. */
  readonly available: boolean
  /** Declared default when the row has no explicit model. */
  readonly defaultModel: 'primary' | 'auxiliary'
  /** Explicit task preference, or undefined to follow the declared default. */
  readonly selection: Exclude<AuxiliaryTaskSelection, AuxiliaryRoute> | AuxiliaryRoute | 'automatic' | undefined
}

/** Effective auxiliary model configuration read from live settings. */
export interface AuxiliaryModelOverview {
  readonly shared: AuxiliarySharedSelection
  readonly tasks: readonly AuxiliaryTaskState[]
}

export function routeOf(value: unknown): AuxiliaryRoute | undefined {
  if (!isRecord(value)) return undefined
  const provider = value['provider']
  const model = value['model']
  if (typeof provider !== 'string' || provider.trim() === '' || typeof model !== 'string' || model.trim() === '') return undefined
  return { provider, model }
}

/**
 * Normalize one stored `model` value.
 * @param value - raw model field; absent when the row follows its default.
 * @returns the typed selection, or undefined when absent or malformed.
 */
export function parseAuxiliarySelection(value: unknown): AuxiliarySelection | undefined {
  if (typeof value === 'string') {
    return value === 'automatic' || value === 'primary' || value === 'auxiliary' ? value : undefined
  }
  return routeOf(value)
}

/**
 * Human-readable label for one selection.
 * @param selection - normalized selection.
 * @returns a short status label.
 */
export function describeAuxiliarySelection(selection: AuxiliarySelection | undefined): string {
  if (selection === undefined) return 'declared default'
  if (typeof selection === 'string') return selection
  return `${selection.provider}/${selection.model}`
}
