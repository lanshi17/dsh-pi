/**
 * Bounded local diagnostics JSONL store.
 *
 * Writes are queued and flushed off the session-event path; shutdown drains
 * the queue. Each flush revalidates the private path, appends redacted lines,
 * then compacts the file to the configured entry and byte ceilings. Reads
 * validate and re-redact every line so a hand-edited file cannot leak raw
 * secrets into previews or exports.
 *
 * @module dsh-pi/diagnostics/store
 */

import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { checkedDataPath, writeAtomic } from '../shared/config/data-paths.js'
import { messageOf } from '../shared/text/utils.js'
import {
  MAX_DIAGNOSTIC_IDENTIFIER,
  MAX_DIAGNOSTIC_MESSAGE,
  hashDiagnosticId,
  redactDiagnosticText,
} from './redact.js'
import {
  DIAGNOSTICS_LOG_VERSION,
  type DiagnosticEventLine,
  type DiagnosticLine,
  type DiagnosticMetaLine,
  type DiagnosticsLimits,
  type DiagnosticsPaths,
  type DiagnosticsStatus,
} from './types.js'

const LOG_FILENAME = 'events.jsonl'
const MAX_PENDING_ENTRIES = 1_000

/**
 * Resolve the install-local diagnostics log path.
 * @param cwd - fallback working directory when `DSH_HOME` is unset.
 * @param dshHome - install data root; defaults to `DSH_HOME`.
 * @returns root, anchor and link-checked file path.
 */
export function diagnosticsPaths(
  cwd: string = process.cwd(),
  dshHome: string | undefined = process.env['DSH_HOME'],
): DiagnosticsPaths {
  const anchor = dshHome === undefined || dshHome === '' ? resolve(cwd, '.dsh-pi') : resolve(dshHome)
  const root = join(anchor, 'diagnostics')
  const file = checkedDataPath(root, LOG_FILENAME, anchor)
  return { root, anchor, file }
}

function assertSafe(paths: DiagnosticsPaths): string {
  return checkedDataPath(paths.root, LOG_FILENAME, paths.anchor)
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function boundedString(value: unknown, max: number): string | undefined {
  const text = stringValue(value)
  if (text === undefined) return undefined
  const cleaned = redactDiagnosticText(text, max)
  return cleaned === '' ? undefined : cleaned
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined
}

/**
 * Validate and sanitize one persisted JSONL line.
 * @param line - raw JSONL text.
 * @returns the normalized line, or undefined when malformed.
 */
export function parseDiagnosticLine(line: string): DiagnosticLine | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const record = parsed as Record<string, unknown>
  if (record['v'] !== DIAGNOSTICS_LOG_VERSION) return undefined
  const time = finiteNumber(record['time'])
  if (time === undefined || time < 0) return undefined
  if (record['kind'] === 'meta') {
    const meta: DiagnosticMetaLine = {
      v: DIAGNOSTICS_LOG_VERSION,
      kind: 'meta',
      time,
      ...definedMeta(record),
    }
    return meta
  }
  if (record['kind'] !== 'event') return undefined
  const severity = record['severity']
  if (severity !== 'info' && severity !== 'warn' && severity !== 'error') return undefined
  const event = boundedString(record['event'], MAX_DIAGNOSTIC_IDENTIFIER)
  if (event === undefined) return undefined
  const lineOut: DiagnosticEventLine = {
    v: DIAGNOSTICS_LOG_VERSION,
    kind: 'event',
    time,
    severity,
    event,
    ...definedEvent(record),
  }
  return lineOut
}

function definedMeta(record: Record<string, unknown>): Pick<DiagnosticMetaLine, 'app' | 'node' | 'platform' | 'arch'> {
  const fields: Partial<Pick<DiagnosticMetaLine, 'app' | 'node' | 'platform' | 'arch'>> = {}
  const app = boundedString(record['app'], MAX_DIAGNOSTIC_IDENTIFIER)
  const node = boundedString(record['node'], MAX_DIAGNOSTIC_IDENTIFIER)
  const platform = boundedString(record['platform'], MAX_DIAGNOSTIC_IDENTIFIER)
  const arch = boundedString(record['arch'], MAX_DIAGNOSTIC_IDENTIFIER)
  if (app !== undefined) fields.app = app
  if (node !== undefined) fields.node = node
  if (platform !== undefined) fields.platform = platform
  if (arch !== undefined) fields.arch = arch
  return fields
}

