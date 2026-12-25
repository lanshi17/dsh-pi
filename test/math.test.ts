import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPalette, markdownTheme } from '../src/terminal/core/theme.ts'
import { UserMessageComponent } from '../src/terminal/components/transcript/transcript.ts'

function render(text: string) {
  const palette = createPalette(false)
  return new UserMessageComponent(text, palette, markdownTheme(palette)).render(100).join('\n')
}

test('OMP Markdown renders math while preserving currency and inline and fenced code', () => {
  const text = render('Use `$x^2$` and $x^2$. Cost is $5 and $10 today.\n\n```tex\n$y_1$\n```')
  assert.ok(text.includes('Use $x^2$ and x².'))
  assert.ok(text.includes('Cost is $5 and $10 today.'))
  assert.ok(text.includes('$y_1$'))
})

test('the transcript renders symbols, fractions, roots, and display math', () => {
  const text = render('$\\alpha + \\beta$ and $\\sqrt{x^2}$\n\n$$\n\\frac{1}{2}\n$$')
  assert.ok(text.includes('α + β'))
  assert.ok(text.includes('√(x²)'))
  assert.match(text, /1\s*─+\s*2/u)
})
