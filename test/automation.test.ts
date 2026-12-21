import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { ChatAutomation, type TurnCompletion } from '../src/terminal/chat/automation.ts'
import { parseSchedule } from '../src/terminal/chat/automation-time.ts'

/** Drive time and the live DSH turn boundary independently. */
class Chat {
  time = Date.UTC(2028, 0, 1)
  session = {}
  ready = true
  sent: string[] = []
  notices: string[] = []
  ends: TurnCompletion[] = []
  turn = 0
  alarms = new Map<() => void, number>()
  automation = new ChatAutomation({
    session: () => this.session,
    ready: () => this.ready,
    send: text => this.send(text),
    notice: text => this.notices.push(text),
    onTurnEnd: result => this.ends.push(result),
    clock: {
      now: () => this.time,
      after: (delay, fire) => {
        this.alarms.set(fire, this.time + delay)
        return () => this.alarms.delete(fire)
      },
    },
  })

  advance(ms = 0): void {
    const target = this.time + ms
    let ticks = 0
    for (;;) {
      const next = [...this.alarms].sort((a, b) => a[1] - b[1])[0]
      if (!next || next[1] > target) break
      assert.ok(++ticks < 50, 'timer spun without a user or turn event')
      this.time = next[1]
      this.alarms.delete(next[0])
      next[0]()
    }
    this.time = target
  }

  event(type: string, data: object): void {
    const surface = type.endsWith('/message') || type === 'tool/result'
    this.automation.observe({ type, time: this.time, data, ...surface ? { surfaceOp: 'append' } : {} } as SessionEvent)
  }

  send(text: string): void {
    this.sent.push(text)
    this.start()
  }

  start(): void {
    this.event('turn/start', { turn: ++this.turn })
    this.event('user/message', { source: { kind: 'user' } })
  }

  complete(text = 'Completed a step'): void {
    this.event('assistant/message', { turn: this.turn, message: { content: [{ type: 'text', text }] } })
    this.event('turn/end', { turn: this.turn, reason: { kind: 'completed' } })
  }

  fail(code: string, providerRetryAfterMs?: number): void {
    this.event('turn/end', { turn: this.turn, reason: { kind: 'error', error: { code, providerRetryAfterMs } } })
  }

  measure(changes: Record<string, unknown> = {}, usedTools = true): void {
    if (usedTools) this.event('tool/result', { turn: this.turn, message: { isError: false } })
    this.complete(`Measured.\nAUTORESEARCH ${JSON.stringify({
      metric: 'latency (ms)', direction: 'min', baseline: 10, candidate: 8,
      experiment: 'batch reads', validation: 'reference output matches', verified: true, decision: 'keep', ...changes,
    })}`)
  }
}

test('local wall clock rolls forward; ISO respects the explicit offset; invalid dates are never normalized', () => {
  const now = new Date(2028, 0, 10, 18, 25, 1).getTime()
  assert.deepEqual(parseSchedule('at 8:02 next day', now, undefined), { due: new Date(2028, 0, 11, 8, 2).getTime(), prompt: 'next day' })
  assert.deepEqual(parseSchedule('18:25:02 soon', now, undefined), { due: now + 1000, prompt: 'soon' })
  assert.deepEqual(parseSchedule('2028-02-29T13:45:10.555+02:00 inspect', now, undefined), { due: Date.UTC(2028, 1, 29, 11, 45, 10, 555), prompt: 'inspect' })
  assert.deepEqual(parseSchedule('at 2028-12-01 13:45 inspect', now, undefined), { due: new Date(2028, 11, 1, 13, 45).getTime(), prompt: 'inspect' })
  assert.deepEqual(parseSchedule('after 1h20m0.5s first\nsecond', now, undefined), { due: now + 4_800_500, prompt: 'first\nsecond' })
  for (const bad of ['at 24:30 x', '25:61 x', 'at 5s x', 'in 13:45 x', '0m x', '-1h x', '5m', '0.01 x', '2028-02-30T03:01Z x', '2022-06-01T01:02Z past']) {
    assert.ok('error' in parseSchedule(bad, now, undefined), bad)
  }
})

