/**
 * Declarative trigger matching, ordering, reply policy and prompt template
 * rendering with packaged/overlaid static prompt assets.
 * @module dsh-pi/test/triggers
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { InboundTask } from '../src/tasks.ts'
import {
  describeTriggers,
  evaluateTriggers,
  matchesTriggerWhen,
  renderTriggerTemplate,
  triggerTemplateValues,
  type TriggerRuleConfig,
} from '../src/triggers.ts'

function task(overrides: Partial<InboundTask> = {}): InboundTask {
  return {
    id: 'notif-1',
    source: 'notify-websocket',
    prompt: 'GPU 温度 95 度',
    title: 'GPU 温度告警',
    level: 'warning',
    tags: ['ops', 'gpu'],
    mentions: ['dsh-pi'],
    metadata: { event: 'notify.push', chatId: 'oc_ops', chatType: 'group', host: 'node-1', retries: 2 },
    replyTo: { kind: 'notify', requestId: 'req-1' },
    receivedAt: '2026-12-21T00:00:00.000Z',
    ...overrides,
  }
}

test('matches every condition field with OR inside lists and AND across fields', () => {
  const message = task()
  assert.equal(matchesTriggerWhen({
    sources: ['webhook', 'notify-websocket'],
    events: ['notify.push'],
    levels: ['warning', 'error'],
    tagsAny: ['missing', 'gpu'],
    tagsAll: ['ops', 'gpu'],
    mentionsAny: ['dsh-pi'],
    chatIds: ['oc_ops'],
    chatTypes: ['group'],
    titleContains: 'gpu 温度',
    promptContains: '95',
    idPrefix: 'notif-',
    metadata: { host: 'node-1', retries: '2' },
  }, message), true)
  assert.equal(matchesTriggerWhen({ sources: ['feishu'] }, message), false)
  assert.equal(matchesTriggerWhen({ events: ['im.message.receive_v1'] }, message), false)
  assert.equal(matchesTriggerWhen({ levels: ['error'] }, message), false)
  assert.equal(matchesTriggerWhen({ tagsAny: ['other'] }, message), false)
  assert.equal(matchesTriggerWhen({ tagsAll: ['ops', 'missing'] }, message), false)
  assert.equal(matchesTriggerWhen({ mentionsAny: ['all'] }, message), false)
  assert.equal(matchesTriggerWhen({ chatIds: ['oc_other'] }, message), false)
  assert.equal(matchesTriggerWhen({ chatTypes: ['p2p'] }, message), false)
  assert.equal(matchesTriggerWhen({ titleContains: 'disk' }, message), false)
  assert.equal(matchesTriggerWhen({ promptContains: '磁盘' }, message), false)
  assert.equal(matchesTriggerWhen({ idPrefix: 'feishu-' }, message), false)
  assert.equal(matchesTriggerWhen({ metadata: { host: 'node-2' } }, message), false)
  assert.equal(matchesTriggerWhen({ metadata: { missing: 'x' } }, message), false)
  assert.equal(matchesTriggerWhen(undefined, message), true)
})

test('first matching enabled rule wins; ignore and default actions are respected', () => {
  const message = task()
  const rules: TriggerRuleConfig[] = [
    { id: 'disabled', enabled: false, when: { sources: ['notify-websocket'] }, action: 'ignore' },
    { id: 'ignore-warning', when: { levels: ['warning'] }, action: 'ignore' },
    { id: 'later', when: { sources: ['notify-websocket'] }, promptTemplate: 'triggers/ops-alert' },
  ]
  assert.deepEqual(evaluateTriggers(message, rules, 'enqueue'), {
    action: 'ignore',
    ruleId: 'ignore-warning',
  })
  assert.deepEqual(evaluateTriggers(task({ level: 'info' }), rules, 'enqueue'), {
    action: 'enqueue',
    ruleId: 'later',
    prompt: renderTriggerTemplate('triggers/ops-alert', task({ level: 'info' })),
  })
  assert.deepEqual(evaluateTriggers(task({ source: 'unmatched', level: 'info' }), rules, 'ignore'), { action: 'ignore' })
  assert.deepEqual(evaluateTriggers(task({ source: 'unmatched', level: 'info' }), rules, 'enqueue'), {
    action: 'enqueue',
    prompt: 'GPU 温度 95 度',
    replyTo: { kind: 'notify', requestId: 'req-1' },
  })
})

test('reply policies preserve, clear or force notify targets', () => {
  const message = task()
  const origin = evaluateTriggers(message, [{ reply: 'origin' }])
  assert.deepEqual(origin, { action: 'enqueue', ruleId: 'rule-1', replyTo: { kind: 'notify', requestId: 'req-1' } })
  const cleared = evaluateTriggers(message, [{ reply: 'none' }])
  assert.deepEqual(cleared, { action: 'enqueue', ruleId: 'rule-1', replyTo: { kind: 'none' } })
  const forced = evaluateTriggers(task({ source: 'feishu', replyTo: { kind: 'feishu', chatId: 'oc_1', messageId: 'om_1' } }), [
    { reply: 'notify' },
  ])
  assert.deepEqual(forced, { action: 'enqueue', ruleId: 'rule-1', replyTo: { kind: 'notify' } })
  const noOverride = evaluateTriggers(message, [{ promptTemplate: '' }])
  assert.deepEqual(noOverride, { action: 'enqueue', ruleId: 'rule-1' })
})

test('renders packaged and overlaid prompt templates with task variables', () => {
  const message = task()
  assert.match(String(triggerTemplateValues(message)['metadata']), /"host": "node-1"/u)
  const rendered = renderTriggerTemplate('triggers/ops-alert', message)
  assert.match(rendered, /Operations event from notify-websocket \(notify\.push\) at level warning\./u)
  assert.match(rendered, /Title: GPU 温度告警/u)
  assert.match(rendered, /GPU 温度 95 度/u)
  assert.match(rendered, /"host": "node-1"/u)
  assert.match(renderTriggerTemplate('triggers/feishu-message', task({
    source: 'feishu',
    metadata: { event: 'im.message.receive_v1', chatId: 'oc_1', chatType: 'group', userId: 'ou_1' },
  })), /chat oc_1 \(group\), sender ou_1/u)

  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-trigger-prompts-'))
  try {
    writeFileSync(join(dir, 'custom-trigger.md'), 'CUSTOM {{title}} :: {{prompt}}')
    const renderedCustom = renderTriggerTemplate('custom-trigger', message, { project: dir })
    assert.equal(renderedCustom, 'CUSTOM GPU 温度告警 :: GPU 温度 95 度')
    assert.throws(() => renderTriggerTemplate('no-such-template', message), /missing/u)
    const decision = evaluateTriggers(message, [{ id: 'custom', promptTemplate: 'custom-trigger' }], 'enqueue', { project: dir })
    assert.equal(decision.action, 'enqueue')
    if (decision.action === 'enqueue') assert.equal(decision.prompt, 'CUSTOM GPU 温度告警 :: GPU 温度 95 度')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('describeTriggers reports ids, states, reply policy and template provenance', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-trigger-desc-'))
  try {
    writeFileSync(join(dir, 'team-template.md'), 'Team {{title}}')
    const rules: TriggerRuleConfig[] = [
      { id: 'packaged', promptTemplate: 'triggers/ops-alert', reply: 'none', when: { sources: ['notify-websocket'] } },
      { id: 'project', promptTemplate: 'team-template', enabled: false },
      { action: 'ignore', reply: 'notify' },
      { id: 'missing', promptTemplate: 'does-not-exist', action: 'enqueue' },
      { id: 'bad-name', promptTemplate: '../escape' },
    ]
    const described = describeTriggers(rules, { project: dir })
    assert.equal(described.length, 5)
    assert.deepEqual(described[0], {
      index: 0,
      id: 'packaged',
      enabled: true,
      action: 'enqueue',
      when: { sources: ['notify-websocket'] },
      reply: 'none',
      promptTemplate: 'triggers/ops-alert',
      template: { source: 'packaged', path: described[0]?.template?.path },
    })
    assert.match(described[0]?.template?.path ?? '', /prompts\/triggers\/ops-alert\.md$/u)
    assert.equal(described[1]?.template?.source, 'project')
    assert.equal(described[1]?.template?.path, join(dir, 'team-template.md'))
    assert.equal(described[1]?.enabled, false)
    assert.equal(described[2]?.id, 'rule-3')
    assert.equal(described[2]?.action, 'ignore')
    assert.equal(described[2]?.reply, 'notify')
    assert.equal(described[3]?.template?.source, 'missing')
    assert.equal(described[4]?.template?.source, 'missing')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
