/**
 * TypeSafe System One judgments: the provider behind the bundle's automatic
 * approval gate and multiple-choice answerer.
 *
 * The wire is TypeSafe's System One — `POST {baseUrl}/v1/systemone` with
 * `{state, model, questions}` answered by `{answers, model, usage}`. Every question is typed, so
 * one call can ask several independent questions about one JSON state, and a
 * `choice` answer carries the confidence the caller gates on before it
 * decides for the user.
 *
 * This module owns the transport and the wire vocabulary. It never answers a
 * request itself: `judge.ts` builds the state, applies the thresholds and
 * registers the waterfall answerers.
 *
 * @module dsh-pi/typesafe
 */

import { errorChain } from '@deepseek-ai/dsh-llm'

/** Public TypeSafe API root. */
export const TYPESAFE_DEFAULT_BASE_URL = 'https://api.typesafe.ai'
/** Upper bound on one TypeSafe response body (2 MiB). */
const MAX_TYPESAFE_RESPONSE_BYTES = 2 * 1024 * 1024
/** Judge model the public alias resolves to. */
export const TYPESAFE_DEFAULT_MODEL = 'jev-latest'
/** Every model id the provider documents; any id the endpoint accepts still works. */
export const TYPESAFE_MODELS: readonly string[] = ['jev-latest', 'jev-1.14.0']
/** Credential variable read when the config names none. */
export const TYPESAFE_DEFAULT_API_KEY_ENV = 'TYPESAFE_API_KEY'
/** Per-attempt network bound. */
export const TYPESAFE_DEFAULT_TIMEOUT_MS = 10_000
/** Attempts one judgment makes before it gives up. */
const MAX_ATTEMPTS = 3
const BACKOFF_BASE_MS = 500
const BACKOFF_MAX_MS = 5_000
/** System One route under the base URL. */
const SYSTEMONE_PATH = '/v1/systemone'
/** Failed response bodies are diagnostic material, never a prompt. */
const MAX_ERROR_CHARS = 500

/** The config slice one connection needs. */
export interface TypesafeConfigLike {
  readonly typesafeBaseUrl: string
  readonly typesafeModel: string
  readonly typesafeApiKeyEnv: string
  readonly typesafeTimeoutMs: number
}

/** Resolved provider and model for this activation. */
export interface TypesafeSettings {
  readonly baseURL: string
  readonly model: string
  readonly apiKeyEnv: string
  readonly timeoutMs: number
}

/** Environment read by {@link typesafeSettings}; `process.env` by default. */
export type TypesafeEnvironment = Readonly<Record<string, string | undefined>>

/** One authenticated connection to a System One endpoint. */
export interface TypesafeConnection extends TypesafeSettings {
  readonly apiKey: string
  /** Transport override for tests; the global fetch otherwise. */
  readonly fetch?: typeof globalThis.fetch
  /** Sleep override for tests; real timers otherwise. */
  readonly sleep?: (ms: number) => Promise<void>
  /** Attempts per judgment, including the first; defaults to three. */
  readonly attempts?: number
}

/** Pick one option from a fixed set; `criteria` maps every option to its rubric. */
export interface TypesafeChoiceQuestion {
  readonly type: 'choice'
  readonly instructions: string
  readonly criteria: Readonly<Record<string, string>>
}

/** Probability that a yes/no condition holds. */
export interface TypesafeNoulQuestion {
  readonly type: 'noul'
  readonly instructions: string
  readonly criteria?: { readonly true?: string; readonly false?: string }
}

/** Position on ordered levels, lowest first. */
export interface TypesafeScoreQuestion {
  readonly type: 'score'
  readonly instructions: string
  readonly criteria: readonly [string, string, ...string[]]
}

/** One typed judgment question. */
export type TypesafeQuestion = TypesafeChoiceQuestion | TypesafeNoulQuestion | TypesafeScoreQuestion

