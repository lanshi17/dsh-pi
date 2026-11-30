/**
 * LaTeX → Unicode rewriting: symbols, scripts, fractions, roots, and the
 * boundaries that must stay literal (code, prose dollars).
 * @module dsh-pi/test/math
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { convertExpression, mathToUnicode } from '../src/terminal/chat/math.ts'

test('symbols and scripts map to Unicode', () => {
  assert.equal(convertExpression('\\alpha + \\beta'), 'α + β')
  assert.equal(convertExpression('x^2 + y_1'), 'x² + y₁')
  assert.equal(convertExpression('x^{n+1}'), 'xⁿ⁺¹')
  assert.equal(convertExpression('\\sum_{i=1}^{n} i'), '∑ᵢ₌₁ⁿ i')
  assert.equal(convertExpression('a \\le b \\ne c'), 'a ≤ b ≠ c')
})

test('fractions, roots and text groups convert structurally', () => {
  assert.equal(convertExpression('\\frac{a+b}{c}'), '(a+b)/c')
  assert.equal(convertExpression('\\frac{1}{2}'), '1/2')
  assert.equal(convertExpression('\\sqrt{x^2}'), '√(x²)')
  assert.equal(convertExpression('\\text{if } x \\ge 0'), 'if x ≥ 0')
  assert.equal(convertExpression('\\left( x \\right)'), '( x )')
})

test('inline math converts, prose dollars and code stay literal', () => {
  assert.equal(mathToUnicode('Euler: $e^{i\\pi} + 1 = 0$.'), 'Euler: e^(iπ) + 1 = 0.')
  assert.equal(mathToUnicode('cost is $5 and $10 today'), 'cost is $5 and $10 today')
  assert.equal(mathToUnicode('Use `$x^2$` and $x^2$.'), 'Use `$x^2$` and x².')
  assert.equal(mathToUnicode('```tex\n$x^2$\n```'), '```tex\n$x^2$\n```')
})

test('block math converts on its own and collapsed spacing stays tidy', () => {
  assert.equal(mathToUnicode('$$\n\\frac{1}{2}\n$$'), '1/2')
  assert.equal(mathToUnicode('plain text'), 'plain text')
  assert.equal(mathToUnicode('$\\unknowncmd$'), 'unknowncmd')
})
