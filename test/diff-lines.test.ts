import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diffLines } from 'diff'
import { diffLineRuns } from '../src/shared/diff/lines.ts'

function reference(oldText: string, newText: string, maxEditLength?: number) {
  const changes = maxEditLength === undefined
    ? diffLines(oldText, newText)
    : diffLines(oldText, newText, { maxEditLength })
  return changes?.map(change => ({
    op: change.added ? 'added' : change.removed ? 'removed' : 'equal',
    value: change.value,
  }))
}

test('diffLineRuns preserves jsdiff line semantics', () => {
  const cases: Array<[string, string, number?]> = [
    ['', '', undefined],
    ['', 'a\n', undefined],
    ['a\n', '', undefined],
    ['a\nb\n', 'a\nb\n', undefined],
    ['a\nb\nc\n', 'a\nB\nc\n', undefined],
    ['a\nb', 'a\nb\n', undefined],
    ['a\r\nb\r\n', 'a\r\nc\r\n', undefined],
    ['你好\n世界\n', '你好\nrust\n世界\n', undefined],
    ['😀\n', '😀\n😀\n', undefined],
    ['a\nb\nc\n', 'c\nb\na\n', undefined],
    ['a\nb\nc\n', 'a\nB\nC\n', 1],
    ['a\nb\nc\n', 'a\nB\nC\n', 4],
    ['a\nb\nc\n', 'a\nB\nC\n', 0],
    ['a\n', 'a\n', 0],
  ]
  for (const [oldText, newText, maxEditLength] of cases) {
    assert.deepEqual(
      diffLineRuns(oldText, newText, maxEditLength),
      reference(oldText, newText, maxEditLength),
      `${JSON.stringify(oldText)} -> ${JSON.stringify(newText)} budget=${String(maxEditLength)}`,
    )
  }
})

test('diffLineRuns matches jsdiff across deterministic generated lines', () => {
  let seed = 0x5eed1234
  const next = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed
  }
  const alphabet = ['alpha', 'beta', 'gamma', 'delta', '中文', '😀', '']
  const make = (count: number, trailing: boolean): string => {
    const lines = Array.from({ length: count }, () => alphabet[next() % alphabet.length]!)
    return lines.join('\n') + (trailing ? '\n' : '')
  }
  for (let i = 0; i < 400; i += 1) {
    const oldText = make(next() % 12, next() % 2 === 0)
    const newText = next() % 5 === 0 ? oldText : make(next() % 12, next() % 2 === 0)
    const budget = next() % 4 === 0 ? 1 + (next() % 6) : undefined
    assert.deepEqual(
      diffLineRuns(oldText, newText, budget),
      reference(oldText, newText, budget),
      `case ${i}`,
    )
  }
})
