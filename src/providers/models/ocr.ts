/** Document OCR engine over the active model route or a configured external HTTP service. */
import { extname } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import type { Context } from '@deepseek-ai/cordis'
import type { OcrMineruPreset, OcrPaddlePreset, ResolvedConfig } from '../../shared/config/config.js'
import { DEEPSEEK_API_KEY_REF, DEEPSEEK_PROVIDER_ID } from '../../shared/config/provider-namespaces.js'
import { getService } from '../../shared/contracts/services.js'
import {
  isValidOcrEndpoint,
  mineruEffectiveEndpoint,
  mineruKeyRef,
  paddleEffectiveEndpoint,
  paddleKeyRef,
} from '../../shared/contracts/provider-options.js'
import { isRecord } from '../../shared/contracts/guards.js'
import { readProviderProfiles } from '../../shared/providers/provider-profiles.js'
import { resolveRouteKey } from './model-catalog.js'

const OCR_PATH = '/v1/tools/ocr'
const DEEPSEEK_ORIGIN = 'https://api.deepseek.com'
const MINERU_POLL_MS = 3000
const MINERU_AGENT_MAX_BYTES = 10 * 1024 * 1024
const MINERU_ZIP_ENTRY_MAX_BYTES = 64 * 1024 * 1024
const MINERU_ZIP_MAX_BYTES = 256 * 1024 * 1024
const PADDLE_POLL_MS = 5000
const PADDLE_CLOUD_MODEL = 'PaddleOCR-VL-1.8'
const PADDLE_CLOUD_OPTIONAL_PAYLOAD = JSON.stringify({
  useDocOrientationClassify: false,
  useDocUnwarping: false,
  useChartRecognition: false,
})
const PADDLE_JSONL_MAX_BYTES = 64 * 1024 * 1024
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
/** DeepSeek OCR output purposes shared with the tool adapter. */
export type OcrPurpose = 'text_recognition' | 'rich_layout_recognition'

interface Authorization {
  readonly endpoint: string
  readonly headers: Readonly<Record<string, string>>
}

/** The host binds a credential to the model deployment that owns it. */
interface DeepSeekAuth {
  routeKind(route: string): 'api-key' | 'account' | undefined
  authorize(request: {
    consumer: string
    accepts: ['api-key']
    billing: 'api-key'
    destination: { path: string }
  }, signal: AbortSignal): Promise<Authorization | undefined>
}

export type OcrTarget =
  | (Authorization & { provider: 'deepseek' })
  | (Authorization & { provider: 'paddle'; preset: OcrPaddlePreset })
  | (Authorization & { provider: 'mineru'; preset: OcrMineruPreset })

export type OcrHeaders = Record<string, string>

async function nativeAuth(ctx: Context, route: string | undefined, signal: AbortSignal): Promise<Authorization | undefined> {
  if (!route) return undefined
  const auth = getService<DeepSeekAuth>(ctx, 'deepseekAuth')
  if (auth?.routeKind(route)) {
    return auth.authorize({
      consumer: 'dsh-pi OCR', accepts: ['api-key'], billing: 'api-key', destination: { path: OCR_PATH },
    }, signal)
  }
  // pi-ai profiles can have arbitrary names. A compatible chat protocol alone
  // does not imply OCR support, and gateway credentials belong to that gateway.
  const profile = readProviderProfiles(ctx).get(route)
  const base = profile?.baseURL ?? (route === DEEPSEEK_PROVIDER_ID ? process.env.DEEPSEEK_BASE_URL ?? DEEPSEEK_ORIGIN : undefined)
  if (typeof base !== 'string' || URL.parse(base)?.origin !== DEEPSEEK_ORIGIN) return undefined
  const ref = profile?.apiKeyEnv ?? DEEPSEEK_API_KEY_REF
  if (typeof ref !== 'string' || !ref) return undefined
  const key = (await resolveRouteKey(ctx, ref))?.trim()
  if (key) return { endpoint: DEEPSEEK_ORIGIN + OCR_PATH, headers: { Authorization: `Bearer ${key}` } }
}

