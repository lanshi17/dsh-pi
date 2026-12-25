import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CURSOR_MARKER, visibleWidth } from '#omp-tui'
import { FindPrompt } from '../src/terminal/components/dialogs/dialogs.ts'
import { createPalette } from '../src/terminal/core/theme.ts'

function prompt(): { component: FindPrompt; submitted: string[]; cancelled: number } {
  const state = { component: undefined as unknown as FindPrompt, submitted: [] as string[], cancelled: 0 }
  state.component = new FindPrompt(
    createPalette(false),
    query => { state.submitted.push(query) },
    () => { state.cancelled += 1 },
  )
  state.component.focused = true
  return state
}

test('FindPrompt renders the search box and hint', () => {
  const { component } = prompt()
  const lines = component.render(60)
  const text = lines.join('\n')
  assert.ok(lines[0]?.startsWith('╭'), 'find prompt uses the shared rounded dialog frame')
  assert.ok(lines.at(-1)?.startsWith('╰'), 'find prompt closes its frame')
  assert.match(text, /Search transcript/u)
  assert.match(text, /⌕/u)
  assert.match(text, /Enter search · Esc close/u)
})

test('FindPrompt submits the trimmed query on Enter', () => {
  const { component, submitted } = prompt()
  for (const character of ' token meter ') component.handleInput(character)
  component.handleInput('\r')
  assert.deepEqual(submitted, ['token meter'])
})

test('FindPrompt refuses an empty query and clears the error on typing', () => {
  const { component, submitted } = prompt()
  component.handleInput('\r')
  assert.deepEqual(submitted, [])
  assert.match(component.render(60).join('\n'), /Type text to search the transcript/u)
  component.handleInput('x')
  assert.doesNotMatch(component.render(60).join('\n'), /Type text to search/u)
})

test('FindPrompt accepts a bracketed paste and cancels on Escape', () => {
  const state = prompt()
  state.component.handleInput('\x1b[200~cache hit rate\x1b[201~')
  state.component.handleInput('\r')
  assert.deepEqual(state.submitted, ['cache hit rate'])
  state.component.handleInput('\x1b')
  assert.equal(state.cancelled, 1)
})

test('FindPrompt stays inside a narrow width', () => {
  const { component } = prompt()
  const lines = component.render(28)
  for (const line of lines) {
    const visible = visibleWidth(line.split(CURSOR_MARKER).join(''))
    assert.ok(visible <= 28, `line overflows: ${JSON.stringify(line)}`)
  }
})
