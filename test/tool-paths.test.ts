import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.js'
import { loadMemory } from '../src/tools/memory/memory.js'
import { createMemoryTool } from '../src/tools/memory/memory-tool.js'
import { loadRules } from '../src/security/rules.js'
import { createRuleTool } from '../src/tools/tool.js'

function fixture(): { root: string; config: ReturnType<typeof resolveConfig>; cleanup(): void } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-tools-'))
  return {
    root,
    config: resolveConfig({
      projectRulesPath: join(root, 'rules.md'),
      userRulesPath: join(root, 'user-rules.md'),
      projectMemoryPath: join(root, 'memory.jsonl'),
      userMemoryPath: join(root, 'user-memory.jsonl'),
    }),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

test('dsh_memory rejects malformed arguments with actionable errors', async t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const tool = createMemoryTool(config, () => root)
  const cases: [unknown, RegExp][] = [
    ['not-an-object', /arguments must be an object/u],
    [{}, /action must be/u],
    [{ action: 'nope' }, /action must be/u],
    [{ action: 'add', text: 'x', scope: 'all' }, /scope=all is only valid for clear/u],
    [{ action: 'add' }, /requires text/u],
    [{ action: 'search' }, /requires query/u],
    [{ action: 'search', query: '   ' }, /requires query/u],
    [{ action: 'remove', scope: 'all', index: 1 }, /scope=all is only valid for clear/u],
    [{ action: 'remove' }, /positive integer index/u],
    [{ action: 'edit', scope: 'all', index: 1, text: 'x' }, /scope=all is only valid for clear/u],
    [{ action: 'edit', index: 1 }, /requires text/u],
  ]
  for (const [args, pattern] of cases) {
    await assert.rejects(() => tool.execute(args, {}), pattern)
  }
  await assert.rejects(() => tool.execute({ action: 'edit', index: 99, text: 'x' }, {}), /No project memory #99/u)
  await assert.rejects(() => tool.execute({ action: 'remove', index: 99 }, {}), /No project memory #99/u)
})

test('dsh_rule rejects malformed arguments and out-of-range indices', async t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const tool = createRuleTool(config, () => root)
  const cases: [unknown, RegExp][] = [
    ['not-an-object', /arguments must be an object/u],
    [{}, /action must be/u],
    [{ action: 'nope' }, /action must be/u],
    [{ action: 'add', text: 'x', scope: 'all' }, /scope=all is only valid for clear/u],
    [{ action: 'add' }, /requires text/u],
    [{ action: 'remove', scope: 'all', index: 1 }, /scope=all is only valid for clear/u],
    [{ action: 'remove' }, /positive integer index/u],
    [{ action: 'edit', scope: 'all', index: 1, text: 'x' }, /scope=all is only valid for clear/u],
    [{ action: 'edit', index: 1 }, /requires text/u],
  ]
  for (const [args, pattern] of cases) {
    await assert.rejects(() => tool.execute(args, {}), pattern)
  }
  await assert.rejects(() => tool.execute({ action: 'edit', index: 99, text: 'x' }, {}), /No project rule #99/u)
  await assert.rejects(() => tool.execute({ action: 'remove', index: 99 }, {}), /No project rule #99/u)
  await assert.rejects(() => tool.execute({ action: 'add', text: 'x'.repeat(501) }, {}), /longer than/u)
})

test('both tools read the calling agent directory from exec', async t => {
  const { root, cleanup } = fixture()
  t.after(cleanup)
  const other = join(root, 'other')
  const config = resolveConfig({
    projectRulesPath: '.dsh-pi/rules.md',
    userRulesPath: join(root, 'user-rules.md'),
    projectMemoryPath: '.dsh-pi/memory.jsonl',
    userMemoryPath: join(root, 'user-memory.jsonl'),
  })
  const exec = { agent: { session: { header: { cwd: other } } } }
  await createMemoryTool(config, () => root).execute({ action: 'add', text: 'in other' }, exec)
  assert.deepEqual(loadMemory(config, other).project.map(entry => entry.text), ['in other'])
  await createRuleTool(config, () => root).execute({ action: 'add', text: 'other rule' }, exec)
  assert.deepEqual(loadRules(config, other).project.map(rule => rule.text), ['other rule'])
})

test('memory list, edit and clear honour an explicit user scope', async t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const tool = createMemoryTool(config, () => root)
  await tool.execute({ action: 'add', scope: 'user', text: 'user fact' }, {})
  assert.match(String(await tool.execute({ action: 'list', scope: 'all' }, {})), /user #1/u)
  assert.match(String(await tool.execute({ action: 'edit', scope: 'user', index: 1, text: 'changed' }, {})), /Updated user memory #1/u)
  assert.match(String(await tool.execute({ action: 'clear', scope: 'user' }, {})), /Cleared 1 memory/u)
})
