/**
 * The attachment prompt editor, driven through real key input: paste
 * conversion, atomic deletion, stable numbering, clipboard image probes,
 * held-input replay, undo and draft restoration. Every test drives the
 * editor exactly the way the terminal does — key sequences in, buffer and
 * rendered rows out — so a regression in the stock-editing interplay fails
 * here, not in the user's session.
 * @module dsh-pi/test/attachment-editor
 */

import assert from 'node:assert/strict'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { expandPasteSubmission } from '../src/terminal/chat/composer/paste-attachments.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { TUI, visibleWidth } from '#omp-tui'
import { AttachmentEditor, readPastedImageFile } from '../src/terminal/chat/composer/attachment-editor.ts'
import { createPalette, editorTheme } from '../src/terminal/core/theme.ts'

/** Minimal terminal double: the editor only needs dimensions and a write sink. */
function fakeTerminal(): { write(data: string): void, columns: number, rows: number } {
  return {
    columns: 80,
    rows: 24,
    write(): void {},
  }
}

function createEditor(options: { vim?: boolean } = {}): { editor: AttachmentEditor } {
  const ui = new TUI(fakeTerminal() as never, false)
  const theme = editorTheme(createPalette(false))
  return { editor: new AttachmentEditor(ui, theme, { frame: 'none', vim: options.vim ?? false }) }
}

const TWENTY_LINES = Array.from({ length: 20 }, (_, index) => `line ${index}`).join('\n')
const PASTE_MARK = '[200~'
const PASTE_END = '[201~'

function paste(editor: AttachmentEditor, text: string): void {
  editor.handleInput(`${PASTE_MARK}${text}${PASTE_END}`)
}

test('draft masking happens before wrapping, cursor highlighting and attachment preview', () => {
  const { editor } = createEditor()
  editor.focused = true
  const secret = 'sk-proj-' + 'testvalue'.repeat(5)
  paste(editor, `check ${secret}`)
  editor.handleInput('\x1b[D')
  const position = editor.getCursor()
  const rendered = editor.render(18).join('')
  assert.match(rendered, /•{6}/u)
  assert.doesNotMatch(rendered, /testval|sk-proj/u)
  assert.equal(editor.getText(), `check ${secret}`)
  assert.deepEqual(editor.getCursor(), position)
  editor.setText('password="still typing')
  assert.doesNotMatch(editor.render(64).join(''), /still typing/u)
  editor.setText('')
  paste(editor, `token=unusual-password\n${TWENTY_LINES}`)
  assert.doesNotMatch(editor.render(110).join(''), /unusual-password/u)
  assert.deepEqual(editor.pasteStore.ids, [1])
})

function walkTo(editor: AttachmentEditor, col: number): void {
  editor.handleInput('\x01')
  let guard = 0
  while (editor.getCursor().col < col && guard < 400) {
    guard += 1
    editor.handleInput('\x1b[C')
  }
}

test('short pastes insert inline without creating attachments', () => {
  const { editor } = createEditor()
  paste(editor, 'hello world')
  assert.equal(editor.getText(), 'hello world')
  assert.equal(editor.pasteStore.ids.length, 0)
  paste(editor, 'one\r\n\ttwo')
  assert.equal(editor.getText(), 'hello worldone\n    two')
  assert.deepEqual(editor.pasteStore.ids, [])
  editor.handleInput('\x1f')
  assert.equal(editor.getText(), 'hello world')
})

test('short pastes strip terminal control bytes before rendering', () => {
  const { editor } = createEditor()
  paste(editor, 'safe\u001b]52;c;c2VjcmV0\x07pwned')
  assert.equal(editor.getText(), 'safepwned')
  assert.ok(!editor.render(80).some(row => row.includes('\u001b]52')), 'no OSC reaches the terminal frame')
})

