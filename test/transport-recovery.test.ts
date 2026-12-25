/**
 * Transport failure classification and extended slow-backoff recovery for
 * transient TLS/socket drops (e.g. `ECONNRESET` during TLS handshake).
 *
 * @module dsh-pi/test/transport-recovery
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.ts'
import { classifyHttpFailure, classifyProviderFailure } from '../src/providers/stream.ts'
import { queueWaitDelayMs, recoveryDelayMs, registerTransportRecovery } from '../src/providers/transport-recovery.ts'
import type { TransportRecoveryNotice } from '../src/shared/contracts/events.ts'
import { createFakeContext } from './helpers.ts'

test('classifyProviderFailure marks TLS ECONNRESET and fetch errors as retryable TRANSPORT with full cause chain', () => {
  const tlsError = Object.assign(
    new Error('Client network socket disconnected before secure TLS connection was established'),
    { code: 'ECONNRESET' },
  )
  const wrapped = new TypeError('fetch failed', { cause: tlsError })
  const failure = classifyProviderFailure(wrapped, false)
  assert.equal(failure.code, 'TRANSPORT')
  assert.match(failure.message, /fetch failed/u)
  assert.match(failure.message, /TLS connection/u)
  assert.match(failure.message, /ECONNRESET/u)

  const timedOut = Object.assign(new Error('connect timed out'), { code: 'UND_ERR_CONNECT_TIMEOUT' })
  assert.equal(classifyProviderFailure(new TypeError('fetch failed', { cause: timedOut })).code, 'TIMEOUT')
  assert.equal(classifyProviderFailure(new Error('cancelled'), true).code, 'ABORTED')
})

test('classifyHttpFailure maps 5xx/408/429/401/400 into canonical DSH retry codes and Retry-After', () => {
  assert.equal(classifyHttpFailure(502, 'Bad Gateway').code, 'SERVER')
  assert.equal(classifyHttpFailure(504, 'Gateway Timeout').code, 'TIMEOUT')
  assert.equal(classifyHttpFailure(408, 'Request Timeout').code, 'TIMEOUT')
  assert.equal(classifyHttpFailure(401, 'Unauthorized').code, 'AUTH')
  assert.equal(classifyHttpFailure(403, 'Forbidden').code, 'AUTH')
  assert.equal(classifyHttpFailure(400, 'Bad Request').code, 'INVALID_REQUEST')
  const limited = classifyHttpFailure(429, 'Too Many Requests', 'Too Many Requests', new Headers({ 'retry-after': '3' }))
  assert.equal(limited.code, 'RATE_LIMIT')
  assert.equal(limited.providerRetryAfterMs, 3000)
})

async function runWaterfall(fake: ReturnType<typeof createFakeContext>, payload: unknown): Promise<unknown> {
  const listeners = [...(fake.listeners.get('agent/request-finish') ?? [])]
  let index = 0
  const next = async (): Promise<unknown> => {
    const listener = listeners[index++]
    if (listener === undefined) return undefined
    return listener(payload, next)
  }
  return next()
}

function finishPayload(
  agent: unknown,
  failure: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    agent,
    turn: 1,
    step: 1,
    config: { provider: 'deepseek' },
    reason: { kind: 'error', failure },
    retryPolicy: undefined,
    signal: new AbortController().signal,
    ...overrides,
  }
}

test('registerTransportRecovery retries transient TRANSPORT failures up to configured limit and emits rounded notices', async () => {
  const fake = createFakeContext()
  const config = resolveConfig({ transportRecoveryRetries: 2, transportRecoveryDelayMs: 5_000 })
  const notices: TransportRecoveryNotice[] = []
  const sleeps: number[] = []
  fake.ctx.on('dsh-pi/transport-recovery', (notice) => { notices.push(notice) })
  registerTransportRecovery(fake.ctx, config, fake.ctx.logger, {
    random: () => 0.5,
    sleep: async (delayMs) => {
      sleeps.push(delayMs)
      return true
    },
  })

  const agent = { id: 'main', session: { id: 's1' } }
  const controller = new AbortController()
  const payload = finishPayload(agent, {
      code: 'TRANSPORT',
      message: 'Connection error.: Client network socket disconnected before secure TLS connection was established (ECONNRESET)',
    }, {
      retryPolicy: { mode: 'normal' as const, maxRetries: 5, retryableCodes: ['TRANSPORT'], initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 },
      signal: controller.signal,
    })

  const first = await runWaterfall(fake, payload)
  const second = await runWaterfall(fake, payload)
  const third = await runWaterfall(fake, payload)

  assert.deepEqual(first, { kind: 'retry' })
  assert.deepEqual(second, { kind: 'retry' })
  assert.equal(third, undefined)
  assert.deepEqual(sleeps, [5_000, 10_000])
  assert.equal(notices.length, 2)
  assert.equal(notices[0]?.kind, 'transport')
  assert.equal(notices[0]?.attempt, 1)
  assert.equal(notices[1]?.attempt, 2)
  assert.equal(Number.isInteger(notices[0]?.delayMs), true)
  assert.equal(recoveryDelayMs(12_000, 1, () => 0.5), 12_000)
})

test('queueWaitDelayMs honors Retry-After, caps it, and falls back to bounded exponential backoff', () => {
  assert.equal(queueWaitDelayMs(20_000, 1, 30_000, () => 0.5, 300_000), 30_000)
  assert.equal(queueWaitDelayMs(20_000, 1, 600_000, () => 0.5, 300_000), 300_000)
  assert.equal(queueWaitDelayMs(20_000, 1, undefined, () => 0.5, 300_000), 20_000)
  assert.equal(queueWaitDelayMs(20_000, 2, undefined, () => 0.5, 300_000), 40_000)
  assert.equal(queueWaitDelayMs(20_000, 10, undefined, () => 0.5, 60_000), 60_000)
})

test('registerTransportRecovery waits out upstream queue responses and honours provider Retry-After', async () => {
  const fake = createFakeContext()
  const config = resolveConfig({ queueWaitRetries: 2, queueWaitDelayMs: 5_000, queueWaitMaxDelayMs: 60_000 })
  const notices: TransportRecoveryNotice[] = []
  const sleeps: number[] = []
  fake.ctx.on('dsh-pi/transport-recovery', (notice) => { notices.push(notice) })
  registerTransportRecovery(fake.ctx, config, fake.ctx.logger, {
    random: () => 0.5,
    sleep: async (delayMs) => {
      sleeps.push(delayMs)
      return true
    },
  })

  const agent = { id: 'main', session: { id: 's-queue' } }
  const controller = new AbortController()
  const payload = finishPayload(agent, { code: 'RATE_LIMIT', message: 'upstream queue full', status: 429, providerRetryAfterMs: 30_000 }, {
    retryPolicy: { mode: 'normal' as const, maxRetries: 5, retryableCodes: ['RATE_LIMIT', 'SERVER'], initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 },
    signal: controller.signal,
  })

  const first = await runWaterfall(fake, payload)
  const second = await runWaterfall(fake, {
    ...payload,
    reason: { kind: 'error', failure: { code: 'SERVER', message: 'server is busy' } },
  })
  const third = await runWaterfall(fake, payload)

  assert.deepEqual(first, { kind: 'retry' })
  assert.deepEqual(second, { kind: 'retry' })
  assert.equal(third, undefined)
  assert.deepEqual(sleeps, [30_000, 10_000])
  assert.equal(notices.length, 2)
  assert.equal(notices[0]?.kind, 'queue')
  assert.equal(notices[0]?.delayMs, 30_000)
  assert.equal(notices[1]?.kind, 'queue')
  assert.equal(notices[1]?.delayMs, 10_000)
})

test('registerTransportRecovery keeps queue waits separate from transport retries and cancels during a wait', async () => {
  const fake = createFakeContext()
  const config = resolveConfig({ transportRecoveryRetries: 1, transportRecoveryDelayMs: 5_000, queueWaitRetries: 1, queueWaitDelayMs: 5_000 })
  let sleeper = true
  registerTransportRecovery(fake.ctx, config, fake.ctx.logger, { sleep: async () => sleeper })
  const agent = { id: 'main', session: { id: 's-mixed' } }
  const payload = finishPayload(agent, { code: 'TRANSPORT', message: 'ECONNRESET' }, {
    retryPolicy: { mode: 'normal' as const, maxRetries: 5, retryableCodes: ['TRANSPORT', 'RATE_LIMIT'], initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 },
  })
  assert.deepEqual(await runWaterfall(fake, payload), { kind: 'retry' })
  assert.deepEqual(await runWaterfall(fake, { ...payload, reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'queued' } } }), { kind: 'retry' })
  assert.equal(await runWaterfall(fake, payload), undefined)
  assert.equal(await runWaterfall(fake, { ...payload, reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'queued' } } }), undefined)

  sleeper = false
  const cancelled = await runWaterfall(fake, { ...payload, turn: 2, reason: { kind: 'error', failure: { code: 'SERVER', message: 'busy' } } })
  assert.equal(cancelled, undefined)
})

test('registerTransportRecovery skips non-transport errors, disabled config, always-mode, and aborted signals', async () => {
  const fake = createFakeContext()
  const config = resolveConfig({ transportRecoveryRetries: 2, transportRecoveryDelayMs: 5_000 })
  registerTransportRecovery(fake.ctx, config, fake.ctx.logger, { sleep: async () => true })
  const agent = { id: 'main', session: { id: 's2' } }

  const authFail = await runWaterfall(fake, finishPayload(agent, { code: 'AUTH', message: 'invalid key' }, {
    retryPolicy: { mode: 'normal' as const, maxRetries: 5, retryableCodes: ['TRANSPORT'], initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 },
  }))
  assert.equal(authFail, undefined)

  const success = await runWaterfall(fake, {
    ...finishPayload(agent, { code: 'TRANSPORT', message: 'ECONNRESET' }),
    reason: { kind: 'stop' },
  })
  assert.equal(success, undefined, 'a successful request is never retried')

  const alwaysMode = await runWaterfall(fake, finishPayload(agent, { code: 'TRANSPORT', message: 'ECONNRESET' }, {
    turn: 1,
    step: 2,
    retryPolicy: { mode: 'always' as const, initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 },
  }))
  assert.equal(alwaysMode, undefined)

  const aborted = new AbortController()
  aborted.abort()
  const abortedResult = await runWaterfall(fake, finishPayload(agent, { code: 'TRANSPORT', message: 'ECONNRESET' }, {
    turn: 1,
    step: 3,
    signal: aborted.signal,
  }))
  assert.equal(abortedResult, undefined)
})