test('one-shots list by deadline, support cancellation and hold for an explicit wake; equal deadlines preserve order', () => {
  const chat = new Chat()
  const auto = chat.automation
  auto.command('schedule', ' in 2m later ')
  auto.command('schedule', '1s /exit')
  auto.command('schedule', '1s !not-a-shell')
  auto.command('schedule', '20ms first')
  assert.match(auto.command('schedule', 'list').text!, /#4 .*first\n#2 .*\/exit\n#3 .*!not-a-shell\n#1 .*later/u)
  assert.equal(auto.command('schedule', 'cancel #4').kind, 'success')
  assert.equal(auto.command('schedule', 'cancel 4').kind, 'error')
  assert.match(auto.status().schedule, /3 pending/u)
  chat.ready = false
  chat.advance(120_000)
  assert.deepEqual(chat.sent, [])
  assert.equal(chat.alarms.size, 0)
  chat.ready = true
  auto.wake()
  chat.advance()
  assert.deepEqual(chat.sent, ['/exit'])
  auto.wake()
  chat.advance(5000)
  assert.deepEqual(chat.sent, ['/exit'])
  chat.complete()
  chat.advance()
  assert.deepEqual(chat.sent, ['/exit', '!not-a-shell'])
  assert.equal(auto.pending, true)
  auto.command('schedule', 'cancel all')
  chat.fail('NETWORK')
  chat.advance(5000)
  assert.deepEqual(chat.sent, ['/exit', '!not-a-shell'])
  assert.equal(auto.pending, false)
})

test('long deadlines survive the Node timer cap and session change or disposal invalidates all unsent jobs', () => {
  const chat = new Chat()
  chat.automation.command('schedule', '30d future')
  chat.advance(30 * 86_400_000 - 1)
  assert.deepEqual(chat.sent, [])
  chat.advance(1)
  assert.deepEqual(chat.sent, ['future'])
  for (const swap of [true, false]) {
    const another = new Chat()
    another.automation.command('schedule', '1ms old session')
    another.automation.command('loop', 'armed')
    if (swap) another.session = {}
    else another.automation.dispose()
    another.advance(1000)
    assert.deepEqual(another.sent, [])
    assert.equal(another.automation.pending, false)
    assert.equal(another.automation.command('schedule', '1m new').kind, 'error')
  }
})

test('enqueue carries caller metadata into turn completion callbacks with the final answer', () => {
  const chat = new Chat()
  const meta = { id: 'evt-1', source: 'feishu' }
  assert.equal(chat.automation.enqueue('检查磁盘', meta), true)
  chat.advance()
  assert.deepEqual(chat.sent, ['检查磁盘'])
  chat.complete('磁盘正常')
  assert.deepEqual(chat.ends, [{ outcome: 'completed', answer: '磁盘正常', turn: 1, meta }])

  assert.equal(chat.automation.enqueue('再次检查', { id: 'evt-2', source: 'feishu' }), true)
  chat.advance()
  chat.fail('NETWORK')
  assert.equal(chat.ends.length, 2)
  assert.equal(chat.ends[1]?.outcome, 'error')
  assert.deepEqual(chat.ends[1]?.meta, { id: 'evt-2', source: 'feishu' })
})

test('reset scheduling uses a live provider hint measured from the event, never policy backoff or expired hints', () => {
  const chat = new Chat()
  const reset = () => chat.automation.command('schedule', 'reset check')
  assert.equal(reset().kind, 'error')
  chat.event('llm/retry', { failure: { code: 'RATE_LIMIT' }, delayMs: 50 })
  assert.equal(reset().kind, 'error')
  chat.fail('NETWORK', 3000)
  assert.equal(reset().kind, 'error')
  chat.fail('RATE_LIMIT', 3000)
  chat.advance(500)
  assert.equal(reset().kind, 'success')
  chat.advance(2499)
  assert.deepEqual(chat.sent, [])
  chat.advance(1)
  assert.deepEqual(chat.sent, ['check'])
  assert.equal(reset().kind, 'error')
  chat.event('llm/retry', { failure: { status: 429, providerRetryAfterMs: 2500 }, delayMs: 20 })
  assert.equal(reset().kind, 'success')
  chat.complete()
  chat.advance(2499)
  assert.deepEqual(chat.sent, ['check'])
  chat.advance(1)
  assert.deepEqual(chat.sent, ['check', 'check'])
})

test('a user turn triggers a promptless loop, subsequent user turns do not consume the loop budget', () => {
  const chat = new Chat()
  chat.automation.command('loop', '2')
  chat.advance(5000)
  assert.deepEqual(chat.sent, [])
  chat.start()
  chat.complete()
  chat.ready = false
  chat.start()
  chat.advance(2000)
  assert.deepEqual(chat.sent, [])
  chat.complete()
  chat.ready = true
  chat.automation.wake()
  chat.advance()
  assert.match(chat.sent[0]!, /Continue the current user task/u)
  chat.complete()
  chat.advance(1500)
  chat.complete()
  chat.advance(1500)
  assert.equal(chat.sent.length, 2)
  assert.equal(chat.automation.pending, false)
})

test('due one-shots take priority without consuming loop rounds; off cancels subsequent sends', () => {
  const chat = new Chat()
  const auto = chat.automation
  assert.equal(auto.command('loop', '0 work').kind, 'error')
  auto.command('loop', '3 work')
  auto.command('schedule', '20ms one-shot')
  chat.advance(1000)
  assert.deepEqual(chat.sent, ['work'])
  chat.complete()
  chat.advance(1000)
  assert.deepEqual(chat.sent, ['work', 'one-shot'])
  chat.complete()
  chat.advance(1000)
  assert.deepEqual(chat.sent, ['work', 'one-shot', 'work'])
  auto.command('loop', 'off')
  chat.complete()
  chat.advance(1000)
  assert.deepEqual(chat.sent, ['work', 'one-shot', 'work'])
  assert.match(auto.status().loop, /off/u)
})

test('blocked, interrupted, failed, empty and completed loops do not automatically retry', () => {
  for (const final of ['blocked', 'interrupted', 'error', 'aborted', 'max-tokens', '', 'done\nLOOP_DONE']) {
    const chat = new Chat()
    chat.automation.command('loop', 'work')
    chat.advance()
    if (final === 'error') chat.fail('UNKNOWN')
    else if (!final || final.includes('LOOP_DONE')) chat.complete(final)
    else chat.event('turn/end', { turn: chat.turn, reason: { kind: final } })
    chat.advance(5000)
    assert.deepEqual(chat.sent, ['work'])
    assert.equal(chat.automation.pending, false)
  }
})

test('externally enqueued tasks wait for admission, preserve order and reject disposed chats', () => {
  const chat = new Chat()
  chat.ready = false
  assert.equal(chat.automation.enqueue('ops event one'), true)
  assert.equal(chat.automation.enqueue('ops event two'), true)
  assert.equal(chat.automation.enqueue('   '), false)
  chat.advance(1000)
  assert.deepEqual(chat.sent, [])
  chat.ready = true
  chat.automation.wake()
  chat.advance()
  assert.deepEqual(chat.sent, ['ops event one'])
  chat.complete()
  chat.advance(1000)
  assert.deepEqual(chat.sent, ['ops event one', 'ops event two'])
  chat.complete()
  assert.equal(chat.automation.pending, false)

  const swapped = new Chat()
  assert.equal(swapped.automation.enqueue('before swap'), true)
  swapped.session = {}
  assert.equal(swapped.automation.enqueue('after swap'), false)
  assert.equal(swapped.automation.pending, false)
  swapped.automation.dispose()
  assert.equal(swapped.automation.enqueue('after dispose'), false)
})

test('a discarded or synchronously rejected admission releases the slot without retries', () => {
  for (const discarded of [true, false]) {
    const chat = new Chat()
    chat.send = text => {
      chat.sent.push(text)
      if (!discarded) throw new Error('denied')
      chat.automation.discarded(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }))
    }
    chat.automation.command('loop', 'work')
    chat.automation.command('schedule', '1s next')
    chat.advance(5000)
    assert.deepEqual(chat.sent, ['work', 'next'])
    assert.equal(chat.automation.pending, false)
    assert.match(chat.notices[0]!, discarded ? /discarded/u : /denied/u)
  }
})

