/**
 * Local redacted diagnostics: host telemetry extraction, bounded storage,
 * live Capture through the real session store, and /dsh command behavior.
 * @module dsh-pi/test/diagnostics
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context, Service } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { PersistedSessionDataService } from '@deepseek-ai/dsh-session-data-persisted'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { SessionTelemetryRecord } from '@deepseek-ai/dsh-session-telemetry'
import { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { activeBuiltinPlugins, builtinPlugin } from '../src/app/builtin-plugins.ts'
import { diagnosticsCommand } from '../src/diagnostics/command.ts'
import {
  formatDiagnosticEvent,
  registerDiagnostics,
  type DiagnosticsControl,
} from '../src/diagnostics/index.ts'
import {
  diagnosticEntryFromRecord,
  hashDiagnosticId,
  redactDiagnosticText,
} from '../src/diagnostics/redact.ts'
import { DiagnosticsLog, diagnosticsPaths, parseDiagnosticLine } from '../src/diagnostics/store.ts'
import type { DiagnosticEventLine } from '../src/diagnostics/types.ts'
import { resolveConfig } from '../src/shared/config/config.ts'

const SECRET = 'sk-fixture1234567890abcdef'
const PATH = '/home/alice/private-project/secret.ts'
const SESSION_ID = 'session-private-id'
const TEST_TIME = 1_700_000_000_000
const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

function telemetryRecord(
  eventType: string,
  body: unknown,
  overrides: Partial<SessionTelemetryRecord> = {},
): SessionTelemetryRecord {
  return {
    channel: 'ledger',
    time: TEST_TIME,
    severity: 'info',
    attributes: {
      'session.id': SESSION_ID,
      'event.type': eventType,
      'event.seq': 1,
    },
    body,
    ...overrides,
  }
}

function sampleEvent(time: number, message = 'failure'): DiagnosticEventLine {
  return {
    v: 1,
    kind: 'event',
    time,
    severity: 'error',
    event: 'tool/result',
    tool: 'edit',
    errorCode: 'FS_EDIT_NOT_FOUND',
    errorName: 'FsError',
    message,
  }
}

test('diagnostic text redacts credentials, URLs, absolute paths and length', () => {
  const raw = `Bearer secret-token-value ${SECRET} password=hunter2 at ${PATH} https://user:pass@example.test/a\nsecond line`
  const redacted = redactDiagnosticText(raw)
  assert.match(redacted, /\[redacted\]|<url>|<path>/u)
  for (const forbidden of [SECRET, 'secret-token-value', 'hunter2', 'alice', 'example.test', '\n']) {
    assert.equal(redacted.includes(forbidden), false, forbidden)
  }
  assert.equal(redactDiagnosticText('   '), '')
  assert.equal(redactDiagnosticText('x'.repeat(500)).length <= 241, true)
  assert.equal(redactDiagnosticText('a\tb\x00c', 10), 'a b c')
})

test('failed tool results retain redacted attribution without commands, output or raw ids', () => {
  const calls = new Map<string, string>()
  assert.equal(diagnosticEntryFromRecord(telemetryRecord('tool/call', {
    callId: 'call-1',
    name: 'edit',
    arguments: JSON.stringify({ path: PATH, old_string: SECRET }),
  }), calls), undefined)
  assert.equal(calls.get('call-1'), 'edit')

  const record = telemetryRecord('tool/result', {
    turn: 2,
    step: 3,
    message: {
      role: 'tool',
      toolCallId: 'call-1',
      source: { kind: 'tool', callId: 'call-1' },
      isError: true,
      content: [{ type: 'text', text: `raw output ${SECRET} ${PATH}` }],
    },
    error: { name: 'FsError', code: 'FS_EDIT_NOT_FOUND', reason: `old_string missing in ${PATH}` },
  }, { severity: 'error' })
  const entry = diagnosticEntryFromRecord(record, calls)
  assert.ok(entry)
  assert.equal(entry.event, 'tool/result')
  assert.equal(entry.severity, 'error')
  assert.equal(entry.session, hashDiagnosticId(SESSION_ID))
  assert.equal(entry.tool, 'edit')
  assert.equal(entry.errorCode, 'FS_EDIT_NOT_FOUND')
  assert.equal(entry.errorName, 'FsError')
  assert.equal(entry.turn, 2)
  assert.equal(entry.step, 3)
  assert.match(entry.message ?? '', /<path>/u)
  assert.equal(calls.has('call-1'), false)
  const serialized = JSON.stringify(entry)
  for (const forbidden of [SECRET, 'alice', PATH, 'raw output', 'call-1', SESSION_ID]) {
    assert.equal(serialized.includes(forbidden), false, forbidden)
  }
})

test('routing, turn failures, retries, assistant attempts and ops errors become redacted entries', () => {
  const calls = new Map<string, string>()
  const selection = diagnosticEntryFromRecord(telemetryRecord('model/selection', {
    provider: 'deepseek',
    model: 'deepseek-chat',
    reasoningEffort: 'high',
  }), calls)
  assert.equal(selection?.event, 'model/selection')
  assert.equal(selection?.provider, 'deepseek')
  assert.equal(selection?.model, 'deepseek-chat')

  const turn = diagnosticEntryFromRecord(telemetryRecord('turn/end', {
    turn: 4,
    reason: {
      kind: 'error',
      error: { code: 'SERVER', status: 503, message: `server failed at ${PATH}` },
    },
  }, { severity: 'error' }), calls)
  assert.equal(turn?.outcome, 'error')
  assert.equal(turn?.errorCode, 'SERVER')
  assert.equal(turn?.status, 503)
  assert.equal(turn?.turn, 4)
  assert.match(turn?.message ?? '', /<path>/u)

  const retry = diagnosticEntryFromRecord(telemetryRecord('llm/retry', {
    provider: 'deepseek',
    retry: 2,
    maxRetries: 4,
    turn: 4,
    step: 1,
    failure: { code: 'RATE_LIMIT', status: 429, message: 'slow down' },
  }), calls)
  assert.equal(retry?.event, 'llm/retry')
  assert.equal(retry?.severity, 'warn')
  assert.equal(retry?.retry, 2)
  assert.equal(retry?.maxRetries, 4)
  assert.equal(retry?.status, 429)

  const attempt = diagnosticEntryFromRecord(telemetryRecord('assistant/attempt', {
    turn: 4,
    step: 1,
    stream: [{
      type: 'chunk',
      time: TEST_TIME,
      chunk: {
        type: 'finish',
        reason: { kind: 'error', failure: { code: 'TRANSPORT', status: 502, message: `reset ${SECRET}` } },
      },
    }],
  }), calls)
  assert.equal(attempt?.event, 'assistant/attempt')
  assert.equal(attempt?.severity, 'error')
  assert.equal(attempt?.errorCode, 'TRANSPORT')
  assert.match(attempt?.message ?? '', /\[redacted key\]/u)
  assert.equal(JSON.stringify(attempt).includes(SECRET), false)

  const ops = diagnosticEntryFromRecord({
    channel: 'ops',
    time: TEST_TIME,
    severity: 'error',
    attributes: {
      'telemetry.op': 'agent-error',
      'session.id': SESSION_ID,
      'agent.id': 'agent-private',
      'error.name': 'LlmError',
      turn: 1,
      step: 2,
    },
    body: { name: 'LlmError', message: `provider failed ${SECRET}` },
  }, calls)
  assert.equal(ops?.event, 'agent-error')
  assert.equal(ops?.errorName, 'LlmError')
  assert.equal(ops?.severity, 'error')
  assert.equal(JSON.stringify(ops).includes('agent-private'), false)

  const generic = diagnosticEntryFromRecord(telemetryRecord('future/error', {
    error: { code: 'FUTURE_CODE', name: 'FutureError', reason: SECRET },
  }, { severity: 'error' }), calls)
  assert.equal(generic?.event, 'future/error')
  assert.equal(generic?.errorCode, 'FUTURE_CODE')
  assert.equal(JSON.stringify(generic).includes(SECRET), false)
  assert.equal(diagnosticEntryFromRecord(telemetryRecord('user/message', {
    content: [{ type: 'text', text: SECRET }],
  }), calls), undefined)
})

test('local store is bounded, re-redacts on read/export, and clears safely', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-diagnostics-store-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const paths = diagnosticsPaths(home, home)
  const log = new DiagnosticsLog(paths, { maxEntries: 2, maxBytes: 4_096 }, { app: 'test-app' })
  t.after(() => log.close())

  for (const time of [1, 2, 3, 4]) log.enqueue(sampleEvent(TEST_TIME + time))
  log.flushNow()
  const events = log.readEvents()
  assert.deepEqual(events.map(entry => entry.time), [TEST_TIME + 3, TEST_TIME + 4])
  assert.equal(log.status().entries, 2)
  assert.equal(log.status().meta?.app, 'test-app')
  assert.ok(log.status().bytes <= 4_096)

  const tight = new DiagnosticsLog(paths, { maxEntries: 50, maxBytes: 450 }, { app: 'test-app' })
  t.after(() => tight.close())
  for (let index = 0; index < 5; index += 1) {
    tight.enqueue(sampleEvent(TEST_TIME + 100 + index, `long message ${SECRET} ${PATH} ${index}`))
  }
  tight.flushNow()
  const bounded = tight.status()
  assert.ok(bounded.bytes <= 450, `${bounded.bytes} <= 450`)
  assert.ok(bounded.entries >= 1)
  assert.equal(tight.readEvents().at(-1)?.time, TEST_TIME + 104)

  const rawFile = paths.file
  const tampered = [
    JSON.stringify({ v: 1, kind: 'meta', time: TEST_TIME, app: 'test-app' }),
    JSON.stringify({
      v: 1,
      kind: 'event',
      time: TEST_TIME,
      severity: 'error',
      event: 'tool/result',
      session: SESSION_ID,
      message: `error ${SECRET} at ${PATH}`,
      extra: 'ignored',
    }),
    '{not json',
  ].join('\n')
  writeFileSync(rawFile, `${tampered}\n`, 'utf8')
  const read = log.readEvents()
  assert.equal(read.length, 1)
  assert.equal(read[0]?.session, hashDiagnosticId(SESSION_ID))
  assert.match(read[0]?.message ?? '', /\[redacted key\]/u)
  assert.equal(JSON.stringify(read).includes(SECRET), false)
  assert.equal(parseDiagnosticLine('{"v":1,"kind":"event","time":0,"severity":"info"}'), undefined)

  const exported = join(home, 'exported.jsonl')
  assert.equal(log.exportTo(exported, home), 2)
  const exportedText = readFileSync(exported, 'utf8')
  assert.match(exportedText, /"kind":"meta"/u)
  assert.match(exportedText, /\[redacted key\]/u)
  assert.equal(exportedText.includes(SECRET), false)
  assert.equal(exportedText.includes('alice'), false)

  assert.equal(log.clear(), true)
  assert.equal(log.clear(), false)
  assert.equal(log.status().entries, 0)
})

test('diagnostics refuses a linked log file', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-diagnostics-link-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(home, 'diagnostics'), { recursive: true })
  const paths = diagnosticsPaths(home, home)
  const victim = join(home, 'victim.txt')
  writeFileSync(victim, 'do not touch\n', 'utf8')
  symlinkSync(victim, join(home, 'diagnostics', 'events.jsonl'))
  assert.throws(() => diagnosticsPaths(home, home), /linked data path/iu)
  const log = new DiagnosticsLog(paths, { maxEntries: 10, maxBytes: 4_096 })
  log.enqueue(sampleEvent(TEST_TIME))
  assert.throws(() => log.flushNow(), /linked data path/iu)
  assert.equal(readFileSync(victim, 'utf8'), 'do not touch\n')
})

test('built-in diagnostics plugin is enabled by default and configurable', () => {
  assert.equal(builtinPlugin('diagnostics')?.configKey, 'diagnostics')
  const defaults = resolveConfig({})
  assert.equal(defaults.diagnostics, true)
  assert.equal(defaults.diagnosticsMaxEntries, 1_000)
  assert.equal(defaults.diagnosticsMaxBytes, 512 * 1024)
  assert.equal(activeBuiltinPlugins(resolveConfig({ diagnostics: false })).has('diagnostics'), false)
  const custom = resolveConfig({ diagnosticsMaxEntries: 25, diagnosticsMaxBytes: 8_192 })
  assert.equal(custom.diagnosticsMaxEntries, 25)
  assert.equal(custom.diagnosticsMaxBytes, 8_192)
})

test('live host session telemetry writes redacted entries and command previews/exports/clears them', async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-diagnostics-live-'))
  const paths = diagnosticsPaths(home, home)
  const warnings: string[] = []
  const logger = { warn: (...args: unknown[]) => warnings.push(args.map(String).join(' ')) }
  const ctx = new Context()
  t.after(async () => {
    await ctx.fiber.dispose()
    rmSync(home, { recursive: true, force: true })
  })
  await ctx.use(PersistedSessionDataService)
  await ctx.use(SessionStore)
  await ctx.use(SessionProjectionRegistry)
  await ctx.use(TokenMeter, {})

  const control = registerDiagnostics(
    ctx,
    resolveConfig({ diagnosticsMaxEntries: 20, diagnosticsMaxBytes: 8_192 }),
    logger,
    { dshHome: home, cwd: home, version: 'test-app' },
  )
  for (let index = 0; index < 20 && !control.isActive(); index += 1) await tick()
  assert.equal(control.isActive(), true)
  assert.equal(ctx.get('sessionTelemetry')?.sharing, 'disabled')
  assert.match(control.statusText(), /local only · remote upload off/u)
  assert.match(control.statusText(), /host session-telemetry live coordinator/u)

  const data = await ctx.sessionData.create(SessionId(SESSION_ID))
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  await data.flush()
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  session.append('model/selection', { provider: 'deepseek', model: 'deepseek-chat' })
  session.append('turn/start', { turn: 1 })
  session.append('turn/end', {
    turn: 1,
    reason: {
      kind: 'error',
      error: { code: 'SERVER', status: 503, message: `boom ${SECRET} at ${PATH}` },
    },
  })
  await new Promise(resolve => setTimeout(resolve, 20))

  const raw = readFileSync(paths.file, 'utf8')
  assert.match(raw, /"event":"model\/selection"/u)
  assert.match(raw, /"event":"turn\/end"/u)
  assert.match(raw, /"errorCode":"SERVER"/u)
  assert.match(raw, /\[redacted key\]/u)
  for (const forbidden of [SECRET, 'alice', SESSION_ID, 'reasoning']) {
    assert.equal(raw.includes(forbidden), false, forbidden)
  }
  assert.deepEqual(warnings, [])

  const shown = control.show(10)
  assert.match(shown, /model\/selection/u)
  assert.match(shown, /SERVER/u)
  assert.match(shown, /Local redacted diagnostics; nothing is uploaded\./u)
  assert.equal(shown.includes(SECRET), false)
  assert.match(control.statusText(), /runtime\s+test-app/u)

  const exported = control.exportTo('diagnostics-export.jsonl', home)
  assert.match(exported, /Remote upload stays off/u)
  const exportText = readFileSync(join(home, 'diagnostics-export.jsonl'), 'utf8')
  assert.match(exportText, /"errorCode":"SERVER"/u)
  assert.equal(exportText.includes(SECRET), false)
  assert.match(control.clear(), /Cleared local diagnostics log/u)
  assert.match(control.show(10), /No diagnostic entries recorded/u)
})

test('a second sessionTelemetry backend makes local diagnostics skip with a warning', async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-diagnostics-conflict-'))
  const warnings: string[] = []
  const logger = { warn: (...args: unknown[]) => warnings.push(args.map(String).join(' ')) }
  class ExistingBackend extends Service {
    constructor(ctx: Context) {
      super(ctx, 'sessionTelemetry')
    }
  }
  const ctx = new Context()
  t.after(async () => {
    await ctx.fiber.dispose()
    rmSync(home, { recursive: true, force: true })
  })
  await ctx.use(ExistingBackend)
  const control = registerDiagnostics(ctx, resolveConfig({}), logger, { dshHome: home, cwd: home })
  assert.equal(control.isActive(), false)
  assert.match(control.statusText(), /skipped: another sessionTelemetry backend is mounted/u)
  assert.ok(warnings.some(line => line.includes('another sessionTelemetry backend')))
})

test('diagnostics command reports disabled and validates subcommands', () => {
  const disabled = diagnosticsCommand('', undefined, '/tmp')
  assert.equal(disabled.kind, 'error')
  assert.match(disabled.kind === 'error' ? disabled.text : '', /Diagnostics plugin is disabled/u)
  const control: DiagnosticsControl = {
    isActive: () => true,
    statusText: () => 'status block',
    show: limit => `show ${String(limit)}`,
    clear: () => 'cleared',
    exportTo: (target, cwd) => `export ${target} from ${cwd}`,
  }
  const status = diagnosticsCommand('', control, '/workspace')
  assert.deepEqual(status, { kind: 'success', text: 'status block' })
  assert.deepEqual(diagnosticsCommand('show 5', control, '/workspace'), { kind: 'success', text: 'show 5' })
  assert.deepEqual(diagnosticsCommand('show', control, '/workspace'), { kind: 'success', text: 'show 20' })
  assert.deepEqual(diagnosticsCommand('clear', control, '/workspace'), { kind: 'success', text: 'cleared' })
  assert.deepEqual(diagnosticsCommand('export out.jsonl', control, '/workspace'), { kind: 'success', text: 'export out.jsonl from /workspace' })
  assert.equal(diagnosticsCommand('show abc', control, '/workspace').kind, 'error')
  assert.equal(diagnosticsCommand('show 0', control, '/workspace').kind, 'error')
  assert.equal(diagnosticsCommand('export', control, '/workspace').kind, 'error')
  assert.equal(diagnosticsCommand('clear extra', control, '/workspace').kind, 'error')
  assert.equal(diagnosticsCommand('nope', control, '/workspace').kind, 'error')
})

test('formatDiagnosticEvent renders the bounded event fields', () => {
  const formatted = formatDiagnosticEvent({
    ...sampleEvent(TEST_TIME),
    provider: 'deepseek',
    model: 'deepseek-chat',
    status: 503,
    turn: 1,
    step: 2,
    retry: 3,
    maxRetries: 5,
    outcome: 'error',
    session: 'abc123',
    message: 'failed',
  })
  assert.match(formatted, /ERROR tool\/result tool=edit provider=deepseek model=deepseek-chat outcome=error code=FS_EDIT_NOT_FOUND error=FsError status=503 turn=1 step=2 retry=3\/5 session=abc123 message=failed/u)
})
