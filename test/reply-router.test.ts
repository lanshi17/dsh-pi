/**
 * ReplyRouter: kind dispatch, best-effort error containment and reply text.
 * @module dsh-pi/test/reply-router
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTaskReplyText, ReplyRouter } from '../src/reply-router.ts'
import type { InboundTask } from '../src/tasks.ts'

function task(replyTo?: InboundTask['replyTo']): InboundTask {
  return {
    id: 'evt-1',
    source: 'feishu',
    prompt: '检查磁盘',
    title: '运维告警',
    receivedAt: new Date(0).toISOString(),
    ...replyTo === undefined ? {} : { replyTo },
  }
}

test('routes completions to a registered kind and reports missing handlers', async () => {
  const calls: string[] = []
  const router = new ReplyRouter()
  router.register('feishu', (request) => { calls.push(`${request.task.id}:${request.outcome}:${request.answer}`) })
  const feishu = await router.reply({
    task: task({ kind: 'feishu', chatId: 'oc_1', messageId: 'om_1' }),
    outcome: 'completed',
    answer: '磁盘正常',
  })
  assert.deepEqual(feishu, { routed: true, kind: 'feishu' })
  assert.deepEqual(calls, ['evt-1:completed:磁盘正常'])
  assert.deepEqual(await router.reply({ task: task(), outcome: 'completed', answer: '' }), { routed: false, kind: 'none' })
  const unhandled = await router.reply({ task: task({ kind: 'notify' }), outcome: 'completed', answer: '' })
  assert.equal(unhandled.routed, false)
  assert.equal(unhandled.kind, 'notify')
})

test('contains handler failures and logs without throwing', async () => {
  const warnings: unknown[] = []
  const router = new ReplyRouter({ logger: { warn: (_message, detail) => warnings.push(detail) } })
  router.register('feishu', () => { throw new Error('network down') })
  const result = await router.reply({
    task: task({ kind: 'feishu', chatId: 'oc_1' }),
    outcome: 'error',
    answer: '',
  })
  assert.equal(result.routed, false)
  assert.equal(result.kind, 'feishu')
  assert.match(result.error ?? '', /network down/u)
  assert.equal(warnings.length, 1)
})

test('builds reply text for completed and stopped tasks', () => {
  assert.equal(buildTaskReplyText({ task: task(), outcome: 'completed', answer: '磁盘正常' }), '运维告警\n\n磁盘正常')
  assert.equal(buildTaskReplyText({ task: task(), outcome: 'completed', answer: '  ' }), '运维告警\n\nTask completed.')
  assert.equal(buildTaskReplyText({ task: task(), outcome: 'error', answer: '部分输出' }), '运维告警\n\nTask stopped: error\n\n部分输出')
})
