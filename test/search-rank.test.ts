import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rankModelChoices, rankModelIds, rankSearch } from '../src/terminal/core/search-rank.ts'

interface Entry {
  readonly id: string
  readonly label: string
  readonly aliases: readonly string[]
  readonly detail?: string
}

const entries: readonly Entry[] = [
  { id: 'zeta-gateway', label: 'Zeta Gateway', aliases: ['aggregator'], detail: 'routes fast models' },
  { id: 'token-plus', label: 'TokenPlus', aliases: ['token plan', '聚合'] },
  { id: 'anthropic', label: 'Anthropic', aliases: ['claude'] },
]

function rank(query: string): string[] {
  return rankSearch(entries, query, entry => [
    { text: entry.id, penalty: 0 },
    { text: entry.label, penalty: 10 },
    { text: entry.aliases.join(' '), penalty: 20 },
    { text: entry.detail ?? '', penalty: 30 },
  ]).map(entry => entry.id)
}

test('rankSearch prefers exact and prefix field matches over loose fuzzy hits', () => {
  assert.deepEqual(rank('tokenplus'), ['token-plus'])
  assert.deepEqual(rank('token plus'), ['token-plus'])
  assert.deepEqual(rank('claude'), ['anthropic'])
  assert.deepEqual(rank('aggregator'), ['zeta-gateway'])
})

test('rankSearch matches fuzzy subsequences and multi-field tokens', () => {
  assert.deepEqual(rank('anthopic'), ['anthropic'])
  assert.deepEqual(rank('aggregator fast'), ['zeta-gateway'])
  assert.deepEqual(rank('token 聚合'), ['token-plus'])
})

test('rankSearch keeps catalog order for ties and ignores blank or nonsense queries', () => {
  assert.deepEqual(rank('gateway'), ['zeta-gateway'])
  assert.deepEqual(rank('   '), entries.map(entry => entry.id))
  assert.deepEqual(rank('---'), entries.map(entry => entry.id))
  assert.deepEqual(rank('zzz'), [])
  assert.notEqual(rank('gateway'), entries)
})

test('model ranking weighs provider route, model id, display name and description', () => {
  const choices = [
    { provider: 'local', model: 'or-1', modelName: 'OpenRouter Prime' },
    { provider: 'opencode-go', model: 'deepseek-v4.1-flash', modelName: 'DeepSeek V4.1 Flash' },
    { provider: 'deepseek', model: 'deepseek-v4.1-flash', modelName: 'DeepSeek V4.1 Flash', description: 'fast' },
    { provider: 'anthropic', model: 'claude-sonnet-4', modelName: 'Claude Sonnet 4' },
  ]
  assert.deepEqual(
    rankModelChoices(choices, 'deep').map(choice => choice.provider),
    ['deepseek', 'opencode-go'],
  )
  assert.deepEqual(
    rankModelChoices(choices, 'deep flash').map(choice => choice.provider),
    ['deepseek', 'opencode-go'],
  )
  assert.deepEqual(
    rankModelChoices(choices, 'anthopic').map(choice => choice.provider),
    ['anthropic'],
  )
  assert.deepEqual(
    rankModelChoices(choices, 'openrouter').map(choice => choice.provider),
    ['local'],
  )
  assert.deepEqual(rankModelChoices(choices, '').map(choice => choice.provider), choices.map(choice => choice.provider))
})

test('model id ranking is fuzzy, stable and keeps the catalog on an empty query', () => {
  const ids = ['other/model', 'deepseek-v4-pro', 'deepseek-v4.1-flash']
  assert.deepEqual(rankModelIds(ids, 'v41fl'), ['deepseek-v4.1-flash'])
  assert.deepEqual(rankModelIds(ids, 'deepseek'), ['deepseek-v4-pro', 'deepseek-v4.1-flash'])
  assert.deepEqual(rankModelIds(ids, ''), ids)
})