/** Select credentials before reading or transmitting an attachment. */
async function selectOcrTarget(ctx: Context, config: ResolvedConfig, authorize: () => Promise<Authorization | undefined>): Promise<OcrTarget> {
  const mode = config.ocrProvider
  if (mode === 'auto' || mode === 'native') {
    const auth = await authorize()
    if (auth) return { provider: 'deepseek', endpoint: auth.endpoint, headers: auth.headers }
    if (mode === 'native') throw new Error('No native OCR on the current route. Check the DeepSeek API key.')
  }
  if (mode === 'auto' || mode === 'mineru') {
    const preset = config.ocrMineruPreset
    const endpoint = mineruEffectiveEndpoint(config)
    if (endpoint) {
      if (!isValidOcrEndpoint(endpoint)) {
        throw new Error('mineru OCR requires HTTPS or loopback HTTP without embedded credentials, query or fragment')
      }
      if (preset === 'agent') return { provider: 'mineru', preset, endpoint, headers: {} }
      if (preset === 'precise') {
        const ref = mineruKeyRef(config)
        if (!ref) throw new Error('MinerU precise OCR requires a token credential reference, for example MINERU_API_KEY')
        const key = (await resolveRouteKey(ctx, ref))?.trim()
        if (!key) throw new Error(`Missing mineru OCR credential ${ref}`)
        return { provider: 'mineru', preset, endpoint, headers: { Authorization: `Bearer ${key}` } }
      }
      const ref = config.ocrMineruApiKeyEnv
      if (!ref) return { provider: 'mineru', preset: 'custom', endpoint, headers: {} }
      const key = (await resolveRouteKey(ctx, ref))?.trim()
      if (!key) throw new Error(`Missing mineru OCR credential ${ref}`)
      return { provider: 'mineru', preset: 'custom', endpoint, headers: { Authorization: `Bearer ${key}` } }
    } else if (mode === 'mineru') {
      throw new Error('No MinerU OCR endpoint configured. Choose the precise/agent preset or set ocrMineruEndpoint.')
    }
  }
  if (mode === 'auto' || mode === 'paddle') {
    const preset = config.ocrPaddlePreset
    const endpoint = paddleEffectiveEndpoint(config)
    if (endpoint) {
      if (!isValidOcrEndpoint(endpoint)) {
        throw new Error('paddle OCR requires HTTPS or loopback HTTP without embedded credentials, query or fragment')
      }
      if (preset === 'cloud') {
        const ref = paddleKeyRef(config)
        if (!ref) throw new Error('PaddleOCR cloud preset requires a token credential reference, for example PADDLEOCR_API_KEY')
        const key = (await resolveRouteKey(ctx, ref))?.trim()
        if (!key) throw new Error(`Missing paddle OCR credential ${ref}`)
        return { provider: 'paddle', preset, endpoint, headers: { Authorization: `bearer ${key}` } }
      }
      const ref = config.ocrPaddleApiKeyEnv
      if (!ref) return { provider: 'paddle', preset: 'custom', endpoint, headers: {} }
      const key = (await resolveRouteKey(ctx, ref))?.trim()
      if (!key) throw new Error(`Missing paddle OCR credential ${ref}`)
      return { provider: 'paddle', preset: 'custom', endpoint, headers: { Authorization: `token ${key}` } }
    } else if (mode === 'paddle') {
      throw new Error('No PaddleOCR endpoint configured. Choose the cloud preset or set ocrPaddleEndpoint.')
    }
  }
  throw new Error(`No OCR endpoint available (${mode}). Configure a DeepSeek API key, a MinerU preset/endpoint or ocrPaddleEndpoint.`)
}

/** The active Responses route already authorized this deployment, not an external OCR service. */
export function responsesOcrTarget(ctx: Context, config: ResolvedConfig, baseURL: string, headers: OcrHeaders): Promise<OcrTarget> {
  return selectOcrTarget(ctx, config, async () => ({ endpoint: baseURL.replace(/(?:\/v1)?\/?$/u, '') + OCR_PATH, headers }))
}

/** The active Anthropic Messages route authorized the DeepSeek deployment, not an external OCR service. */
export function anthropicOcrTarget(ctx: Context, config: ResolvedConfig, baseURL: string, headers: OcrHeaders): Promise<OcrTarget> {
  return selectOcrTarget(ctx, config, async () => {
    const url = URL.parse(baseURL)
    return { endpoint: (url?.origin ?? baseURL) + OCR_PATH, headers }
  })
}

