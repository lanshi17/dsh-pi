import assert from 'node:assert/strict'
import { test } from 'node:test'
// @ts-expect-error Frontend modules are JavaScript outside the TypeScript project.
import { welcomeLines } from '../omp/dsh-welcome.mjs'

/** Visible text of one rendered row. */
function plain(line: string): string {
  return line.replace(/\x1b\[[0-9;]*m/gu, '')
}

/** Joined rows with the centering gaps collapsed, for phrase matching. */
function words(lines: readonly string[]): string {
  return lines.map(plain).join(' ').replace(/\s+/gu, ' ')
}

const ROWS = (width: number, options: Record<string, unknown>): string[] =>
  welcomeLines(width, options) as string[]

test('the startup lockup pairs oh-my-pi’s mark with the DeepSeek Harness wordmark', () => {
  const rows = ROWS(80, { version: '0.12.4', depth: 'none', hint: 'Type a message to chat, or type / to see commands.' })
  const text = rows.map(plain)
  assert.equal(text.length, 6)
  assert.match(text[0] ?? '', /████████████/u)
  assert.match(text[2] ?? '', /DeepSeek$/u)
  assert.match(text[3] ?? '', /Harness$/u)
  assert.match(text[4] ?? '', /v0\.12\.4$/u)
  assert.match(text[5] ?? '', /Type a message to chat, or type \/ to see commands\./u)
  for (const line of text) assert.ok(line.length <= 80, `row stays inside the terminal: ${JSON.stringify(line)}`)
})

test('the lockup is centered and one cell in on every row', () => {
  const rows = ROWS(80, { version: '0.12.4', depth: 'none' }).map(plain)
  // 78 usable columns (one cell in on each side), a 24-column lockup.
  const left = 1 + Math.floor((78 - 24) / 2)
  assert.equal(rows[0], `${' '.repeat(left)}████████████    `)
  for (const line of rows) assert.ok(line.startsWith(' '), 'one leading cell')
  // Equal margins prove center() ran instead of a fixed prefix.
  assert.equal(80 - (left + 24), left)
})

test('a terminal narrower than the lockup keeps the mark and version only', () => {
  const rows = ROWS(20, { version: '0.12.4', depth: 'none', hint: 'Type a message to chat.' })
  const text = rows.map(plain)
  assert.equal(text.length, 8)
  for (const line of text.slice(0, 5)) assert.match(line, /█|▒/u)
  assert.match(text[5] ?? '', /v0\.12\.4$/u)
  assert.doesNotMatch(text.join('\n'), /DeepSeek|Harness/u)
  for (const line of text) assert.ok(line.length <= 20)
})

test('a terminal narrower than the mark keeps the hint, not a cut mark', () => {
  const text = ROWS(10, { version: '0.12.4', depth: 'none', hint: 'Type a message to chat.' }).map(plain)
  assert.doesNotMatch(text.join('\n'), /█|▒/u)
  assert.match(words(text), /Type a message to chat\./u)
  for (const line of text) assert.ok(line.length <= 10)
})

test('the mark uses the omp gradient in truecolor and its 256-color ramp otherwise', () => {
  const truecolor = ROWS(80, { version: '1.2.3', depth: 'truecolor' })
  const ansi256 = ROWS(80, { version: '1.2.3', depth: 'ansi256' })
  const none = ROWS(80, { version: '1.2.3', depth: 'none' })
  assert.match(truecolor[0] ?? '', /\x1b\[38;2;248;79;204m█/u)
  assert.match(ansi256[0] ?? '', /\x1b\[38;5;206m█/u)
  assert.doesNotMatch(none.join(''), /\x1b\[/u)
})

test('the wordmark is bold and the version and hint are dim', () => {
  const rows = ROWS(80, { version: '1.2.3', depth: 'truecolor', hint: 'Start here.' })
  assert.match(rows[2] ?? '', /\x1b\[1mDeepSeek\x1b\[0m$/u)
  assert.match(rows[4] ?? '', /\x1b\[2mv1\.2\.3\x1b\[0m$/u)
  assert.match(rows[5] ?? '', /\x1b\[2;3mStart here\.\x1b\[0m/u)
})

test('credential setup lines replace the hint and stay plain', () => {
  const details = [
    'DSH setup: API key required.',
    'Set DEEPSEEK_API_KEY in your shell before launching dsh-pi, or run `dsh web` and save the key in the Models page.',
  ]
  const rows = ROWS(60, { version: '0.12.4', depth: 'none', details })
  const text = rows.map(plain)
  const setup = words(text.slice(5))
  assert.match(setup, /DSH setup: API key required\./u)
  assert.match(setup, /save the key in the Models page\./u)
  assert.doesNotMatch(rows.slice(5).join(''), /\x1b\[/u, 'setup lines are not dimmed into the banner')
  for (const line of text) assert.ok(line.length <= 60)
})

test('a version is optional', () => {
  const text = ROWS(80, { depth: 'none', hint: 'Start here.' }).map(plain)
  assert.doesNotMatch(text.join('\n'), /^ *v\d/u)
})

test('an empty terminal renders no rows at all', () => {
  assert.deepEqual(welcomeLines(0, { version: '0.12.4', hint: 'Start here.' }), [])
  assert.deepEqual(welcomeLines(2, { version: '0.12.4' }), [])
})
