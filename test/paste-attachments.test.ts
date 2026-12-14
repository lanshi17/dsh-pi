/**
 * Clipboard attachment model: thresholds, marker expansion, payload stores,
 * clipboard probes and pasted-path detection. The editor-driving seams are
 * covered in `attachment-editor.test.ts`; these pin the pure model the
 * channel and the editor share.
 * @module dsh-pi/test/paste-attachments
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_PASTE_THRESHOLDS,
  PasteAttachmentStore,
  clipboardIsLocal,
  decodeAttachmentUri,
  expandPasteSubmission,
  imagePasteMeta,
  pasteAttachmentContext,
  pasteLinesMeta,
  pastedImagePath,
  shouldCollapsePaste,
} from '../src/terminal/chat/paste-attachments.ts'

test('paste collapse thresholds: inline inside, collapsed past either bound', () => {
  assert.equal(shouldCollapsePaste('hello world'), false)
  assert.equal(shouldCollapsePaste('x'.repeat(1000)), false, 'exactly at the char bound stays inline')
  assert.equal(shouldCollapsePaste('x'.repeat(1001)), true)
  const ten = Array.from({ length: 10 }, () => 'x').join('\n')
  const eleven = Array.from({ length: 11 }, () => 'x').join('\n')
  assert.equal(shouldCollapsePaste(ten, { chars: 1000, lines: 10 }), false)
  assert.equal(shouldCollapsePaste(eleven, { chars: 1000, lines: 10 }), true)
  assert.equal(shouldCollapsePaste('one\ntwo'), true)
  assert.equal(shouldCollapsePaste('one\rtwo'), true)
  assert.equal(shouldCollapsePaste('one\r\ntwo', { chars: 1000, lines: 2 }), false)
  // Custom thresholds apply.
  assert.equal(shouldCollapsePaste('one\ntwo', { chars: 1000, lines: 1 }), true)
  assert.equal(shouldCollapsePaste('x'.repeat(2000), { chars: 2000, lines: 10 }), false)
  assert.equal(DEFAULT_PASTE_THRESHOLDS.chars, 1000)
  assert.equal(DEFAULT_PASTE_THRESHOLDS.lines, 1)
  assert.equal(pasteLinesMeta('a\r\nb\rc'), '3 lines')
})

test('metadata labels: line counts and image dimensions', () => {
  assert.equal(pasteLinesMeta('one'), '1 line')
  assert.equal(pasteLinesMeta('one\ntwo'), '2 lines')
  assert.equal(pasteLinesMeta(Array.from({ length: 128 }, () => 'x').join('\n')), '128 lines')
  assert.equal(imagePasteMeta(1920, 1080, 100), '1920×1080')
  assert.equal(imagePasteMeta(undefined, undefined, 2048), '2 KB')
  assert.equal(imagePasteMeta(undefined, undefined, 3 * 1024 * 1024), '3.0 MB')
})

test('payload store: stable ids, removal without renumbering, reset', () => {
  const store = new PasteAttachmentStore()
  const first = store.add({ kind: 'text', text: 'a' })
  const second = store.add({ kind: 'text', text: 'b' })
  assert.equal(first, 1)
  assert.equal(second, 2)
  store.remove(1)
  assert.deepEqual(store.ids, [2], 'removal never renumbers survivors')
  const third = store.add({ kind: 'text', text: 'c' })
  assert.equal(third, 3, 'ids are not reused within a message')
  store.reset()
  assert.equal(store.add({ kind: 'text', text: 'd' }), 1, 'a new message restarts numbering')
})

test('expansion resolves references and carries payloads once each', () => {
  const store = new PasteAttachmentStore()
  store.add({ kind: 'text', text: 'full pasted body' })
  store.add({ kind: 'image', data: 'AAAA', mediaType: 'image/png', width: 2, height: 2 })
  const expansion = expandPasteSubmission('look [paste #1 · 1 line] and [image #2 · 2×2] end', store)
  assert.equal(
    expansion.text,
    'look [paste #1 · 1 line] and [image #2 · 2×2] end',
  )
  assert.deepEqual(expansion.parts.map(part => [part.id, part.payload.kind]), [[1, 'text'], [2, 'image']])
  // Repeated references resolve to one payload entry.
  const twice = expandPasteSubmission('[paste #1 · 1 line] again [paste #1 · 1 line]', store)
  assert.equal(twice.parts.length, 1)
})

test('expansion tolerates padding spaces inside display markers', () => {
  const store = new PasteAttachmentStore()
  store.add({ kind: 'text', text: 'body' })
  const expansion = expandPasteSubmission('[paste #1 · 1 line  ] end', store)
  assert.equal(expansion.parts.length, 1)
  assert.equal(expansion.text, '[paste #1 · 1 line  ] end')
})

test('expansion degrades missing payloads to a visible note', () => {
  const store = new PasteAttachmentStore()
  const expansion = expandPasteSubmission('gone [paste #3 · 9 lines] here', store)
  assert.equal(expansion.text, 'gone [paste #3 — attachment missing] here')
  assert.equal(expansion.parts.length, 0)
})

test('paste context carries complete text payloads verbatim', () => {
  const store = new PasteAttachmentStore()
  const body = 'line one\nline two\n  indented\n</attachment> tricky'
  store.add({ kind: 'text', text: body })
  store.add({ kind: 'image', data: 'AAAA', mediaType: 'image/png' })
  const expansion = expandPasteSubmission('[paste #1 · 4 lines][image #2 · 1 KB]', store)
  const context = pasteAttachmentContext(expansion.parts)
  assert.ok(context.includes(body), 'the pasted body survives verbatim')
  assert.ok(context.startsWith('<attachment id="1" type="paste" size="4 lines">'))
  assert.ok(!context.includes('AAAA'), 'image bytes never ride the text context')
})

test('client attachment URIs preserve file and code payloads safely', () => {
  const source = 'line one\r\n\tline two\n'
  assert.deepEqual(
    decodeAttachmentUri(`data:application/x-dsh-code;name=main.ts;base64,${Buffer.from(source).toString('base64')}`),
    { kind: 'code', name: 'main.ts', text: source },
  )
  assert.deepEqual(
    decodeAttachmentUri(`data:application/x-dsh-file;name=report.csv;base64,${Buffer.from([0, 255, 1]).toString('base64')}`),
    { kind: 'file', name: 'report.csv', data: Buffer.from([0, 255, 1]).toString('base64') },
  )
  assert.equal(decodeAttachmentUri(`data:application/x-dsh-code;name=../secret.ts;base64,${Buffer.from(source).toString('base64')}`), undefined)
  assert.equal(decodeAttachmentUri('data:image/png;base64,not-base64'), undefined)
})

test('clipboard locality refuses SSH sessions', () => {
  assert.equal(clipboardIsLocal({}), true)
  assert.equal(clipboardIsLocal({ SSH_CONNECTION: 'x' }), false)
  assert.equal(clipboardIsLocal({ SSH_TTY: '/dev/pts/0' }), false)
  assert.equal(clipboardIsLocal({ SSH_CLIENT: '1.2.3.4' }), false)
})

test('pasted image path detection: explicit raster paths only', () => {
  assert.equal(pastedImagePath('/tmp/shot.png'), '/tmp/shot.png')
  assert.equal(pastedImagePath('~/Desktop/shot.jpeg'), '~/Desktop/shot.jpeg')
  assert.equal(pastedImagePath('C:\\shots\\one.webp'), 'C:\\shots\\one.webp')
  assert.equal(pastedImagePath('/tmp/shot.PNG'), '/tmp/shot.PNG', 'extensions match case-insensitively')
  assert.equal(pastedImagePath('/tmp/shot.png\nmore'), undefined, 'multi-line pastes are never one path')
  assert.equal(pastedImagePath('relative/shot.png'), undefined, 'relative paths stay text')
  assert.equal(pastedImagePath('/tmp/notes.txt'), undefined)
  assert.equal(pastedImagePath('https://example.com/x.png'), undefined, 'URLs are not local paths')
  assert.equal(pastedImagePath('  /tmp/shot.png  '), '/tmp/shot.png', 'pasted whitespace trims')
})
