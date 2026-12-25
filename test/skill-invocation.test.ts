import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSkillCommand } from '../src/terminal/chat/workspace/skill-invocation.ts'

test('parseSkillCommand keeps the skill name and trailing instructions', () => {
  assert.deepEqual(parseSkillCommand('/skill:usage-evidence'), {
    name: 'usage-evidence',
    instructions: '',
  })
  assert.deepEqual(parseSkillCommand('/skill:usage-evidence do the thing'), {
    name: 'usage-evidence',
    instructions: 'do the thing',
  })
})

test('parseSkillCommand treats a directly appended attachment marker as instructions', () => {
  assert.deepEqual(parseSkillCommand('/skill:usage-evidence[paste #1 · 20 lines]'), {
    name: 'usage-evidence',
    instructions: '[paste #1 · 20 lines]',
  })
  assert.deepEqual(parseSkillCommand('/skill:usage-evidence [image #1 · 4×4]'), {
    name: 'usage-evidence',
    instructions: '[image #1 · 4×4]',
  })
})
