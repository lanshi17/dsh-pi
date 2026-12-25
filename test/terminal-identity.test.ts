import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchesConfiguredIdentity } from '../src/terminal/app/identity.js'

test('matches a launcher-pinned exact session id', () => {
  assert.equal(matchesConfiguredIdentity('main', 'main'), true)
  assert.equal(matchesConfiguredIdentity('work', 'work'), true)
})

test('matches the derived session id prefixed by the configured label', () => {
  assert.equal(matchesConfiguredIdentity('main', 'main-session-0694bf75-31e3-452e-82fd-d28a2251ad7d'), true)
  assert.equal(matchesConfiguredIdentity('work', 'work-session-abc'), true)
})

test('rejects another agent and a label that only shares a prefix', () => {
  assert.equal(matchesConfiguredIdentity('main', 'other-session-abc'), false)
  assert.equal(matchesConfiguredIdentity('main', 'mainline-session-abc'), false)
  assert.equal(matchesConfiguredIdentity('main', 'main-extra'), false)
})
