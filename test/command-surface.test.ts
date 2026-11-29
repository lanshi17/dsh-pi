import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { CommandInvocationLike, CommandResultLike } from '../src/contracts.js'
import { apply } from '../src/index.js'
import { createFakeContext, createFakeHost } from './helpers.js'

function invocation(cwd: string, rawInput: string): CommandInvocationLike {
  return {
    agent: { session: { header: { cwd } } },
    rawInput,
    signal: new AbortController().signal,
  }
}

test('every documented /pi subcommand answers without throwing', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-surface-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, {
    projectRulesPath: join(root, '.dsh-pi', 'rules.md'),
    userRulesPath: join(root, 'user-rules.md'),
  })
  const command = host.commands[0]
  assert.ok(command)
  const run = (input: string): CommandResultLike => command.handler(invocation(root, input)) as CommandResultLike

  const cases: [string, 'success' | 'error'][] = [
    [' status', 'success'],
    [' config', 'success'],
    [' rules', 'success'],
    [' rule A surface rule', 'success'],
    [' rule --user A user surface rule', 'success'],
    [' rule --edit 1 A rewritten surface rule', 'success'],
    [' rule --remove 1', 'success'],
    [' clear user', 'success'],
    [' skills', 'success'],
    [' persona', 'success'],
    [' keywords', 'success'],
    [' doctor', 'success'],
    [' help', 'success'],
    [' hub', 'error'],
    [' nope', 'error'],
  ]
  for (const [input, kind] of cases) {
    const result = run(input)
    assert.equal(result.kind, kind, `/pi${input} returned ${result.kind}`)
  }

  const hint = command.input?.hint ?? ''
  for (const verb of ['status', 'config', 'rules', 'rule', 'clear', 'skills', 'persona', 'keywords', 'doctor', 'hub', 'help']) {
    assert.match(hint, new RegExp(verb, 'u'), `input hint is missing ${verb}`)
  }
})
