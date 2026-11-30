import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  appendPromptHistory,
  clearPromptHistory,
  deletePromptHistoryEntry,
  filterPromptHistory,
  loadPromptHistory,
  promptHistoryFilePath,
  promptHistoryPosition,
  prunePromptHistory,
  rememberPrompt,
} from '../src/terminal/chat/prompt-history.ts'

test('rememberPrompt puts new prompts first and moves duplicates to the front', () => {
  let history: string[] = []
  history = rememberPrompt(history, 'first')
  history = rememberPrompt(history, 'second')
  assert.deepEqual(history, ['second', 'first'])
  history = rememberPrompt(history, 'first')
  assert.deepEqual(history, ['first', 'second'])
  assert.deepEqual(rememberPrompt(history, '   '), history)
  assert.deepEqual(rememberPrompt(history, 'first'), history)
})

test('rememberPrompt caps the retained entries', () => {
  const history = Array.from({ length: 3 }, (_, index) => `p${String(index)}`)
  assert.deepEqual(rememberPrompt(history, 'new', 3), ['new', 'p0', 'p1'])
})

test('promptHistoryFilePath points at the project history file', () => {
  assert.equal(promptHistoryFilePath('/workspace'), '/workspace/.dsh-pi/history.jsonl')
})

test('loadPromptHistory reads objects and strings newest-first', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'history.jsonl')
  writeFileSync(file, [
    JSON.stringify({ at: 1, text: 'first' }),
    'not json',
    JSON.stringify({ at: 2, text: 'second' }),
    JSON.stringify('third'),
    JSON.stringify({ at: 3, text: 'second' }),
  ].join('\n'), 'utf8')
  assert.deepEqual(loadPromptHistory(file), ['second', 'third', 'first'])
  assert.deepEqual(loadPromptHistory(file, 2), ['second', 'third'])
  assert.deepEqual(loadPromptHistory(join(root, 'missing.jsonl')), [])
})

test('appendPromptHistory redacts secrets and creates the directory', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, '.dsh-pi', 'history.jsonl')
  await appendPromptHistory(file, 'deploy with ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
  await appendPromptHistory(file, '   ')
  const lines = readFileSync(file, 'utf8').trim().split('\n')
  assert.equal(lines.length, 1)
  const record = JSON.parse(lines[0] ?? '{}')
  assert.match(record.text, /\[redacted token\]/u)
  assert.doesNotMatch(record.text, /ghp_/u)
  assert.equal(typeof record.at, 'number')
})

test('history writes serialize in call order', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'history.jsonl')
  await Promise.all([
    appendPromptHistory(file, 'one'),
    appendPromptHistory(file, 'two'),
    appendPromptHistory(file, 'three'),
  ])
  const texts = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line).text)
  assert.deepEqual(texts, ['one', 'two', 'three'])

  await Promise.all([appendPromptHistory(file, 'four'), clearPromptHistory(file)])
  assert.equal(loadPromptHistory(file).length, 0)
})

test('prunePromptHistory keeps the newest records', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'history.jsonl')
  writeFileSync(file, Array.from({ length: 10 }, (_, index) => JSON.stringify({ text: `p${String(index)}` })).join('\n'), 'utf8')
  await prunePromptHistory(file, 3)
  assert.deepEqual(loadPromptHistory(file).slice(0, 3), ['p9', 'p8', 'p7'])
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 3)
})

test('clearPromptHistory removes the persisted file', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'history.jsonl')
  writeFileSync(file, JSON.stringify({ text: 'one' }), 'utf8')
  await clearPromptHistory(file)
  assert.equal(loadPromptHistory(file).length, 0)
  await clearPromptHistory(file)
})

test('deletePromptHistoryEntry removes only the matching redacted record', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'history.jsonl')
  writeFileSync(file, [
    JSON.stringify({ text: 'keep me' }),
    JSON.stringify({ text: '[redacted token] deploy' }),
    JSON.stringify({ text: 'keep me too' }),
  ].join('\n'), 'utf8')
  await deletePromptHistoryEntry(file, 'ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa deploy')
  assert.deepEqual(loadPromptHistory(file), ['keep me too', 'keep me'])
  await deletePromptHistoryEntry(file, 'nothing matches')
  assert.equal(loadPromptHistory(file).length, 2)
})

test('promptHistoryPosition is stable under a filtered view', () => {
  const history = ['newest', 'middle', 'oldest']
  assert.equal(promptHistoryPosition(history, 'middle'), 2)
  assert.equal(promptHistoryPosition(history, 'newest'), 1)
  assert.equal(promptHistoryPosition(history, 'missing'), 0)
})

test('filterPromptHistory matches case-insensitively', () => {
  const history = ['Fix the TOKEN bug', 'write docs', 'token meter']
  assert.deepEqual(filterPromptHistory(history, 'token'), ['Fix the TOKEN bug', 'token meter'])
  assert.deepEqual(filterPromptHistory(history, ' DOC '), ['write docs'])
  assert.deepEqual(filterPromptHistory(history, '   '), history)
  assert.deepEqual(filterPromptHistory(history, 'missing'), [])
})
