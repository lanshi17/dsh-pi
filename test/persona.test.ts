import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.js'
import { loadBundledPersona, resolvePersona } from '../src/security/persona.js'

test('the packaged persona loads and carries the house style', () => {
  const persona = loadBundledPersona()
  assert.match(persona, /coding agent for DeepSeek Harness/u)
  assert.match(persona, /No sycophancy/u)
  assert.match(persona, /NEVER narrate token budgets/u)
  assert.match(persona, /Edits are literal/u)
  assert.match(persona, /Image tools require an image-capable model/u)
  assert.doesNotMatch(persona, /^---/u)
})

test('personaText is a live override', () => {
  let text = 'First persona'
  const config = resolveConfig({ personaText: { get: () => text } as unknown as string })
  assert.equal(resolvePersona(config), 'First persona')
  text = 'Second persona'
  assert.equal(resolvePersona(config), 'Second persona')
  assert.equal(resolvePersona(resolveConfig({ personaText: '   ' })), loadBundledPersona())
})