function definedEvent(record: Record<string, unknown>): Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> {
  const fields: {
    session?: string
    tool?: string
    provider?: string
    model?: string
    errorCode?: string
    errorName?: string
    status?: number
    turn?: number
    step?: number
    retry?: number
    maxRetries?: number
    outcome?: string
    message?: string
  } = {}
  const rawSession = boundedString(record['session'], MAX_DIAGNOSTIC_IDENTIFIER)
  // Persisted ids are already hashes; a hand-edited raw id is hashed instead
  // of retained so previews and exports never expose it.
  const session = rawSession === undefined
    ? undefined
    : /^[a-f0-9]{12}$/u.test(rawSession)
      ? rawSession
      : hashDiagnosticId(rawSession)
  const tool = boundedString(record['tool'], MAX_DIAGNOSTIC_IDENTIFIER)
  const provider = boundedString(record['provider'], MAX_DIAGNOSTIC_IDENTIFIER)
  const model = boundedString(record['model'], MAX_DIAGNOSTIC_IDENTIFIER)
  const errorCode = boundedString(record['errorCode'], MAX_DIAGNOSTIC_IDENTIFIER)
  const errorName = boundedString(record['errorName'], MAX_DIAGNOSTIC_IDENTIFIER)
  const status = finiteNumber(record['status'])
  const turn = finiteNumber(record['turn'])
  const step = finiteNumber(record['step'])
  const retry = finiteNumber(record['retry'])
  const maxRetries = finiteNumber(record['maxRetries'])
  const outcome = boundedString(record['outcome'], MAX_DIAGNOSTIC_IDENTIFIER)
  const message = boundedString(record['message'], MAX_DIAGNOSTIC_MESSAGE)
  if (session !== undefined) fields.session = session
  if (tool !== undefined) fields.tool = tool
  if (provider !== undefined) fields.provider = provider
  if (model !== undefined) fields.model = model
  if (errorCode !== undefined) fields.errorCode = errorCode
  if (errorName !== undefined) fields.errorName = errorName
  if (status !== undefined) fields.status = status
  if (turn !== undefined) fields.turn = turn
  if (step !== undefined) fields.step = step
  if (retry !== undefined) fields.retry = retry
  if (maxRetries !== undefined) fields.maxRetries = maxRetries
  if (outcome !== undefined) fields.outcome = outcome
  if (message !== undefined) fields.message = message
  return fields
}

/**
 * Local bounded diagnostics writer implementing the host telemetry sink.
 */