/** Select the OCR target for the active agent route when native OCR is available. */
export function nativeOcrTarget(
  ctx: Context,
  config: ResolvedConfig,
  route: string | undefined,
  signal: AbortSignal,
): Promise<OcrTarget> {
  return selectOcrTarget(ctx, config, () => nativeAuth(ctx, route, signal))
}

/** Parsed OCR document shared by the provider media pipeline and tool adapter. */
export interface OcrDocument {
  readonly name: string
  readonly blob: Blob
  readonly pdf: boolean
  readonly office: boolean
}

export async function ocrDocument(name: string, blob: Blob): Promise<OcrDocument> {
  const magic = Buffer.from(await blob.slice(0, 12).arrayBuffer()).toString('latin1')
  const pdf = magic.startsWith('%PDF-')
  const office = magic.startsWith('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1') ||
    (magic.startsWith('PK\x03\x04') && ['.docx', '.pptx'].includes(extname(name).toLowerCase()))
  if (!pdf && !office && !/^(?:\x89PNG\r\n\x1a\n|\xff\xd8\xff|GIF8[79]a|BM|II\x2a\x00|MM\x00\x2a|RIFF....WEBP)/su.test(magic)) {
    throw new Error('OCR requires PDF, Word, PowerPoint or a supported image')
  }
  return { name, blob, pdf, office }
}

function parseDeepSeek(data: Record<string, unknown>, purpose: OcrPurpose): string {
  const { pages, page_count: count } = data
  if (data.purpose !== purpose || !Array.isArray(pages) || typeof count !== 'number' || count !== pages.length || count < 1 || count > 1000) {
    throw new Error('Invalid DeepSeek OCR result or page count (1–1000)')
  }
  const output = new Array<string>(count)
  for (const page of pages) {
    if (!isRecord(page) || typeof page.index !== 'number' || !Number.isInteger(page.index) ||
      page.index < 0 || page.index >= count || output[page.index] !== undefined || typeof page.text !== 'string' ||
      (page.finish_reason !== 'stop' && page.finish_reason !== 'length')) throw new Error('Invalid DeepSeek OCR page')
    const warning = page.finish_reason === 'length' ? ' (incomplete: length)' : ''
    output[page.index] = `Page ${page.index + 1}/${count}${warning}\n${page.text}`
  }
  return `DeepSeek OCR · ${purpose}\n${output.join('\n\n')}`
}

function parsePaddle(data: Record<string, unknown>): string {
  const result = data.result
  const pages = isRecord(result) && (result.layoutParsingResults ?? result.ocrResults)
  if (!Array.isArray(pages) || !pages.length) throw new Error('Invalid PaddleOCR result')
  return 'PaddleOCR\n' + pages.map((page: unknown, index) => {
    if (isRecord(page)) {
      const md = isRecord(page.markdown) ? page.markdown.text : undefined
      const lines = isRecord(page.prunedResult) ? page.prunedResult.rec_texts : undefined
      const text = typeof md === 'string' ? md : Array.isArray(lines) && lines.every(line => typeof line === 'string') ? lines.join('\n') : undefined
      if (text !== undefined) return `Page ${index + 1}/${pages.length}\n${text}`
    }
    throw new Error('Invalid PaddleOCR page')
  }).join('\n\n')
}

/** Validate a signed upload or result URL returned by an OCR service. */
function ocrRemoteUrl(raw: unknown, label: string): string {
  if (typeof raw !== 'string' || raw === '' || raw.length > 4096) throw new Error(`Invalid ${label}`)
  const url = URL.parse(raw)
  if (!url || url.username || url.password || url.hash
    || !(url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)))) {
    throw new Error(`Invalid ${label}`)
  }
  return url.href
}

async function readMineruJson(response: Response, label: string): Promise<Record<string, unknown>> {
  const status = `${label} HTTP ${response.status}`
  let payload: unknown
  try {
    payload = await response.json()
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new Error(`${status}: invalid JSON response`)
  }
  if (!isRecord(payload)) throw new Error(`${status}: invalid OCR response`)
  const code = payload.code
  const message = isRecord(payload.error) ? payload.error.message : payload.error ?? payload.msg ?? payload.err_msg
  if (!response.ok || code !== 0) {
    const detail = typeof message === 'string' && message !== '' ? message : 'request failed'
    const suffix = typeof code === 'number' && code !== 0 ? ` (code ${String(code)})` : ''
    throw new Error(`${status}: ${detail}${suffix}`)
  }
  if (!isRecord(payload.data)) throw new Error(`${status}: invalid OCR response`)
  return payload.data
}

