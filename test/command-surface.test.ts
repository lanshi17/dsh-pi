import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { CommandInvocationLike, CommandResultLike } from '../src/shared/contracts/contracts.js'
import { apply } from '../src/app/index.js'
import { createFakeContext, createFakeHost } from './helpers.js'

function invocation(cwd: string, rawInput: string): CommandInvocationLike {
  return {
    agent: { session: { header: { cwd } }, followup: () => {} },
    rawInput,
    signal: new AbortController().signal,
  }
}

test('every documented /dsh subcommand answers without throwing', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-surface-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, {
    projectRulesPath: join(root, '.dsh-pi', 'rules.md'),
    userRulesPath: join(root, 'user-rules.md'),
    orchestration: true,
    magicKeywords: true,
  })
  const command = host.commands[0]
  assert.ok(command)
  const run = (input: string): CommandResultLike => command.handler(invocation(root, input)) as CommandResultLike
  const gitAvailable = spawnSync('git', ['--version'], { encoding: 'utf8', timeout: 5_000 }).status === 0
  if (gitAvailable) {
    spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8', timeout: 10_000 })
    writeFileSync(join(root, 'dirty.txt'), 'x', 'utf8')
  }

  const cases: [string, 'success' | 'error'][] = [
    [' status', 'success'],
    [' config', 'success'],
    [' context', 'success'],
    [' reload', 'success'],
    [' rules', 'success'],
    [' rule A surface rule', 'success'],
    [' rule --user A user surface rule', 'success'],
    [' rule --edit 1 A rewritten surface rule', 'success'],
    [' rule --remove 1', 'success'],
    [' clear user', 'success'],
    [' memory', 'success'],
    [' memory add a durable fact', 'success'],
    [' memory list', 'success'],
    [' memory search durable', 'success'],
    [' memory edit 1 a revised fact', 'success'],
    [' memory remove 1', 'success'],
    [' memory clear all', 'success'],
    [' memory export all backup.md', 'success'],
    [' memory import backup.md', 'success'],
    ...(gitAvailable ? [[' review', 'success'], [' review HEAD~1..HEAD', 'success'], [' commit', 'success']] as [string, 'success'][] : []),
    [' handoff', 'success'],
    [' skills', 'success'],
    [' skills dsh-workflow', 'success'],
    [' skills no-such-skill', 'error'],
    [' persona', 'success'],
    [' keywords', 'success'],
    [' doctor', 'success'],
    [' help', 'success'],
    [' hub', 'error'],
    [' stats', 'error'],
    [' nope', 'error'],
  ]
  for (const [input, kind] of cases) {
    const result = run(input)
    assert.equal(result.kind, kind, `/dsh${input} returned ${result.kind}`)
  }

  const keywords = run(' keywords') as { kind: string; text?: string }
  assert.match(keywords.text ?? '', /jevify/u)
  assert.match(keywords.text ?? '', /batch\/delegation tool visible|needs run_code or subagent/u)

  const hint = command.input?.hint ?? ''
  for (const verb of ['status', 'config', 'context', 'reload', 'rules', 'rule', 'clear', 'memory', 'review', 'commit', 'handoff', 'skills', 'persona', 'keywords', 'doctor', 'hub', 'stats', 'help']) {
    assert.match(hint, new RegExp(verb, 'u'), `input hint is missing ${verb}`)
  }

  const help = run(' help') as { kind: string; text?: string }
  assert.match(help.text ?? '', /Tab completes these subcommands/u)

  const typo = run(' memry') as { kind: string; text?: string }
  assert.equal(typo.kind, 'error')
  assert.match(typo.text ?? '', /Did you mean "memory"\?/u)
  const memoryTypo = run(' memory lst') as { kind: string; text?: string }
  assert.equal(memoryTypo.kind, 'error')
  assert.match(memoryTypo.text ?? '', /Did you mean "list"\?/u)
})

