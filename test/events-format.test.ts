/**
 * Pure formatting for the `/events` status panel and events settings rows.
 * @module dsh-pi/test/events-format
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InboundSourceStatus } from '../src/inbound-service.ts'
import type { TaskQueueSnapshot } from '../src/tasks.ts'
import type { TriggerRuleDescription } from '../src/triggers.ts'
import {
  compactText,
  formatSourceStatus,
  formatTaskExpiry,
  formatTaskRow,
  formatTriggerConditions,
  formatTriggerRule,
  padColumn,
  taskDetailLines,
} from '../src/terminal/chat/events-format.ts'

const NOW = Date.UTC(2026, 11, 21, 0, 2, 0)

function snapshot(overrides: Partial<TaskQueueSnapshot> = {}): TaskQueueSnapshot {
  return {
    key: 'notify:req-1',
    state: 'queued',
    attempts: 0,
    expiresAt: NOW + 3_600_000,
    task: {
      id: 'notif-1',
      source: 'notify-websocket',
      prompt: 'GPU 温度 95 度\n请检查散热',
      title: 'GPU 告警',
      level: 'error',
      tags: ['ops', 'gpu'],
      mentions: ['dsh-pi'],
      metadata: { host: 'node-1' },
      replyTo: { kind: 'notify', requestId: 'req-1' },
      receivedAt: '2026-12-21T00:00:00.000Z',
    },
    ...overrides,
  }
}

test('formats trigger conditions, rule states and template provenance', () => {
  assert.equal(formatTriggerConditions(undefined, false), 'any task')
  assert.equal(formatTriggerConditions(undefined, true), '所有任务')
  assert.equal(
    formatTriggerConditions({
      sources: ['notify-websocket', 'feishu'],
      levels: ['warning', 'error'],
      tagsAny: ['ops', 'gpu'],
      tagsAll: ['ops'],
      mentionsAny: ['dsh-pi'],
      chatTypes: ['group'],
      titleContains: 'GPU',
      promptContains: '温度',
      idPrefix: 'notif-',
      metadata: { host: 'node-1', retries: '2' },
    }, false),
    'source=notify-websocket,feishu · level=warning,error · tag?=ops,gpu · tag+=ops · mention=dsh-pi · chatType=group · title~"GPU" · prompt~"温度" · id^notif- · meta.host=node-1 · meta.retries=2',
  )
  const enabled: TriggerRuleDescription = {
    index: 0,
    id: 'ops',
    enabled: true,
    action: 'enqueue',
    reply: 'origin',
    promptTemplate: 'triggers/ops-alert',
    template: { source: 'packaged', path: '/prompts/triggers/ops-alert.md' },
    when: { sources: ['notify-websocket'] },
  }
  assert.deepEqual(formatTriggerRule(enabled, false), {
    text: 'enabled · enqueue · reply=origin · template triggers/ops-alert (packaged) · source=notify-websocket',
    tone: 'accent',
  })
  const disabled = formatTriggerRule({ ...enabled, enabled: false }, true)
  assert.equal(disabled.tone, 'dim')
  assert.match(disabled.text, /^停用/u)
  const ignored = formatTriggerRule({ ...enabled, action: 'ignore' }, false)
  assert.equal(ignored.tone, 'warning')
  const missing = formatTriggerRule({
    index: 2,
    id: 'broken',
    enabled: true,
    action: 'enqueue',
    promptTemplate: 'triggers/missing',
    template: { source: 'missing' },
  }, false)
  assert.equal(missing.tone, 'error')
  assert.match(missing.text, /template missing:triggers\/missing/u)
  assert.match(missing.text, /any task/u)
})

test('formats source status rows with states, targets and warning codes', () => {
  const started: InboundSourceStatus = { kind: 'webhook', state: 'started', url: 'http://127.0.0.1:8788/hooks/notify' }
  assert.deepEqual(formatSourceStatus(started, false), {
    text: 'running · http://127.0.0.1:8788/hooks/notify',
    tone: 'success',
  })
  assert.deepEqual(formatSourceStatus({ kind: 'feishu', state: 'started', transport: 'long-connection' }, false), {
    text: 'running · long-connection',
    tone: 'success',
  })
  assert.deepEqual(formatSourceStatus({ kind: 'notify-websocket', state: 'started', host: 'notify.lanshi.dev' }, true), {
    text: '运行中 · notify.lanshi.dev',
    tone: 'success',
  })
  assert.deepEqual(formatSourceStatus({ kind: 'webhook', state: 'warning', code: 'no-secret' }, false), {
    text: 'warning · missing secret or token',
    tone: 'warning',
  })
  assert.deepEqual(formatSourceStatus({ kind: 'feishu', state: 'failed', transport: 'webhook', message: 'port in use' }, false), {
    text: 'failed · webhook · port in use',
    tone: 'error',
  })
})

test('formats task rows, expiry, compact text and details', () => {
  assert.equal(compactText('a\n\nb   c', 10), 'a b c')
  assert.equal(compactText('abcdefghijkl', 5), 'abcd…')
  assert.equal(padColumn('A', 4), 'A   ')
  assert.equal(padColumn('事件', 4), '事件 ')

  assert.equal(formatTaskExpiry(NOW + 30_000, NOW, false), 'in 1m')
  assert.equal(formatTaskExpiry(NOW + 7_200_000, NOW, false), 'in 2h')
  assert.equal(formatTaskExpiry(NOW - 1, NOW, true), '已过期')

  const queued = formatTaskRow(snapshot(), NOW, false)
  assert.equal(queued.tone, 'accent')
  assert.match(queued.text, /^queued\s+notify-websocket · GPU 告警 · notif-1 · in 1h$/u)
  const accepted = formatTaskRow(snapshot({ state: 'accepted', attempts: 2 }), NOW, true)
  assert.equal(accepted.tone, 'success')
  assert.match(accepted.text, /^已接收\s+notify-websocket · GPU 告警 · notif-1 · 重试 2 · 1 小时后$/u)

  const detail = taskDetailLines(snapshot({ state: 'accepted', attempts: 1 }), NOW, false)
  assert.match(detail[0] ?? '', /State\s+accepted · attempts 1/u)
  assert.ok(detail.some(line => line.includes('Source    notify-websocket')))
  assert.ok(detail.some(line => line.includes('Reply     notify · request req-1')))
  assert.ok(detail.includes('Prompt:'))
  assert.ok(detail.some(line => line.includes('"host": "node-1"')))
})
