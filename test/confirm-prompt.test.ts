import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import { ConfirmPrompt } from '../src/terminal/components/dialogs/dialogs.ts'
import { createPalette } from '../src/terminal/core/theme.ts'

function prompt(): { component: ConfirmPrompt; confirmed: () => number; cancelled: () => number } {
  let confirms = 0
  let cancels = 0
  const component = new ConfirmPrompt(
    createPalette(false),
    'Overwrite existing file?',
    '/workspace/.dsh-pi/exports/session.md',
    () => { confirms += 1 },
    () => { cancels += 1 },
  )
  component.focused = true
  return { component, confirmed: () => confirms, cancelled: () => cancels }
}

test('ConfirmPrompt renders the title, path and keys', () => {
  const { component } = prompt()
  const lines = component.render(80)
  const text = lines.join('\n')
  assert.ok(lines[0]?.startsWith('╭'), 'confirmation uses the shared rounded dialog frame')
  assert.ok(lines.at(-1)?.startsWith('╰'), 'confirmation closes its frame')
  assert.match(text, /Overwrite existing file\?/u)
  assert.match(text, /\/workspace\/\.dsh-pi\/exports\/session\.md/u)
  assert.match(text, /y\/Enter overwrite · n\/Esc cancel/u)
})

test('ConfirmPrompt renders a custom action label', () => {
  const component = new ConfirmPrompt(
    createPalette(false),
    'Clear prompt history?',
    '.dsh-pi/history.jsonl',
    () => {},
    () => {},
    'clear',
  )
  assert.match(component.render(80).join('\n'), /y\/Enter clear · n\/Esc cancel/u)
})

test('ConfirmPrompt confirms on y and Enter, cancels on n and Escape', () => {
  const yes = prompt()
  yes.component.handleInput('y')
  assert.equal(yes.confirmed(), 1)
  yes.component.handleInput('\r')
  assert.equal(yes.confirmed(), 2)

  const no = prompt()
  no.component.handleInput('n')
  no.component.handleInput('\x1b')
  no.component.handleInput('\x03')
  assert.equal(no.cancelled(), 3)
  assert.equal(no.confirmed(), 0)
})

test('ConfirmPrompt stays inside a narrow width', () => {
  const { component } = prompt()
  for (const line of component.render(24)) {
    assert.ok(visibleWidth(line) <= 24, `line overflows: ${JSON.stringify(line)}`)
  }
})
