import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModelChoice } from '../src/terminal/components/dialogs.ts'
import { matchEffort, modelArgumentCompletions } from '../src/terminal/chat/model-command.ts'

const choices: ModelChoice[] = [
  { provider: 'deepseek', model: 'deepseek-v4.1-flash', modelName: 'DeepSeek V4.1 Flash', description: 'fast' },
  { provider: 'opencode-go', model: 'deepseek-v4.1-flash', modelName: 'DeepSeek V4.1 Flash' },
  { provider: 'anthropic', model: 'claude-sonnet-4', modelName: 'Claude Sonnet 4' },
  { provider: 'local', model: 'or-1', modelName: 'OpenRouter Prime' },
]

test('/model completion offers every route as provider/model', () => {
  const all = modelArgumentCompletions(choices, '')
  assert.deepEqual(all.map(item => item.value), [
    'deepseek/deepseek-v4.1-flash',
    'opencode-go/deepseek-v4.1-flash',
    'anthropic/claude-sonnet-4',
    'local/or-1',
  ])
  assert.equal(all[0]?.label, 'DeepSeek V4.1 Flash')
  assert.equal(all[0]?.description, 'deepseek/deepseek-v4.1-flash')
})

test('/model completion matches provider, model id and display name prefixes', () => {
  assert.deepEqual(modelArgumentCompletions(choices, 'deep').map(item => item.value), [
    'deepseek/deepseek-v4.1-flash',
    'opencode-go/deepseek-v4.1-flash',
  ])
  assert.deepEqual(modelArgumentCompletions(choices, 'opencode-go/').map(item => item.value), [
    'opencode-go/deepseek-v4.1-flash',
  ])
  assert.deepEqual(modelArgumentCompletions(choices, 'claude').map(item => item.value), [
    'anthropic/claude-sonnet-4',
  ])
  assert.deepEqual(
    modelArgumentCompletions(choices, 'openrouter').map(item => item.value),
    ['local/or-1'],
    'a display name prefixes even when the model id does not',
  )
  assert.equal(modelArgumentCompletions(choices, 'CLAUDE').length, 1, 'matching is case-insensitive')
})

test('/model completion stops after the single route token', () => {
  assert.deepEqual(modelArgumentCompletions(choices, 'deep seek'), [])
  assert.deepEqual(modelArgumentCompletions(choices, 'nothing'), [])
})

test('/model completion drops a route the user already typed in full', () => {
  // Accepting a no-op completion would swallow the Enter that should run the
  // command, so a complete `provider/model` argument offers nothing.
  assert.deepEqual(modelArgumentCompletions(choices, 'opencode-go/deepseek-v4.1-flash'), [])
  assert.deepEqual(modelArgumentCompletions(choices, 'OPENCODE-GO/DEEPSEEK-V4.1-FLASH'), [])
  // Still offered when it only prefixes, and when the typed text is a model id
  // shared by several providers (`/model` rejects ambiguity, completion helps).
  assert.equal(modelArgumentCompletions(choices, 'deepseek-v4.1-flash').length, 2)
})

test('/effort matches an advertised level by id and by name', () => {
  const efforts = [
    { id: 'low', name: 'Low' },
    { id: 'high', name: 'High' },
    { id: 'xhigh', name: 'Extra High' },
  ]
  assert.equal(matchEffort(efforts, 'high')?.id, 'high')
  assert.equal(matchEffort(efforts, 'EXTRA HIGH')?.id, 'xhigh')
  assert.equal(matchEffort(efforts, 'nope'), undefined)
})
