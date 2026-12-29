/**
 * `!<command>` output buffering: bounded memory, tail-first folding.
 * @module dsh-pi/test/shell-line
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendShellOutput, EMPTY_SHELL_OUTPUT, SHELL_LINE_BUFFER_LIMIT, shellOutputRows } from '../src/terminal/chat/composer/shell-line.ts'

test('a short stream is kept verbatim', () => {
  const output = appendShellOutput(EMPTY_SHELL_OUTPUT, 'hello\nworld\n')
  assert.equal(output.text, 'hello\nworld\n')
  assert.equal(output.droppedChars, 0)
  assert.equal(output.droppedLines, 0)
  assert.deepEqual(shellOutputRows(output, 10), ['hello', 'world'])
})

test('a chatty stream stays bounded and keeps its tail', () => {
  let output = appendShellOutput(EMPTY_SHELL_OUTPUT, 'first line\n')
  for (let index = 0; index < 200_000; index += 1) {
    output = appendShellOutput(output, `line ${String(index)}\n`, 4096)
  }
  assert.ok(output.text.length <= 4096, `retained ${String(output.text.length)} characters`)
  assert.ok(output.droppedChars > 0, 'the head must be counted as dropped')
  assert.ok(output.droppedLines > 0, 'dropped whole lines must be counted')
  assert.ok(output.text.endsWith('line 199999\n'), 'the newest line survives')
  assert.equal(output.text.startsWith('line '), true, 'the retained head is a whole line, never a torn one')
})

test('a single line longer than the budget keeps a bare cut instead of the whole stream', () => {
  const output = appendShellOutput(EMPTY_SHELL_OUTPUT, 'x'.repeat(5000), 100)
  assert.equal(output.text.length, 100)
  assert.equal(output.text, 'x'.repeat(100))
  assert.equal(output.droppedChars, 4900)
  assert.equal(output.droppedLines, 0)
})

test('rows fold tail-first: the head yields, the result lines stay', () => {
  const text = Array.from({ length: 20 }, (_, index) => `row ${String(index)}`).join('\n') + '\n'
  const rows = shellOutputRows(appendShellOutput(EMPTY_SHELL_OUTPUT, text), 4)
  assert.equal(rows.length, 4, 'the elision marker shares the row budget')
  assert.equal(rows[0], '… +17 earlier lines')
  assert.deepEqual(rows.slice(1), ['row 17', 'row 18', 'row 19'])
})

test('rows report buffer-level elision even when few lines remain', () => {
  const output = { text: 'tail one\ntail two\n', droppedChars: 9000, droppedLines: 300 }
  assert.deepEqual(shellOutputRows(output, 10), ['… +300 earlier lines', 'tail one', 'tail two'])
})

test('empty output renders no rows', () => {
  assert.deepEqual(shellOutputRows(EMPTY_SHELL_OUTPUT, 4), [])
})

test('the default limit leaves room for a screenful of folded rows', () => {
  assert.ok(SHELL_LINE_BUFFER_LIMIT >= 1024, 'the buffer must hold at least a few large frames')
})
