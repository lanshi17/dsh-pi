/**
 * Local-only diagnostics runtime.
 *
 * Capture uses the host `SessionTelemetryCoordinator` live mode and feeds a
 * local bounded JSONL sink. Every record is reduced by
 * {@link diagnosticEntryFromRecord} before it reaches storage; the module
 * owns no transport and never uploads anything.
 *
 * @module dsh-pi/diagnostics
 */

import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  SessionTelemetryBackend,
  SessionTelemetryCoordinator,
  type SessionTelemetryRecord,
  type SessionTelemetrySink,
  type SessionTelemetrySharingStatus,
} from '@deepseek-ai/dsh-session-telemetry'
import type { ResolvedConfig } from '../shared/config/config.js'
import { pluginVersion } from '../shared/config/version.js'
import type { LoggerLike } from '../shared/contracts/contracts.js'
import { getService } from '../shared/contracts/services.js'
import { messageOf } from '../shared/text/utils.js'
import { diagnosticEntryFromRecord } from './redact.js'
import { DiagnosticsLog, diagnosticsPaths } from './store.js'
import type { DiagnosticEventLine, DiagnosticsLimits } from './types.js'

/** Host surface consumed by `/dsh diagnostics`. */
export interface DiagnosticsControl {
  /** Whether the live coordinator has been installed. */
  isActive(): boolean
  /** Status summary including local path, sizes and capture state. */
  statusText(): string
  /** Render at most the requested number of newest events. */
  show(limit: number): string
  /** Clear the local log file. */
  clear(): string
  /** Export the redacted log to an explicit path. */
  exportTo(target: string, cwd: string): string
}

/** Options for resolving one diagnostics runtime; launchers use defaults. */
export interface DiagnosticsRuntimeOptions {
  readonly dshHome?: string
  readonly cwd?: string
  readonly version?: string
}

class DiagnosticRecorder implements SessionTelemetrySink {
  private readonly calls = new Map<string, string>()

  constructor(private readonly log: DiagnosticsLog, private readonly warn?: (message: string) => void) {}

  emit(record: SessionTelemetryRecord): void {
    try {
      const entry = diagnosticEntryFromRecord(record, this.calls)
      if (entry !== undefined) this.log.enqueue(entry)
    } catch (error) {
      this.warn?.(`dsh-pi: diagnostics record skipped: ${messageOf(error)}`)
    }
  }

  shutdown(): Promise<void> {
    this.log.close()
    return Promise.resolve()
  }
}

class LocalDiagnosticsBackend extends SessionTelemetryBackend {
  readonly sharing: SessionTelemetrySharingStatus = 'disabled'

  constructor(ctx: Context, private readonly recorder: DiagnosticRecorder) {
    super(ctx)
    new SessionTelemetryCoordinator(ctx, recorder, { capture: 'live' })
  }

  emit(_record: SessionTelemetryRecord): void {}