test('clearing the editor drops attachment payloads', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  assert.deepEqual(editor.pasteStore.ids, [1])
  editor.setText('')
  assert.deepEqual(editor.pasteStore.ids, [], 'Ctrl+C cannot leave payload behind')
  paste(editor, '[paste #1 · 20 lines]')
  let submitted = ''
  editor.onSubmit = value => { submitted = value }
  editor.handleInput('\r')
  assert.equal(submitted, '[paste #1 · 20 lines]', 'only the typed reference is submitted')
  const expansion = expandPasteSubmission(editor.displayRewrite(submitted), editor.pasteStore)
  assert.deepEqual(expansion.parts, [], 'no cleared payload can ride along')
})

test('multi-line pastes collapse into a numbered attachment', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  assert.match(editor.getText(), /^\[paste #1 /)
  assert.equal(editor.pasteStore.ids.length, 1)
  assert.equal(editor.pasteStore.get(1)?.kind, 'text')
  const pasted = editor.pasteStore.get(1)
  assert.ok(pasted?.kind === 'text')
  assert.equal(pasted.text, TWENTY_LINES, 'payload is verbatim')
  assert.equal(editor.getDisplayText(), '[paste #1 · 20 lines]')
})

test('large single-line pastes collapse too', () => {
  const { editor } = createEditor()
  paste(editor, 'x'.repeat(1500))
  assert.match(editor.getText(), /^\[paste #1 /)
  assert.equal(editor.pasteStore.ids.length, 1)
})

test('custom thresholds keep large pastes inline', () => {
  const { editor } = createEditor()
  editor.pasteThresholds = { chars: 5000, lines: 100 }
  paste(editor, TWENTY_LINES)
  assert.equal(editor.getText(), TWENTY_LINES)
  assert.equal(editor.pasteStore.ids.length, 0)
})

test('backspace deletes a marker atomically and drops the payload', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x7f')
  assert.equal(editor.getText(), '')
  assert.equal(editor.pasteStore.ids.length, 0)
})

test('forward delete at a marker start removes it atomically', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x01')
  editor.handleInput('\x04')
  assert.equal(editor.getText(), '')
  assert.equal(editor.pasteStore.ids.length, 0)
})

test('numbering is stable: deleting the first attachment keeps later ids', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.handleInput('x')
  paste(editor, TWENTY_LINES)
  // Delete the FIRST marker: home, walk past it, backspace.
  const firstWidth = editor.getText().indexOf('x')
  walkTo(editor, firstWidth)
  editor.handleInput('\x7f')
  assert.equal(editor.getText().startsWith('x'), true)
  assert.match(editor.getDisplayText(), /paste #2 · 20 lines/, 'the survivor keeps its id')
  assert.deepEqual(editor.pasteStore.ids, [2])
})

test('numbering never reuses ids within a message', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x7f')
  paste(editor, TWENTY_LINES)
  assert.match(editor.getDisplayText(), /paste #2 ·/, 'the second paste takes the next id, never 1')
})

test('mixed paste and image kinds share one stable numbering', async () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.clipboardProbe = async () => ({ data: new Uint8Array(3000), mimeType: 'image/png', width: 100, height: 100 })
  await editor.pasteClipboard()
  paste(editor, TWENTY_LINES)
  assert.ok(editor.getDisplayText().includes('[paste #1 · 20 lines]'))
  assert.ok(editor.getDisplayText().includes('[image #2 · 100×100'))
  assert.ok(editor.getDisplayText().includes('[paste #3 · 20 lines]'))
  // Delete the first (text) marker: the survivors keep their ids and kinds.
  const firstEnd = editor.getText().indexOf('[paste #2')
  walkTo(editor, firstEnd)
  editor.handleInput('\x7f')
  assert.deepEqual(editor.pasteStore.ids, [2, 3])
  assert.ok(editor.getDisplayText().includes('[image #2 · 100×100'), 'image keeps its id')
  assert.ok(editor.getDisplayText().includes('[paste #3 · 20 lines]'), 'second paste keeps its id')
})

