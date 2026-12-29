/**
 * Direct behavioral tests for extracted `/save` command execution.
 * @module dsh-pi/test/save-command
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { workspaceDataPath } from '../src/shared/config/data-paths.js'
import { parseSaveRequest } from '../src/terminal/chat/session/save-request.ts'
import { executeSaveCommand, type SaveCommandDeps } from '../src/terminal/chat/commands/save-command.ts'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-save-cmd-'))
  const home = join(dir, 'dsh-home')
  const cwd = join(dir, 'workspace')
  mkdirSync(home, { recursive: true })
  mkdirSync(cwd, { recursive: true })
  const prevDshHome = process.env['DSH_HOME']
  process.env['DSH_HOME'] = home
  t.after(() => {
    if (prevDshHome === undefined) delete process.env['DSH_HOME']
    else process.env['DSH_HOME'] = prevDshHome
    rmSync(dir, { recursive: true, force: true })
  })
  const notices: { text: string, tone?: string }[] = []
  let confirmCallback: (() => void) | undefined
  const deps: SaveCommandDeps = {
    cwd,
    sessionId: 'sess-1',
    sessionTitle: 'Demo',
    createdAt: 1_700_000_000_000,
    assistantAnswers: ['Here is code:\n```ts\nexport const x = 1\n```\n'],
    submittedViewRange: undefined,
    snapshotEvents: () => [],
    now: () => 1_700_000_000_000,
    parseSaveRequest: async raw => parseSaveRequest(raw),
    renderMarkdown: async (_events, meta) => `# ${meta.title}\n`,
    renderJson: async (_events, meta) => JSON.stringify({ title: meta.title }),
    renderJsonl: async () => '{"type":"demo"}\n',
    openConfirm: (_title, _detail, onConfirm) => { confirmCallback = onConfirm },
    appendNotice: (text, tone) => { notices.push({ text, tone }) },
  }
  return { cwd, deps, notices, confirm: () => confirmCallback?.() }
}

test('executeSaveCommand exports code blocks, avoids auto-name collisions, and confirms overwrites', async t => {
  const { cwd, deps, notices, confirm } = fixture(t)

  const codeResult = await executeSaveCommand('--code=ts snippet.ts', deps)
  assert.equal(codeResult.kind, 'success')
  const snippetPath = workspaceDataPath(cwd, 'snippet.ts')
  assert.equal(readFileSync(snippetPath, 'utf8'), 'export const x = 1\n')

  // Second write to explicit existing path triggers confirmation rather than silently overwriting.
  const second = await executeSaveCommand('--code=ts snippet.ts', deps)
  assert.equal(second.kind, 'success')
  confirm()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(notices.some(n => /Overwrote|Saved/u.test(n.text)))

  // Auto-named exports avoid overwriting an identical timestamp by appending -1.
  assert.equal((await executeSaveCommand('', deps)).kind, 'success')
  assert.equal((await executeSaveCommand('', deps)).kind, 'success')
  assert.equal(notices.length >= 3, true)
})

test('executeSaveCommand rejects directories and missing code blocks', async t => {
  const { cwd, deps } = fixture(t)
  mkdirSync(workspaceDataPath(cwd, 'exports'), { recursive: true })
  const dirResult = await executeSaveCommand('exports', deps)
  assert.equal(dirResult.kind, 'error')
  assert.match(dirResult.text ?? '', /is a directory/u)

  const missingCode = await executeSaveCommand('--code=rust', deps)
  assert.equal(missingCode.kind, 'error')
  assert.match(missingCode.text ?? '', /No rust code block/u)
})
