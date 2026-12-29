/**
 * Pending queue viewing and re-editing helpers.
 * @module dsh-pi/test/queue
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import { createUserMessage, type ContentBlock, type MessageSource } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import { PendingQueueComponent } from '../src/terminal/components/layout/queue.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { expandPasteSubmission } from '../src/terminal/chat/composer/paste-attachments.ts'
import { PasteAttachmentStore } from '../src/terminal/chat/composer/paste-attachments.ts'
import {
  editableQueueText,
  lastQueuedUserMessage,
  mergeRecalledBlocks,
  queuedPreviewText,
  queuedUserMessages,
  recalledQueueDraft,
  recalledExtraBlocks,
  recalledMarkerKinds,
} from '../src/terminal/chat/session/queue.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'

function user(text: string, source: MessageSource = { kind: 'user' }): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source,
  }) as UserMessage
}

function attachedPrompt(): UserMessage {
  const context = [
    '<attachment id="1" type="image" media="image/png" size="1 KB">Image #1 is vision input 1 in this message.</attachment>',
    '',
    '<attachment id="2" type="paste" size="2 lines">',
    'PASTED BODY',
    '</attachment>',
  ].join('\n')
  const content: ContentBlock[] = [
    { type: 'text', text: 'inspect [image #1 · 4×4] and [paste #2 · 2 lines]' },
    { type: 'text', text: context },
    {
      type: 'image',
      attachment: {
        attachmentId: 'attachment-1' as never,
        mediaType: 'image/png',
        bytes: 100,
        width: 4,
        height: 4,
      },
    },
  ]
  return createUserMessage({ content, source: { kind: 'user' } }) as UserMessage
}

test('queuedUserMessages lists user work steering-first and ignores injected context', () => {
  const steer = user('steer me')
  const follow = user('after turn')
  const injected = user('injected', { kind: 'system-prompt' })
  const inbox = { nextStep: [injected, steer], nextTurn: [follow] }
  const entries = queuedUserMessages(inbox)
  assert.deepEqual(entries.map(entry => [entry.target, entry.text]), [
    ['next-step', 'steer me'],
    ['next-turn', 'after turn'],
  ])
  assert.deepEqual(lastQueuedUserMessage(inbox)?.text, 'steer me')
  assert.deepEqual(lastQueuedUserMessage({ nextStep: [], nextTurn: [follow] })?.text, 'after turn')
  assert.equal(lastQueuedUserMessage({ nextStep: [injected], nextTurn: [] }), undefined)
})

test('queued previews stay on one line and hide attachment context', () => {
  const message = attachedPrompt()
  assert.equal(editableQueueText(message.content), 'inspect [image #1 · 4×4] and [paste #2 · 2 lines]')
  assert.equal(queuedPreviewText('first\n\nsecond\tline'), 'first ↵ second line')
  assert.equal(queuedPreviewText('abcdefghij', 6), 'abcde…')
  assert.equal(queuedPreviewText('short', 6), 'short')
})

test('recalled queues keep their order ahead of the existing draft', () => {
  assert.equal(recalledQueueDraft([], 'draft'), 'draft')
  assert.equal(recalledQueueDraft(['one', 'two'], ''), 'one\n\ntwo')
  assert.equal(recalledQueueDraft(['one', 'two'], 'draft'), 'one\n\ntwo\n\ndraft')
  assert.equal(recalledQueueDraft(['one', '  '], ' draft '), 'one\n\n draft ')
})

test('recalled attachments survive only while their markers remain in the edited text', () => {
  const original = attachedPrompt()
  const extras = recalledExtraBlocks(original.content)
  assert.equal(extras.length, 2)
  assert.deepEqual([...recalledMarkerKinds(extras).entries()], [[1, 'image'], [2, 'paste']])

  const preserved = mergeRecalledBlocks(
    [{ type: 'text', text: 'edited [image #1 · 4×4]' }],
    extras,
  )
  assert.equal(preserved.length, 3, 'the kept attachment context and image block ride along')
  const context = preserved.find(block => block.type === 'text' && block.text.includes('<attachment'))
  assert.ok(context !== undefined && context.type === 'text')
  assert.match(context.text, /id="1"/u)
  assert.doesNotMatch(context.text, /id="2"/u)
  assert.ok(preserved.some(block => block.type === 'image'))

  const plain = mergeRecalledBlocks([{ type: 'text', text: 'rewritten without markers' }], extras)
  assert.deepEqual(plain, [{ type: 'text', text: 'rewritten without markers' }])

  const expansion = expandPasteSubmission('keep [paste #2 · 2 lines]', new PasteAttachmentStore(), recalledMarkerKinds(extras))
  assert.equal(expansion.text, 'keep [paste #2 · 2 lines]')
  assert.deepEqual(expansion.parts, [])
  const missing = expandPasteSubmission('keep [paste #2 · 2 lines]', new PasteAttachmentStore())
  assert.match(missing.text, /attachment missing/u)
})

test('PendingQueueComponent renders grouped rows and the edit hint', () => {
  const palette = createPalette(false)
  const empty = new PendingQueueComponent(() => [], palette)
  assert.deepEqual(empty.render(80), [])

  const component = new PendingQueueComponent(() => [
    { target: 'next-step', text: 'steer now' },
    { target: 'next-turn', text: 'later [attachment]' },
  ], palette)
  const en = component.render(80).join('\n')
  assert.match(en, /steering steer now/u)
  assert.match(en, /after turn later \[attachment\]/u)
  assert.match(en, /Alt\+Up to edit/u)
  try {
    setLocale('zh')
    const zh = component.render(80).join('\n')
    assert.match(zh, /引导 steer now/u)
    assert.match(zh, /回合后 later \[attachment\]/u)
    assert.match(zh, /Alt\+Up 编辑/u)
  } finally {
    setLocale('en')
  }
})

test('PendingQueueComponent keeps narrow rows inside the terminal width', () => {
  const component = new PendingQueueComponent(() => [
    { target: 'next-step', text: 'steer now' },
  ], createPalette(false))
  for (const width of [4, 8, 12]) {
    for (const row of component.render(width)) {
      assert.ok(visibleWidth(row) <= width, `row overflows width ${String(width)}: ${JSON.stringify(row)}`)
    }
  }
})
