import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPalette, markdownTheme } from '../src/terminal/core/theme.ts'
import { UserMessageComponent } from '../src/terminal/components/transcript/transcript.ts'

function render(source: string) {
  const palette = createPalette(false)
  const text = 'before\n```mermaid\n' + source + '\n```\nafter\n```js\ncode\n```'
  return new UserMessageComponent(text, palette, markdownTheme(palette)).render(100).join('\n')
}

test('OMP draws branching diagrams and leaves adjacent prose and code intact', () => {
  const result = render('graph TD\n A[Start] --> B[Left]\n A --> C[Right]')
  for (const value of ['before', '┌', 'Start', 'Left', 'Right', 'after', 'code']) {
    assert.ok(result.includes(value), result)
  }
  assert.doesNotMatch(result, /\x1b\[|-->/u)
})

test('an unsupported diagram falls back to the original fenced source', () => {
  assert.ok(render('unknown diagram syntax').includes('unknown diagram syntax'))
})
