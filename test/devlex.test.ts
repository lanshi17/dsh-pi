/**
 * DevLex MCP config, stdio client, manager, `devlex` tool and built-in plugin
 * gating.
 * @module dsh-pi/test/devlex
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { activeBuiltinPlugins, builtinPlugin } from '../src/app/builtin-plugins.ts'
import { resolveConfig } from '../src/shared/config/config.ts'
import {
  DEVLEX_REQUEST_TIMEOUT_MS,
  DevlexError,
  DevlexManager,
  DevlexMcpClient,
  devlexConfigPath,
  parseDevlexConfig,
  readDevlexConfig,
  type DevlexConfig,
} from '../src/tools/devlex/devlex.ts'
import { createDevlexTool, formatDevlexPayload, registerDevlexTool } from '../src/tools/devlex/devlex-tool.ts'

const fixture = fileURLToPath(new URL('./fixtures/fake-devlex.mjs', import.meta.url))

function fakeConfig(overrides: Partial<NonNullable<DevlexConfig['server']>> = {}): DevlexConfig {
  return {
    server: {
      command: process.execPath,
      args: [fixture],
      timeoutMs: 5_000,
      ...overrides,
    },
  }
}

function tempDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-devlex-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

test('parseDevlexConfig accepts flat and mcpServers server entries', () => {
  const flat = parseDevlexConfig(JSON.stringify({
    command: ' python ',
    args: ['-m', 'devlex_ml.mcp_server'],
    env: { PYTHONPATH: '/work/DevLex/python' },
    cwd: '/work/DevLex',
    timeoutMs: 12_000,
  }))
  assert.deepEqual(flat, {
    config: {
      server: {
        command: 'python',
        args: ['-m', 'devlex_ml.mcp_server'],
        env: { PYTHONPATH: '/work/DevLex/python' },
        cwd: '/work/DevLex',
        timeoutMs: 12_000,
      },
    },
    errors: [],
  })
  const nested = parseDevlexConfig(JSON.stringify({
    mcpServers: { devlex: { command: '/opt/devlex/python', args: ['-m', 'devlex_ml.mcp_server'] } },
  }))
  assert.equal(nested.config.server?.command, '/opt/devlex/python')
  assert.deepEqual(nested.config.server?.args, ['-m', 'devlex_ml.mcp_server'])
  assert.deepEqual(nested.errors, [])
})

test('parseDevlexConfig reports malformed files and fields', () => {
  assert.match(parseDevlexConfig('{nope').errors[0] ?? '', /not valid JSON/u)
  assert.match(parseDevlexConfig('[]').errors[0] ?? '', /must be a JSON object/u)
  assert.match(parseDevlexConfig('{"mcpServers":[]}').errors[0] ?? '', /"mcpServers" must be an object/u)
  assert.match(parseDevlexConfig('{"mcpServers":{}}').errors[0] ?? '', /needs "mcpServers\.devlex"/u)
  const bad = parseDevlexConfig(JSON.stringify({
    command: '',
    args: ['ok', 1],
    env: { PYTHONPATH: 2 },
    cwd: ' ',
    timeoutMs: 5,
  }))
  assert.equal(bad.config.server, undefined)
  assert.equal(bad.errors.length, 5)
  assert.match(bad.errors.join('\n'), /needs a non-empty "command"/u)
  assert.match(bad.errors.join('\n'), /"args" must be an array of strings/u)
  assert.match(bad.errors.join('\n'), /"env" must be an object of string values/u)
  assert.match(bad.errors.join('\n'), /"cwd" must be a non-empty string/u)
  assert.match(bad.errors.join('\n'), /"timeoutMs" must be an integer/u)
})

test('readDevlexConfig reads the user file before the DEVLEX_ROOT fallback', t => {
  const home = tempDir(t)
  assert.deepEqual(readDevlexConfig(home, {}), {})
  const root = join(home, 'DevLex')
  const derived = readDevlexConfig(home, { DEVLEX_ROOT: root })
  assert.equal(derived.server?.cwd, root)
  assert.equal(derived.server?.command, join(root, '.venv', 'bin', 'python'))
  assert.deepEqual(derived.server?.args, [
    '-m', 'devlex_ml.mcp_server', '--db', join(root, 'artifacts', 'devlex.sqlite'),
  ])
  assert.deepEqual(derived.server?.env, { PYTHONPATH: join(root, 'python') })

  mkdirSync(join(home, '.dsh-pi'), { recursive: true })
  writeFileSync(devlexConfigPath(home), JSON.stringify({
    mcpServers: { devlex: { command: '/custom/python', args: ['-m', 'devlex_ml.mcp_server'] } },
  }), 'utf8')
  const configured = readDevlexConfig(home, { DEVLEX_ROOT: root })
  assert.equal(configured.server?.command, '/custom/python')
})

test('malformed devlex.json errors surface instead of a missing-config message', async t => {
  const home = tempDir(t)
  const root = join(home, 'DevLex')
  mkdirSync(join(home, '.dsh-pi'), { recursive: true })
  writeFileSync(devlexConfigPath(home), '{oops', 'utf8')
  const broken = readDevlexConfig(home, { DEVLEX_ROOT: root })
  assert.equal(broken.server, undefined)
  assert.match(broken.errors?.[0] ?? '', /devlex\.json is not valid JSON/u)
  const manager = new DevlexManager(broken)
  await assert.rejects(
    () => manager.resolveTerm({ query: '页面' }),
    /Invalid DevLex configuration .*devlex\.json is not valid JSON/u,
  )
  await manager.dispose()

  writeFileSync(devlexConfigPath(home), JSON.stringify({ command: 'python', timeoutMs: 5 }), 'utf8')
  const invalidField = readDevlexConfig(home, { DEVLEX_ROOT: root })
  assert.equal(invalidField.server, undefined)
  assert.match(invalidField.errors?.join('\n') ?? '', /"timeoutMs" must be an integer between 100 and 600000/u)
  await assert.rejects(
    () => new DevlexManager(invalidField).resolveTerm({ query: 'x' }),
    /Invalid DevLex configuration .*"timeoutMs" must be an integer/u,
  )
})

test('devlex is a built-in plugin gated by the devlex config field', () => {
  assert.equal(builtinPlugin('devlex')?.configKey, 'devlex')
  assert.equal(resolveConfig({}).devlex, true)
  assert.equal(resolveConfig({ devlex: false }).devlex, false)
  assert.equal(activeBuiltinPlugins(resolveConfig({ devlex: false })).has('devlex'), false)
  assert.equal(activeBuiltinPlugins(resolveConfig({})).has('devlex'), true)
})

test('the MCP client handshakes, discovers resolve_term and returns structured results', async t => {
  const client = await DevlexMcpClient.start(fakeConfig().server!)
  t.after(() => client.close())
  const payload = await client.callTool('resolve_term', {
    query: '页面看起来很土',
    mode: 'resolve',
    domain: 'visual_design',
    top_k: 2,
  })
  assert.equal(payload['query'], '页面看起来很土')
  assert.equal(payload['mode'], 'resolve')
  assert.equal(payload['domain_filter'], 'visual_design')
  assert.equal(payload['catalog_concepts'], 3000)
  const results = payload['results'] as Record<string, unknown>[]
  assert.equal(results[0]?.['concept_id'], 'visual.glassmorphism')

  const reverse = await client.callTool('resolve_term', { query: '通透毛玻璃', mode: 'reverse' })
  assert.doesNotThrow(() => JSON.stringify(reverse['suggested_search_keywords']))
  const keywords = reverse['suggested_search_keywords'] as Record<string, unknown>
  assert.deepEqual(keywords['platforms'], ['Dribbble', 'Behance', 'Awwwards', 'GitHub'])
})

test('the MCP client surfaces protocol, tool, text and timeout failures', async t => {
  const client = await DevlexMcpClient.start(fakeConfig({ timeoutMs: 150 }).server!)
  t.after(() => client.close())
  await assert.rejects(
    () => client.callTool('resolve_term', { query: 'mcp-error' }),
    /DevLex MCP error \(-32602\): query must be a non-empty string/u,
  )
  await assert.rejects(
    () => client.callTool('resolve_term', { query: 'tool-error' }),
    /DevLex MCP tool "resolve_term" failed: DevLex retrieval failed/u,
  )
  assert.deepEqual(await client.callTool('resolve_term', { query: 'bad-json' }), { text: 'not json' })
  await assert.rejects(
    () => client.callTool('resolve_term', { query: 'slow' }),
    /timed out after 150 ms/u,
  )
  await assert.rejects(
    () => client.callTool('other_tool', { query: '页面' }),
    /DevLex MCP tool "other_tool" failed: Unknown tool: other_tool/u,
  )
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(
    () => client.callTool('resolve_term', { query: 'aborted' }, abort.signal),
    /was aborted/u,
  )
})

test('the MCP client reports a spawn failure without waiting for the kill timeout', async () => {
  const started = Date.now()
  await assert.rejects(
    () => DevlexMcpClient.start({
      command: join(tmpdir(), 'dsh-pi-missing-devlex-binary'),
      timeoutMs: 5_000,
    }),
    /DevLex MCP server failed to start/u,
  )
  assert.ok(
    Date.now() - started < 500,
    'a failed spawn must close its failed child without waiting for the SIGKILL timeout',
  )
})

test('the manager starts lazily, reuses one connection and reports missing configuration', async t => {
  const missing = new DevlexManager({})
  await assert.rejects(
    () => missing.resolveTerm({ query: '页面' }),
    /No DevLex MCP server is configured/u,
  )
  assert.equal(DEVLEX_REQUEST_TIMEOUT_MS, 60_000)

  const manager = new DevlexManager(fakeConfig(), { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} })
  t.after(() => manager.dispose())
  const first = await manager.resolveTerm({ query: '页面没有呼吸感' })
  const second = await manager.resolveTerm({ query: '页面看起来太挤', mode: 'reverse' })
  assert.equal(first['mode'], 'resolve')
  assert.equal(second['mode'], 'reverse')
  assert.ok(second['suggested_search_keywords'])
})

test('the devlex tool validates arguments, formats concepts and wraps failures', async t => {
  const manager = new DevlexManager(fakeConfig())
  t.after(() => manager.dispose())
  const tool = createDevlexTool(manager)
  assert.equal(tool.name, 'devlex')
  const text = String(await tool.execute({
    query: '页面看起来很土',
    mode: 'resolve',
    domain: 'visual_design',
    top_k: 2,
  }, {}))
  assert.match(text, /DevLex resolve · "页面看起来很土" · domain=visual_design · catalog=3000 concepts · hybrid_dense_fts5/u)
  assert.match(text, /1\. Glassmorphism \(毛玻璃效果\) \[Visual Design · visual_style · professional\] · score=0\.91/u)
  assert.match(text, /definition: A translucent surface/u)
  assert.match(text, /aliases: Frosted Glass, 毛玻璃/u)
  assert.match(text, /search_keywords: glassmorphism UI, frosted glass web design/u)

  const reverse = String(await tool.execute({ query: '通透毛玻璃', mode: 'reverse' }, {}))
  assert.match(reverse, /suggested_search_keywords: glassmorphism UI, frosted glass web design/u)
  assert.match(reverse, /platforms: Dribbble, Behance, Awwwards, GitHub/u)

  const empty = String(await tool.execute({ query: 'no-match' }, {}))
  assert.match(empty, /No DevLex concepts matched\./u)
  assert.equal(formatDevlexPayload({ text: 'plain' }), 'plain')

  await assert.rejects(() => tool.execute(null, {}), /arguments must be an object/u)
  await assert.rejects(() => tool.execute({ query: '  ' }, {}), /"query" must be a non-empty string/u)
  await assert.rejects(() => tool.execute({ query: 'x', mode: 'nope' }, {}), /"mode" must be one of resolve, reverse/u)
  await assert.rejects(() => tool.execute({ query: 'x', domain: 'nope' }, {}), /"domain" must be one of/u)
  await assert.rejects(() => tool.execute({ query: 'x', top_k: 16 }, {}), /"top_k" must be an integer between 1 and 15/u)
  await assert.rejects(() => tool.execute({ query: 'x', top_k: 1.5 }, {}), /"top_k" must be an integer/u)
  await assert.rejects(
    () => tool.execute({ query: 'tool-error' }, {}),
    (error: unknown) => {
      assert.ok(error instanceof DevlexError)
      assert.match(error.message, /devlex resolve failed: DevLex MCP tool "resolve_term" failed/u)
      assert.ok(error.cause instanceof DevlexError)
      assert.match(error.cause.message, /DevLex MCP tool "resolve_term" failed/u)
      return true
    },
  )
})

test('registerDevlexTool defers to a host-provided devlex tool', () => {
  const registered: unknown[] = []
  const warnings: unknown[][] = []
  const logger = { info: () => {}, warn: (...args: unknown[]) => { warnings.push(args) } }
  const tools = {
    getAll: () => [{ name: 'devlex' }],
    register: (definition: unknown) => { registered.push(definition); return () => {} },
  }
  assert.equal(registerDevlexTool(tools, new DevlexManager(fakeConfig()), logger), undefined)
  assert.equal(registered.length, 0)
  assert.equal(warnings.length, 0)
})
