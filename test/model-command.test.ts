import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { ModelDialog, type ModelChoice } from '../src/terminal/components/dialogs.ts'
import { createPalette } from '../src/terminal/components/theme.ts'
import { setLocale } from '../src/terminal/i18n.ts'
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

test('ModelDialog opens immediately with refreshing title and updates choices in place preserving filter and effort', () => {
  setLocale('en')
  const palette = createPalette(false)
  let picked: { provider: string; model: string; effort?: string } | undefined
  const low = 'low' as ReasoningEffortId
  const high = 'high' as ReasoningEffortId
  const initial: ModelChoice[] = [
    {
      provider: 'p',
      model: 'alpha-1',
      modelName: 'Alpha 1',
      reasoning: { defaultEffort: low, efforts: [{ id: low, name: 'Low' }, { id: high, name: 'High' }] },
    },
    { provider: 'p', model: 'beta-1', modelName: 'Beta 1' },
  ]
  const dialog = new ModelDialog(
    initial,
    { provider: 'p', model: 'alpha-1' },
    6,
    palette,
    selection => { picked = { provider: selection.choice.provider, model: selection.choice.model, effort: selection.reasoningEffort } },
    () => {},
    () => 20,
    true,
  )
  assert.match(dialog.render(80)[0] ?? '', /Select model · Refreshing…/u)
  // User types a filter and cycles reasoning effort while refresh is still in flight.
  for (const ch of 'alpha') dialog.handleInput(ch)
  dialog.handleInput('\x1b[Z') // Shift+Tab cycles low -> high
  assert.match(dialog.render(80).join('\n'), /High/u)

  // Background refresh arrives with an additional model.
  dialog.updateChoices([
    ...initial,
    { provider: 'p', model: 'alpha-2', modelName: 'Alpha 2' },
  ], { provider: 'p', model: 'alpha-1' }, false)

  const rendered = dialog.render(80).join('\n')
  assert.doesNotMatch(rendered, /Refreshing…/u)
  assert.match(rendered, /alpha-2/u, 'newly discovered matching model appears in place')
  assert.doesNotMatch(rendered, /beta-1/u, 'typed filter query is preserved')
  assert.match(rendered, /High/u, 'cycled reasoning effort is preserved')

  dialog.handleInput('\r')
  assert.deepEqual(picked, { provider: 'p', model: 'alpha-1', effort: 'high' })
})
