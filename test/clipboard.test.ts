import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  assistantAnswerAt,
  clipboardFacts,
  assistantAnswerText,
  codeBlocks,
  codeExtension,
  codeLanguages,
  lastCodeBlock,
  normalizeLanguage,
  parseCodeBlocks,
  selectCodeBlock,
  MAX_CLIPBOARD_CHARS,
  osc52Sequence,
  recordAssistantAnswer,
} from '../src/terminal/chat/clipboard.ts'

test('osc52Sequence wraps base64 in the clipboard escape', () => {
  assert.equal(osc52Sequence('hello'), '\x1b]52;c;aGVsbG8=\x07')
  assert.equal(osc52Sequence('你好'), `\x1b]52;c;${Buffer.from('你好', 'utf8').toString('base64')}\x07`)
})

test('osc52Sequence caps very large payloads', () => {
  const sequence = osc52Sequence('x'.repeat(MAX_CLIPBOARD_CHARS + 10))
  const payload = sequence.slice('\x1b]52;c;'.length, -1)
  assert.equal(Buffer.from(payload, 'base64').toString('utf8').length, MAX_CLIPBOARD_CHARS)
})

test('recordAssistantAnswer keeps newest first and drops duplicates', () => {
  let history: string[] = []
  history = recordAssistantAnswer(history, 'first')
  history = recordAssistantAnswer(history, 'second')
  assert.deepEqual(history, ['second', 'first'])
  history = recordAssistantAnswer(history, 'first')
  assert.deepEqual(history, ['first', 'second'])
  assert.deepEqual(recordAssistantAnswer(history, '   '), history)
  assert.deepEqual(recordAssistantAnswer(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b'])
})

test('assistantAnswerAt is one-based and bounds checked', () => {
  const history = ['latest', 'older']
  assert.equal(assistantAnswerAt(history, 1), 'latest')
  assert.equal(assistantAnswerAt(history, 2), 'older')
  assert.equal(assistantAnswerAt(history, 0), undefined)
  assert.equal(assistantAnswerAt(history, 3), undefined)
  assert.equal(assistantAnswerAt(history, 1.5), undefined)
})

test('parseCodeBlocks keeps info-string languages and normalizeLanguage folds aliases', () => {
  assert.deepEqual(parseCodeBlocks('```ts\nconst a = 1\n```\n~~~python\nprint(1)\n~~~'), [
    { language: 'ts', body: 'const a = 1' },
    { language: 'python', body: 'print(1)' },
  ])
  assert.equal(normalizeLanguage('TS'), 'typescript')
  assert.equal(normalizeLanguage('bash'), 'shell')
  assert.equal(normalizeLanguage('rust'), 'rust')
})

test('selectCodeBlock resolves newest, positional and language selectors', () => {
  const answers = ['```ts\nthree\n```', '```ts\none\n```\n```py\ntwo\n```']
  assert.deepEqual(selectCodeBlock(answers, ''), { block: { language: 'ts', body: 'three' }, label: 'last' })
  assert.deepEqual(selectCodeBlock(answers, '2'), { block: { language: 'py', body: 'two' }, label: '#2' })
  assert.deepEqual(selectCodeBlock(answers, 'ts'), { block: { language: 'ts', body: 'three' }, label: 'typescript' })
  assert.equal(selectCodeBlock(answers, 'rust'), undefined)
  assert.equal(selectCodeBlock(answers, '0'), undefined)
  assert.deepEqual(codeLanguages(answers), ['typescript', 'python'])
})

test('codeExtension maps known languages and falls back to txt', () => {
  assert.equal(codeExtension('ts'), 'ts')
  assert.equal(codeExtension('javascript'), 'js')
  assert.equal(codeExtension('bash'), 'sh')
  assert.equal(codeExtension('rust'), 'rs')
  assert.equal(codeExtension('unknown-lang'), 'txt')
  assert.equal(codeExtension(''), 'txt')
})

test('codeBlocks returns every completed block in document order', () => {
  assert.deepEqual(codeBlocks('```\none\n```\ntext\n~~~\ntwo\n~~~'), ['one', 'two'])
  assert.deepEqual(codeBlocks('```\nunclosed'), [])
})

test('lastCodeBlock returns the last complete backtick or tilde block', () => {
  assert.equal(lastCodeBlock('before\n```js\nconst a = 1\n```\nafter'), 'const a = 1')
  assert.equal(lastCodeBlock('```\nfirst\n```\ntext\n~~~\nsecond\n~~~'), 'second')
  assert.equal(lastCodeBlock('```\nunclosed'), undefined)
  assert.equal(lastCodeBlock('no fence here `inline`'), undefined)
  assert.equal(lastCodeBlock('````\n```\nnested\n```\n````'), '```\nnested\n```')
})

test('assistantAnswerText keeps text blocks and drops reasoning/tool blocks', () => {
  const content = [
    { type: 'reasoning', text: 'thinking' },
    { type: 'text', text: 'answer' },
    { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{}' },
    { type: 'text', text: 'more' },
  ] as never
  assert.equal(assistantAnswerText(content), 'answermore')
})

test('clipboardFacts reports lines, bytes and truncation', () => {
  assert.deepEqual(clipboardFacts(''), { lines: 0, bytes: 0, truncated: false })
  assert.deepEqual(clipboardFacts('a\nb'), { lines: 2, bytes: 3, truncated: false })
  assert.deepEqual(clipboardFacts('你好'), { lines: 1, bytes: 6, truncated: false })
  assert.deepEqual(clipboardFacts('x'.repeat(MAX_CLIPBOARD_CHARS + 1)), {
    lines: 1,
    bytes: MAX_CLIPBOARD_CHARS + 1,
    truncated: true,
  })
})
