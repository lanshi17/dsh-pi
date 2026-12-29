import assert from 'node:assert/strict'
import { test } from 'node:test'
import { subagentTargetCompletions } from '../src/terminal/chat/composer/agent-completions.ts'
import type { SubagentCompletionRow } from '../src/terminal/chat/composer/agent-completions.ts'

const rows: SubagentCompletionRow[] = [
  { id: 'child-a-123456789', kind: 'child', name: 'scout', activity: 'running', mode: 'continuable' },
  { id: 'child-b-123456789', kind: 'child', path: 'main/reviewer', activity: 'idle', mode: 'one-shot' },
  { id: 'child-c-123456789', kind: 'child', label: 'writer', activity: 'running' },
  { id: 'diag-1', kind: 'diagnostic' },
]

test('subagentTargetCompletions lists live targets and filters by prefix', () => {
  const all = subagentTargetCompletions(rows, 'send', '')
  assert.deepEqual(all.map(item => item.label), ['main/reviewer', 'scout', 'writer'])
  assert.equal(all[1]?.value, 'send scout ')
  assert.match(all[1]?.description ?? '', /running · continuable/u)
  assert.deepEqual(
    subagentTargetCompletions(rows, 'interrupt', 'sc').map(item => item.value),
    ['interrupt scout '],
  )
  assert.deepEqual(subagentTargetCompletions(rows, 'show', 'zzz'), [])
})

test('subagentTargetCompletions stops once message text begins', () => {
  assert.deepEqual(subagentTargetCompletions(rows, 'send', 'scout '), [])
  assert.deepEqual(subagentTargetCompletions(rows, 'send', 'scout please'), [])
})

test('subagentTargetCompletions falls back to a short id and caps the list', () => {
  const idOnly: SubagentCompletionRow[] = [{ id: 'anonymous-child-without-name', activity: 'idle' }]
  const items = subagentTargetCompletions(idOnly, 'show', '')
  assert.equal(items[0]?.label, 'anonymous-ch')
  const many = Array.from({ length: 30 }, (_, index) => ({ id: `id-${String(index)}`, name: `agent-${String(index)}`, activity: 'idle' }))
  assert.equal(subagentTargetCompletions(many, 'send', '').length, 20)
})
