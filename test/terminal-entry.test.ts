import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inject, name } from '../src/terminal/app/index.js'

test('the terminal waits for the agent-loop factory before booting its main session', () => {
  assert.equal(name, 'ui-tui')
  // DSH 0.4.1 publishes agentLoop asynchronously; booting first throws
  // "no agent factory registered" when the terminal creates its session.
  assert.ok(inject.includes('agentLoop'))
})
