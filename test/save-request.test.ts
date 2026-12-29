import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSaveRequest, SAVE_USAGE } from '../src/terminal/chat/session/save-request.ts'

test('parseSaveRequest reads a plain path or the default', () => {
  assert.deepEqual(parseSaveRequest(''), { path: '' })
  assert.deepEqual(parseSaveRequest('notes/session.md'), { path: 'notes/session.md' })
  assert.deepEqual(parseSaveRequest('  with space/name.md  '), { path: 'with space/name.md' })
})

test('parseSaveRequest reads a turn scope and optional path', () => {
  assert.deepEqual(parseSaveRequest('--turn 3'), { turn: 3, path: '' })
  assert.deepEqual(parseSaveRequest('--turn 12 notes/turn.md'), { turn: 12, path: 'notes/turn.md' })
})

test('parseSaveRequest reads --view with or without a path', () => {
  assert.deepEqual(parseSaveRequest('--view'), { view: true, path: '' })
  assert.deepEqual(parseSaveRequest('--view notes/view.md'), { view: true, path: 'notes/view.md' })
  assert.deepEqual(parseSaveRequest('--view --turn 3'), { error: SAVE_USAGE })
  assert.deepEqual(parseSaveRequest('--turn 3 --view'), { error: SAVE_USAGE })
})

test('parseSaveRequest reads --json in any flag order', () => {
  assert.deepEqual(parseSaveRequest('--json'), { format: 'jsonl', path: '' })
  assert.deepEqual(parseSaveRequest('--jsonl notes/raw.jsonl'), { format: 'jsonl', path: 'notes/raw.jsonl' })
  assert.deepEqual(parseSaveRequest('--json --turn 2'), { turn: 2, format: 'jsonl', path: '' })
  assert.deepEqual(parseSaveRequest('--turn 2 --json out.jsonl'), { turn: 2, format: 'jsonl', path: 'out.jsonl' })
  assert.deepEqual(parseSaveRequest('--view --json'), { view: true, format: 'jsonl', path: '' })
  assert.deepEqual(parseSaveRequest('--json --json'), { error: SAVE_USAGE })
})

test('parseSaveRequest reads a single JSON document format', () => {
  assert.deepEqual(parseSaveRequest('--json-doc'), { format: 'json', path: '' })
  assert.deepEqual(parseSaveRequest('--json-object dump.json'), { format: 'json', path: 'dump.json' })
  assert.deepEqual(parseSaveRequest('--turn 3 --json-doc'), { turn: 3, format: 'json', path: '' })
  assert.deepEqual(parseSaveRequest('--json-doc --json'), { error: SAVE_USAGE })
})

test('parseSaveRequest reads --force/-f and keeps a leading-dash path', () => {
  assert.deepEqual(parseSaveRequest('--force notes.md'), { force: true, path: 'notes.md' })
  assert.deepEqual(parseSaveRequest('-f notes.md'), { force: true, path: 'notes.md' })
  assert.deepEqual(parseSaveRequest('--json -f out.jsonl'), { format: 'jsonl', force: true, path: 'out.jsonl' })
  assert.deepEqual(parseSaveRequest('--force --force x'), { error: SAVE_USAGE })
  assert.deepEqual(parseSaveRequest('-notes.md'), { path: '-notes.md' })
})

test('parseSaveRequest reads --code and rejects transcript-only flags', () => {
  assert.deepEqual(parseSaveRequest('--code'), { code: true, codeSelector: '', path: '' })
  assert.deepEqual(parseSaveRequest('--code --force out.ts'), { code: true, codeSelector: '', force: true, path: 'out.ts' })
  assert.deepEqual(parseSaveRequest('--code out.ts'), { code: true, codeSelector: '', path: 'out.ts' })
  assert.deepEqual(parseSaveRequest('--code:2 out.ts'), { code: true, codeSelector: '2', path: 'out.ts' })
  assert.deepEqual(parseSaveRequest('--code=ts'), { code: true, codeSelector: 'ts', path: '' })
  for (const input of ['--code:0', '--code=0', '--code:99999999999999999999', '--code --json', '--code --json-doc', '--code --turn 2', '--code --view', '--code --code']) {
    assert.deepEqual(parseSaveRequest(input), { error: SAVE_USAGE }, input)
  }
})

test('parseSaveRequest rejects a malformed turn scope', () => {
  for (const input of ['--turn', '--turn ', '--turn zero', '--turn 0', '--turn -1', '--turn 1.5']) {
    assert.deepEqual(parseSaveRequest(input), { error: SAVE_USAGE }, input)
  }
})
