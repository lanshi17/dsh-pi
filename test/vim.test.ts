import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HintEditor } from '../src/terminal/core/helpers.ts'
import { PromptContextComponent } from '../src/terminal/components/dialogs/dialogs.ts'
import { DEFAULT_LEFT_PROMPT, DEFAULT_RIGHT_PROMPT } from '../src/terminal/core/config.ts'
import { parseTuiPromptTemplate } from '../src/terminal/core/prompt.ts'

function modalEditor() {
  return new HintEditor({ terminal: { rows: 24, cols: 80 } } as never, {} as never, { vim: true })
}

test('OMP owns normal motions, counts, edits and undo', () => {
  const editor = modalEditor()
  assert.equal(editor.vimMode, 'normal')
  for (const key of ['i', 'abcd', '\x1b', '0', '2', 'x']) editor.handleInput(key)
  assert.equal(editor.getText(), 'cd')
  editor.handleInput('u')
  assert.equal(editor.getText(), 'abcd')
  editor.handleInput('d')
  editor.handleInput('d')
  assert.equal(editor.getText(), '')
})

test('command prefixes and pastes enter insert mode without typing a pending operator', () => {
  for (const prefix of ['/', '!']) {
    const editor = modalEditor()
    editor.handleInput(prefix)
    assert.equal(editor.getText(), prefix)
    assert.equal(editor.vimMode, 'insert')
    editor.handleInput('\x1b')
    editor.handleInput('d')
    editor.enterInsertModeAfterPaste()
    assert.equal(editor.vimPending, '')
    editor.handleInput('d')
    assert.equal(editor.getText(), 'd' + prefix)
  }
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