test('new ids keep climbing after a mid-message deletion', () => {
  const { editor } = createEditor()
  for (let n = 0; n < 3; n += 1) {
    paste(editor, TWENTY_LINES)
    editor.handleInput('x')
  }
  // Delete the middle marker (#2).
  const secondEnd = editor.getText().indexOf('x', editor.getText().indexOf('x') + 1)
  walkTo(editor, secondEnd)
  editor.handleInput('\x7f')
  assert.deepEqual(editor.pasteStore.ids, [1, 3])
  paste(editor, TWENTY_LINES)
  assert.deepEqual(editor.pasteStore.ids, [1, 3, 4], 'the next id continues the sequence')
})

test('cursor movement snaps across markers instead of entering them', () => {
  const { editor } = createEditor()
  editor.handleInput('ab')
  paste(editor, TWENTY_LINES)
  editor.handleInput('cd')
  editor.handleInput('\x01')
  const positions: number[] = []
  for (let i = 0; i < 5; i += 1) {
    positions.push(editor.getCursor().col)
    editor.handleInput('\x1b[C')
  }
  const markerEnd = 2 + '[paste #1 +020 lines]'.length
  assert.deepEqual(positions.slice(0, 3), [0, 1, 2])
  assert.equal(positions[3], markerEnd, 'the cursor jumps the whole marker in one step')
})

test('a wrapped marker stays on one row even when adjacent text touches both ends', () => {
  const { editor } = createEditor()
  editor.handleInput('before')
  paste(editor, TWENTY_LINES)
  editor.handleInput('after')
  const rows = editor.render(24)
  assert.ok(rows.some(row => row.includes('[paste #1 · 20 lines]')))
  assert.ok(rows.every(row => visibleWidth(row) <= 24))
  assert.equal(editor.getDisplayText(), 'before[paste #1 · 20 lines]after')
})

test('multiline line and cursor caches track edits across line boundaries and undo', () => {
  const { editor } = createEditor()
  editor.setText('one\ntwo\nthree')
  assert.deepEqual(editor.getLines(), ['one', 'two', 'three'])
  assert.deepEqual(editor.getCursor(), { line: 2, col: 5 })

  editor.handleInput('Z')
  assert.equal(editor.getText(), 'one\ntwo\nthreeZ')
  assert.deepEqual(editor.getLines(), ['one', 'two', 'threeZ'])
  assert.deepEqual(editor.getCursor(), { line: 2, col: 6 })
  editor.handleInput('\x1f')
  assert.equal(editor.getText(), 'one\ntwo\nthree')
  assert.deepEqual(editor.getLines(), ['one', 'two', 'three'])

  editor.handleInput('\x01')
  editor.handleInput('\x1b[A')
  editor.handleInput('\x1b[A')
  assert.deepEqual(editor.getCursor(), { line: 0, col: 0 })
  editor.handleInput('X')
  assert.equal(editor.getText(), 'Xone\ntwo\nthree')
  assert.deepEqual(editor.getLines(), ['Xone', 'two', 'three'])
  assert.deepEqual(editor.getCursor(), { line: 0, col: 1 })

  // Delete the line break at the end of the first line, then undo it.
  for (let i = 0; i < 3; i += 1) editor.handleInput('\x1b[C')
  editor.handleInput('\x1b[3~')
  assert.equal(editor.getText(), 'Xonetwo\nthree')
  assert.deepEqual(editor.getLines(), ['Xonetwo', 'three'])
  assert.deepEqual(editor.getCursor(), { line: 0, col: 4 })
  editor.handleInput('\x1f')
  assert.equal(editor.getText(), 'Xone\ntwo\nthree')
  assert.deepEqual(editor.getLines(), ['Xone', 'two', 'three'])
  assert.deepEqual(editor.getCursor(), { line: 0, col: 4 })

  // Backspace at the start of line 1 joins it onto line 0.
  editor.setText('aa\nbb\ncc')
  editor.handleInput('\x01')
  editor.handleInput('\x1b[A')
  editor.handleInput('\x1b[A')
  editor.handleInput('\x1b[B')
  assert.deepEqual(editor.getCursor(), { line: 1, col: 0 })
  editor.handleInput('\x7f')
  assert.equal(editor.getText(), 'aabb\ncc')
  assert.deepEqual(editor.getLines(), ['aabb', 'cc'])
  assert.deepEqual(editor.getCursor(), { line: 0, col: 2 })
})

