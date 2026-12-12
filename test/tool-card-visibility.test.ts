import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { matchesToolCardFilter, ToolCardComponent } from '../src/terminal/components/transcript.ts'
import { createPalette, markdownTheme } from '../src/terminal/components/theme.ts'

function card(definition?: ToolDefinition): ToolCardComponent {
  const palette = createPalette(false)
  return new ToolCardComponent('bash', { value: { command: 'ls' }, valid: true }, definition, 6, 1000, palette, markdownTheme(palette))
}

const presenter = {
  name: 'bash',
  presentCall: () => ({ card: 'generic' as const, title: 'Run ls' }),
  presentResult: (_args: unknown, result: { isError: boolean }) => ({
    card: 'generic' as const,
    title: result.isError ? 'ls failed' : 'ls finished',
  }),
} as unknown as ToolDefinition

function result(isError: boolean): Parameters<ToolCardComponent['updateResult']>[0] {
  return {
    turn: 0,
    step: 0,
    ...isError
      ? { error: { name: 'BashError', code: 'EXIT', reason: 'command failed' } }
      : {},
    message: { source: { callId: 'c1' }, content: [{ type: 'text', text: 'out' }], isError },
  } as unknown as Parameters<ToolCardComponent['updateResult']>[0]
}

test('matchesToolCardFilter separates running, failed and all cards', () => {
  const running = { hasResult: false, isError: false }
  const ok = { hasResult: true, isError: false }
  const failed = { hasResult: true, isError: true }
  assert.equal(matchesToolCardFilter(running, 'running'), true)
  assert.equal(matchesToolCardFilter(ok, 'running'), false)
  assert.equal(matchesToolCardFilter(failed, 'running'), false)
  assert.equal(matchesToolCardFilter(failed, 'failed'), true)
  assert.equal(matchesToolCardFilter(ok, 'failed'), false)
  for (const card of [running, ok, failed]) assert.equal(matchesToolCardFilter(card, 'all'), true)
  assert.equal(matchesToolCardFilter({ ...ok, visibility: 'hidden' }, 'hidden'), true)
  assert.equal(matchesToolCardFilter({ ...ok, visibility: 'collapsed' }, 'hidden'), false)
  assert.equal(matchesToolCardFilter(ok, 'hidden'), false)
  assert.equal(matchesToolCardFilter(ok, 'ok'), true)
  assert.equal(matchesToolCardFilter(failed, 'ok'), false)
  assert.equal(matchesToolCardFilter(running, 'ok'), false)
  const titled = { ...failed, title: 'Run ls', name: 'bash', errorLabel: 'BashError: EXIT' }
  assert.equal(matchesToolCardFilter(titled, 'failed', 'run'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'bash'), true, 'the tool name is searchable')
  assert.equal(matchesToolCardFilter(titled, 'failed', 'exit'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'BASH'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'missing'), false)
  assert.equal(matchesToolCardFilter(titled, 'running', 'bash'), false)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'name:bash'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'name:run'), false, 'name: skips the title')
  assert.equal(matchesToolCardFilter(titled, 'failed', 'title:run'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'title:bash'), false, 'title: skips the tool name')
  assert.equal(matchesToolCardFilter(titled, 'failed', 'error:exit'), true)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'error:run'), false)
  assert.equal(matchesToolCardFilter(titled, 'failed', 'NAME:BASH'), true, 'prefixes are case-insensitive')
  assert.equal(matchesToolCardFilter(titled, 'failed', 'name:'), true, 'an empty field matches all')
})

test('ToolCardComponent toggles between collapsed and expanded', () => {
  const target = card()
  assert.equal(target.visibilityState, 'collapsed')
  assert.equal(target.toggleExpanded(), 'expanded')
  assert.equal(target.visibilityState, 'expanded')
  assert.equal(target.toggleExpanded(), 'collapsed')
})

test('ToolCardComponent exposes title and result status for the picker', () => {
  const target = card(presenter)
  assert.equal(target.title, 'Run ls')
  assert.equal(target.hasResult, false)
  assert.equal(target.isError, false)
  target.updateResult(result(false))
  assert.equal(target.hasResult, true)
  assert.equal(target.isError, false)
  assert.equal(target.title, 'ls finished')
  const failed = card(presenter)
  failed.updateResult(result(true))
  assert.equal(failed.isError, true)
  assert.equal(failed.title, 'ls failed')
  assert.equal(failed.errorLabel, 'BashError: EXIT: command failed')
  target.updateResult(result(false))
  assert.equal(target.errorLabel, undefined)
})

test('ToolCardComponent renders one compact row while hidden and reopens expanded', () => {
  const target = card()
  target.setVisibility('hidden')
  assert.deepEqual(target.render(80).map(line => line.trimEnd()), ['○ Running · bash'])
  target.updateResult(result(false))
  assert.deepEqual(target.render(80).map(line => line.trimEnd()), ['● Ran · bash'])
  target.updateResult(result(true))
  assert.deepEqual(target.render(80).map(line => line.trimEnd()), ['× Failed · bash'])
  assert.equal(target.toggleExpanded(), 'expanded')
  assert.ok(target.render(80).length > 0)
})
