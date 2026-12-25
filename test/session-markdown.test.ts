import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { renderSessionMarkdown, type SessionMarkdownMeta } from '../src/terminal/chat/session/session-markdown.ts'

function event(seq: number, type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { seq, time: seq, type, data } as unknown as SessionEvent
}

const meta: SessionMarkdownMeta = {
  sessionId: 'main',
  title: 'Refactor notes',
  cwd: '/workspace',
  createdAt: 1_700_000_000_000,
  exportedAt: 1_700_000_100_000,
}

const events: SessionEvent[] = [
  event(1, 'session/title', { title: 'Refactor notes', messageSeqs: [], source: { kind: 'model' } }),
  event(2, 'turn/start', { turn: 1 }),
  event(3, 'user/message', { content: [{ type: 'text', text: 'Fix the token bug' }], source: { kind: 'user' } }),
  event(4, 'user/message', { content: [{ type: 'text', text: 'injected goal' }], source: { kind: 'plugin', plugin: 'goal' } }),
  {
    ...event(5, 'assistant/message', {
      turn: 1,
      step: 1,
      message: { content: [{ type: 'text', text: 'Updated the meter.' }, { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{"command":"ls"}' }] },
      stream: [],
    }),
    surfaceOp: 'append',
  } as SessionEvent,
  event(6, 'tool/call', { callId: 'c1', name: 'bash', arguments: '{"command":"ls"}' }),
  event(7, 'tool/result', {
    message: { source: { callId: 'c1' }, content: [{ type: 'text', text: 'src/footer.ts' }] },
  }),
  event(8, 'turn/start', { turn: 2 }),
]

test('renderSessionMarkdown writes header, turns, messages and tool traffic', () => {
  const text = renderSessionMarkdown(events, meta)
  assert.match(text, /^# Refactor notes$/mu)
  assert.match(text, /- Session: main/u)
  assert.match(text, /- Events: 8/u)
  assert.match(text, /^## Turn 1$/mu)
  assert.match(text, /^### You\n\nFix the token bug$/mu)
  assert.match(text, /^### Assistant\n\nUpdated the meter\.$/mu)
  assert.match(text, /^### Tool call · Bash$/mu)
  assert.match(text, /```json\n\{"command":"ls"\}\n```/u)
  assert.match(text, /^### Tool result\n\n```\nsrc\/footer\.ts\n```$/mu)
  assert.doesNotMatch(text, /injected goal/u, 'plugin context is not conversation prose')
  assert.match(text, /^## Turn 2$/mu)
  assert.ok(text.endsWith('\n'))
})

test('renderSessionMarkdown hides attachment context and orphan tool calls', () => {
  const text = renderSessionMarkdown([
    {
      ...event(1, 'user/message', {
        content: [
          { type: 'text', text: 'look at this' },
          { type: 'text', text: '<attachment id="1" type="paste">secret payload</attachment>' },
        ],
        source: { kind: 'user' },
      }),
      surfaceOp: 'append',
    } as SessionEvent,
    event(2, 'tool/call', { callId: 'orphan', name: 'bash', arguments: '{}' }),
  ], meta)
  assert.match(text, /look at this/u)
  assert.doesNotMatch(text, /secret payload|attachment id/u)
  assert.doesNotMatch(text, /Tool call · Bash/u, 'orphan tool calls are filtered like live replay')
})

test('renderSessionMarkdown grows the fence past embedded backticks', () => {
  const text = renderSessionMarkdown([
    event(1, 'tool/result', {
      message: { content: [{ type: 'text', text: 'before ``` inner ``` after' }] },
    }),
  ], { ...meta, title: '' })
  assert.match(text, /^# Session main$/mu)
  assert.match(text, /````\nbefore ``` inner ``` after\n````/u)
})

test('renderSessionMarkdown reports tool errors and tolerates an empty log', () => {
  const failed = renderSessionMarkdown([
    event(1, 'tool/result', {
      message: { content: [{ type: 'text', text: 'exit 1' }] },
      error: { name: 'BashError', code: 'EXIT', reason: 'command failed' },
    }),
  ], meta)
  assert.match(failed, /^### Tool result · error\n\nBashError: EXIT: command failed$/mu)

  const empty = renderSessionMarkdown([], meta)
  assert.match(empty, /^# Refactor notes$/mu)
  assert.match(empty, /- Events: 0/u)
  assert.ok(empty.endsWith('\n'))
})