test('Up at the start of a draft without history preserves undo', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x01')
  editor.handleInput('\x1b[A')
  editor.handleInput('\x1f')
  assert.equal(editor.getText(), '')
  assert.deepEqual(editor.pasteStore.ids, [])
})

test('a paste in vim normal mode lands in insert and typing continues', () => {
  const { editor } = createEditor({ vim: true })
  assert.equal(editor.vimMode, 'normal')
  paste(editor, 'hello')
  assert.equal(editor.vimMode, 'insert', 'the paste switches modes like the vim contract requires')
  editor.handleInput(' world')
  assert.equal(editor.getText(), 'hello world')
})

test('vim-mode x deletes a marker atomically through replayed keys', () => {
  const { editor } = createEditor({ vim: true })
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x1b')
  // `0` jumps to the line start (the marker's first column); `x` is the vim
  // forward-delete — the stock delete key, replayed through the vim layer.
  editor.handleInput('0')
  editor.handleInput('x')
  assert.equal(editor.getText(), '')
  assert.equal(editor.pasteStore.ids.length, 0)
})

test('undo restores text and the sweep reconciles the payload store', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x1f')
  assert.equal(editor.getText(), '', 'undo removes the marker insertion')
  assert.equal(editor.pasteStore.ids.length, 0, 'the payload goes with it')
})

test('kill-line deletion drops payloads through the same sweep', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x15')
  assert.equal(editor.getText(), '')
  assert.equal(editor.pasteStore.ids.length, 0)
})

test('clipboard image probe attaches image payloads with dimensions', async () => {
  const { editor } = createEditor()
  editor.clipboardProbe = async () => ({ data: new Uint8Array(3000), mimeType: 'image/png', width: 1920, height: 1080 })
  await editor.pasteClipboard()
  const payload = editor.pasteStore.get(1)
  assert.equal(payload?.kind, 'image')
  assert.equal(editor.getDisplayText(), '[image #1 · 1920×1080]')
})

test('Ctrl+V probes the clipboard and reports empty probes', async () => {
  const { editor } = createEditor()
  const notices: string[] = []
  editor.onPasteNotice = notice => notices.push(notice.kind)
  editor.clipboardProbe = async () => undefined
  editor.handleInput('\x16')
  // The key fires the probe without exposing it; microtask-drain twice so
  // the probe promise and its `finally` continuation both settle.
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(notices, ['empty'])
  assert.equal(editor.getText(), '', 'nothing inserts for an empty clipboard')
})

test('an empty bracketed paste probes the clipboard image', async () => {
  const { editor } = createEditor()
  editor.clipboardProbe = async () => ({ data: new Uint8Array(100), mimeType: 'image/png' })
  paste(editor, '')
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(editor.pasteStore.get(1)?.kind, 'image')
})