function mineruEndpointUrl(endpoint: string, path: RegExp, message: string): URL {
  const url = URL.parse(endpoint)
  if (!url || !path.test(url.pathname)) throw new Error(message)
  url.search = ''
  url.hash = ''
  return url
}

function mineruPreciseResultUrl(endpoint: string, batchId: string): string {
  const url = mineruEndpointUrl(endpoint, /\/file-urls\/batch\/?$/u, 'MinerU precise endpoint must end with /file-urls/batch')
  url.pathname = url.pathname.replace(/\/file-urls\/batch\/?$/u, `/extract-results/batch/${encodeURIComponent(batchId)}`)
  return url.href
}

function mineruAgentResultUrl(endpoint: string, taskId: string): string {
  const url = mineruEndpointUrl(endpoint, /\/parse\/file\/?$/u, 'MinerU agent endpoint must end with /parse/file')
  url.pathname = url.pathname.replace(/\/parse\/file\/?$/u, `/parse/${encodeURIComponent(taskId)}`)
  return url.href
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Read one entry from a MinerU result ZIP, supporting stored and deflated entries. */
function readZipEntry(archive: Buffer, wanted: string): Buffer {
  const EOCD = 0x06054b50
  const CENTRAL = 0x02014b50
  const LOCAL = 0x04034b50
  if (archive.length < 22) throw new Error('Invalid MinerU ZIP archive')
  let eocd = -1
  const stop = Math.max(0, archive.length - 22 - 0xffff)
  for (let i = archive.length - 22; i >= stop; i--) {
    if (archive.readUInt32LE(i) === EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Invalid MinerU ZIP archive')
  const count = archive.readUInt16LE(eocd + 10)
  const offset = archive.readUInt32LE(eocd + 16)
  if (count === 0xffff || offset === 0xffffffff) throw new Error('MinerU ZIP64 archives are not supported')
  let cursor = offset
  for (let entry = 0; entry < count; entry++) {
    if (cursor + 46 > archive.length || archive.readUInt32LE(cursor) !== CENTRAL) {
      throw new Error('Invalid MinerU ZIP directory')
    }
    const flags = archive.readUInt16LE(cursor + 8)
    const method = archive.readUInt16LE(cursor + 10)
    const compressed = archive.readUInt32LE(cursor + 20)
    const uncompressed = archive.readUInt32LE(cursor + 24)
    const nameLength = archive.readUInt16LE(cursor + 28)
    const extraLength = archive.readUInt16LE(cursor + 30)
    const commentLength = archive.readUInt16LE(cursor + 32)
    const localOffset = archive.readUInt32LE(cursor + 42)
    const next = cursor + 46 + nameLength + extraLength + commentLength
    if (next > archive.length) throw new Error('Invalid MinerU ZIP directory')
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8').replaceAll('\\', '/')
    if (name === wanted || name.endsWith('/' + wanted)) {
      if ((flags & 1) !== 0) throw new Error('MinerU ZIP entry is encrypted')
      if (method !== 0 && method !== 8) throw new Error(`Unsupported MinerU ZIP compression ${String(method)}`)
      if (uncompressed > MINERU_ZIP_ENTRY_MAX_BYTES || compressed > MINERU_ZIP_MAX_BYTES) {
        throw new Error('MinerU ZIP entry is too large')
      }
      if (localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== LOCAL) {
        throw new Error('Invalid MinerU ZIP entry')
      }
      const start = localOffset + 30 + archive.readUInt16LE(localOffset + 26) + archive.readUInt16LE(localOffset + 28)
      const finish = start + compressed
      if (finish > archive.length) throw new Error('Invalid MinerU ZIP entry')
      const compressedData = archive.subarray(start, finish)
      if (method === 0) return compressedData
      let inflated: Buffer
      try {
        inflated = inflateRawSync(compressedData, { maxOutputLength: MINERU_ZIP_ENTRY_MAX_BYTES })
      } catch {
        throw new Error('Invalid MinerU ZIP entry')
      }
      if (uncompressed > 0 && inflated.length !== uncompressed) throw new Error('Invalid MinerU ZIP entry size')
      return inflated
    }
    cursor = next
  }
  throw new Error(`MinerU ZIP is missing ${wanted}`)
}

async function downloadMineruMarkdown(raw: unknown, signal: AbortSignal, label: string): Promise<string> {
  const url = ocrRemoteUrl(raw, 'MinerU Markdown URL')
  const response = await fetch(url, { method: 'GET', signal, redirect: 'error' })
  if (!response.ok) throw new Error(`${label} download HTTP ${response.status}`)
  return response.text()
}

async function downloadMineruZip(raw: unknown, signal: AbortSignal, label: string): Promise<string> {
  const url = ocrRemoteUrl(raw, 'MinerU result ZIP URL')
  const response = await fetch(url, { method: 'GET', signal, redirect: 'error' })
  if (!response.ok) throw new Error(`${label} download HTTP ${response.status}`)
  const length = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(length) && length > MINERU_ZIP_MAX_BYTES) throw new Error('MinerU result ZIP is too large')
  const archive = Buffer.from(await response.arrayBuffer())
  if (archive.length > MINERU_ZIP_MAX_BYTES) throw new Error('MinerU result ZIP is too large')
  return readZipEntry(archive, 'full.md').toString('utf8')
}

async function uploadMineruFile(fileUrl: string, document: OcrDocument, signal: AbortSignal, label: string): Promise<void> {
  const upload = await fetch(fileUrl, { method: 'PUT', body: document.blob, signal, redirect: 'error' })
  if (!upload.ok) throw new Error(`${label} upload HTTP ${upload.status}`)
}

async function recognizeMineruPrecise(
  target: Extract<OcrTarget, { provider: 'mineru' }>,
  document: OcrDocument,
  signal: AbortSignal,
): Promise<string> {
  const label = 'MinerU OCR'
  mineruEndpointUrl(target.endpoint, /\/file-urls\/batch\/?$/u, 'MinerU precise endpoint must end with /file-urls/batch')
  const headers = new Headers(target.headers)
  headers.delete('content-type')
  headers.delete('content-length')
  headers.set('Accept', 'application/json')
  const postHeaders = new Headers(headers)
  postHeaders.set('Content-Type', 'application/json')
  const create = await fetch(target.endpoint, {
    method: 'POST',
    headers: postHeaders,
    body: JSON.stringify({ files: [{ name: document.name }], model_version: 'vlm', is_ocr: true }),
    signal,
    redirect: 'error',
  })
  const created = await readMineruJson(create, label)
  const batchId = created.batch_id
  if (typeof batchId !== 'string' || batchId === '') throw new Error(`${label}: invalid batch id`)
  const urls = created.file_urls
  if (!Array.isArray(urls) || urls.length !== 1) throw new Error(`${label}: invalid upload URLs`)
  await uploadMineruFile(ocrRemoteUrl(urls[0], 'MinerU upload URL'), document, signal, label)
  const pollUrl = mineruPreciseResultUrl(target.endpoint, batchId)
  for (;;) {
    signal.throwIfAborted()
    const response = await fetch(pollUrl, { method: 'GET', headers, signal, redirect: 'error' })
    const data = await readMineruJson(response, label)
    const results = data.extract_result
    if (!Array.isArray(results) || results.length !== 1 || !isRecord(results[0])) {
      throw new Error(`${label}: invalid batch result`)
    }
    const result = results[0]
    if (result.state === 'done') {
      return `MinerU OCR\n${await downloadMineruZip(result.full_zip_url, signal, label)}`
    }
    if (result.state === 'failed') {
      const message = typeof result.err_msg === 'string' && result.err_msg !== '' ? result.err_msg : 'recognition failed'
      const code = typeof result.err_code === 'number' ? ` (code ${String(result.err_code)})` : ''
      throw new Error(`${label}: ${message}${code}`)
    }
    await abortableDelay(MINERU_POLL_MS, signal)
  }
}

async function recognizeMineruAgent(
  target: Extract<OcrTarget, { provider: 'mineru' }>,
  document: OcrDocument,
  signal: AbortSignal,
): Promise<string> {
  const label = 'MinerU agent OCR'
  mineruEndpointUrl(target.endpoint, /\/parse\/file\/?$/u, 'MinerU agent endpoint must end with /parse/file')
  if (document.blob.size > MINERU_AGENT_MAX_BYTES) throw new Error(`${label} accepts files up to 10 MiB`)
  const headers = new Headers()
  headers.set('Accept', 'application/json')
  const postHeaders = new Headers(headers)
  postHeaders.set('Content-Type', 'application/json')
  const create = await fetch(target.endpoint, {
    method: 'POST',
    headers: postHeaders,
    body: JSON.stringify({ file_name: document.name }),
    signal,
    redirect: 'error',
  })
  const created = await readMineruJson(create, label)
  const taskId = created.task_id
  if (typeof taskId !== 'string' || taskId === '') throw new Error(`${label}: invalid task id`)
  await uploadMineruFile(ocrRemoteUrl(created.file_url, 'MinerU upload URL'), document, signal, label)
  const pollUrl = mineruAgentResultUrl(target.endpoint, taskId)
  for (;;) {
    signal.throwIfAborted()
    const response = await fetch(pollUrl, { method: 'GET', headers, signal, redirect: 'error' })
    const data = await readMineruJson(response, label)
    if (data.state === 'done') {
      return `MinerU OCR\n${await downloadMineruMarkdown(data.markdown_url, signal, label)}`
    }
    if (data.state === 'failed') {
      const message = typeof data.err_msg === 'string' && data.err_msg !== '' ? data.err_msg : 'recognition failed'
      const code = typeof data.err_code === 'number' ? ` (code ${String(data.err_code)})` : ''
      throw new Error(`${label}: ${message}${code}`)
    }
    await abortableDelay(MINERU_POLL_MS, signal)
  }
}

function paddleCloudJobUrl(endpoint: string, jobId: string): string {
  const url = URL.parse(endpoint)
  if (!url) throw new Error('Invalid PaddleOCR cloud endpoint')
  url.pathname = url.pathname.replace(/\/$/u, '') + `/${encodeURIComponent(jobId)}`
  url.search = ''
  url.hash = ''
  return url.href
}

async function readPaddleCloudJson(response: Response, label: string): Promise<Record<string, unknown>> {
  const status = `${label} HTTP ${response.status}`
  let payload: unknown
  try {
    payload = await response.json()
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new Error(`${status}: invalid JSON response`)
  }
  if (!isRecord(payload)) throw new Error(`${status}: invalid OCR response`)
  const message = isRecord(payload.error) ? payload.error.message : payload.error ?? payload.message ?? payload.msg
  if (!response.ok) {
    const detail = typeof message === 'string' && message !== '' ? message : 'request failed'
    throw new Error(`${status}: ${detail}`)
  }
  if (!isRecord(payload.data)) throw new Error(`${status}: invalid OCR response`)
  return payload.data
}

async function downloadPaddleJsonl(raw: unknown, signal: AbortSignal, label: string): Promise<string> {
  const url = ocrRemoteUrl(raw, 'PaddleOCR result JSONL URL')
  const response = await fetch(url, { method: 'GET', signal, redirect: 'error' })
  if (!response.ok) throw new Error(`${label} download HTTP ${response.status}`)
  const length = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(length) && length > PADDLE_JSONL_MAX_BYTES) throw new Error('PaddleOCR result JSONL is too large')
  const text = await response.text()
  if (Buffer.byteLength(text) > PADDLE_JSONL_MAX_BYTES) throw new Error('PaddleOCR result JSONL is too large')
  return text
}

function parsePaddleCloudJsonl(text: string): string {
  const pages: string[] = []
  let lines = 0
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (line === '') continue
    lines++
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      throw new Error('PaddleOCR: invalid JSONL result')
    }
    if (!isRecord(parsed) || !isRecord(parsed.result) || !Array.isArray(parsed.result.layoutParsingResults)) {
      throw new Error('PaddleOCR: invalid JSONL result')
    }
    for (const result of parsed.result.layoutParsingResults) {
      if (!isRecord(result) || !isRecord(result.markdown) || typeof result.markdown.text !== 'string') {
        throw new Error('PaddleOCR: invalid layout result')
      }
      pages.push(result.markdown.text)
    }
  }
  if (lines === 0 || pages.length === 0) throw new Error('PaddleOCR: empty JSONL result')
  return `PaddleOCR\n${pages.map((text, index) => `Page ${index + 1}/${pages.length}\n${text}`).join('\n\n')}`
}

