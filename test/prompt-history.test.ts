import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  filterPromptHistory,
  MAX_PROMPT_HISTORY,
  PromptHistory,
  promptHistoryPosition,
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

test('SQL prompt history deduplicates, persists redacted text and scopes deletion by workspace', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const history = new PromptHistory('workspace', home)
  const other = new PromptHistory('other', home)
  const sensitive = 'ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa deploy'
  history.append('first')
  history.append(sensitive)
  history.append('first')
  history.append('    ')
  other.append('other')
  history.close()
  const reopened = new PromptHistory('workspace', home)
  assert.deepEqual(reopened.load(), ['first', '[redacted token] deploy'])
  reopened.delete(sensitive)
  assert.deepEqual(reopened.load(), ['first'])
  reopened.clear()
  assert.deepEqual(reopened.load(), [])
  assert.deepEqual(other.load(), ['other'])
  reopened.close()
  other.close()
})

test('legacy imports accept mixed lines, preserve newest duplicates and do not resurrect deleted entries on startup', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const store = new PromptHistory('project', home)
  const input = ['"first"', 'malformed', '{"text":"second"}', '"first"'].join('\n')
  assert.equal(store.importLegacy(input), 2)
  assert.deepEqual(store.load(), ['first', 'second'])
  store.delete('first')
  assert.equal(store.importLegacy(input), 0)
  assert.deepEqual(store.load(), ['second'])
  store.close()
})

test('prunes old rows without affecting more recent prompts', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-history-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const store = new PromptHistory('project', home)
  store.importLegacy(Array.from({ length: MAX_PROMPT_HISTORY }, (_, index) => JSON.stringify(`p${index}`)).join('\n'))
  store.append('new')
  assert.equal(store.load(200).length, MAX_PROMPT_HISTORY)
  assert.deepEqual(store.load(2), ['new', `p${MAX_PROMPT_HISTORY - 1}`])
  assert.equal(store.load().at(-1), 'p1')
  store.close()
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
