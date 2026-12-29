/**
 * `/open` link extraction and the platform opener: scheme validation, prose
 * punctuation, newest-link selection and the per-platform command.
 * @module dsh-pi/test/links
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  MAX_OPEN_URL_CHARS,
  extractLinks,
  isOpenableUrl,
  lastSessionLink,
  openerCommandFor,
} from '../src/terminal/chat/workspace/links.ts'

function event(seq: number, type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { seq, type, data, time: 0 } as unknown as SessionEvent
}

function message(type: string, text: string, seq = 1): SessionEvent {
  return type === 'user/message'
    ? event(seq, type, { content: [{ type: 'text', text }] })
    : event(seq, type, { message: { content: [{ type: 'text', text }] } })
}

test('extractLinks keeps http(s) URLs in reading order', () => {
  assert.deepEqual(
    extractLinks('see https://example.com/a?b=1 and http://second.test/x#frag'),
    ['https://example.com/a?b=1', 'http://second.test/x#frag'],
  )
  assert.deepEqual(extractLinks('HTTPS://Upper.Example/Path'), ['HTTPS://Upper.Example/Path'])
})

test('extractLinks trims prose punctuation but keeps balanced parentheses', () => {
  assert.deepEqual(extractLinks('Visit https://example.com/x.'), ['https://example.com/x'])
  assert.deepEqual(extractLinks('(see https://example.com/x)'), ['https://example.com/x'])
  assert.deepEqual(extractLinks('“https://example.com/x”'), ['https://example.com/x'])
  assert.deepEqual(extractLinks('见 https://example.com/x。'), ['https://example.com/x'])
  assert.deepEqual(
    extractLinks('https://en.wikipedia.org/wiki/Foo_(bar)'),
    ['https://en.wikipedia.org/wiki/Foo_(bar)'],
  )
  assert.deepEqual(extractLinks('https://example.com/a), next'), ['https://example.com/a'])
})

test('extractLinks refuses non-http schemes and oversized URLs', () => {
  assert.deepEqual(extractLinks('file:///etc/passwd'), [])
  assert.deepEqual(extractLinks('javascript:alert(1)'), [])
  assert.deepEqual(extractLinks('ftp://example.com/x'), [])
  const long = `https://example.com/${'x'.repeat(MAX_OPEN_URL_CHARS)}`
  assert.deepEqual(extractLinks(long), [])
})

test('isOpenableUrl requires an absolute http(s) URL with a host', () => {
  assert.equal(isOpenableUrl('https://example.com/x'), true)
  assert.equal(isOpenableUrl('http://localhost:8080/'), true)
  assert.equal(isOpenableUrl('http://'), false)
  assert.equal(isOpenableUrl('file:///tmp/x'), false)
  assert.equal(isOpenableUrl('javascript:alert(1)'), false)
  assert.equal(isOpenableUrl(''), false)
  assert.equal(isOpenableUrl(`https://example.com/${'x'.repeat(MAX_OPEN_URL_CHARS)}`), false)
})

test('lastSessionLink prefers the newest event and its last link', () => {
  const events = [
    message('user/message', 'older https://old.example/x', 1),
    message('assistant/message', 'newer https://new.example/a then https://new.example/b', 2),
  ]
  assert.equal(lastSessionLink(events), 'https://new.example/b')
})

test('lastSessionLink scans tool results and skips link-free events', () => {
  const events = [
    message('assistant/message', 'no link here', 1),
    event(2, 'tool/result', { message: { content: [{ type: 'text', text: 'Fetched https://docs.example/page' }] } }),
    event(3, 'turn/end', { turn: 1 }),
  ]
  assert.equal(lastSessionLink(events), 'https://docs.example/page')
  assert.equal(lastSessionLink([]), undefined)
  assert.equal(lastSessionLink([message('assistant/message', 'nothing', 1)]), undefined)
})

test('lastSessionLink reads only text parts', () => {
  const events = [event(1, 'assistant/message', {
    message: {
      content: [
        { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{"url":"https://ignored.example"}' },
        { type: 'text', text: 'answer https://kept.example/x' },
      ],
    },
  })]
  assert.equal(lastSessionLink(events), 'https://kept.example/x')
})

test('lastSessionLink ignores reasoning blocks', () => {
  const events = [event(1, 'assistant/message', {
    message: { content: [{ type: 'reasoning', text: 'consider https://ignored.example/x' }] },
  })]
  assert.equal(lastSessionLink(events), undefined)
})

test('openerCommandFor names the platform command without invoking a shell on Windows', () => {
  assert.deepEqual(openerCommandFor('darwin', 'https://a.test'), { command: 'open', args: ['https://a.test'] })
  assert.deepEqual(openerCommandFor('win32', 'https://a.test/?a=1&b=%TEMP%'), {
    command: 'rundll32.exe',
    args: ['url.dll,FileProtocolHandler', 'https://a.test/?a=1&b=%TEMP%'],
  })
  assert.deepEqual(openerCommandFor('linux', 'https://a.test'), { command: 'xdg-open', args: ['https://a.test'] })
})