async function recognizePaddleCloud(
  target: Extract<OcrTarget, { provider: 'paddle' }>,
  document: OcrDocument,
  signal: AbortSignal,
): Promise<string> {
  const label = 'PaddleOCR'
  const headers = new Headers(target.headers)
  headers.delete('content-type')
  headers.delete('content-length')
  headers.set('Accept', 'application/json')
  const form = new FormData()
  form.set('model', PADDLE_CLOUD_MODEL)
  form.set('optionalPayload', PADDLE_CLOUD_OPTIONAL_PAYLOAD)
  form.set('file', document.blob, document.name)
  const create = await fetch(target.endpoint, { method: 'POST', headers, body: form, signal, redirect: 'error' })
  const created = await readPaddleCloudJson(create, label)
  const jobId = created.jobId
  if (typeof jobId !== 'string' || jobId === '') throw new Error(`${label}: invalid job id`)
  const pollUrl = paddleCloudJobUrl(target.endpoint, jobId)
  for (;;) {
    signal.throwIfAborted()
    const response = await fetch(pollUrl, { method: 'GET', headers, signal, redirect: 'error' })
    const data = await readPaddleCloudJson(response, label)
    const state = data.state
    if (state === 'done') {
      const resultUrl = isRecord(data.resultUrl) ? data.resultUrl.jsonUrl : undefined
      const jsonl = await downloadPaddleJsonl(resultUrl, signal, label)
      return parsePaddleCloudJsonl(jsonl)
    }
    if (state === 'failed') {
      const message = typeof data.errorMsg === 'string' && data.errorMsg !== '' ? data.errorMsg : 'recognition failed'
      throw new Error(`${label}: ${message}`)
    }
    if (state !== 'pending' && state !== 'running') {
      throw new Error(`${label}: invalid job state ${String(state)}`)
    }
    await abortableDelay(PADDLE_POLL_MS, signal)
  }
}