  shutdown(): Promise<void> {
    return this.recorder.shutdown()
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1_048_576).toFixed(1)} MiB`
}

/**
 * Render one redacted event for `/dsh diagnostics show`.
 * @param entry - validated local event line.
 * @returns one transcript-safe line.
 */
export function formatDiagnosticEvent(entry: DiagnosticEventLine): string {
  const when = new Date(entry.time).toISOString()
  const parts = [`[${when}]`, entry.severity.toUpperCase(), entry.event]
  if (entry.tool !== undefined) parts.push(`tool=${entry.tool}`)
  if (entry.provider !== undefined) parts.push(`provider=${entry.provider}`)
  if (entry.model !== undefined) parts.push(`model=${entry.model}`)
  if (entry.outcome !== undefined) parts.push(`outcome=${entry.outcome}`)
  if (entry.errorCode !== undefined) parts.push(`code=${entry.errorCode}`)
  if (entry.errorName !== undefined) parts.push(`error=${entry.errorName}`)
  if (entry.status !== undefined) parts.push(`status=${String(entry.status)}`)
  if (entry.turn !== undefined) parts.push(`turn=${String(entry.turn)}`)
  if (entry.step !== undefined) parts.push(`step=${String(entry.step)}`)
  if (entry.retry !== undefined) pushRetry(parts, entry.retry, entry.maxRetries)
  if (entry.session !== undefined) parts.push(`session=${entry.session}`)
  if (entry.message !== undefined) parts.push(`message=${entry.message}`)
  return parts.join(' ')
}

function pushRetry(parts: string[], retry: number, maxRetries: number | undefined): void {
  parts.push(`retry=${String(retry)}${maxRetries === undefined ? '' : `/${String(maxRetries)}`}`)
}

/**
 * Register local redacted diagnostics on one host activation.
 *
 * Capture starts when the host `sessions` service is available through a
 * child injection context; the host `SessionTelemetryCoordinator` owns live
 * event adoption and teardown.
 * @param ctx - host row activation context.
 * @param config - resolved plugin config (diagnostics ceilings).
 * @param logger - host logger for contained warnings.
 * @param options - data root, workspace fallback and app version.
 * @returns command/status control even when the local path is unavailable.
 */
export function registerDiagnostics(
  ctx: Context,
  config: ResolvedConfig,
  logger: LoggerLike,
  options: DiagnosticsRuntimeOptions = {},
): DiagnosticsControl {
  const limits: DiagnosticsLimits = {
    maxEntries: config.diagnosticsMaxEntries,
    maxBytes: config.diagnosticsMaxBytes,
  }
  let log: DiagnosticsLog | undefined
  let failure: string | undefined
  try {
    const paths = diagnosticsPaths(options.cwd ?? process.cwd(), options.dshHome ?? process.env['DSH_HOME'])
    log = new DiagnosticsLog(paths, limits, {
      app: options.version ?? pluginVersion(),
      warn: message => logger.warn?.(message),
    })
  } catch (error) {
    failure = messageOf(error)
    logger.warn?.(`dsh-pi: diagnostics log unavailable: ${failure}`)
  }

  let active = false
  let captureState = 'waiting for the host session store'
  if (log !== undefined) {
    const recorder = new DiagnosticRecorder(log, message => logger.warn?.(message))
    if (getService(ctx, 'sessionTelemetry') !== undefined) {
      captureState = 'skipped: another sessionTelemetry backend is mounted'
      logger.warn?.('dsh-pi: diagnostics capture skipped: another sessionTelemetry backend is already mounted')
    } else {
      ctx.inject(['sessions'], inner => {
        try {
          new LocalDiagnosticsBackend(inner, recorder)
          active = true
          captureState = 'active (host session-telemetry live coordinator)'
        } catch (error) {
          captureState = `unavailable: ${messageOf(error)}`
          logger.warn?.(`dsh-pi: diagnostics capture unavailable: ${messageOf(error)}`)
        }
      })
    }
  }

  const control: DiagnosticsControl = {
    isActive: () => active,
    statusText: () => {
      if (log === undefined) return `dsh-pi diagnostics unavailable: ${failure ?? 'local log path could not be resolved'}`
      const status = log.status()
      const last = status.lastEventAt === undefined ? 'no events yet' : `last ${new Date(status.lastEventAt).toISOString()}`
      const meta = status.meta
      const runtime = meta === undefined
        ? 'not recorded yet'
        : [meta.app, meta.node, meta.platform === undefined ? undefined : `${meta.platform}/${meta.arch ?? 'unknown'}`]
          .filter((part): part is string => part !== undefined && part !== '')
          .join(' · ')
      return [
        'dsh-pi diagnostics (local only · remote upload off)',
        `  capture     ${captureState}`,
        `  log         ${status.path} · ${String(status.entries)} entries · ${formatBytes(status.bytes)} · ${last}`,
        `  runtime     ${runtime}`,
        `  bounds      ${String(status.maxEntries)} entries / ${formatBytes(status.maxBytes)} · oldest entries drop first`,
        '  redaction   allowlisted metadata only; secrets, URLs and absolute paths scrubbed; prompts, tool output and file contents never written',
        '  commands    /dsh diagnostics show [n] · export <path> · clear',
      ].join('\n')
    },
    show: (limit: number) => {
      if (log === undefined) throw new Error(failure ?? 'diagnostics log is unavailable')
      const events = log.readEvents()
      if (events.length === 0) return `No diagnostic entries recorded. Log: ${log.path} (local only; remote upload off).`
      const count = Math.max(1, Math.min(events.length, Math.trunc(limit)))
      const lines = events.slice(events.length - count).map(formatDiagnosticEvent)
      const omitted = events.length - count
      return [
        `dsh-pi diagnostics — last ${String(count)} of ${String(events.length)} entries · ${log.path}`,
        ...lines,
        ...(omitted > 0 ? [`(${String(omitted)} older entries omitted; use /dsh diagnostics show ${String(events.length)} to include them.)`] : []),
        '',
        'Local redacted diagnostics; nothing is uploaded.',
      ].join('\n')
    },
    clear: () => {
      if (log === undefined) throw new Error(failure ?? 'diagnostics log is unavailable')
      const removed = log.clear()
      return removed ? `Cleared local diagnostics log: ${log.path}` : `Diagnostics log is already empty: ${log.path}`
    },
    exportTo: (target: string, cwd: string) => {
      if (log === undefined) throw new Error(failure ?? 'diagnostics log is unavailable')
      const count = log.exportTo(target, cwd)
      return `Exported ${String(count)} redacted diagnostic lines to ${resolve(cwd, target)}. Remote upload stays off.`
    },
  }
  return control
}
