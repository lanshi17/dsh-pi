/**
 * Local redacted diagnostics log entries.
 *
 * The persisted vocabulary is deliberately narrow: identifiers, event names,
 * failure codes, provider/model routes and bounded messages. Prompt text,
 * tool arguments, tool output, file contents, working directories and raw
 * session ids never enter this shape.
 *
 * @module dsh-pi/diagnostics/types
 */

/** Version stamped on every persisted diagnostic line. */
export const DIAGNOSTICS_LOG_VERSION = 1

/** Diagnostics severity; mirrors the host telemetry vocabulary. */
export type DiagnosticSeverity = 'info' | 'warn' | 'error'

/** Static runtime provenance written once at the head of a log. */
export interface DiagnosticMetaLine {
  v: typeof DIAGNOSTICS_LOG_VERSION
  kind: 'meta'
  time: number
  app?: string
  node?: string
  platform?: string
  arch?: string
}

/** One redacted diagnostic event. */
export interface DiagnosticEventLine {
  v: typeof DIAGNOSTICS_LOG_VERSION
  kind: 'event'
  time: number
  severity: DiagnosticSeverity
  event: string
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
}

/** Any persisted line. */
export type DiagnosticLine = DiagnosticMetaLine | DiagnosticEventLine

/** Storage bounds from resolved plugin config. */
export interface DiagnosticsLimits {
  readonly maxEntries: number
  readonly maxBytes: number
}

/** Resolved log location; root and anchor are kept for link-safe path checks. */
export interface DiagnosticsPaths {
  readonly root: string
  readonly anchor: string
  readonly file: string
}

/** Snapshot returned by `/dsh diagnostics` and local status helpers. */
export interface DiagnosticsStatus extends DiagnosticsLimits {
  readonly path: string
  readonly exists: boolean
  readonly bytes: number
  readonly entries: number
  readonly lastEventAt?: number
  readonly meta?: DiagnosticMetaLine
}
