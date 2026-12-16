/**
 * The Vim layer only decides modes and remaps keys; these pin the grammar the
 * editor replays.
 * @module dsh-pi/test/vim
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVimState, vimKey } from '../src/terminal/chat/vim.ts'
import { HintEditor } from '../src/terminal/chat/helpers.ts'
import { PromptContextComponent } from '../src/terminal/components/dialogs.ts'
import { DEFAULT_LEFT_PROMPT, DEFAULT_RIGHT_PROMPT } from '../src/terminal/config.ts'
import { parseTuiPromptTemplate } from '../src/terminal/prompt.ts'

test('insert mode forwards text and Esc returns to normal', () => {
  const state = createVimState()
  state.mode = 'insert'
  assert.deepEqual(vimKey(state, 'a'), { handled: false })
  const escape = vimKey(state, '\x1b')
  assert.equal(escape.mode, 'normal')
  assert.equal(state.mode, 'normal')
})

test('normal mode enters insert around the cursor', () => {
  const state = createVimState()
  assert.deepEqual(vimKey(state, 'i'), { handled: true, mode: 'insert' })
  state.mode = 'normal'
  const append = vimKey(state, 'a')
  assert.equal(append.mode, 'insert')
  assert.deepEqual(append.keys, ['\x1b[C'])
  state.mode = 'normal'
  assert.deepEqual(vimKey(state, 'A').keys, ['\x05'])
  state.mode = 'normal'
  assert.deepEqual(vimKey(state, 'o').keys, ['\x05', '\n'])
})

test('counts multiply motions and edits', () => {
  const state = createVimState()
  vimKey(state, '3')
  const down = vimKey(state, 'j')
  assert.deepEqual(down.keys, ['\x1b[B', '\x1b[B', '\x1b[B'])
  assert.equal(state.count, 0, 'count resets after the command')
  vimKey(state, '2')
  assert.deepEqual(vimKey(state, 'x').keys, ['\x04', '\x04'])
})

test('dd kills a line and unknown normal keys never reach the editor', () => {
  const state = createVimState()
  assert.deepEqual(vimKey(state, 'd'), { handled: true })
  assert.deepEqual(vimKey(state, 'd').keys, ['\x01', '\x0b', '\x04'])
  vimKey(state, '2')
  vimKey(state, 'd')
  assert.deepEqual(vimKey(state, 'd').keys, ['\x01', '\x0b', '\x04', '\x01', '\x0b', '\x04'], '2dd kills two lines')
  assert.deepEqual(vimKey(state, 'z'), { handled: true })
  assert.equal(vimKey(state, 'z').keys, undefined)
})

test('Enter and Tab still reach the editor from normal mode', () => {
  const state = createVimState()
  assert.deepEqual(vimKey(state, '\r'), { handled: false })
  assert.deepEqual(vimKey(state, '\t'), { handled: false })
})

test('a bracketed paste switches to insert and passes through', () => {
  const state = createVimState()
  const decision = vimKey(state, '\x1b[200~hello\x1b[201~')
  assert.equal(decision.handled, false)
  assert.equal(state.mode, 'insert')
})

test('HintEditor notifies onVimModeChange across toggle, insert, Esc, and paste', () => {
  const editor = new HintEditor({ terminal: { rows: 24, cols: 80 } } as never, {} as never)
  const observed: string[] = []
  editor.onVimModeChange = () => observed.push(editor.vimEnabled ? editor.vimMode : 'off')
  editor.setVimEnabled(true)
  editor.handleInput('i')
  editor.handleInput('\x1b')
  editor.enterInsertModeAfterPaste()
  editor.setVimEnabled(false)
  assert.deepEqual(observed, ['normal', 'insert', 'normal', 'insert', 'off'])
})

test('PromptContextComponent renders the vim mode badge in the default status line', () => {
  const values: Record<string, string | undefined> = {
    model: '◆ deepseek',
    vim: '[NORMAL]',
    context: '  1% context',
  }
  const line = new PromptContextComponent(
    parseTuiPromptTemplate(DEFAULT_LEFT_PROMPT),
    parseTuiPromptTemplate(DEFAULT_RIGHT_PROMPT),
    name => values[name],
    () => '  /repo',
    () => ({ usage: false, context: '1%' }),
  ).render(80)[0] ?? ''
  assert.match(line, /\[NORMAL\]/u)
  assert.match(line, /1% context/u)
})
