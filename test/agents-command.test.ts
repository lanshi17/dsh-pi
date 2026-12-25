import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentsHelp, createAgentsCommand, formatRoster, runAgentsCommand } from '../src/commands/agents-command.js'
import type { CommandInvocationLike, SubagentDescendantLike, SubagentsLike } from '../src/shared/contracts/contracts.js'

const ROWS: readonly SubagentDescendantLike[] = [
  { kind: 'child', id: 'child-1111', activity: 'running', mode: 'continuable', name: 'reviewer', path: 'reviewer', depth: 1, hasChildren: true },
  { kind: 'child', id: 'child-2222', activity: 'inactive', mode: 'one-shot', label: 'scout pass', depth: 1, hasChildren: false },
  { kind: 'child', id: 'child-3333', activity: 'inactive', mode: 'continuable', depth: 2, hasChildren: false },
  { kind: 'diagnostic', id: 'broken-4444', activity: 'inactive', mode: 'unreadable', depth: 2, hasChildren: false },
]

function invocation(rawInput: string, withSession = true): CommandInvocationLike {
  return {
    agent: {
      ...(withSession ? { session: { id: 'root-session' } } : { session: {} }),
      followup: () => {},
    },
    rawInput,
    signal: new AbortController().signal,
  }
}

function service(overrides: Partial<SubagentsLike> = {}): SubagentsLike {
  return {
    listDescendants: async () => ROWS,
    resolveName: async (_caller, name) => (name === 'missing' ? Promise.reject(new Error('AGENT_NAME_NOT_FOUND')) : `id-${name}`),
    sendMessage: async () => 'message-1',
    interrupt: () => {},
    ...overrides,
  }
}

test('the roster renders names, paths, modes and unreadable rows', () => {
  const text = formatRoster(ROWS)
  assert.match(text, /Subagents \(4\):/u)
  assert.match(text, /● reviewer · continuable · depth 1 · has children/u)
  assert.match(text, /○ scout pass · one-shot · depth 1$/mu)
  assert.match(text, /○ child-33 · continuable · depth 2/u)
  assert.match(text, /! broken-4 · unreadable/u)
  assert.equal(formatRoster([]), 'No subagents in this session.')
})

test('list and help answer without touching an agent', async () => {
  const options = { probe: () => service(), logger: {} }
  const listed = await runAgentsCommand(invocation(' list'), options)
  assert.equal(listed.kind, 'success')
  assert.match(listed.kind === 'success' ? listed.text ?? '' : '', /Subagents \(4\)/u)

  const bare = await runAgentsCommand(invocation(''), options)
  assert.equal(bare.kind, 'success')

  const help = await runAgentsCommand(invocation(' help'), options)
  assert.equal(help.kind, 'success')
  assert.match(help.kind === 'success' ? help.text ?? '' : '', /\/dsh-agents send/u)
  assert.match(agentsHelp(), /interrupt/u)
  assert.match(agentsHelp(), /show/u)

  const unknown = await runAgentsCommand(invocation(' nope'), options)
  assert.equal(unknown.kind, 'error')
})

test('send resolves the name and delivers one text block with the caller signal', async () => {
  const seen: unknown[] = []
  const target = {
    ...service(),
    sendMessage: async (sender: unknown, targetId: string, content: unknown, options: unknown) => {
      seen.push({ sender, targetId, content, options })
      return 'message-9'
    },
  }
  const options = { probe: () => target, logger: {} }
  const result = await runAgentsCommand(invocation(' send reviewer please check the diff'), options)
  assert.equal(result.kind, 'success')
  assert.match(result.kind === 'success' ? result.text ?? '' : '', /message-9/u)
  assert.equal(seen.length, 1)
  const call = seen[0] as {
    targetId: string
    content: { type: string; text: string }[]
    options: { signal: AbortSignal }
  }
  assert.equal(call.targetId, 'id-reviewer')
  assert.deepEqual(call.content, [{ type: 'text', text: 'please check the diff' }])
  assert.ok(call.options.signal instanceof AbortSignal)

  const steer = await runAgentsCommand(invocation(' steer reviewer narrower scope'), options)
  assert.equal(steer.kind, 'success')
})

