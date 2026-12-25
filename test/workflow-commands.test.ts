import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createFollowup,
  isWorkflowCommand,
  MAX_WORKFLOW_INPUT,
  queueWorkflow,
  readWorkingTree,
  WORKFLOW_COMMANDS,
  workflowPreflight,
  workflowPrompt,
} from '../src/commands/workflow-commands.js'

test('every workflow command builds its own contract', () => {
  assert.deepEqual([...WORKFLOW_COMMANDS], ['review', 'commit', 'handoff'])
  assert.equal(isWorkflowCommand('review'), true)
  assert.equal(isWorkflowCommand('memory'), false)

  const review = workflowPrompt('review', '')
  assert.match(review, /prioritized code review/u)
  assert.match(review, /uncommitted working tree/u)
  assert.match(review, /P0: breaks correctness/u)
  assert.match(review, /ship after P0\/P1 fixes/u)
  assert.match(review, /Do not edit files/u)
  assert.match(workflowPrompt('review', 'src/auth.ts'), /"src\/auth\.ts"/u)

  const commit = workflowPrompt('commit', '')
  assert.match(commit, /atomic commits/u)
  assert.match(commit, /Do not run `git commit` yet/u)
  assert.match(workflowPrompt('commit', '--execute'), /run the commits/u)
  assert.match(workflowPrompt('commit', 'focus on auth --execute'), /Additional note: focus on auth/u)

  const handoff = workflowPrompt('handoff', '')
  assert.match(handoff, /\.dsh-pi\/handoff\.md/u)
  assert.match(handoff, /objective and its current status/u)
  assert.match(workflowPrompt('handoff', 'include the flaky test'), /Additional note: include the flaky test/u)
})

test('workflow input is collapsed to one bounded line', () => {
  const prompt = workflowPrompt('review', `a\nb\tc ${'x'.repeat(MAX_WORKFLOW_INPUT * 2)}`)
  const line = /"a b c (x+)…"/u.exec(prompt)
  assert.ok(line)
  assert.equal(line[1]?.length, MAX_WORKFLOW_INPUT - 7)
})

test('queueWorkflow calls followup with a user message and reports the target', () => {
  const seen: { self: unknown; message: unknown }[] = []
  const agent = {
    followup(this: unknown, message: unknown) {
      seen.push({ self: this, message })
    },
  }
  const result = queueWorkflow('review', 'HEAD~1..HEAD', agent)
  assert.equal(result.kind, 'success')
  assert.match(result.kind === 'success' ? result.text ?? '' : '', /Queued \/dsh review/u)
  assert.match(result.kind === 'success' ? result.text ?? '' : '', /HEAD~1\.\.HEAD/u)
  assert.equal(seen.length, 1)
  assert.equal(seen[0]?.self, agent)
  const message = seen[0]?.message as {
    id: string
    role: string
    content: { type: string; text: string }[]
    source: { kind: string }
  }
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, 'user')
  assert.match(message.id, /^[0-9a-f-]{36}$/u)
  assert.match(message.content[0]?.text ?? '', /prioritized code review/u)
})

test('queueWorkflow fails closed without an agent or on a throwing followup', () => {
  const missing = queueWorkflow('commit', '', undefined)
  assert.equal(missing.kind, 'error')
  assert.match(missing.kind === 'error' ? missing.text : '', /does not expose agent\.followup/u)

  const broken = queueWorkflow('handoff', '', { followup() { throw new Error('inbox closed') } })
  assert.equal(broken.kind, 'error')
  assert.match(broken.kind === 'error' ? broken.text : '', /inbox closed/u)
})

test('createFollowup freezes a complete message', () => {
  const message = createFollowup('hello') as {
    content: readonly { text: string }[]
    source: { kind: string }
    role: string
  }
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, 'user')
  assert.equal(message.content[0]?.text, 'hello')
  assert.equal(Object.isFrozen(message), true)
  assert.equal(Object.isFrozen(message.content), true)
})

test('a clean working tree refuses review without a target and every commit', () => {
  assert.equal(workflowPreflight('handoff', '', 'clean'), undefined)
  assert.match(workflowPreflight('review', '', 'clean') ?? '', /Nothing to review/u)
  assert.equal(workflowPreflight('review', 'HEAD~1..HEAD', 'clean'), undefined)
  assert.match(workflowPreflight('commit', '', 'clean') ?? '', /Nothing to commit/u)
  assert.match(workflowPreflight('commit', '--execute', 'clean') ?? '', /Nothing to commit/u)
  assert.equal(workflowPreflight('review', '', 'dirty'), undefined)
  assert.equal(workflowPreflight('commit', '', 'unknown'), undefined)
  assert.match(workflowPreflight('commit', '', 'not-repo') ?? '', /Not a git repository/u)
  assert.match(workflowPreflight('review', '', 'not-repo') ?? '', /pass a path/u)
  assert.equal(workflowPreflight('review', 'src/file.ts', 'not-repo'), undefined)
  assert.equal(workflowPreflight('handoff', '', 'not-repo'), undefined)
})

test('readWorkingTree reads a real repository and degrades outside one', t => {
  const git = spawnSync('git', ['--version'], { encoding: 'utf8', timeout: 5_000 })
  if (git.status !== 0) {
    t.skip('git is not available')
    return
  }
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-tree-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const init = spawnSync('git', ['init', '-q'], { cwd: root, encoding: 'utf8', timeout: 10_000 })
  assert.equal(init.status, 0)
  assert.equal(readWorkingTree(root), 'clean')
  writeFileSync(join(root, 'dirty.txt'), 'x', 'utf8')
  assert.equal(readWorkingTree(root), 'dirty')
  assert.equal(readWorkingTree(join(root, 'missing')), 'unknown')

  const outside = mkdtempSync(join(tmpdir(), 'dsh-pi-not-repo-'))
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  assert.equal(readWorkingTree(outside), 'not-repo')
})
