/**
 * LSP config, formatting, the JSON-RPC client against a fake server, the
 * manager and the `lsp` tool.
 * @module dsh-pi/test/lsp
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import {
  LspClient,
  LspError,
  LspManager,
  formatDiagnostics,
  formatHover,
  formatLocations,
  languageIdFor,
  lspConfigPath,
  parseLspConfig,
  readLspConfig,
  serverForFile,
  type LspConfig,
} from '../src/tools/lsp/lsp.ts'
import { createLspTool, registerLspTool } from '../src/tools/lsp/lsp-tool.ts'

const fixture = fileURLToPath(new URL('./fixtures/fake-lsp.mjs', import.meta.url))

function fakeConfig(extensions = ['.fake']): LspConfig {
  return { servers: { fake: { command: process.execPath, args: [fixture], extensions, languageId: 'plaintext' } } }
}

function tempDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-lsp-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

test('languageIdFor maps common extensions', () => {
  assert.equal(languageIdFor('.ts'), 'typescript')
  assert.equal(languageIdFor('.TSX'), 'typescriptreact')
  assert.equal(languageIdFor('.py'), 'python')
  assert.equal(languageIdFor('.rs'), 'rust')
  assert.equal(languageIdFor('.go'), 'go')
  assert.equal(languageIdFor('.weird'), 'weird')
})

test('parseLspConfig validates servers', () => {
  const parsed = parseLspConfig(JSON.stringify({
    servers: {
      ts: { command: 'tsserver', args: ['--stdio'], extensions: ['.ts'], languageId: 'typescript' },
      broken: { command: '' },
      badArgs: { command: 'x', args: [1] },
      badExt: { command: 'x', extensions: ['ts'] },
    },
  }))
  assert.deepEqual(parsed.config.servers['ts'], {
    command: 'tsserver',
    args: ['--stdio'],
    extensions: ['.ts'],
    languageId: 'typescript',
  })
  assert.equal(parsed.config.servers['broken'], undefined)
  assert.equal(parsed.config.servers['badArgs'], undefined)
  assert.equal(parsed.config.servers['badExt'], undefined)
  assert.equal(parsed.errors.length, 3)
  assert.match(parseLspConfig('{nope').errors[0] ?? '', /not valid JSON/u)
  assert.match(parseLspConfig('{}').errors[0] ?? '', /needs a "servers" object/u)
})

test('readLspConfig merges the user file over the defaults', t => {
  const home = tempDir(t)
  mkdirSync(join(home, '.dsh-pi'), { recursive: true })
  writeFileSync(lspConfigPath(home), JSON.stringify({ servers: { python: { command: 'custom-py', extensions: ['.py'] } } }), 'utf8')
  const config = readLspConfig(home)
  assert.equal(config.servers['python']?.command, 'custom-py')
  assert.equal(config.servers['typescript']?.command, 'typescript-language-server')
  assert.equal(readLspConfig(join(home, 'missing')).servers['go']?.command, 'gopls')
})

test('serverForFile picks by extension', () => {
  const config = fakeConfig(['.fake'])
  assert.equal(serverForFile(config, '/w/a.fake')?.name, 'fake')
  assert.equal(serverForFile(config, '/w/a.txt'), undefined)
  const upper = fakeConfig(['.FAKE'])
  assert.equal(serverForFile(upper, '/w/a.fake')?.name, 'fake')
})

test('formatHover renders every contents shape', () => {
  assert.equal(formatHover({ contents: 'plain' }), 'plain')
  assert.equal(formatHover({ contents: { kind: 'markdown', value: '**md**' } }), '**md**')
  assert.equal(formatHover({ contents: ['one', { value: 'two' }] }), 'one\n\ntwo')
  assert.equal(formatHover(null), 'No hover information.')
  assert.equal(formatHover({ contents: { kind: 'markdown', value: '' } }), 'No hover information.')
})

test('formatLocations renders locations and links', () => {
  const uri = 'file:///w/a.ts'
  assert.equal(formatLocations([{ uri, range: { start: { line: 0, character: 2 } } }]), '/w/a.ts:1:3')
  assert.equal(formatLocations({ uri, range: { start: { line: 4, character: 0 } } }), '/w/a.ts:5:1')
  assert.equal(formatLocations([{ targetUri: uri, targetRange: { start: { line: 1, character: 1 } } }]), '/w/a.ts:2:2')
  assert.equal(formatLocations(null), 'No locations.')
  assert.equal(formatLocations([]), 'No locations.')
})

test('formatDiagnostics names severity, source and position', () => {
  const text = formatDiagnostics({
    uri: 'file:///w/a.ts',
    diagnostics: [
      { range: { start: { line: 1, character: 2 } }, severity: 1, message: 'boom', source: 'ts' },
      { range: { start: { line: 3, character: 0 } }, severity: 2, message: 'careful' },
      { range: { start: { line: 4, character: 0 } }, message: 'note' },
    ],
  })
  assert.match(text, /2:3 error \(ts\): boom/u)
  assert.match(text, /4:1 warning: careful/u)
  assert.match(text, /5:1 info: note/u)
  assert.equal(formatDiagnostics({ diagnostics: [] }), 'No diagnostics.')
})

test('the client speaks LSP against the fake server', async t => {
  const cwd = tempDir(t)
  const file = join(cwd, 'a.fake')
  writeFileSync(file, 'line one\nline two\n', 'utf8')
  const client = await LspClient.start({
    command: process.execPath,
    args: [fixture],
    cwd,
    rootUri: `file://${cwd}`,
  })
  try {
    assert.equal(await client.hover(file, 2, 3, 'plaintext'), '**hover** text')
    assert.match(await client.definition(file, 1, 1, 'plaintext'), /a\.fake:1:1$/u)
    assert.match(await client.references(file, 1, 1, 'plaintext'), /a\.fake:5:2$/u)
    const diagnostics = await client.diagnostics(file, 'plaintext')
    assert.match(diagnostics, /2:3 error \(fake\): fake error/u)
    assert.match(diagnostics, /4:1 warning: fake warning/u)
    assert.doesNotMatch(diagnostics, /version regression/u)
    const secondDiagnostics = await client.diagnostics(file, 'plaintext')
    assert.doesNotMatch(secondDiagnostics, /version regression/u, 'repeated diagnostics must monotonically increase didChange version')
    await assert.rejects(client.request('textDocument/unknown', {}), /unknown method/u)
  } finally {
    await client.stop()
  }
})

test('the manager reuses one client and refuses unconfigured extensions', async t => {
  const cwd = tempDir(t)
  const file = join(cwd, 'a.fake')
  writeFileSync(file, 'x\n', 'utf8')
  const manager = new LspManager(fakeConfig())
  try {
    const first = await manager.clientFor(cwd, file)
    const second = await manager.clientFor(cwd, 'b.fake')
    assert.equal(first.client, second.client, 'one server per workspace and language')
    await assert.rejects(manager.clientFor(cwd, 'a.txt'), (error: unknown) => {
      assert.ok(error instanceof LspError)
      assert.match(error.message, /No LSP server is configured for "\.txt"/u)
      return true
    })
  } finally {
    await manager.dispose()
  }
})

test('the manager restarts a closed server once under concurrent callers', async t => {
  const cwd = tempDir(t)
  const file = join(cwd, 'a.fake')
  writeFileSync(file, 'x\n', 'utf8')
  const manager = new LspManager(fakeConfig())
  try {
    const first = await manager.clientFor(cwd, file)
    await first.client.stop()
    const [a, b] = await Promise.all([manager.clientFor(cwd, file), manager.clientFor(cwd, file)])
    assert.notEqual(a.client, first.client)
    assert.equal(a.client, b.client, 'concurrent callers share the replacement server')
  } finally {
    await manager.dispose()
  }
})

test('the lsp tool returns text and explains bad arguments', async t => {
  const cwd = tempDir(t)
  const file = join(cwd, 'a.fake')
  writeFileSync(file, 'x\n', 'utf8')
  const manager = new LspManager(fakeConfig())
  const tool = createLspTool(manager, () => cwd)
  try {
    assert.equal(await tool.execute({ action: 'hover', file: 'a.fake', line: 1, column: 1 }, {}), '**hover** text')
    const second = join(cwd, 'b.fake')
    writeFileSync(second, 'y\n', 'utf8')
    assert.match(String(await tool.execute({ action: 'definition', file: 'b.fake', line: 1, column: 1 }, {})), /b\.fake:1:1$/u)
    const sessionCwd = join(cwd, 'session')
    mkdirSync(sessionCwd, { recursive: true })
    writeFileSync(join(sessionCwd, 'c.fake'), 'z\n', 'utf8')
    assert.match(String(await tool.execute({ action: 'definition', file: 'c.fake', line: 1, column: 1 }, { agent: { session: { header: { cwd: sessionCwd } } } })), /session\/c\.fake:1:1$/u)
    assert.match(String(await tool.execute({ action: 'diagnostics', file: 'a.fake' }, {})), /fake error/u)
    await assert.rejects(() => tool.execute({ action: 'nope', file: 'a.fake' }, {}), /unknown action "nope"/u)
    await assert.rejects(() => tool.execute({ action: 'hover', file: 'a.fake' }, {}), /needs 1-based integer "line" and "column"/u)
    await assert.rejects(() => tool.execute({ action: 'hover', file: 'a.txt', line: 1, column: 1 }, {}), /No LSP server is configured/u)
    await assert.rejects(() => tool.execute({ action: 'hover', file: '', line: 1, column: 1 }, {}), /"file" is required/u)
  } finally {
    await manager.dispose()
  }
})

test('registerLspTool defers to a host-provided lsp tool', () => {
  const registered: unknown[] = []
  const warnings: unknown[][] = []
  const logger = { info: () => {}, warn: (...args: unknown[]) => { warnings.push(args) } }
  const tools = {
    getAll: () => [{ name: 'lsp' }],
    register: (definition: unknown) => { registered.push(definition); return () => {} },
  }
  assert.equal(registerLspTool(tools, new LspManager(fakeConfig()), logger), undefined)
  assert.equal(registered.length, 0)
  assert.equal(warnings.length, 0)
})