test('show prints one row and disambiguates duplicate labels', async () => {
  const options = { probe: () => service(), logger: {} }
  const reviewer = await runAgentsCommand(invocation(' show reviewer'), options)
  assert.equal(reviewer.kind, 'success')
  const text = reviewer.kind === 'success' ? reviewer.text ?? '' : ''
  assert.match(text, /Subagent reviewer/u)
  assert.match(text, /id: child-1111/u)
  assert.match(text, /mode: continuable/u)
  assert.match(text, /activity: running/u)
  assert.match(text, /depth: 1/u)
  assert.match(text, /children: yes/u)

  const byId = await runAgentsCommand(invocation(' info child-2222'), options)
  assert.match(byId.kind === 'success' ? byId.text ?? '' : '', /label: scout pass/u)

  const missing = await runAgentsCommand(invocation(' show nobody'), options)
  assert.equal(missing.kind, 'error')
  assert.match(missing.kind === 'error' ? missing.text : '', /Known: reviewer/u)

  const duplicated = {
    ...service(),
    listDescendants: async () => [
      { kind: 'child', id: 'a-1', activity: 'running', mode: 'continuable', label: 'twin', depth: 1, hasChildren: false },
      { kind: 'child', id: 'a-2', activity: 'inactive', mode: 'continuable', label: 'twin', depth: 1, hasChildren: false },
    ],
  }
  const many = await runAgentsCommand(invocation(' show twin'), { probe: () => duplicated, logger: {} })
  assert.equal(many.kind, 'success')
  assert.match(many.kind === 'success' ? many.text ?? '' : '', /2 subagents match "twin"/u)
})

test('list --live shows only running children', async () => {
  const options = { probe: () => service(), logger: {} }
  const live = await runAgentsCommand(invocation(' list --live'), options)
  assert.equal(live.kind, 'success')
  const text = live.kind === 'success' ? live.text ?? '' : ''
  assert.match(text, /Running subagents \(1\):/u)
  assert.match(text, /reviewer/u)
  assert.doesNotMatch(text, /scout pass/u)

  const none = await runAgentsCommand(invocation(' list live'), {
    probe: () => ({ ...service(), listDescendants: async () => [] }),
    logger: {},
  })
  assert.match(none.kind === 'success' ? none.text ?? '' : '', /No running subagents/u)
})

test('interrupt --all cancels every running child and reports the count', async () => {
  const seen: string[] = []
  const target = {
    ...service(),
    interrupt: (id: string) => {
      seen.push(id)
    },
  }
  const options = { probe: () => target, logger: {} }
  const all = await runAgentsCommand(invocation(' interrupt --all'), options)
  assert.equal(all.kind, 'success')
  assert.match(all.kind === 'success' ? all.text ?? '' : '', /Interrupt requested for 1 running subagent: reviewer/u)
  assert.deepEqual(seen, ['child-1111'])

  const none = await runAgentsCommand(invocation(' interrupt all'), {
    probe: () => ({ ...service(), listDescendants: async () => [] }),
    logger: {},
  })
  assert.match(none.kind === 'success' ? none.text ?? '' : '', /No running subagents/u)
  assert.equal(none.kind, 'success')
})

test('interrupt uses exact ancestor authority', async () => {
  const seen: unknown[] = []
  const target = {
    ...service(),
    interrupt: (id: string, authority: unknown) => {
      seen.push({ id, authority })
    },
  }
  const options = { probe: () => target, logger: {} }
  const inv = invocation(' interrupt reviewer')
  const result = await runAgentsCommand(inv, options)
  assert.equal(result.kind, 'success')
  assert.match(result.kind === 'success' ? result.text ?? '' : '', /Interrupt requested for reviewer/u)
  assert.equal(seen.length, 1)
  const call = seen[0] as { id: string; authority: { kind: string; agent: unknown } }
  assert.equal(call.id, 'id-reviewer')
  assert.equal(call.authority.kind, 'ancestor')
  assert.equal(call.authority.agent, inv.agent)

  const kill = await runAgentsCommand(invocation(' kill reviewer'), options)
  assert.equal(kill.kind, 'success')
})

test('failures degrade to command errors', async () => {
  const noService = await runAgentsCommand(invocation(' list'), { probe: () => undefined, logger: {} })
  assert.equal(noService.kind, 'error')
  assert.match(noService.kind === 'error' ? noService.text : '', /ctx\.subagents/u)

  const noSession = await runAgentsCommand(invocation(' list', false), { probe: () => service(), logger: {} })
  assert.equal(noSession.kind, 'error')
  assert.match(noSession.kind === 'error' ? noSession.text : '', /Session id/u)

  const missing = await runAgentsCommand(invocation(' send missing hi'), { probe: () => service(), logger: {} })
  assert.equal(missing.kind, 'error')
  assert.match(missing.kind === 'error' ? missing.text : '', /AGENT_NAME_NOT_FOUND/u)

  const noText = await runAgentsCommand(invocation(' send reviewer'), { probe: () => service(), logger: {} })
  assert.equal(noText.kind, 'error')

  const noTarget = await runAgentsCommand(invocation(' interrupt'), { probe: () => service(), logger: {} })
  assert.equal(noTarget.kind, 'error')
})

test('the command definition advertises its grammar', () => {
  const definition = createAgentsCommand({ probe: () => service(), logger: {} })
  assert.equal(definition.name, 'dsh-agents')
  assert.match(definition.input?.hint ?? '', /list\|send/u)
  assert.equal(definition.recordInput, true)
})
