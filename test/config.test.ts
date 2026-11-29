import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  Config,
  DEFAULT_PROJECT_COMMANDS,
  DEFAULT_PROJECT_MEMORY,
  DEFAULT_PROJECT_RULES,
  DEFAULT_USER_COMMANDS,
  DEFAULT_USER_MEMORY,
  DEFAULT_USER_RULES,
  resolveConfig,
} from '../src/config.js'

test('schema defaults match the resolved view', () => {
  const resolved = resolveConfig({})
  assert.equal(resolved.persona, true)
  assert.equal(resolved.rules, true)
  assert.equal(resolved.skills, true)
  assert.equal(resolved.memory, true)
  assert.equal(resolved.commands, true)
  assert.equal(resolved.magicKeywords, true)
  assert.equal(resolved.magicKeywordsUltrathink, true)
  assert.equal(resolved.magicKeywordsChillax, true)
  assert.equal(resolved.projectRulesPath, DEFAULT_PROJECT_RULES)
  assert.equal(resolved.userRulesPath, DEFAULT_USER_RULES)
  assert.equal(resolved.projectMemoryPath, DEFAULT_PROJECT_MEMORY)
  assert.equal(resolved.userMemoryPath, DEFAULT_USER_MEMORY)
  assert.equal(resolved.projectCommandsDir, DEFAULT_PROJECT_COMMANDS)
  assert.equal(resolved.userCommandsDir, DEFAULT_USER_COMMANDS)
  assert.equal(resolved.personaText, '')
})

test('resolveConfig reads DSH volatile references live', () => {
  let keywords = true
  let rulesPath = '/first/rules.md'
  const config = resolveConfig({
    // DSH hands a volatile field over as a stable reference, not a snapshot.
    magicKeywords: { get: () => keywords } as unknown as boolean,
    projectRulesPath: { get: () => rulesPath } as unknown as string,
  })
  assert.equal(config.magicKeywords, true)
  assert.equal(config.projectRulesPath, '/first/rules.md')

  keywords = false
  rulesPath = '   '
  assert.equal(config.magicKeywords, false)
  assert.equal(config.projectRulesPath, DEFAULT_PROJECT_RULES)
})

test('resolveConfig ignores malformed row values', () => {
  const config = resolveConfig({
    persona: 'no' as unknown as boolean,
    magicKeywords: null as unknown as boolean,
    personaText: 42 as unknown as string,
    projectRulesPath: false as unknown as string,
  })
  assert.equal(config.persona, true)
  assert.equal(config.magicKeywords, true)
  assert.equal(config.personaText, '')
  assert.equal(config.projectRulesPath, DEFAULT_PROJECT_RULES)
})
