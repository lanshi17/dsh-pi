/**
 * Redaction and allowlisted extraction for local diagnostics.
 *
 * Every outbound host telemetry record is reduced to scalar identifiers before
 * it reaches storage; message text is secret-redacted, URL/path-redacted,
 * flattened and bounded. The canonical Session log is never modified.
 *
 * @module dsh-pi/diagnostics/redact
 */

import { createHash } from 'node:crypto'
import type {
  SessionTelemetryRecord,
  SessionTelemetrySeverity,
} from '@deepseek-ai/dsh-session-telemetry'
import { isRecord, recordOf } from '../shared/contracts/guards.js'
import { redactSecrets } from '../shared/runtime/secrets.js'
import { sanitizeRuleText } from '../shared/text/rule-text.js'
import { truncateText } from '../shared/text/utils.js'
import {
  DIAGNOSTICS_LOG_VERSION,
  type DiagnosticEventLine,
  type DiagnosticSeverity,
} from './types.js'

/** Longest retained identifier field (provider, model, tool, error code). */
export const MAX_DIAGNOSTIC_IDENTIFIER = 120
/** Longest retained human-readable error message. */
export const MAX_DIAGNOSTIC_MESSAGE = 240
/** Distinct tool call ids remembered for tool-name attribution. */
const MAX_REMEMBERED_CALLS = 2_000