test('autoresearch carries forward only validated gains, counts reversions, and stops at its budget', () => {
  const chat = new Chat()
  const auto = chat.automation
  auto.command('autoresearch', 'reduce latency')
  assert.equal(auto.command('loop', 'conflict').kind, 'error')
  chat.advance()
  assert.match(chat.sent[0]!, /Goal: reduce latency[\s\S]*numeric baseline/u)
  chat.measure()
  chat.advance(1000)
  assert.match(chat.sent[1]!, /incumbent baseline is 8/u)
  chat.measure({ baseline: 8, candidate: 7, verified: false, decision: 'revert' })
  chat.advance(1000)
  assert.match(chat.sent[2]!, /incumbent baseline is 8/u)
  chat.measure({ baseline: 8, candidate: 9, decision: 'revert' })
  chat.advance(1000)
  assert.equal(chat.sent.length, 3)
  assert.equal(auto.pending, false)
  assert.match(auto.command('autoresearch', 'status').text!, /10 → 8 · 1\/3 kept/u)
  auto.command('autoresearch', '')
  chat.advance()
  assert.match(chat.sent[3]!, /iteration 4/u)
  auto.command('autoresearch', 'off')
  chat.measure({ baseline: 8, candidate: 5 })
  chat.advance(1000)
  assert.equal(chat.sent.length, 4)
  auto.command('autoresearch', 'clear')
  assert.doesNotMatch(auto.command('autoresearch', 'status').text!, /latency/u)
  assert.equal(auto.command('autoresearch', '').kind, 'error')
})

test('autoresearch stops on unmeasured claims, invalid results, a changed baseline, or an unsafe decision', () => {
  for (const invalid of ['no tools', 'bad JSON', 'no metric', 'drift', 'unsafe keep', 'stop']) {
    const chat = new Chat()
    chat.automation.command('autoresearch', '5 goal')
    chat.advance()
    chat.measure()
    chat.advance(1000)
    if (invalid === 'no tools') chat.measure({ baseline: 8, candidate: 7 }, false)
    if (invalid === 'bad JSON') chat.complete('AUTORESEARCH {')
    if (invalid === 'no metric') chat.measure({ baseline: 8, candidate: null })
    if (invalid === 'drift') chat.measure({ baseline: 11 })
    if (invalid === 'unsafe keep') chat.measure({ baseline: 8, candidate: 7, verified: false })
    if (invalid === 'stop') chat.complete('AUTORESEARCH STOP')
    chat.advance(1000)
    assert.equal(chat.sent.length, 2, invalid)
    assert.match(chat.notices[0]!, /stopped/u)
    assert.match(chat.automation.command('autoresearch', 'status').text!, /1\/1 kept/u)
    assert.equal(chat.automation.pending, false)
  }
})