test('/dsh memory manages entries without a UI', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-memory-surface-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, {
    projectRulesPath: join(root, 'rules.md'),
    userRulesPath: join(root, 'user-rules.md'),
    projectMemoryPath: join(root, 'memory.jsonl'),
    userMemoryPath: join(root, 'user-memory.jsonl'),
    orchestration: true,
  })
  const command = host.commands[0]
  assert.ok(command)
  const run = (input: string): CommandResultLike => command.handler(invocation(root, input)) as CommandResultLike
  const text = (input: string): string => {
    const result = run(input)
    assert.equal(result.kind, 'success', `/dsh${input} returned ${result.kind}`)
    return result.kind === 'success' ? result.text ?? '' : ''
  }

  assert.match(text(' memory'), /Memory on — 0 entries/u)
  assert.match(text(' config'), /memory paths\s+project/u)
  assert.match(text(' doctor'), /memory\s+on/u)
  assert.match(text(' memory add a durable fact'), /Added project memory #1/u)
  assert.match(text(' memory list'), /a durable fact/u)
  assert.match(text(' memory search durable'), /1 match for "durable"/u)
  assert.match(text(' memory edit 1 a revised durable fact'), /Updated project memory #1/u)
  assert.match(text(' memory remove 1'), /Removed project memory #1/u)
  assert.match(text(' memory clear all'), /Cleared 0 memories/u)

  for (const input of [' memory add', ' memory remove 0', ' memory clear bogus', ' memory nope']) {
    assert.equal(run(input).kind, 'error', `/dsh${input} should be an error`)
  }
})

test('/dsh review and /dsh commit refuse a clean git tree before spending a turn', t => {
  const git = spawnSync('git', ['--version'], { encoding: 'utf8', timeout: 5_000 })
  if (git.status !== 0) {
    t.skip('git is not available')
    return
  }
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-workflow-tree-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const init = spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8', timeout: 10_000 })
  assert.equal(init.status, 0)
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, {
    projectRulesPath: join(root, 'rules.md'),
    userRulesPath: join(root, 'user-rules.md'),
    projectMemoryPath: join(root, 'memory.jsonl'),
    userMemoryPath: join(root, 'user-memory.jsonl'),
    orchestration: true,
  })
  const command = host.commands[0]
  assert.ok(command)
  const run = (input: string): CommandResultLike => command.handler(invocation(root, input)) as CommandResultLike

  const cleanReview = run(' review')
  assert.equal(cleanReview.kind, 'error')
  assert.match(cleanReview.kind === 'error' ? cleanReview.text : '', /Nothing to review/u)
  assert.equal(run(' review HEAD~1').kind, 'success')
  assert.equal(run(' commit').kind, 'error')
  assert.equal(run(' commit --execute').kind, 'error')
  assert.equal(run(' handoff').kind, 'success')

  writeFileSync(join(root, 'change.txt'), 'x', 'utf8')
  assert.equal(run(' review').kind, 'success')
  assert.equal(run(' commit').kind, 'success')
})

test('/dsh review and /dsh commit explain a directory outside any repository', t => {
  const git = spawnSync('git', ['--version'], { encoding: 'utf8', timeout: 5_000 })
  if (git.status !== 0) {
    t.skip('git is not available')
    return
  }
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-no-repo-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, {
    projectRulesPath: join(root, 'rules.md'),
    userRulesPath: join(root, 'user-rules.md'),
    projectMemoryPath: join(root, 'memory.jsonl'),
    userMemoryPath: join(root, 'user-memory.jsonl'),
    orchestration: true,
  })
  const command = host.commands[0]
  assert.ok(command)
  const run = (input: string): CommandResultLike => command.handler(invocation(root, input)) as CommandResultLike

  const review = run(' review')
  assert.equal(review.kind, 'error')
  assert.match(review.kind === 'error' ? review.text : '', /pass a path/u)
  assert.equal(run(' review src/file.ts').kind, 'success')
  const commit = run(' commit')
  assert.equal(commit.kind, 'error')
  assert.match(commit.kind === 'error' ? commit.text : '', /Not a git repository/u)
})