export async function recognize(target: OcrTarget, document: OcrDocument, purpose: OcrPurpose, signal: AbortSignal): Promise<string> {
  if (target.provider === 'mineru' && target.preset === 'precise') return recognizeMineruPrecise(target, document, signal)
  if (target.provider === 'mineru' && target.preset === 'agent') return recognizeMineruAgent(target, document, signal)
  if (target.provider === 'paddle' && target.preset === 'cloud') return recognizePaddleCloud(target, document, signal)
  const { provider, endpoint } = target
  const headers = new Headers(target.headers)
  headers.delete('content-type')
  headers.delete('content-length')
  let body: FormData | string
  if (provider === 'paddle') {
    if (document.office) throw new Error('PaddleOCR accepts PDF or images. Convert the Office document to PDF first.')
    headers.set('Content-Type', 'application/json')
    body = JSON.stringify({ file: Buffer.from(await document.blob.arrayBuffer()).toString('base64'), fileType: document.pdf ? 0 : 1, visualize: false })
  } else {
    body = new FormData()
    if (provider === 'deepseek') {
      body.set('purpose', purpose)
      body.set('file', document.blob, document.name)
    } else {
      body.set('files', document.blob, document.name)
      body.set('return_md', 'true')
      body.set('return_images', 'false')
    }
  }
  // An accepted upload may be billed even after cancellation. Never retry or
  // redirect a document to a second service after starting this request.
  const response = await fetch(endpoint, { method: 'POST', headers, body, signal, redirect: 'error' })
  const status = `${provider} OCR HTTP ${response.status}`
  let data: unknown
  try {
    data = await response.json()
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new Error(`${status}: invalid JSON response`)
  }
  if (!isRecord(data)) throw new Error(`${status}: invalid OCR response`)
  if (!response.ok || data.error != null || (data.errorCode != null && data.errorCode !== 0)) {
    const message = isRecord(data.error) ? data.error.message : data.error ?? data.errorMsg ?? data.detail
    throw new Error(`${status}: ${typeof message === 'string' ? message : 'recognition failed'}`)
  }
  if (provider === 'deepseek') return parseDeepSeek(data, purpose)
  if (provider === 'paddle') return parsePaddle(data)
  const results = isRecord(data.results) ? Object.values(data.results) : []
  const [result] = results
  if (results.length !== 1 || !isRecord(result) || typeof result.md_content !== 'string') throw new Error('Invalid MinerU Markdown result')
  return `MinerU OCR\n${result.md_content}`
}
