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
import { settingsSections } from '../src/tui/settings.js'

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

test('every settings field is a volatile schema field', () => {
  const fields = Config.dict ?? {}
  const allowed = new Set(['dsh-pi', 'dsh-pi-tui'])
  for (const section of settingsSections()) {
    assert.ok(allowed.has(section.ns), `unexpected namespace ${section.ns}`)
    const groups = section.groups ?? []
    const groupIds = new Set(groups.map(group => group.id))
    assert.equal(groupIds.size, groups.length, `${section.ns} has duplicate group ids`)
    for (const group of groups) {
      assert.equal(typeof group.descriptions?.zh, 'string', `settings group ${section.ns}.${group.id} lacks a zh title`)
      assert.ok(section.fields.some(field => field.group === group.id), `settings group ${section.ns}.${group.id} has no fields`)
    }
    for (const field of section.fields) {
      const head = field.path[0]
      if (head === undefined) {
        assert.fail(`settings field in ${section.ns} has an empty path`)
      }
      const schema = fields[head]
      assert.ok(schema !== undefined, `settings field ${section.ns}.${field.path.join('.')} is not in Config`)
      assert.equal(schema.meta.volatile, true, `settings field ${section.ns}.${field.path.join('.')} is not volatile`)
      assert.equal(typeof field.descriptions?.zh, 'string', `settings field ${section.ns}.${field.path.join('.')} lacks a zh label`)
      assert.equal(typeof field.hintDescriptions?.zh, 'string', `settings field ${section.ns}.${field.path.join('.')} lacks a zh hint`)
      if (field.group !== undefined) {
        assert.ok(groupIds.has(field.group), `settings field ${section.ns}.${field.path.join('.')} references unknown group ${field.group}`)
      }
    }
  }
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