const URL_PATTERN = /\b(?:https?|ftp|file):\/\/[^\s"'`<>]+/giu
const WINDOWS_PATH_PATTERN = /(?<![\w])(?:[A-Za-z]:[\\/]|\\\\)[^\s"'`<>|]+/gu
const POSIX_PATH_PATTERN = /(?<![\w:/])\/(?:[^\s"'`<>|]+\/)+[^\s"'`<>|]*/gu

/** Stable non-reversible session correlation id. */
export function hashDiagnosticId(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 12)
}

/**
 * Redact a free-form diagnostic string: credentials, URLs, absolute paths,
 * control characters and length are all bounded.
 * @param raw - candidate message or identifier text.
 * @param max - longest retained character count.
 * @returns a single-line redacted value, or `''` when nothing remains.
 */
export function redactDiagnosticText(raw: string, max = MAX_DIAGNOSTIC_MESSAGE): string {
  const cleaned = sanitizeRuleText(
    redactSecrets(raw)
      .replace(URL_PATTERN, '<url>')
      .replace(WINDOWS_PATH_PATTERN, '<path>')
      .replace(POSIX_PATH_PATTERN, '<path>'),
  )
  return cleaned === '' ? '' : truncateText(cleaned, max)
}

function identifier(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const cleaned = redactDiagnosticText(value, MAX_DIAGNOSTIC_IDENTIFIER)
  return cleaned === '' ? undefined : cleaned
}

function message(value: unknown): string | undefined {
  return typeof value === 'string' ? redactDiagnosticText(value, MAX_DIAGNOSTIC_MESSAGE) || undefined : undefined
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined
}

function severityValue(value: SessionTelemetrySeverity): DiagnosticSeverity {
  return value === 'warn' || value === 'error' ? value : 'info'
}

function attributeString(record: SessionTelemetryRecord, key: string): string | undefined {
  const value = record.attributes[key]
  return typeof value === 'string' ? value : undefined
}

function attributeNumber(record: SessionTelemetryRecord, key: string): number | undefined {
  const value = record.attributes[key]
  return typeof value === 'number' ? numberField(value) : undefined
}

function sessionOf(record: SessionTelemetryRecord): string | undefined {
  const raw = attributeString(record, 'session.id')
    ?? (record.sourceEvent === undefined ? undefined : String(record.sourceEvent.sessionId))
  return raw === undefined || raw === '' ? undefined : hashDiagnosticId(raw)
}

interface FailureFields {
  errorCode?: string
  errorName?: string
  status?: number
  message?: string
}

function failureFields(failure: unknown): FailureFields {
  const failureRecord = recordOf(failure)
  if (failureRecord === undefined) return {}
  const fields: FailureFields = {}
  const code = identifier(failureRecord['code'])
  const name = identifier(failureRecord['name'])
  const status = numberField(failureRecord['status'])
  const text = message(failureRecord['message'] ?? failureRecord['reason'])
  if (code !== undefined) fields.errorCode = code
  if (name !== undefined) fields.errorName = name
  if (status !== undefined) fields.status = status
  if (text !== undefined) fields.message = text
  return fields
}

function eventTypeOf(record: SessionTelemetryRecord): string | undefined {
  const fromAttribute = attributeString(record, 'event.type')
  if (fromAttribute !== undefined && fromAttribute !== '') return fromAttribute
  const envelope = record.sourceEvent?.envelope
  return envelope !== undefined && typeof envelope.type === 'string'
    ? envelope.type
    : undefined
}

function finishFailure(stream: unknown): { readonly outcome: string; readonly failure?: unknown } | undefined {
  if (!Array.isArray(stream)) return undefined
  let found: { readonly outcome: string; readonly failure?: unknown } | undefined
  for (const item of stream) {
    const entry = recordOf(item)
    if (entry === undefined || entry['type'] !== 'chunk') continue
    const chunk = recordOf(entry['chunk'])
    if (chunk === undefined || chunk['type'] !== 'finish') continue
    const reason = recordOf(chunk['reason'])
    if (reason === undefined) continue
    const kind = reason['kind']
    if (kind === 'error' || kind === 'aborted') found = { outcome: kind, failure: reason['failure'] }
    else if (kind === 'max-tokens') found = { outcome: kind }
  }
  return found
}

function entry(
  record: SessionTelemetryRecord,
  event: string,
  fields: Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> = {},
  severity: DiagnosticSeverity = severityValue(record.severity),
): DiagnosticEventLine {
  const time = Number.isFinite(record.time) && record.time >= 0 ? Math.trunc(record.time) : Date.now()
  const session = sessionOf(record)
  const eventFields: Partial<DiagnosticEventLine> = {}
  if (session !== undefined) eventFields.session = session
  if (fields.tool !== undefined) eventFields.tool = fields.tool
  if (fields.provider !== undefined) eventFields.provider = fields.provider
  if (fields.model !== undefined) eventFields.model = fields.model
  if (fields.errorCode !== undefined) eventFields.errorCode = fields.errorCode
  if (fields.errorName !== undefined) eventFields.errorName = fields.errorName
  if (fields.status !== undefined) eventFields.status = fields.status
  if (fields.turn !== undefined) eventFields.turn = fields.turn
  if (fields.step !== undefined) eventFields.step = fields.step
  if (fields.retry !== undefined) eventFields.retry = fields.retry
  if (fields.maxRetries !== undefined) eventFields.maxRetries = fields.maxRetries
  if (fields.outcome !== undefined) eventFields.outcome = fields.outcome
  if (fields.message !== undefined) eventFields.message = fields.message
  return {
    v: DIAGNOSTICS_LOG_VERSION,
    kind: 'event',
    time,
    severity,
    event,
    ...eventFields,
  }
}

function rememberCall(calls: Map<string, string>, callId: string, name: string): void {
  if (calls.size >= MAX_REMEMBERED_CALLS) {
    const oldest = calls.keys().next().value
    if (oldest !== undefined) calls.delete(oldest)
  }
  calls.set(callId, name)
}

function toolResult(
  record: SessionTelemetryRecord,
  body: Record<string, unknown>,
  calls: Map<string, string>,
): DiagnosticEventLine | undefined {
  const result = recordOf(body['message'])
  if (result === undefined) return undefined
  const source = recordOf(result['source'])
  const callId = typeof result['toolCallId'] === 'string'
    ? result['toolCallId']
    : typeof source?.['callId'] === 'string'
      ? source['callId']
      : undefined
  const tool = callId === undefined ? undefined : calls.get(callId)
  if (callId !== undefined) calls.delete(callId)
  if (result['isError'] !== true) return undefined
  const error = recordOf(body['error'])
  const fields: Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> = {}
  if (tool !== undefined) fields.tool = tool
  if (error !== undefined) {
    const code = identifier(error['code'])
    const name = identifier(error['name'])
    const reason = message(error['reason'])
    if (code !== undefined) fields.errorCode = code
    if (name !== undefined) fields.errorName = name
    if (reason !== undefined) fields.message = reason
  }
  const turn = numberField(body['turn'])
  const step = numberField(body['step'])
  if (turn !== undefined) fields.turn = turn
  if (step !== undefined) fields.step = step
  return entry(record, 'tool/result', fields, 'error')
}

function genericErrorFields(body: unknown): FailureFields {
  const bodyRecord = recordOf(body)
  if (bodyRecord === undefined) return {}
  if (isRecord(bodyRecord['error'])) return failureFields(bodyRecord['error'])
  if (isRecord(bodyRecord['failure'])) return failureFields(bodyRecord['failure'])
  return failureFields(bodyRecord)
}

/**
 * Reduce one host telemetry record to a redacted diagnostic entry.
 *
 * Tool-call names are remembered in `calls` only in memory so failed results
 * can name the tool without persisting call arguments or ids.
 * @param record - record handed over by `SessionTelemetryCoordinator`.
 * @param calls - caller-owned call-id attribution map.
 * @returns the diagnostic entry, or undefined when the record is not retained.
 */
export function diagnosticEntryFromRecord(
  record: SessionTelemetryRecord,
  calls: Map<string, string>,
): DiagnosticEventLine | undefined {
  if (record.channel === 'ops') {
    const op = attributeString(record, 'telemetry.op')
    if (op !== 'agent-error') return undefined
    const body = recordOf(record.body) ?? {}
    const fields: Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> = {}
    const errorName = attributeString(record, 'error.name') ?? identifier(body['name'])
    const errorMessage = message(body['message'])
    const turn = attributeNumber(record, 'turn') ?? numberField(body['turn'])
    const step = attributeNumber(record, 'step') ?? numberField(body['step'])
    if (errorName !== undefined) fields.errorName = identifier(errorName)
    if (errorMessage !== undefined) fields.message = errorMessage
    if (turn !== undefined) fields.turn = turn
    if (step !== undefined) fields.step = step
    return entry(record, 'agent-error', fields, 'error')
  }

  const eventType = eventTypeOf(record)
  if (eventType === undefined) return undefined
  const body = recordOf(record.body)

  switch (eventType) {
    case 'model/selection':
    case 'request/context': {
      if (body === undefined) return undefined
      const fields: Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> = {}
      const provider = identifier(body['provider'])
      const model = identifier(body['model'])
      if (provider !== undefined) fields.provider = provider
      if (model !== undefined) fields.model = model
      return provider === undefined && model === undefined ? undefined : entry(record, eventType, fields)
    }
    case 'tool/call': {
      if (body === undefined) return undefined
      const callId = typeof body['callId'] === 'string' ? body['callId'] : undefined
      const name = identifier(body['name'])
      if (callId !== undefined && name !== undefined) rememberCall(calls, callId, name)
      return undefined
    }
    case 'tool/result':
      return body === undefined ? undefined : toolResult(record, body, calls)
    case 'turn/end': {
      if (body === undefined) return undefined
      const reason = recordOf(body['reason'])
      if (reason === undefined) return undefined
      const kind = reason['kind']
      const turn = numberField(body['turn'])
      if (kind === 'error') {
        const fields: Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> = {
          ...failureFields(reason['error']),
          outcome: 'error',
        }
        if (turn !== undefined) fields.turn = turn
        return entry(record, 'turn/end', fields, 'error')
      }
      if (kind === 'max-tokens') {
        const fields: Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> = { outcome: 'max-tokens' }
        if (turn !== undefined) fields.turn = turn
        return entry(record, 'turn/end', fields, 'warn')
      }
      return undefined
    }
    case 'assistant/attempt': {
      if (body === undefined) return undefined
      const found = finishFailure(body['stream'])
      if (found === undefined) return undefined
      const fields: Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> = { outcome: found.outcome }
      if (found.failure !== undefined) Object.assign(fields, failureFields(found.failure))
      const turn = numberField(body['turn'])
      const step = numberField(body['step'])
      if (turn !== undefined) fields.turn = turn
      if (step !== undefined) fields.step = step
      return entry(
        record,
        'assistant/attempt',
        fields,
        found.outcome === 'error' ? 'error' : found.outcome === 'max-tokens' ? 'warn' : 'info',
      )
    }
    case 'llm/retry': {
      if (body === undefined) return undefined
      const fields: Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> = {
        ...failureFields(body['failure']),
      }
      const provider = identifier(body['provider'])
      const turn = numberField(body['turn'])
      const step = numberField(body['step'])
      const retry = numberField(body['retry'])
      const maxRetries = numberField(body['maxRetries'])
      if (provider !== undefined) fields.provider = provider
      if (turn !== undefined) fields.turn = turn
      if (step !== undefined) fields.step = step
      if (retry !== undefined) fields.retry = retry
      if (maxRetries !== undefined) fields.maxRetries = maxRetries
      return entry(record, 'llm/retry', fields, 'warn')
    }
    case 'compaction/end': {
      if (body === undefined) return undefined
      const text = message(body['error'])
      if (text === undefined) return undefined
      return entry(record, 'compaction/end', { outcome: 'error', message: text }, 'error')
    }
    default:
      if (record.severity === 'error') {
        const fields: Omit<DiagnosticEventLine, 'v' | 'kind' | 'time' | 'severity' | 'event'> = genericErrorFields(body)
        return entry(record, eventType, fields, 'error')
      }
      return undefined
  }
}
