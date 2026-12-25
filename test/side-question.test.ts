/**
 * `/btw` side question: conversation tail, prompt shape and one-shot stream
 * collection including usage and failure finishes.
 * @module dsh-pi/test/side-question
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  MAX_CONTEXT_CHARS,
  SIDE_QUESTION_SYSTEM,
  askSideQuestion,
  buildSideQuestionPrompt,
  recentConversation,
  type SideQuestionStreamer,
} from '../src/terminal/chat/session/side-question.ts'

function event(seq: number, type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { seq, type, data, time: 0 } as unknown as SessionEvent
}

function user(text: string, source: Record<string, unknown> = { kind: 'user' }, seq = 1): SessionEvent {
  return event(seq, 'user/message', { content: [{ type: 'text', text }], source })
}

function assistant(text: string, seq = 2): SessionEvent {
  return event(seq, 'assistant/message', { turn: 1, step: 1, message: { content: [{ type: 'text', text }] }, stream: [] })
}

function streamer(chunks: readonly StreamChunk[], capture?: (options: GenerateOptions) => void): SideQuestionStreamer {
  return {
    stream(options) {
      capture?.(options)
      return (async function* () {
        for (const chunk of chunks) yield chunk
      })()
    },
  }
}

test('recentConversation keeps user and assistant text only', () => {
  const events = [
    user('Fix the footer', { kind: 'user' }, 1),
    assistant('The footer now shows tokens', 2),
    user('injected goal context', { kind: 'plugin', plugin: 'goal' }, 3),
    event(4, 'tool/result', { message: { content: [{ type: 'text', text: 'tool output' }] } }),
    event(5, 'assistant/message', { message: { content: [{ type: 'reasoning', text: 'thinking' }] } }),
  ]
  assert.equal(
    recentConversation(events),
    'You: Fix the footer\nAssistant: The footer now shows tokens',
  )
})

test('recentConversation collapses whitespace and caps from the newest side', () => {
  assert.equal(recentConversation([user('  line one\n\tline two  ')]), 'You: line one line two')
  const events = Array.from({ length: 20 }, (_, index) => user(`message ${String(index)}`, { kind: 'user' }, index))
  const text = recentConversation(events, 60)
  assert.ok(text.length <= 60)
  assert.match(text, /message 19$/u)
  assert.doesNotMatch(text, /message 0/u)
  assert.equal(recentConversation([]), '')
  assert.equal(recentConversation(events, 1), '')
})

test('buildSideQuestionPrompt names the context it has', () => {
  assert.equal(
    buildSideQuestionPrompt('', 'What is a harness?'),
    'Side question (no conversation context yet):\n\nWhat is a harness?',
  )
  const prompt = buildSideQuestionPrompt('You: hi', 'Why?')
  assert.match(prompt, /^Conversation so far \(most recent last\):\n\nYou: hi\n\nSide question:\n\nWhy\?$/u)
})

test('askSideQuestion collects text and usage on the requested route', async () => {
  let seen: GenerateOptions | undefined
  const answer = await askSideQuestion(streamer([
    { type: 'text-delta', index: 0, text: 'Use ' },
    { type: 'reasoning-delta', index: 0, text: 'ignored' },
    { type: 'text-delta', index: 0, text: '`/btw`.' },
    { type: 'usage', usage: { inputTokens: 12, outputTokens: 3 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ], options => { seen = options }), { provider: 'p', model: 'm', reasoningEffort: undefined }, 'How?', {
    conversation: 'You: hi',
  })
  assert.equal(answer.text, 'Use `/btw`.')
  assert.deepEqual(answer.usage, { inputTokens: 12, outputTokens: 3 })
  assert.equal(seen?.provider, 'p')
  assert.equal(seen?.model, 'm')
  assert.equal(seen?.system, SIDE_QUESTION_SYSTEM)
  assert.equal(seen?.tools, undefined, 'the side call sends no tool schemas')
  const message = seen?.messages[0]
  assert.equal(message?.role, 'user')
  const content = message?.content as { type: string, text: string }[]
  assert.match(content[0]?.text ?? '', /You: hi/u)
  assert.match(content[0]?.text ?? '', /How\?/u)
})

test('askSideQuestion reports error and aborted finishes', async () => {
  await assert.rejects(askSideQuestion(streamer([
    { type: 'finish', reason: { kind: 'error', failure: { message: 'rate limited', code: 'RATE_LIMIT' } } },
  ]), { provider: 'p', model: 'm' }, 'q'), /rate limited/u)
  await assert.rejects(askSideQuestion(streamer([
    { type: 'finish', reason: { kind: 'aborted', failure: { message: 'cancelled', code: 'ABORTED' } } },
  ]), { provider: 'p', model: 'm' }, 'q'), /aborted/u)
})

test('askSideQuestion returns empty text when the model says nothing', async () => {
  const answer = await askSideQuestion(streamer([{ type: 'finish', reason: { kind: 'stop' } }]), { provider: 'p', model: 'm' }, 'q')
  assert.equal(answer.text, '')
  assert.equal(answer.usage, undefined)
  assert.equal(MAX_CONTEXT_CHARS > 0, true)
})