test('input typed during a probe is held and replayed in order', async () => {
  const { editor } = createEditor()
  const { promise, resolve } = Promise.withResolvers<{ data: Uint8Array; mimeType: string }>()
  editor.clipboardProbe = () => promise
  let submitted: string | undefined
  editor.onSubmit = value => { submitted = value }
  const probe = editor.pasteClipboard()
  editor.handleInput('\r')
  assert.equal(submitted, undefined, 'Enter waits for the image to land')
  resolve({ data: new Uint8Array(100), mimeType: 'image/png' })
  await probe
  await Promise.resolve()
  assert.match(submitted ?? '', /paste #1/, 'the submission carries the attached image marker')
})

test('Ctrl+V falls back to editable text and Enter waits for it', async () => {
  const { editor } = createEditor({ vim: true })
  editor.clipboardProbe = async () => '第一行\r\nsecond'
  let submitted: string | undefined
  editor.onSubmit = text => { submitted = text }
  editor.handleInput('\x16')
  editor.handleInput('!')
  editor.handleInput('\r')
  assert.equal(submitted, undefined)
  await Promise.resolve()
  assert.equal(submitted, '第一行\nsecond!')
})

test('draft previews are bounded, sanitized and removed with their markers', () => {
  const { editor } = createEditor()
  editor.focused = true
  paste(editor, `\x1b]52;c;bad\x07第一行很长很长很长很长\r\n${TWENTY_LINES}`)
  paste(editor, TWENTY_LINES)
  const rows = editor.render(40)
  assert.ok(rows[0]?.includes('paste #1') && rows[0].includes('paste #2'))
  assert.ok(rows[1]?.includes('第一行'))
  assert.ok(rows.slice(0, 6).every(row => visibleWidth(row) <= 40))
  assert.doesNotMatch(rows.join(''), /\x1b\]52|line 5/u)
  assert.doesNotMatch(editor.render(30)[0]!, /#1/u)
  editor.handleInput('\x7f')
  assert.match(editor.render(30)[0]!, /#1/u)
  editor.handleInput('\x7f')
  assert.doesNotMatch(editor.render(40).join(''), /第一行|╭/u)
})

test('a client-only screenshot path over SSH explains how to transfer the image', () => {
  const { editor } = createEditor()
  editor.requestRemotePaste = () => assert.fail('a path is not an explicit read')
  const notices: string[] = []
  editor.onPasteNotice = notice => notices.push(notice.kind)
  paste(editor, '/definitely/not/here.png')
  assert.deepEqual(notices, ['remote-path'])
  assert.equal(editor.getText(), '')
})

test('split bracketed frames across input chunks reassemble', () => {
  const { editor } = createEditor()
  editor.handleInput(`${PASTE_MARK}hel`)
  editor.handleInput('lo wor')
  editor.handleInput(`ld${PASTE_END}`)
  assert.equal(editor.getText(), 'hello world')
})

test('text around the paste frame routes normally', () => {
  const { editor } = createEditor()
  editor.handleInput(`ab${PASTE_MARK}cd${PASTE_END}ef`)
  assert.equal(editor.getText(), 'abcdef')
})

test('pasted image file paths attach the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-paste-'))
  try {
    // A minimal valid PNG header; the reader only checks bytes and extension.
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c626001000000050001a5f645400000000049454e44ae426082', 'hex')
    const file = join(dir, 'shot.png')
    writeFileSync(file, png)
    const { editor } = createEditor()
    paste(editor, file)
    const payload = editor.pasteStore.get(1)
    assert.equal(payload?.kind, 'image')
    assert.match(editor.getDisplayText(), /^\[image #1 · /)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a missing pasted image path falls back to inline text', () => {
  const { editor } = createEditor()
  paste(editor, '/definitely/not/here.png')
  assert.equal(editor.getText(), '/definitely/not/here.png')
  assert.equal(editor.pasteStore.ids.length, 0)
})

test('readPastedImageFile refuses a FIFO without opening it', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-fifo-'))
  try {
    const fifo = join(dir, 'pipe.png')
    assert.equal(spawnSync('mkfifo', [fifo]).status, 0)
    assert.deepEqual(readPastedImageFile(fifo, ''), { kind: 'error', reason: 'unreadable' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readPastedImageFile reports unsupported and oversized inputs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-paste-'))
  try {
    const textFile = join(dir, 'notes.txt')
    writeFileSync(textFile, 'hello')
    assert.deepEqual(readPastedImageFile(textFile, ''), { kind: 'error', reason: 'unsupported' })
    assert.deepEqual(readPastedImageFile(join(dir, 'missing.png'), ''), { kind: 'error', reason: 'missing' })
    const empty = join(dir, 'empty.png')
    writeFileSync(empty, '')
    assert.deepEqual(readPastedImageFile(empty, ''), { kind: 'error', reason: 'unreadable' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('image references keep compact metadata and stable numbers', () => {
  const { editor } = createEditor()
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c626001000000050001a5f645400000000049454e44ae426082', 'hex')
  editor.attachPayload({ kind: 'image', data: png.toString('base64'), mediaType: 'image/png', width: 1, height: 1 })
  assert.equal(editor.getDisplayText(), '[image #1 · 1×1]')
  assert.ok(editor.render(60).some(row => row.includes('[image #1 · 1×1]')))
})

test('display and buffer widths stay equal so the cursor never drifts', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  assert.equal(editor.getText().length, editor.getDisplayText().length)
  const { editor: chars } = createEditor()
  paste(chars, 'x'.repeat(1500))
  assert.equal(chars.getText().length, chars.getDisplayText().length)
})

test('rendered rows carry the display labels, never raw payload content', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  const rows = editor.render(60).map(line => line.replace(/\x1b\[[0-9;]*m/gu, ''))
  assert.ok(rows[0]?.includes('[paste #1 · 20 lines]'))
  assert.ok(!rows.some(row => row.includes('line 5')), 'payload lines never render')
})

test('a failed handoff restores the submitted attachment payload', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  let submitted = ''
  editor.onSubmit = value => { submitted = value }
  editor.handleInput('\r')
  assert.deepEqual(editor.pasteStore.ids, [1], 'the payload is parked for the handoff')
  editor.setText(submitted)
  editor.restoreSubmissionAttachments()
  assert.equal(editor.pasteStore.get(1)?.kind, 'text', 'the restored draft can resolve its marker')
})

test('payload restoration replaces the parked submission set exactly', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.onSubmit = () => {}
  editor.handleInput('\r')
  paste(editor, `${TWENTY_LINES}\nfresh`)
  editor.restoreSubmissionAttachments()
  assert.deepEqual(editor.pasteStore.ids, [1], 'the failed submission set is restored exactly')
  editor.handleInput('x')
  assert.deepEqual(editor.pasteStore.ids, [], 'ordinary reconciliation drops the now-unreferenced old payload')
})

test('a fresh attachment typed during handoff survives submission settlement', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.onSubmit = () => editor.parkDraft()
  editor.handleInput('\r')
  paste(editor, `${TWENTY_LINES}\nfresh`)
  editor.settleSubmissionAttachments()
  assert.deepEqual(editor.pasteStore.ids, [1])
  assert.deepEqual(editor.pasteStore.get(1), { kind: 'text', text: `${TWENTY_LINES}\nfresh` })
  assert.equal(editor.getDisplayText(), '[paste #1 · 21 lines]')
})

test('history browsing preserves a draft attachment round trip', () => {
  const { editor } = createEditor()
  editor.addToHistory('older prompt')
  paste(editor, TWENTY_LINES)
  assert.deepEqual(editor.pasteStore.ids, [1])
  // History navigation only takes over Up at column zero on the first visual
  // line; pastes leave the cursor after the marker.
  editor.handleInput('\x01')
  editor.handleInput('\x1b[A')
  assert.equal(editor.getText(), 'older prompt', 'up recalls history')
  editor.handleInput('\x1b[B')
  assert.match(editor.getText(), /^\[paste #1 /, 'down restores the draft marker')
  assert.equal(editor.pasteStore.get(1)?.kind, 'text', 'down also restores the payload')
})

test('a restored draft keeps attachments editable', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  let value = ''
  editor.onSubmit = submission => { value = submission }
  editor.handleInput('\r')
  // Failure path: the channel restores the draft verbatim.
  editor.setText(value)
  editor.handleInput('x')
  assert.deepEqual(editor.pasteStore.ids, [1], 'the payload survives the restore')
  // And the marker is still atomic: delete it with one backspace.
  walkTo(editor, '[paste #1 +020 lines]'.length)
  editor.handleInput('\x7f')
  assert.equal(editor.getText(), 'x')
  assert.equal(editor.pasteStore.ids.length, 0)
})

test('submission expands markers through the payload store', () => {
  const { editor } = createEditor()
  editor.handleInput('look ')
  paste(editor, TWENTY_LINES)
  let submitted = ''
  editor.onSubmit = value => { submitted = value }
  editor.handleInput('\r')
  // The channel contract: the submitted text is the stock buffer form,
  // rewriteable to display form through the editor.
  assert.match(submitted, /\[paste #1 \+020 lines\]/)
  assert.equal(editor.displayRewrite(submitted), 'look [paste #1 · 20 lines]')
})

test('Vim insert sessions undo as one change', () => {
  const { editor } = createEditor({ vim: true })
  editor.handleInput('i')
  for (const char of 'hello') editor.handleInput(char)
  editor.handleInput('\x1b')
  assert.equal(editor.getText(), 'hello')
  editor.handleInput('u')
  assert.equal(editor.getText(), '', 'one undo reverts the whole insert session')
})

test('undo restores a deleted attachment payload', () => {
  const { editor } = createEditor()
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x7f')
  assert.equal(editor.getText(), '')
  assert.deepEqual(editor.pasteStore.ids, [])
  editor.handleInput('\x1f')
  assert.match(editor.getText(), /^\[paste #1 /)
  assert.equal(editor.pasteStore.get(1)?.kind, 'text')
  assert.equal(editor.getDisplayText(), '[paste #1 · 20 lines]')
})

test('raw LF inserts a newline instead of submitting', () => {
  const { editor } = createEditor()
  const submissions: string[] = []
  editor.onSubmit = value => { submissions.push(value) }
  editor.handleInput('first')
  editor.handleInput('\n')
  editor.handleInput('second')
  assert.equal(editor.getText(), 'first\nsecond')
  assert.deepEqual(submissions, [])
  editor.handleInput('\r')
  assert.deepEqual(submissions, ['first\nsecond'])
})

test('history recall from a first-line column preserves the draft attachment', () => {
  const { editor } = createEditor()
  editor.addToHistory('older prompt')
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x01')
  editor.handleInput('\x1b[C')
  editor.handleInput('\x1b[A')
  assert.equal(editor.getText(), 'older prompt')
  editor.handleInput('\x1b[B')
  assert.match(editor.getText(), /^\[paste #1 /)
  assert.equal(editor.pasteStore.get(1)?.kind, 'text')
})

test('Vim history steps preserve and restore draft attachments', () => {
  const { editor } = createEditor({ vim: true })
  editor.addToHistory('older prompt')
  paste(editor, TWENTY_LINES)
  editor.handleInput('\x1b')
  editor.handleInput('k')
  assert.equal(editor.getText(), 'older prompt')
  editor.handleInput('j')
  assert.match(editor.getText(), /^\[paste #1 /)
  assert.equal(editor.pasteStore.get(1)?.kind, 'text')
})

test('Vim append dot-repeat, Replace backspace and submit reset work', () => {
  const { editor } = createEditor({ vim: true })
  for (const key of ['i', 'a', 'b', 'c', '\x1b', '0', 'x', 'a', 'X', '\x1b', '.']) editor.handleInput(key)
  assert.equal(editor.getText(), 'bXXc')

  editor.setText('abc')
  for (const key of ['0', 'R', 'X', '\x7f', '\x1b']) editor.handleInput(key)
  assert.equal(editor.getText(), 'abc', 'Replace backspace restores the overwritten grapheme')

  editor.setText('')
  editor.handleInput('d')
  editor.handleInput('\r')
  editor.handleInput('i')
  editor.handleInput('ok')
  assert.equal(editor.getText(), 'ok', 'a pending operator does not survive submit')
})

test('Vim command-line colon opens slash input', () => {
  const { editor } = createEditor({ vim: true })
  editor.handleInput(':')
  assert.equal(editor.vimMode, 'insert')
  assert.equal(editor.getText(), '/')
})

test('Ctrl+V repeat and release do not trigger extra clipboard reads', async () => {
  const { editor } = createEditor()
  let probes = 0
  editor.clipboardProbe = async () => {
    probes += 1
    return 'x'
  }
  editor.handleInput('\x1b[118;5u')
  editor.handleInput('\x1b[118;5:2u')
  editor.handleInput('\x1b[118;5:3u')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(probes, 1)
  assert.equal(editor.getText(), 'x')
})
