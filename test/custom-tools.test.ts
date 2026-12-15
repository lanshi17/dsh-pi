/**
 * Custom tools: module validation, listing, hash trust, registration and
 * reload over a fake tools service.
 * @module dsh-pi/test/custom-tools
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveConfig } from '../src/config.ts'
import type { LoggerLike, ToolDefinitionLike } from '../src/contracts.ts'
import {
  MAX_TOOL_FILE_BYTES,
  customToolsStatus,
  listLegacyPiExtensionFiles,
  customToolsStatusText,
  listToolFiles,
  parseToolModule,
  registerCustomTools,
  reloadCustomTools,
  toolsDir,
  trustCustomTools,
  untrustCustomTools,
  userToolsDir,
} from '../src/custom-tools.ts'
import { createFakeContext } from './helpers.ts'

function tempRoot(t: { after(fn: () => void): void }): { cwd: string, home: string } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-tools-'))
  t.after(() => { rmSync(root, { recursive: true, force: true }) })
  return { cwd: join(root, 'project'), home: join(root, 'home') }
}

function moduleText(name: string): string {
  return [
    'export default {',
    `  name: ${JSON.stringify(name)},`,
    '  description: "test tool",',
    '  parameters: { type: "object", properties: {} },',
    '  output: { schema: { type: "string" }, render: () => [{ type: "text", text: "ok" }] },',
    '  async execute() { return "ok" },',
    '}',
    '',
  ].join('\n')
}

function writeModule(cwd: string, file: string, text: string): string {
  const dir = toolsDir(cwd)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, file)
  writeFileSync(path, text, 'utf8')
  return path
}

const valid = {
  name: 'hello',
  description: 'Say hello',
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'string' }, render: () => [] },
  execute: async () => 'ok',
}

test('parseToolModule accepts one definition or an array', () => {
  assert.equal(parseToolModule(valid).tools.length, 1)
  assert.equal(parseToolModule([valid, { ...valid, name: 'second' }]).tools.length, 2)
  assert.deepEqual(parseToolModule(valid).errors, [])
})

test('parseToolModule rejects malformed definitions with reasons', () => {
  const cases: [unknown, RegExp][] = [
    [null, /must be an object/u],
    [{ ...valid, name: '' }, /needs a name/u],
    [{ ...valid, name: 'bad name!' }, /needs a name/u],
    [{ ...valid, description: '' }, /non-empty description/u],
    [{ ...valid, parameters: undefined }, /parameters/u],
    [{ ...valid, output: { schema: { type: 'string' } } }, /output\.schema/u],
    [{ ...valid, output: { schema: {}, render: 1 } }, /output\.schema/u],
    [{ ...valid, execute: undefined }, /"execute"/u],
  ]
  for (const [value, pattern] of cases) {
    const parsed = parseToolModule(value)
    assert.equal(parsed.tools.length, 0, `${JSON.stringify(value)} should be rejected`)
    assert.match(parsed.errors.join('\n'), pattern)
  }
})

test('listToolFiles keeps js/mjs within the size cap', t => {
  const { cwd } = tempRoot(t)
  const dir = toolsDir(cwd)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'b.mjs'), '')
  writeFileSync(join(dir, 'a.js'), '')
  writeFileSync(join(dir, 'notes.txt'), '')
  writeFileSync(join(dir, 'huge.mjs'), 'x'.repeat(MAX_TOOL_FILE_BYTES + 1))
  mkdirSync(join(dir, 'nested.mjs'))
  assert.deepEqual(listToolFiles(dir).map(file => file.path), [join(dir, 'a.js'), join(dir, 'b.mjs')])
  assert.deepEqual(listToolFiles(join(dir, 'missing')), [])
})

test('trust binds to the module contents', t => {
  const { cwd, home } = tempRoot(t)
  const path = writeModule(cwd, 'hello.mjs', moduleText('hello'))
  assert.equal(customToolsStatus(cwd, home, true).files[0]?.trusted, false)
  const trusted = trustCustomTools(cwd, home)
  assert.deepEqual(trusted.trusted, [path])
  assert.equal(customToolsStatus(cwd, home, true).files[0]?.trusted, true)
  writeFileSync(path, moduleText('changed'))
  assert.equal(customToolsStatus(cwd, home, true).files[0]?.trusted, false)
  untrustCustomTools(home)
  assert.equal(customToolsStatus(cwd, home, true).files[0]?.trusted, false)
})

test('customToolsStatusText names the gate, files and registrations', t => {
  const { cwd, home } = tempRoot(t)
  const disabled = customToolsStatusText(customToolsStatus(cwd, home, false))
  assert.match(disabled, /Custom tools: disabled/u)
  writeModule(cwd, 'hello.mjs', moduleText('hello'))
  const enabled = customToolsStatusText(customToolsStatus(cwd, home, true))
  assert.match(enabled, /Custom tools: enabled/u)
  assert.match(enabled, /untrusted .*hello\.mjs/u)
  assert.match(enabled, /registered {3}none/u)
  trustCustomTools(cwd, home)
  assert.match(customToolsStatusText(customToolsStatus(cwd, home, true)), /trusted {2}.*hello\.mjs/u)
  assert.equal(userToolsDir(home), join(home, '.dsh-pi', 'tools'))
})

test('legacy .omp/extensions packages load tools through the pi manifest', async t => {
  const { cwd, home } = tempRoot(t)
  const pkg = join(cwd, '.omp', 'extensions', 'legacy-pack')
  mkdirSync(pkg, { recursive: true })
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'legacy-pack', pi: { extensions: ['index.mjs'] } }))
  const entry = join(pkg, 'index.mjs')
  writeFileSync(entry, [
    'export default function (pi) {',
    '  pi.registerTool({',
    '    name: "legacy_tool",',
    '    description: "legacy tool",',
    '    parameters: { type: "object", properties: { x: { type: "number" } } },',
    '    async execute(_id, params, _signal, _onUpdate, _ctx) { return { value: params.x + 1 } },',
    '  })',
    '}',
    '',
  ].join('\n'))
  assert.deepEqual(listLegacyPiExtensionFiles(cwd, home).map(file => file.path), [entry])
  trustCustomTools(cwd, home)
  assert.equal(customToolsStatus(cwd, home, true).files.some(file => file.path === entry && file.trusted), true)
  const registered: ToolDefinitionLike[] = []
  const fake = createFakeContext({
    tools: { register(definition: ToolDefinitionLike) { registered.push(definition); return () => {} } },
  })
  const dispose = registerCustomTools(fake.ctx, resolveConfig({ customTools: true }), fake.ctx.logger as unknown as LoggerLike, { home })
  try {
    const status = await reloadCustomTools(cwd)
    assert.deepEqual(status.registered, ['legacy_tool'])
    assert.deepEqual(await registered[0]?.execute({ x: 1 }, {}), { value: 2 })
  } finally {
    dispose()
  }
})

test('an untrusted module never loads and reports why', async t => {
  const { cwd, home } = tempRoot(t)
  const registered: ToolDefinitionLike[] = []
  const fake = createFakeContext({
    tools: { register(definition: ToolDefinitionLike) { registered.push(definition); return () => {} } },
  })
  const dispose = registerCustomTools(fake.ctx, resolveConfig({ customTools: true }), fake.ctx.logger as unknown as LoggerLike, { home })
  try {
    writeModule(cwd, 'pending.mjs', moduleText('pending_tool'))
    const status = await reloadCustomTools(cwd)
    assert.equal(registered.length, 0, 'untrusted modules never load')
    assert.deepEqual(status.registered, [])
    assert.match(status.errors.join('\n'), /pending\.mjs: untrusted/u)
  } finally {
    dispose()
  }
})

test('reload swaps a re-trusted module and disposes the old registration', async t => {
  const { cwd, home } = tempRoot(t)
  const registered: ToolDefinitionLike[] = []
  const disposed: string[] = []
  const fake = createFakeContext({
    tools: {
      register(definition: ToolDefinitionLike) {
        registered.push(definition)
        return () => { disposed.push(definition.name) }
      },
    },
  })
  const dispose = registerCustomTools(fake.ctx, resolveConfig({ customTools: true }), fake.ctx.logger as unknown as LoggerLike, { home })
  try {
    const path = writeModule(cwd, 'hello.mjs', moduleText('hello'))
    trustCustomTools(cwd, home)
    const status = await reloadCustomTools(cwd)
    assert.deepEqual(status.registered, ['hello'])
    assert.equal(registered.length, 1)
    assert.equal(await registered[0]?.execute({}, {}), 'ok')
    assert.deepEqual(registered[0]?.output.render({}, 'ok'), [{ type: 'text', text: 'ok' }])

    writeFileSync(path, moduleText('hello_two'))
    trustCustomTools(cwd, home)
    const reloaded = await reloadCustomTools(cwd)
    assert.deepEqual(reloaded.registered, ['hello_two'])
    assert.deepEqual(disposed, ['hello'], 'the previous registration is disposed')
    assert.equal(registered.length, 2)
  } finally {
    dispose()
  }
  assert.deepEqual(disposed, ['hello', 'hello_two'], 'disposal removes the live registration')
})

test('the first session decides which project tools load', async t => {
  const { cwd, home } = tempRoot(t)
  writeModule(cwd, 'hello.mjs', moduleText('hello'))
  trustCustomTools(cwd, home)
  const registered: ToolDefinitionLike[] = []
  const fake = createFakeContext({
    tools: { register(definition: ToolDefinitionLike) { registered.push(definition); return () => {} } },
  })
  const dispose = registerCustomTools(fake.ctx, resolveConfig({ customTools: true }), fake.ctx.logger as unknown as LoggerLike, { home })
  try {
    fake.emit('agent/created', { agent: { session: { id: 's', header: { cwd } } } })
    const deadline = Date.now() + 2_000
    while (registered.length === 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.deepEqual(registered.map(definition => definition.name), ['hello'])
  } finally {
    dispose()
  }
})

test('a disabled loader registers nothing', async t => {
  const { cwd, home } = tempRoot(t)
  writeModule(cwd, 'hello.mjs', moduleText('hello'))
  trustCustomTools(cwd, home)
  const registered: ToolDefinitionLike[] = []
  const fake = createFakeContext({
    tools: { register(definition: ToolDefinitionLike) { registered.push(definition); return () => {} } },
  })
  const dispose = registerCustomTools(fake.ctx, resolveConfig({ customTools: false }), fake.ctx.logger as unknown as LoggerLike, { home })
  await reloadCustomTools(cwd)
  assert.equal(registered.length, 0)
  assert.match(customToolsStatusText(customToolsStatus(cwd, home, false)), /disabled/u)
  dispose()
})

test('a module with a bad shape reports an error instead of registering', async t => {
  const { cwd, home } = tempRoot(t)
  const path = writeModule(cwd, 'bad.mjs', 'export default { name: "bad" }\n')
  trustCustomTools(cwd, home)
  const registered: ToolDefinitionLike[] = []
  const fake = createFakeContext({
    tools: { register(definition: ToolDefinitionLike) { registered.push(definition); return () => {} } },
  })
  const dispose = registerCustomTools(fake.ctx, resolveConfig({ customTools: true }), fake.ctx.logger as unknown as LoggerLike, { home })
  const status = await reloadCustomTools(cwd)
  assert.equal(registered.length, 0)
  assert.match(status.errors.join('\n'), /bad\.mjs: tool\[0\]/u)
  assert.equal(path.endsWith('bad.mjs'), true)
  dispose()
})
