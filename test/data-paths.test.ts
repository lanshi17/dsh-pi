import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { Session } from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import { resolveConfig } from '../src/shared/config/config.js'
import { workspaceDataDir, workspaceDataPath } from '../src/shared/config/data-paths.js'
import { addMemory, exportMemoryToFile, importMemoryFromFile, loadMemory } from '../src/tools/memory/memory.js'
import { addRule, loadRules } from '../src/security/rules.js'
import { listScans, readScan, saveScan } from '../src/security/security.js'
import { runExport } from '../src/terminal/chat/session/context-actions.ts'
import { writeNewSessionHandoff } from '../src/terminal/chat/session/handoff.ts'
import { createLocalFile, listLocalFiles, localRoot, resolveLocalTarget } from '../src/terminal/chat/workspace/local-file.ts'
import { PromptHistory } from '../src/terminal/chat/composer/prompt-history.ts'
import { queueWorkflow } from '../src/commands/workflow-commands.js'

function install(t: TestContext) {
  const temp = mkdtempSync(join(tmpdir(), 'dsh-pi-install-'))
  const home = join(temp, 'install', 'data')
  const dsh = join(home, 'dsh')
  const cwd = join(temp, 'project')
  mkdirSync(cwd)
  mkdirSync(dsh, { recursive: true })
  for (const [key, value] of Object.entries({ HOME: home, USERPROFILE: home, DSH_HOME: dsh })) {
    const original = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (original === undefined) delete process.env[key]
      else process.env[key] = original
    })
  }
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const root = join(dsh, 'workspaces', createHash('sha256').update(resolve(cwd)).digest('hex'))
  return { cwd, home, dsh, root, config: resolveConfig() }
}

test('workspace commands persist only in installation data; user notes are shared across workspaces', async t => {
  const { cwd, home, root, config } = install(t)
  const other = join(cwd, 'other')
  const history = new PromptHistory(cwd)
  const second = new PromptHistory(other)
  history.append('only here')
  assert.deepEqual(history.load(), ['only here'])
  assert.deepEqual(second.load(), [])
  history.close()
  second.close()
  assert.equal(workspaceDataDir(`${cwd}/sub/..`), root)
  addRule('project', 'project rule', config, cwd)
  addMemory('project', 'project fact', config, cwd)
  addRule('user', 'user rule', config, cwd)
  addMemory('user', 'user fact', config, cwd)
  assert.deepEqual(loadRules(config, other).all.map(row => row.text), ['user rule'])
  assert.deepEqual(loadMemory(config, other).all.map(row => row.text), ['user fact'])
  assert.match(readFileSync(join(home, '.dsh-pi', 'rules.md'), 'utf8'), /user rule/u)
  assert.match(readFileSync(join(root, 'memory.jsonl'), 'utf8'), /project fact/u)
  const exported = exportMemoryToFile(config, cwd, 'project', 'copies/notes.md')
  assert.equal(exported.path, join(root, 'copies', 'notes.md'))
  assert.equal(importMemoryFromFile(config, cwd, exported.path).skipped, 1)
  const local = resolveLocalTarget(localRoot(cwd), 'plans/today')
  assert.ok('target' in local)
  createLocalFile(local.target.path)
  assert.deepEqual(listLocalFiles(root), ['copies/notes.md', 'plans/today.md', 'rules.md'])
  const scan = saveScan(cwd, [], ['offline'])
  assert.deepEqual(readScan(cwd, scan.id)?.errors, ['offline'])
  assert.deepEqual(listScans(other), [])
  let prompt = ''
  const result = queueWorkflow('handoff', 'note', { followup(message: { content: [{ text: string }] }) { prompt = message.content[0].text } }, cwd)
  assert.equal(result.kind, 'success')
  assert.ok(prompt.includes(JSON.stringify(join(root, 'handoff.md'))))
  assert.deepEqual(readdirSync(cwd), [])
})

test('named paths cannot escape via parent segments, absolute paths, home expansion or another workspace', async t => {
  const { cwd, root, config } = install(t)
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(PersistedSessionDataService)
  const session = Session.fromData(await ctx.sessionData.create(SessionId('named')), { mode: 'create' })
  const options = { title: 'Named', cwd, exportedAt: 0 }
  for (const path of ['../outside.md', '~/outside.md', join(cwd, 'outside.md'), root, `${root}-sibling/other.md`]) {
    assert.throws(() => exportMemoryToFile(config, cwd, 'project', path), /inside the data directory/u)
    assert.equal((await runExport(session, path, options)).kind, 'error')
    assert.ok('error' in resolveLocalTarget(root, path))
  }
  const external = join(cwd, 'outside.md')
  const malicious = resolveConfig({ projectRulesPath: external, userMemoryPath: external })
  assert.throws(() => addRule('project', 'no', malicious, cwd), /inside the data directory/u)
  assert.throws(() => addMemory('user', 'no', malicious, cwd), /inside the data directory/u)
  assert.throws(() => writeNewSessionHandoff(external, cwd), /inside the data directory/u)
  assert.equal((await runExport(session, 'report.html', options)).kind, 'success')
  assert.match(readFileSync(join(root, 'report.html'), 'utf8'), /<title>Named<\/title>/u)
  assert.deepEqual(readdirSync(cwd), [])
})

test('symlinks, dangling targets, hardlinks and linked workspace ancestors cannot redirect writes', { skip: process.platform === 'win32' }, async t => {
  const { cwd, dsh, root, config } = install(t)
  symlinkSync(cwd, join(dsh, 'workspaces'), 'dir')
  assert.throws(() => addRule('project', 'no', config, cwd), /linked data path/u)
  rmSync(join(dsh, 'workspaces'))
  mkdirSync(root, { recursive: true })
  symlinkSync(cwd, join(root, 'outside'), 'dir')
  symlinkSync(root, join(root, 'loop'), 'dir')
  symlinkSync(join(cwd, 'missing.md'), join(root, 'rules.md'))
  assert.throws(() => addRule('project', 'no', config, cwd), /linked data path/u)
  assert.equal(existsSync(join(cwd, 'missing.md')), false)
  assert.ok('error' in resolveLocalTarget(root, 'outside/notes'))
  assert.deepEqual(listLocalFiles(root), [])
  assert.throws(() => exportMemoryToFile(config, cwd, 'project', 'outside/nested/file.md'), /linked data path/u)
  assert.deepEqual(readdirSync(cwd), [])
  const victim = join(cwd, 'untouched')
  writeFileSync(victim, 'unchanged')
  linkSync(victim, join(root, 'hardlink'))
  assert.throws(() => workspaceDataPath(cwd, 'hardlink'), /linked data path/u)
  symlinkSync(victim, join(root, 'history.jsonl'))
  const history = new PromptHistory(cwd)
  history.append('private')
  history.clear()
  history.close()
  assert.equal(readFileSync(victim, 'utf8'), 'unchanged')
})