export class DiagnosticsLog {
  private readonly pending: DiagnosticEventLine[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private closed = false

  /**
   * @param paths - link-safe resolved log location.
   * @param limits - entry and byte ceilings.
   * @param runtime - static runtime metadata and warning callback.
   */
  constructor(
    private readonly paths: DiagnosticsPaths,
    private readonly limits: DiagnosticsLimits,
    private readonly runtime: {
      readonly app?: string
      readonly warn?: (message: string) => void
    } = {},
  ) {}

  /** Resolved log path. */
  get path(): string {
    return this.paths.file
  }

  /** Request a non-blocking background flush. */
  schedule(): void {
    if (this.closed || this.timer !== undefined || this.pending.length === 0) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.flushBestEffort()
    }, 0)
    this.timer.unref?.()
  }

  /** Queue one already-redacted event without touching the filesystem. */
  enqueue(entry: DiagnosticEventLine): void {
    if (this.closed) return
    this.pending.push(entry)
    const limit = Math.max(1, Math.min(this.limits.maxEntries, MAX_PENDING_ENTRIES))
    if (this.pending.length > limit) this.pending.splice(0, this.pending.length - limit)
    this.schedule()
  }

  /** Synchronously append queued entries and compact to the configured bounds. */
  flushNow(): void {
    if (this.pending.length === 0) return
    const batch = this.pending.splice(0)
    const file = this.assertSafePath()
    mkdirSync(this.paths.root, { recursive: true, mode: 0o700 })
    const checked = this.assertSafePath()
    const existing = lstatSync(checked, { throwIfNoEntry: false })
    if (existing !== undefined && (!existing.isFile() || existing.nlink > 1)) {
      throw new Error(`Refusing linked diagnostics log: ${checked}`)
    }
    const prefix = existing === undefined || existing.size === 0
      ? `${JSON.stringify(this.metaLine())}\n`
      : ''
    const content = `${prefix}${batch.map(line => JSON.stringify(line)).join('\n')}\n`
    appendFileSync(checked, content, { encoding: 'utf8', mode: 0o600, flush: true })
    this.compact(checked)
  }

  /** Flush queued entries, swallowing failures with one warning. */
  close(): void {
    if (this.closed) return
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    this.flushBestEffort()
    this.closed = true
  }

  /** Read validated lines in order. */
  readLines(): DiagnosticLine[] {
    const file = this.assertSafePath()
    let raw: string
    try {
      raw = readFileSync(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const lines: DiagnosticLine[] = []
    for (const line of raw.split(/\r?\n/u)) {
      if (line.trim() === '') continue
      const parsed = parseDiagnosticLine(line)
      if (parsed !== undefined) lines.push(parsed)
    }
    return lines
  }

  /** Read only event lines. */
  readEvents(): DiagnosticEventLine[] {
    return this.readLines().filter((line): line is DiagnosticEventLine => line.kind === 'event')
  }

  /** Current log snapshot for status and command text. */
  status(): DiagnosticsStatus {
    const file = this.assertSafePath()
    const lines = this.readLines()
    const events = lines.filter((line): line is DiagnosticEventLine => line.kind === 'event')
    const meta = lines.find((line): line is DiagnosticMetaLine => line.kind === 'meta')
    let bytes = 0
    let exists = false
    try {
      const info = statSync(file)
      exists = info.isFile()
      bytes = info.size
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const last = events.at(-1)
    return {
      path: file,
      exists,
      bytes,
      entries: events.length,
      ...(last === undefined ? {} : { lastEventAt: last.time }),
      ...(meta === undefined ? {} : { meta }),
      maxEntries: this.limits.maxEntries,
      maxBytes: this.limits.maxBytes,
    }
  }

  /** Clear the log file; returns whether a file was removed. */
  clear(): boolean {
    const file = this.assertSafePath()
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    this.pending.length = 0
    if (!existsSync(file)) return false
    rmSync(file, { force: true })
    return true
  }

  /**
   * Write the redacted log to an explicit destination.
   * @param target - absolute or cwd-relative export path.
   * @param cwd - working directory for relative target paths.
   * @returns number of exported lines (meta included when present).
   */
  exportTo(target: string, cwd: string = process.cwd()): number {
    const destination = resolve(cwd, target)
    const lines = this.readLines()
    const meta = lines.find((line): line is DiagnosticMetaLine => line.kind === 'meta') ?? this.metaLine()
    const events = lines.filter((line): line is DiagnosticEventLine => line.kind === 'event')
    const output = [meta, ...events].map(line => JSON.stringify(line)).join('\n') + '\n'
    writeAtomic(destination, output)
    return 1 + events.length
  }

  private assertSafePath(): string {
    return assertSafe(this.paths)
  }

  private metaLine(): DiagnosticMetaLine {
    return {
      v: DIAGNOSTICS_LOG_VERSION,
      kind: 'meta',
      time: Date.now(),
      ...(this.runtime.app === undefined ? {} : { app: this.runtime.app }),
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    }
  }

  private flushBestEffort(): void {
    if (this.pending.length === 0) return
    try {
      this.flushNow()
    } catch (error) {
      this.runtime.warn?.(`dsh-pi: diagnostics log write failed: ${messageOf(error)}`)
    }
  }

  private compact(file: string): void {
    const raw = readFileSync(file, 'utf8')
    const parsedLines = raw.split(/\r?\n/u)
      .filter(line => line.trim() !== '')
      .map(line => parseDiagnosticLine(line))
    const meta = parsedLines.find((line): line is DiagnosticMetaLine => line?.kind === 'meta')
    const metaLine = JSON.stringify(meta ?? this.metaLine())
    const events = parsedLines.filter((line): line is DiagnosticEventLine => line?.kind === 'event')
    const kept: string[] = []
    let used = Buffer.byteLength(metaLine, 'utf8') + 1
    for (let index = events.length - 1; index >= 0; index -= 1) {
      if (kept.length >= this.limits.maxEntries) break
      const line = JSON.stringify(events[index])
      const size = Buffer.byteLength(line, 'utf8') + 1
      if (used + size > this.limits.maxBytes) break
      kept.push(line)
      used += size
    }
    kept.reverse()
    const output = `${[metaLine, ...kept].join('\n')}\n`
    if (output !== raw) writeAtomic(file, output)
  }
}