/** Highest-probability option, with the full distribution. */
export interface TypesafeChoiceAnswer {
  readonly type: 'choice'
  readonly choice: string
  readonly probabilities: Readonly<Record<string, number>>
  readonly confidence: number
}

/** Probability of yes. */
export interface TypesafeNoulAnswer {
  readonly type: 'noul'
  readonly noul: number
}

/** Probability-weighted level position. */
export interface TypesafeScoreAnswer {
  readonly type: 'score'
  readonly score: number
  readonly probabilities: Readonly<Record<string, number>>
  readonly confidence: number
}

/** One answer, discriminated by the question type that produced it. */
export type TypesafeAnswer = TypesafeChoiceAnswer | TypesafeNoulAnswer | TypesafeScoreAnswer

/** Token counts and billed cost reported by the endpoint. */
export interface TypesafeUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  /** Billed dollars; judgment pricing is input-only, so failures contribute nothing. */
  readonly costUsd: number
}

/** One answered judgment call. */
export interface TypesafeJudgment {
  /** Model the endpoint reports (`jev-latest` may resolve to a versioned id). */
  readonly model: string
  readonly answers: Readonly<Record<string, TypesafeAnswer>>
  readonly usage: TypesafeUsage
}

/** One judgment request. */
export interface TypesafeRequest {
  /** The JSON state every question is asked about. */
  readonly state: unknown
  readonly questions: Readonly<Record<string, TypesafeQuestion>>
  readonly signal?: AbortSignal
}

/** A judgment that did not produce usable answers. */
export class TypesafeError extends Error {
  /** HTTP status when one was received. */
  readonly status: number | undefined

  constructor(message: string, status?: number, options?: ErrorOptions) {
    super(message, options)
    this.name = 'TypesafeError'
    this.status = status
  }
}

/**
 * Resolve the provider endpoint, judge model and credential variable.
 *
 * The row config wins over the environment, which wins over the public
 * defaults, so one profile can point the judge at a gateway without carrying
 * the model id in the profile.
 * @param config - resolved plugin config.
 * @param env - environment to read (defaults to `process.env`).
 * @returns the connection settings; `apiKey` is resolved separately.
 */
export function typesafeSettings(config: TypesafeConfigLike, env: TypesafeEnvironment = process.env): TypesafeSettings {
  const baseURL = trimSlash(firstNonEmpty(config.typesafeBaseUrl, env['TYPESAFE_BASE_URL'], TYPESAFE_DEFAULT_BASE_URL))
  const model = firstNonEmpty(config.typesafeModel, env['TYPESAFE_DEFAULT_MODEL'], TYPESAFE_DEFAULT_MODEL)
  const apiKeyEnv = firstNonEmpty(config.typesafeApiKeyEnv, TYPESAFE_DEFAULT_API_KEY_ENV)
  const timeoutMs = config.typesafeTimeoutMs > 0 ? config.typesafeTimeoutMs : TYPESAFE_DEFAULT_TIMEOUT_MS
  return { baseURL, model, apiKeyEnv, timeoutMs }
}

/**
 * Read the configured credential.
 * @param settings - resolved settings.
 * @param env - environment to read.
 * @returns the trimmed key, or an empty string when it is not set.
 */
export function typesafeApiKey(settings: TypesafeSettings, env: TypesafeEnvironment = process.env): string {
  return (env[settings.apiKeyEnv] ?? '').trim()
}

/**
 * Ask one judgment, retrying transient failures.
 *
 * A 408, 429 or 5xx is retried up to `attempts`; anything else fails at once.
 * An aborted call rejects with the caller's abort reason instead of retrying.
 * @param connection - endpoint, credential and transport.
 * @param request - state, questions and cancellation.
 * @returns the validated answers plus reported usage.
 * @throws {TypesafeError} when the endpoint fails or the body is unusable.
 */
export async function judgeTypesafe(
  connection: TypesafeConnection,
  request: TypesafeRequest,
): Promise<TypesafeJudgment> {
  const fetchFn = connection.fetch ?? globalThis.fetch
  const sleep = connection.sleep ?? ((ms: number) => defaultSleep(ms, request.signal))
  const attempts = Math.max(1, connection.attempts ?? MAX_ATTEMPTS)
  const url = `${connection.baseURL}${SYSTEMONE_PATH}`
  const body = JSON.stringify({ state: request.state, model: connection.model, questions: request.questions })
  const headers: Record<string, string> = {
    Authorization: `Bearer ${connection.apiKey}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    request.signal?.throwIfAborted()
    const timeout = AbortSignal.timeout(connection.timeoutMs)
    const signal = request.signal === undefined ? timeout : AbortSignal.any([request.signal, timeout])
    let response: Response
    try {
      response = await fetchFn(url, { method: 'POST', headers, body, redirect: 'error', signal })
    } catch (error: unknown) {
      request.signal?.throwIfAborted()
      // A timed-out attempt is terminal: the human is waiting on the approval
      // this call is deciding, so another full timeout would only delay them.
      if (isTimeout(error) || attempt + 1 >= attempts) throw transportError(error, connection)
      lastError = error
      await sleep(backoffMs(attempt))
      continue
    }
    if (!response.ok) {
      const text = await readBoundedBody(response, MAX_ERROR_CHARS * 4).catch(() => '')
      const failure = new TypesafeError(
        `typesafe ${String(response.status)}${text === '' ? '' : `: ${truncate(text, MAX_ERROR_CHARS)}`}`,
        response.status,
      )
      if (!retryable(response.status) || attempt + 1 >= attempts) throw failure
      lastError = failure
      await sleep(backoffMs(attempt, response.headers))
      continue
    }
    let payload: unknown
    try {
      payload = JSON.parse(await readBoundedBody(response, MAX_TYPESAFE_RESPONSE_BYTES))
    } catch (error: unknown) {
      throw new TypesafeError('typesafe returned a body that is not JSON', response.status, { cause: error })
    }
    return readJudgment(payload, connection.model, request.questions)
  }
  throw transportError(lastError, connection)
}

/**
 * Validate one System One response against the questions that were asked.
 * @param payload - parsed response body.
 * @param fallbackModel - model to report when the body omits one.
 * @param questions - questions the request asked.
 * @returns the typed judgment.
 * @throws {TypesafeError} when an answer is missing or has the wrong shape.
 */
export function readJudgment(
  payload: unknown,
  fallbackModel: string,
  questions: Readonly<Record<string, TypesafeQuestion>>,
): TypesafeJudgment {
  if (!isRecord(payload)) throw new TypesafeError('typesafe returned a non-object body')
  const raw = payload['answers']
  if (!isRecord(raw)) throw new TypesafeError('typesafe returned no answers object')
  const answers: Record<string, TypesafeAnswer> = {}
  for (const [id, question] of Object.entries(questions)) {
    const answer = readAnswer(id, question, raw[id])
    answers[id] = answer
  }
  return {
    model: typeof payload['model'] === 'string' && payload['model'] !== '' ? payload['model'] : fallbackModel,
    answers,
    usage: readUsage(payload['usage']),
  }
}

/** One answer, checked against its question. */
function readAnswer(id: string, question: TypesafeQuestion, value: unknown): TypesafeAnswer {
  if (!isRecord(value)) throw new TypesafeError(`typesafe did not answer question "${id}"`)
  if (question.type === 'choice') {
    if (value['type'] !== 'choice') throw new TypesafeError(`typesafe answered "${id}" with the wrong type`)
    const choice = value['choice']
    if (typeof choice !== 'string' || !Object.hasOwn(question.criteria, choice)) {
      throw new TypesafeError(`typesafe returned "${String(choice)}" for "${id}", which is not an offered option`)
    }
    return {
      type: 'choice',
      choice,
      probabilities: readProbabilities(value['probabilities'], question.criteria),
      // A body without a confidence cannot settle a decision for the user.
      confidence: unit(value['confidence']) ?? 0,
    }
  }
  if (question.type === 'noul') {
    if (value['type'] !== 'noul') throw new TypesafeError(`typesafe answered "${id}" with the wrong type`)
    const noul = unit(value['noul'])
    if (noul === undefined) throw new TypesafeError(`typesafe returned no probability for "${id}"`)
    return { type: 'noul', noul }
  }
  if (value['type'] !== 'score') throw new TypesafeError(`typesafe answered "${id}" with the wrong type`)
  const score = finite(value['score'])
  if (score === undefined) throw new TypesafeError(`typesafe returned no score for "${id}"`)
  return {
    type: 'score',
    score,
    probabilities: readProbabilities(value['probabilities'], undefined),
    confidence: unit(value['confidence']) ?? 0,
  }
}

/** Probabilities the caller can trust; malformed entries are dropped, never guessed. */
function readProbabilities(
  value: unknown,
  allowed: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, number>> {
  if (!isRecord(value)) return {}
  const probabilities: Record<string, number> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (allowed !== undefined && !Object.hasOwn(allowed, key)) continue
    const probability = unit(entry)
    if (probability !== undefined) probabilities[key] = probability
  }
  return probabilities
}

/** Usage with absent counts treated as zero, as TypeSafe prices judgments input-only. */
function readUsage(value: unknown): TypesafeUsage {
  const usage = isRecord(value) ? value : {}
  return {
    inputTokens: finite(usage['input_tokens']) ?? 0,
    outputTokens: finite(usage['output_tokens']) ?? 0,
    costUsd: finite(usage['cost']) ?? 0,
  }
}

/** A finite number in [0, 1], else undefined. */
function unit(value: unknown): number | undefined {
  const parsed = finite(value)
  return parsed === undefined ? undefined : Math.min(1, Math.max(0, parsed))
}

/** A finite number, else undefined. */
function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Whether a fetch failure is one attempt's timeout rather than the endpoint. */
function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
}

/** Whether a status may succeed on a retry. */
function retryable(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

/** Retry delay: the server's Retry-After when it sent one, else exponential backoff. */
function backoffMs(attempt: number, headers?: Headers): number {
  const hinted = headers === undefined ? undefined : retryAfterMs(headers.get('retry-after'))
  if (hinted !== undefined) return Math.min(hinted, BACKOFF_MAX_MS)
  return Math.min(BACKOFF_BASE_MS * 2 ** attempt, BACKOFF_MAX_MS)
}

/** `Retry-After` as milliseconds, accepting delay-seconds and an HTTP date. */
function retryAfterMs(value: string | null): number | undefined {
  if (value === null) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  const date = Date.parse(value)
  if (Number.isNaN(date)) return undefined
  return Math.max(0, date - Date.now())
}

/** Read a bounded UTF-8 response body and cancel the stream on cap overflow. */
async function readBoundedBody(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const text = await response.text()
    if (Buffer.byteLength(text) > maxBytes) throw new Error(`response exceeds ${maxBytes} bytes`)
    return text
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let received = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > maxBytes) throw new Error(`response exceeds ${maxBytes} bytes`)
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

/** A transport failure that names what it was talking to. */
function transportError(error: unknown, connection: TypesafeConnection): TypesafeError {
  if (error instanceof TypesafeError) return error
  const message = errorChain(error)
  return new TypesafeError(`typesafe ${connection.baseURL} did not answer: ${message}`, undefined, { cause: error })
}

/** Default retry wait, abort-aware so cancellation settles immediately. */
function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    timer.unref()
    function onAbort(): void {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** First non-empty trimmed string. */
function firstNonEmpty(...values: readonly (string | undefined)[]): string {
  for (const value of values) {
    const trimmed = value?.trim()
    if (trimmed !== undefined && trimmed !== '') return trimmed
  }
  return ''
}

/** Drop trailing slashes so the route path is never doubled. */
function trimSlash(value: string): string {
  return value.replace(/\/+$/u, '')
}

/** Truncate diagnostic text. */
function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`
}

/** Plain-object guard. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
