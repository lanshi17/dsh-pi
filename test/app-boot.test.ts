/**
 * Full-app PTY boot: a temporary DSH profile with a local fake provider, the
 * real dsh-pi terminal row, real prompts and real slash commands.
 *
 * Skipped unless `script`, a compatible DSH runtime and a built `lib/types` exist.
 * @module dsh-pi/test/app-boot
 */

import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { installedHome, installedLauncher, isolatedDshEnv, testDshFailureReason } from './installed-launcher.ts'
import { workspaceDataDir } from '../src/shared/config/data-paths.ts'
import { Agent as AdkAgent, Runner as AdkRunner } from '../src/app/adk.ts'
import { DshPiHarness } from '../src/app/sdk.ts'
import { readTuiSettings, settingsFilePath, settingsRows, settingsSnapshot, writeTuiSettings } from '../src/terminal/core/settings-file.ts'
import { estimateContent } from '@deepseek-ai/dsh-token-meter/estimate'
import { recognize } from '../src/orchestration/contracts.ts'

const repo = fileURLToPath(new URL('..', import.meta.url))

/** Drop SGR/OSC sequences so rendered text can be matched. */
function stripAnsi(text: string): string {
  return text
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/gu, '')
    .replace(/\u001B\[[0-9?;]*[ -/]*[@-~]/gu, '')
}

/** Smallest PNG a strict decoder accepts: 4×4 red raster, precomputed. */
function tinyPng(): Buffer {
  return Buffer.from('89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001049444154789c63f8cfc000470cc47100ae930ff1d05f239e0000000049454e44ae426082', 'hex')
}

function bootFailureReason(): string | undefined {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return `unsupported platform: ${process.platform}`
  if (spawnSync('sh', ['-c', 'command -v script'], { stdio: 'ignore' }).status !== 0) return 'missing `script` binary'
  const dshProblem = testDshFailureReason()
  if (dshProblem !== undefined) return dshProblem
  if (!existsSync(join(repo, 'lib', 'types', 'app', 'index.js'))) return 'missing built lib/types/app/index.js'
  return undefined
}

const bootUnavailable = bootFailureReason()
if (bootUnavailable !== undefined && process.env['DSH_PI_REQUIRE_APP_BOOT'] === '1') {
  throw new Error(`DSH_PI_REQUIRE_APP_BOOT=1 is set but app-boot prerequisites are missing: ${bootUnavailable}`)
}

function canBoot(): boolean {
  return bootUnavailable === undefined
}

type ModelScript = (body: string) => Promise<string | { id: string, name: string, args: unknown }[]>
/** OpenAI-compatible SSE server: plain text, or one `read` tool call first. */
async function startFakeProvider(options: { readonly script?: ModelScript, readonly failFirst?: boolean, readonly toolFile?: string, readonly writeContent?: string, readonly toolCount?: number, readonly beforeToolReply?: () => Promise<void>, readonly streamText?: AsyncIterable<string>, readonly planReview?: boolean, readonly todoWrite?: boolean, readonly askUser?: boolean, readonly sequence?: readonly string[], readonly listModels?: boolean, readonly echoUserContent?: boolean, readonly slowCommand?: string, readonly afterSlowCommandFile?: string, readonly capture?: { bodies: string[] }, readonly expectedKey?: string, readonly reject?: boolean } = {}): Promise<{ port: number, server: Server }> {
  let calls = 0
  let modelLists = 0
  const server = createServer((request, response) => {
    if (options.expectedKey !== undefined && request.headers.authorization !== `Bearer ${options.expectedKey}`) {
      response.writeHead(401).end()
      return
    }
    if (options.listModels === true && request.method === 'GET' && request.url === '/v1/models') {
      if (!['Bearer test-key', 'Bearer rotated-key'].includes(String(request.headers.authorization))) {
        response.writeHead(401).end()
        return
      }
      response.writeHead(200, { 'content-type': 'application/json' })
      const id = modelLists++ === 0 ? 'fixture-listed-model' : 'fixture-new-model'
      response.end(JSON.stringify({ data: [{ id }] }))
      return
    }
    if (options.listModels === true && request.method === 'POST' && request.headers.authorization !== 'Bearer rotated-key') {
      response.writeHead(401).end()
      return
    }
    if (request.method !== 'POST' || !(request.url ?? '').includes('chat/completions')) {
      response.writeHead(404, { 'content-type': 'application/json' })
      response.end('{}')
      return
    }
    let body = ''
    request.on('data', (chunk: Buffer) => { body += chunk.toString('utf8') })
    request.on('end', async () => {
      if (options.listModels === true && JSON.parse(body).model !== 'fixture-new-model') {
        response.writeHead(400).end()
        return
      }
      if (options.reject === true) {
        options.capture?.bodies.push(body)
        response.writeHead(400, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'DSH route rejected the prompt', type: 'invalid_request_error' } }))
        return
      }
      if (options.failFirst && calls++ === 0) {
        options.capture?.bodies.push(body)
        response.writeHead(400, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'fixture first turn failed', type: 'invalid_request_error' } }))
        return
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      const chunk = (delta: Record<string, unknown>, finish: string | null = null): string => `data: ${JSON.stringify({
        id: 'fake-1',
        object: 'chat.completion.chunk',
        created: 0,
        model: 'fake-model',
        choices: [{ index: 0, delta, finish_reason: finish }],
      })}\n\n`
      let parsed: { messages?: { role?: string }[] } = {}
      try {
        parsed = JSON.parse(body) as typeof parsed
      } catch {
        // An unparsable request still gets a plain answer.
      }
      options.capture?.bodies.push(body)
      if (options.streamText) {
        response.write(chunk({ role: 'assistant', content: '' }))
        for await (const content of options.streamText) response.write(chunk({ content }))
        response.write(chunk({}, 'stop'))
        response.end('data: [DONE]\n\n')
        return
      }
      if (options.script) {
        const result = await options.script(body)
        response.write(chunk({ role: 'assistant', content: '' }))
        if (typeof result === 'string') response.write(chunk({ content: result }))
        else response.write(chunk({ tool_calls: result.map(({ id, name, args }, index) => ({ index, id, type: 'function', function: { name, arguments: JSON.stringify(args) } })) }))
        response.write(chunk({}, typeof result === 'string' ? 'stop' : 'tool_calls'))
        response.end('data: [DONE]\n\n')
        return
      }
      const toolResults = Array.isArray(parsed.messages) ? parsed.messages.filter(message => message?.role === 'tool').length : 0
      const sawToolResult = Array.isArray(parsed.messages) && parsed.messages.some(message => message?.role === 'tool')
      if (options.askUser === true && !sawToolResult) {
        response.write(chunk({ role: 'assistant', content: '' }))
        response.write(chunk({
          tool_calls: [{
            index: 0,
            id: 'call_ask',
            type: 'function',
            function: {
              name: 'ask_user_question',
              arguments: JSON.stringify({ questions: [{
                id: 'q1',
                header: 'Confirm',
                question: 'Pick one',
                options: [{ label: 'Yes' }, { label: 'No' }],
              }] }),
            },
          }],
        }))
        response.write(chunk({}, 'tool_calls'))
        response.write('data: [DONE]\n\n')
        response.end()
        return
      }
      if (options.todoWrite === true && !sawToolResult) {
        response.write(chunk({ role: 'assistant', content: '' }))
        response.write(chunk({
          tool_calls: [{
            index: 0,
            id: 'call_todo',
            type: 'function',
            function: {
              name: 'todo_write',
              arguments: JSON.stringify({ todos: [
                { content: 'write tests', status: 'in_progress' },
                { content: 'ship it', status: 'pending' },
              ] }),
            },
          }],
        }))
        response.write(chunk({}, 'tool_calls'))
        response.write('data: [DONE]\n\n')
        response.end()
        return
      }
      if (options.planReview === true && !sawToolResult) {
        response.write(chunk({ role: 'assistant', content: '' }))
        response.write(chunk({
          tool_calls: [{
            index: 0,
            id: 'call_plan',
            type: 'function',
            function: { name: 'exit_plan_mode', arguments: JSON.stringify({ plan: '# Plan\n\n1. do the thing\n' }) },
          }],
        }))
        response.write(chunk({}, 'tool_calls'))
        response.write('data: [DONE]\n\n')
        response.end()
        return
      }
      if (options.toolFile !== undefined && !sawToolResult) {
        response.write(chunk({ role: 'assistant', content: 'Checking the requested file' }))
        response.write(chunk({
          tool_calls: Array.from({ length: options.toolCount ?? 1 }, (_, index) => ({
            index,
            id: `call_${index + 1}`,
            type: 'function',
            function: options.writeContent === undefined
              ? { name: 'read', arguments: JSON.stringify({ file_path: options.toolFile }) }
              : { name: 'write', arguments: JSON.stringify({ file_path: options.toolFile, content: options.writeContent }) },
          })),
        }))
        response.write(chunk({}, 'tool_calls'))
        response.write('data: [DONE]\n\n')
        response.end()
        return
      }
      // Steering probe: one blocking command first, so the test has a window to
      // send a second prompt, then a second tool call after that prompt.
      if (options.slowCommand !== undefined && toolResults === 0) {
        response.write(chunk({ role: 'assistant', content: '' }))
        response.write(chunk({
          tool_calls: [{
            index: 0,
            id: 'call_slow',
            type: 'function',
            function: { name: 'bash', arguments: JSON.stringify({ command: options.slowCommand, description: 'slow step' }) },
          }],
        }))
        response.write(chunk({}, 'tool_calls'))
        response.write('data: [DONE]\n\n')
        response.end()
        return
      }
      if (options.afterSlowCommandFile !== undefined && toolResults === 1) {
        response.write(chunk({ role: 'assistant', content: '' }))
        response.write(chunk({
          tool_calls: [{
            index: 0,
            id: 'call_after',
            type: 'function',
            function: { name: 'read', arguments: JSON.stringify({ file_path: options.afterSlowCommandFile }) },
          }],
        }))
        response.write(chunk({}, 'tool_calls'))
        response.write('data: [DONE]\n\n')
        response.end()
        return
      }
      if (sawToolResult) await options.beforeToolReply?.()
      response.write(chunk({ role: 'assistant', content: '' }))
      const sequenceReply = options.sequence === undefined
        ? undefined
        : options.sequence[Math.min(calls, options.sequence.length - 1)]
      calls += 1
      // A cancelled turn aborts the request while a hold is pending; the late
      // write must not throw inside the fixture's async handler.
      if (response.destroyed || response.writableEnded) return
      const requestMessages = (parsed.messages ?? []) as readonly { role?: string, content?: unknown }[]
      const echoed = options.echoUserContent === true
        ? `ECHO:${JSON.stringify(requestMessages.filter(message => message.role === 'user').map(message => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n\n'))}`
        : undefined
      response.write(chunk({ content: sequenceReply ?? echoed ?? (options.planReview === true && sawToolResult ? 'PLAN APPROVED' : options.todoWrite === true && sawToolResult ? 'TODO DONE' : options.askUser === true && sawToolResult ? 'ANSWERED' : sawToolResult ? 'TOOL DONE' : 'FAKE REPLY 42') }))
      response.write(chunk({}, 'stop'))
      response.write(`data: ${JSON.stringify({ id: 'fake-1', object: 'chat.completion.chunk', created: 0, model: 'fake-model', choices: [], usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 } })}\n\n`)
      response.write('data: [DONE]\n\n')
      response.end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const address = server.address()
  return { port: typeof address === 'object' && address !== null ? address.port : 0, server }
}

interface AppRun {
  readonly child: ChildProcessWithoutNullStreams
  output(): string
  waitFor(predicate: (text: string) => boolean, timeoutMs?: number): Promise<string>
  write(text: string): void
  waitExit(timeoutMs?: number): Promise<number | null>
}

function testEnv(home: string, extraEnv: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DSH_HOME: home,
    DSH_PI_AUTO_UPDATE: '0',
    HOME: home,
    SHELL: '/bin/sh',
    TMPDIR: join(home, 'tmp'),
    TERM: 'xterm-256color',
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
    FAKE_KEY: 'test-key',
    ...isolatedDshEnv(home),
    ...extraEnv,
  }
}

/** Create the temp DSH_HOME profile that boots this checkout against `port`. */
function createProfile(home: string, port: number, name = 'dsh-pi-test', contextWindow = 8192, extraDshPiConfig: readonly string[] = []): void {
  const headless = name === 'headless'
  const sdk = name === 'sdk'
  const shipped = headless || sdk
  const profile = join(name === 'dsh-pi' || shipped ? installedHome(home) : home, 'profiles', name)
  mkdirSync(join(home, 'tmp'), { recursive: true })
  mkdirSync(join(home, 'ws'), { recursive: true })
  mkdirSync(profile, { recursive: true })
  if (!shipped) {
    mkdirSync(join(profile, 'node_modules', '@deepseek-harness-pi'), { recursive: true })
    symlinkSync(repo, join(profile, 'node_modules', '@deepseek-harness-pi', 'dsh-pi'), 'dir')
  }
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-dsh-pi-test',
    private: true,
    dependencies: shipped ? {} : { '@deepseek-harness-pi/dsh-pi': `link:${repo}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', headless ? '@deepseek-ai/dsh-headless' : sdk ? '@deepseek-ai/dsh-sdk-app' : '@deepseek-harness-pi/dsh-pi'] } },
  }, null, 2))
  writeFileSync(join(profile, 'cordis.patch.yml'), [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      fake:',
    '        displayName: Fake',
    '        apiKeyEnv: FAKE_KEY',
    '        api: openai-completions',
    `        baseURL: http://127.0.0.1:${String(port)}/v1`,
    '        models:',
    '          - id: fake-model',
    `            contextWindow: ${contextWindow}`,
    '            maxTokens: 1024',
    '          - id: fake-model-2',
    `            contextWindow: ${contextWindow}`,
    '            maxTokens: 1024',
    ...(shipped ? [] : [
      '- id: dsh-pi',
      '  config:',
      '    collab: true',
      // Advisor reviews each turn with an extra model call; app-boot fixtures
      // isolate request counts and exercise it in advisor.test instead.
      '    advisor: false',
      ...extraDshPiConfig.map(line => `    ${line}`),
      '- id: tui',
      '  config:',
      '    background: true',
      '    promptPrediction: false',
    ]),
    '- id: agent-default-model',
    '  config:',
    '    provider: fake',
    '    model: fake-model',
    '',
  ].join('\n'))
}

function startApp(home: string, command = 'dsh --profile dsh-pi-test', extraEnv: NodeJS.ProcessEnv = {}): AppRun {
  const args = process.platform === 'darwin'
    ? ['-q', '/dev/null', '/bin/sh', '-c', command]
    : ['-q', '-e', '-c', command, '/dev/null']
  const child = spawn('script', args, {
    cwd: join(home, 'ws'),
    env: testEnv(home, extraEnv),
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let buffer = ''
  const append = (chunk: Buffer): void => { buffer += chunk.toString('utf8') }
  child.stdout.on('data', append)
  child.stderr.on('data', append)
  return {
    child,
    output: () => buffer,
    async waitFor(predicate, timeoutMs = 30_000) {
      const deadline = Date.now() + timeoutMs
      while (!predicate(buffer)) {
        if (Date.now() > deadline) throw new Error(`timed out; captured:\n${buffer.slice(-4000)}`)
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      return buffer
    },
    write(text) { child.stdin.write(text) },
    waitExit(timeoutMs = 20_000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`did not exit; captured:\n${buffer.slice(-4000)}`)) }, timeoutMs)
        child.once('exit', code => { clearTimeout(timer); resolve(code) })
      })
    },
  }
}

async function headlessCli(home: string, args: readonly string[], stdin?: string): Promise<{
  code: number | null
  stdout: string
  stderr: string
}> {
  const child = spawn(process.execPath, [installedLauncher(home), ...args], {
    cwd: join(home, 'ws'),
    env: testEnv(home),
    stdio: ['pipe', 'pipe', 'pipe'],
    signal: AbortSignal.timeout(30_000),
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
  child.stdin.end(stdin ?? '')
  return await new Promise((resolve, reject) => {
    child.once('error', error => reject(new Error(`DSH headless could not run: ${error.message}\n${stderr}\n${stdout}`, { cause: error })))
    child.once('close', code => resolve({ code, stdout, stderr }))
  })
}

/** Type a command, dismiss the slash menu, then submit it. */
async function sendCommand(app: AppRun, command: string): Promise<void> {
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write(command)
  await new Promise(resolve => setTimeout(resolve, 200))
  app.write('\u001B')
  await new Promise(resolve => setTimeout(resolve, 150))
  app.write('\r')
  await new Promise(resolve => setTimeout(resolve, 400))
}

test('data center opens live routes, searches past conversations and restores the pre-rotation database after exit', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-data-'))
  createProfile(home, provider.port, 'dsh-pi', 131072)
  writeTuiSettings(settingsFilePath(join(home, 'data')), { fullscreen: true })
  appendFileSync(join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const launcher = installedLauncher(home)
  const data = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [launcher, 'data', ...args], { encoding: 'utf8' }))
  const app = startApp(home, `node ${JSON.stringify(launcher)} -- search-sample-329`)
  t.after(() => {
    app.child.kill('SIGKILL')
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  const press = async (input: string, expected: string) => {
    const start = app.output().length
    app.write(input)
    await app.waitFor(text => stripAnsi(text.slice(start)).includes(expected), 5500)
  }
  const dismiss = async () => {
    const start = app.output().length
    app.write('\u001b')
    await app.waitFor(text => text.length > start, 3000)
    // Let the overlay teardown and its redraw settle before the next command.
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  const down = '\u001b[B'
  await app.waitFor(text => text.includes('FAKE REPLY 42'), 12000)
  await press('/data\r', 'Data center')
  await press('\r', 'Search conversations')
  await press('\r', 'Search by title')
  await press('search-sample-329\r', 'Clear search')
  await dismiss()
  await press('/data providers\r', 'Add provider')
  await press(`${down}\r`, 'Manage models')
  await press(`${down}\r`, 'fake-model-2')
  await press(`${down}\r`, 'Set default for new chats')
  await press(`${down}\r`, 'default')
  assert.equal(data('providers').default.model, 'fake-model-2')
  await dismiss()
  await press('/data backups\r', 'Create backup')
  await press('\r', 'Database snapshot')
  const [{ id }] = data('backups')
  assert.equal(data('verify', id).id, id)
  const blocked = spawnSync(process.execPath, [launcher, 'data', 'restore', id, '--yes'], { encoding: 'utf8' })
  assert.equal(blocked.status, 1)
  assert.match(blocked.stderr, /in use/u)
  await dismiss()
  await press('/data keys\r', 'Add API key')
  await press(`${down}\r`, 'Store API key')
  await press('\r', 'Enter save')
  const value = 'private-fixture-opaque-58283'
  await press(`\x1b[200~${value}\x1b[201~\r`, 'Encrypted')
  assert.deepEqual(data('keys'), [{ name: 'FAKE_KEY', kind: 'ref' }])
  assert.ok(!app.output().includes(value))
  await press(`${down}\r`, 'Rotate API key')
  await press(`${down}\r`, 'Environment fallback')
  await press('y', 'FAKE_KEY · Environment')
  assert.deepEqual(data('keys'), [])
  await press(`${down}\r`, 'Store API key')
  await press('\r', 'Enter save')
  await press(`\x1b[200~${value}\x1b[201~\r`, 'Encrypted')
  await dismiss()
  await press('/data backups\r', 'Create backup')
  await press(`${down}\r`, 'Restore and exit')
  await press(`${down}\r`, 'Replace all database')
  const done = app.waitExit(10000)
  app.write('y')
  assert.equal(await done, 0, stripAnsi(app.output().slice(-1000)))
  assert.match(stripAnsi(app.output()), /"rollback"/u)
  assert.deepEqual(data('keys'), [])
  assert.equal(data('backups').length, 2)
  const [chat] = data('sessions', 'search-sample-329')
  assert.equal(chat.active, false)
  assert.deepEqual(data('preview', chat.id).map((entry: {text: string}) => entry.text), ['search-sample-329', 'FAKE REPLY 42'])
  data('label', chat.id, '已完成的对话')
  data('archive', chat.id)
  assert.deepEqual(data('sessions'), [])
  assert.equal(data('sessions', '--archived')[0].title, '已完成的对话')
  data('unarchive', chat.id)
  assert.equal(data('sessions')[0].id, chat.id)
  const reopened = startApp(home, `node ${JSON.stringify(launcher)}`)
  t.after(() => { if (reopened.child.exitCode === null) reopened.child.kill('SIGKILL') })
  await reopened.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 10000)
  reopened.write('/lang zh\r')
  await reopened.waitFor(text => text.includes('语言：中文（已保存）'), 3000)
  reopened.write('/data sessions 329\r')
  await reopened.waitFor(text => text.includes('已完成的对话') && text.includes('清除搜索'), 4000)
  reopened.write(`${down.repeat(3)}\r`)
  await reopened.waitFor(text => text.includes('打开对话'), 3000)
  reopened.write('\r')
  await reopened.waitFor(text => text.includes('FAKE REPLY 42'), 10000)
  const finished = reopened.waitExit()
  reopened.write('/exit\r')
  assert.equal(await finished, 0)
  assert.equal(capture.bodies.length, 1)
})

test('/restart flushes and resumes without replaying the launch prompt or losing pending schedules', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-restart-'))
  createProfile(home, provider.port, 'dsh-pi')
  appendFileSync(join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const app = startApp(home, `node ${JSON.stringify(installedLauncher(home))} -- restart-marker`, { DSH_PI_AUTO_UPDATE: '0' })
  t.after(() => {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
    provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true })
  })
  await app.waitFor(text => text.includes('FAKE REPLY 42'))
  app.write('/schedule 1h scheduled-later\r')
  await app.waitFor(text => text.includes('Scheduled #1'), 4000)
  app.write('/restart\r')
  await app.waitFor(text => text.includes('cancel schedules'), 4000)
  app.write('/schedule cancel all\r')
  await app.waitFor(text => text.includes('Cancelled 1 scheduled'), 4000)
  const start = app.output().length
  app.write('/restart\r')
  await app.waitFor(text => stripAnsi(text.slice(start)).includes('Saving this session for restart'), 4000)
  await app.waitFor(text => text.lastIndexOf('\x1b[?2004h') > start && text.slice(text.lastIndexOf('\x1b[?2004h')).includes('FAKE REPLY 42'), 10000)
  app.write('/save after-restart.md\r')
  await app.waitFor(text => text.includes('Saved session'), 4000)
  assert.match(readFileSync(join(workspaceDataDir(join(home, 'ws'), installedHome(home)), 'after-restart.md'), 'utf8'), /restart-marker/u)
  assert.equal(capture.bodies.length, 1)
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('paused scheduling, bounded loops, research stop and HTML export use the live chat', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture, sequence: ['SCHEDULED RESPONSE', 'FIRST LOOP', 'SECOND LOOP', 'AUTORESEARCH STOP'] })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-automate-'))
  createProfile(home, provider.port)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const app = startApp(home)
  t.after(() => {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
    provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true })
  })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('/pause on\r')
  await app.waitFor(text => text.includes('Agents paused'), 3000)
  app.write('/schedule 1ms review changes\r')
  await app.waitFor(text => text.includes('Scheduled #1'), 3000)
  app.write('/schedule list\r')
  await app.waitFor(text => stripAnsi(text).split('#1 · ').length > 2, 3000)
  assert.equal(capture.bodies.length, 0)
  app.write('/pause off\r')
  await app.waitFor(text => text.includes('SCHEDULED RESPONSE'), 5000)
  assert.match(capture.bodies[0]!, /review changes/u)
  app.write('/loop 2 repeat twice\r')
  await app.waitFor(text => text.includes('SECOND LOOP'), 6000)
  assert.equal(capture.bodies.length, 3)
  app.write('/autoresearch 3 benchmark faster\r')
  await app.waitFor(text => text.includes('AUTORESEARCH STOP'), 5000)
  assert.match(capture.bodies[3]!, /Autoresearch iteration 1\. Goal: benchmark faster/u)
  app.write('/shake\r')
  await app.waitFor(text => /上下文未变化|[Nn]othing to trim|[Cc]ontext unchanged/u.test(stripAnsi(text)), 4000)
  app.write('/export report.html\r')
  await app.waitFor(text => /已导出离线 HTML|Exported.*HTML/u.test(stripAnsi(text)), 4000)
  const report = readFileSync(join(workspaceDataDir(join(home, 'ws'), home), 'report.html'), 'utf8')
  assert.match(report, /SCHEDULED RESPONSE/u)
  assert.match(report, /SECOND LOOP/u)
  app.write('/export report.html\r')
  await app.waitFor(text => /未覆盖|already exists/u.test(stripAnsi(text)), 4000)
  assert.equal(readFileSync(join(workspaceDataDir(join(home, 'ws'), home), 'report.html'), 'utf8'), report)
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
  assert.equal(capture.bodies.length, 4)
})

test('sampling presets reach the provider, prewalk lasts one turn, guided goals need confirmation', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture, sequence: ['HANDOFF ANSWER', 'BASE ANSWER', 'What should change?\nWhat proves success?', 'confirmed'] })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-routing-'))
  // The DSH route-switch policy reserves 64K context headroom.
  createProfile(home, provider.port, 'dsh-pi-test', 131072)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const app = startApp(home)
  t.after(() => {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
    provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true })
  })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  const submit = async (line: string, match: string) => {
    const start = app.output().length
    app.write(`${line}\r`)
    await app.waitFor(text => stripAnsi(text.slice(start)).includes(match), 5000)
  }
  await submit('/sampling temperature=0.3 maxTokens=512', 'temperature=0.3')
  await submit('/modelpreset save careful', 'Saved model preset careful')
  await submit('/sampling clear', 'Sampling overrides: defaults')
  await submit('/modelpreset careful', 'Loaded model preset careful')
  await submit('/prewalk fake/fake-model-2', 'Prewalk armed')
  await submit('one-shot', 'HANDOFF ANSWER')
  await submit('and back', 'BASE ANSWER')
  const [first, second] = capture.bodies.map(body => JSON.parse(body))
  assert.equal(first.model, 'fake-model-2')
  assert.equal(second.model, 'fake-model')
  assert.equal(first.temperature, 0.3)
  assert.equal(second.max_tokens ?? second.max_completion_tokens, 512)
  await submit('/guided-goal Improve performance', 'What should change?')
  await submit('Only parser', 'What proves success?')
  await submit('All cases pass', 'Confirm with /guided-goal start')
  assert.equal(capture.bodies.length, 3)
  assert.doesNotMatch(stripAnsi(app.output()), /Goal created:/u)
  await submit('/guided-goal start', 'Goal created: Improve performance')
  assert.match(stripAnsi(app.output()), /What proves success\? All cases pass/u)
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('paused model turns resume into an attributed /commit without staging other files', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-scoped-'))
  const cwd = join(home, 'ws')
  const provider = await startFakeProvider({ capture, toolFile: join(cwd, 'agent.txt'), writeContent: 'from this chat\n' })
  createProfile(home, provider.port)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  writeFileSync(join(cwd, 'user.txt'), 'draft')
  git('add', 'user.txt')
  const app = startApp(home)
  t.after(() => {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
    provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true })
  })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('/pause on\r')
  await app.waitFor(text => text.includes('Agents paused'), 3000)
  app.write('write the example\r')
  await app.waitFor(text => stripAnsi(text).includes('Esc cancel · Enter steer'), 3000)
  app.write('/pause status\r')
  await app.waitFor(text => stripAnsi(text).split('Agents paused').length > 2, 3000)
  assert.equal(capture.bodies.length, 0)
  app.write('/pause off\r')
  await app.waitFor(text => text.includes('TOOL DONE'), 6500)
  // The completed edit opens the task review rail; close it to return to the composer.
  await app.waitFor(text => stripAnsi(text).includes('Task edits'), 6000)
  app.write('q')
  assert.match(capture.bodies[0]!, /write the example/u)
  app.write('/commit add example\r')
  await app.waitFor(text => stripAnsi(text).includes('y/Enter commit'), 4000)
  app.write('y')
  await app.waitFor(text => /Committed [a-f0-9]+/u.test(stripAnsi(text)), 4500)
  assert.equal(git('ls-tree', '--name-only', 'HEAD'), 'agent.txt')
  assert.equal(git('diff', '--cached', '--name-only'), 'user.txt')
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('dsh-pi -c opens the latest conversation here without replaying a turn, or starts fresh', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-continue-'))
  createProfile(home, provider.port, 'dsh-pi')
  appendFileSync(join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const launcher = `node ${JSON.stringify(installedLauncher(home))}`
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  const launch = async (args: string, expected: string) => {
    const app = startApp(home, `${launcher} ${args}`)
    try {
      await app.waitFor(text => stripAnsi(text).includes(expected), 8000)
      const done = app.waitExit()
      app.write('/exit\r')
      assert.equal(await done, 0)
      const id = /dsh-pi --resume (main-session-[\da-f-]{36})/u.exec(stripAnsi(app.output()))?.[1]
      assert.ok(id)
      return id
    } finally { if (app.child.exitCode === null) app.child.kill('SIGKILL') }
  }
  const first = await launch('-c first-message', 'FAKE REPLY 42')
  const second = await launch('newest-message', 'FAKE REPLY 42')
  assert.notEqual(first, second)
  const other = await launch('--cwd .. -c other-workspace', 'FAKE REPLY 42')
  assert.notEqual(second, other)
  assert.equal(await launch('-c', 'newest-message'), second)
  assert.equal(await launch('--continue --cwd ..', 'other-workspace'), other)
  assert.equal(capture.bodies.length, 3)
})

test('the default launcher submits a literal prompt and resumes directly in its saved workspace', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port, 'dsh-pi')
    const launcher = `node ${JSON.stringify(installedLauncher(home))}`
    const env = { DSH_PI_AUTO_UPDATE: '0' }
    const app = startApp(home, `${launcher} -- --literal prompt`, env)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await app.waitFor(text => text.includes('FAKE REPLY 42'))
      await sendCommand(app, '/save out.md')
      await app.waitFor(text => text.includes('Saved session'))
      const saved = readFileSync(join(workspaceDataDir(join(home, 'ws'), installedHome(home)), 'out.md'), 'utf8')
      assert.match(saved, /FAKE REPLY 42/u)
      assert.match(saved, /--literal prompt/u)
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
      const id = /dsh-pi --resume (main-session-[\da-f-]{36})/u.exec(stripAnsi(app.output()))?.[1]
      assert.ok(id, 'the launcher prints a resumable session id')
      assert.equal(existsSync(join(home, 'ws', '.dsh-pi')), false)
      assert.equal(existsSync(join(home, 'ws', 'out.md')), false)
      assert.equal(existsSync(join(home, 'dsh-pi.sqlite')), false)
      assert.equal(existsSync(join(installedHome(home), 'dsh-pi.sqlite')), true)
      const mismatched = startApp(home, `${launcher} --resume ${id} --cwd ${JSON.stringify(home)}`, env)
      assert.equal(await mismatched.waitExit(), 1)
      assert.match(stripAnsi(mismatched.output()), /--cwd does not match the resumed session workspace/u)

      const resumed = startApp(home, `cd ${JSON.stringify(home)} && ${launcher} --resume ${id}`, env)
      try {
        await resumed.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'))
        await sendCommand(resumed, '/save resumed.md')
        await resumed.waitFor(text => text.includes('Saved session'))
        assert.match(readFileSync(join(workspaceDataDir(join(home, 'ws'), installedHome(home)), 'resumed.md'), 'utf8'), /--literal prompt/u)
        const resumedExit = resumed.waitExit()
        resumed.write('/q\r')
        assert.equal(await resumedExit, 0)
      } finally {
        if (resumed.child.exitCode === null) resumed.child.kill('SIGKILL')
      }
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the terminal hides successful account catalog refreshes but keeps diagnostics', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const profile = join(home, 'profiles', 'dsh-pi-test')
    const probe = join(profile, 'account-catalog-probe.mjs')
    writeFileSync(probe, `
export const inject = ['tui']
export function apply() {
  const tag = '[llm-deepseek-account]'
  const listing = 'model listing from https://api.deepseek.com/models'
  console.error(tag, listing + ' loaded 2 model(s), skipped 0 row(s)')
  console.error(tag, listing + ' loaded 3 model(s), skipped 1 row(s)')
  console.warn(tag, listing + ' failed (fixture failure); keeping the previous catalog')
  console.error(tag, 'fixture account error')
}
`)
    appendFileSync(join(profile, 'cordis.patch.yml'), `- insert:\n    - id: account-catalog-probe\n      name: ${JSON.stringify(pathToFileURL(probe).href)}\n`)
    const app = startApp(home)
    try {
      await app.waitFor(text => text.includes('fixture account error'))
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
      const output = stripAnsi(app.output())
      assert.doesNotMatch(output, /model listing from https:\/\/api\.deepseek\.com\/models loaded/u)
      assert.match(output, /model listing from https:\/\/api\.deepseek\.com\/models failed \(fixture failure\)/u)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('permission switches replace a temporary notice without adding rows to the exit transcript', { skip: !canBoot() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-permission-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  createProfile(home, 1)
  writeTuiSettings(settingsFilePath(home), { fullscreen: true })
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await sendCommand(app, '/permission read-only')
  await app.waitFor(text => stripAnsi(text).includes('preset read-only'), 5000)
  for (const preset of ['workspace-write', 'danger-full-access']) {
    const offset = app.output().length
    app.write('\u001b[Z')
    await app.waitFor(text => stripAnsi(text.slice(offset)).includes(`preset ${preset}`), 5000)
  }
  const redraw = async () => {
    const offset = app.output().length
    app.write('\u000c')
    const output = await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text.slice(offset))), 5000)
    return stripAnsi(output.slice(offset))
  }
  const current = await redraw()
  assert.match(current, /preset danger-full-access/u)
  assert.doesNotMatch(current, /preset (read-only|workspace-write)/u)
  // OMP may move the divider with a delete-line sequence instead of repainting it.
  const beforeExpiry = app.output().length
  await app.waitFor(text => /──|\x1b\[\d*M/u.test(text.slice(beforeExpiry)), 5000)
  assert.doesNotMatch(await redraw(), /preset danger-full-access/u)
  app.write('\u000f')
  await app.waitFor(text => stripAnsi(text).includes('Tool and context cards collapsed.'), 5000)
  await sendCommand(app, '/unknown-feedback-command')
  const warning = await redraw()
  assert.match(warning, /unknown-feedback-command/u)
  assert.doesNotMatch(warning, /Tool and context cards collapsed/u)
  await sendCommand(app, '/permission')
  await sendCommand(app, '/permission invalid-preset')
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
  const raw = app.output()
  const replay = stripAnsi(raw.slice(raw.lastIndexOf('\u001B[?1049l')))
  assert.match(replay, /current preset danger-full-access/u)
  assert.doesNotMatch(replay, /unknown-feedback-command|Tool and context cards collapsed/u)
  assert.match(replay, /unknown preset "invalid-preset"/u)
  assert.doesNotMatch(replay, /^\s*preset (read-only|workspace-write|danger-full-access)/mu)
})

test('a fresh dsh-pi session starts in danger-full-access permissions', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-permission-default-'))
  t.after(() => { provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await sendCommand(app, '/permission')
  await app.waitFor(text => stripAnsi(text).includes('current preset danger-full-access'), 5000)
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('the real app runs language, help and collab commands', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    writeTuiSettings(settingsFilePath(home), { fullscreen: false })
    const app = startApp(home)
    try {
      await sendCommand(app, '/lang zh')
      await app.waitFor(text => text.includes('语言：中文（已保存）'))
      await sendCommand(app, '/help')
      await app.waitFor(text => text.includes('命令') && text.includes('终端'))
      await app.waitFor(text => text.includes('/bg') && text.includes('/cost') && text.includes('/team') && text.includes('/balance'))
      // The bare list is a command index, not the skill catalog: concrete
      // `/skill:<name>` rows belong to the search path below.
      assert.doesNotMatch(stripAnsi(app.output()), /\/skill:[a-z]/u, 'bare /help lists no discovered skill rows')
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 200))
      await sendCommand(app, '/help semantic')
      await app.waitFor(text => stripAnsi(text).includes('/skill:semantic-compression'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 200))
      await sendCommand(app, '/help bg')
      await app.waitFor(text => text.includes('Run a shell command in the background'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 200))
      await sendCommand(app, '/collab view')
      await app.waitFor(text => text.includes('协作链接：http://127.0.0.1:'))
      await sendCommand(app, '/collab stop')
      await app.waitFor(text => text.includes('协作已停止。'))
      const exit = app.waitExit()
      await sendCommand(app, '/q')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('native Auto Resume reconciles a crash after a write before allowing further work', { skip: !canBoot(), timeout: 30000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-restart-'))
  const file = join(home, 'ws', 'receipt.txt')
  const operation = { name: 'write', args: { file_path: file, content: 'first receipt' } }
  const requests: string[] = []
  const resumed = Promise.withResolvers<void>()
  const provider = await startFakeProvider({ script: async body => {
    requests.push(body)
    if (requests.length === 1) return [{ ...operation, id: 'first' }]
    if (requests.length === 2) return [{ ...operation, id: 'repeat' }]
    resumed.resolve()
    return 'Recovery inspected'
  } })
  createProfile(home, provider.port, 'dsh-pi-test', 131072, ['orchestration: true'])
  const cut = join(home, 'cut.mjs')
  writeFileSync(cut, `export function apply(ctx) {
    ctx.on('tools/execute', async (exec, next) => {
      const result = await next()
      if (exec.callId === 'first' && !result.isError) process.exit(71)
      return result
    })
  }`)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), `- id: session-title-llm
  disabled: true
- insert:
    - id: workspace
      name: '@deepseek-ai/dsh-workspace'
    - id: connection
      name: '@deepseek-ai/dsh-client-connection'
    - id: file-upload
      name: '@deepseek-ai/dsh-client-file-upload'
    - id: session-controller
      name: '@deepseek-ai/dsh-api-session-controller'
    - id: session-auto-resume
      name: '@deepseek-ai/dsh-session-auto-resume'
      config:
        unsettledPolicy: resume
    - id: crash-after-write
      name: ${JSON.stringify(pathToFileURL(cut).href)}
`)
  const first = startApp(home)
  t.after(() => {
    if (first.child.exitCode === null) first.child.kill('SIGKILL')
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  await first.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 8000)
  const stopped = first.waitExit(6500)
  first.write('Write the receipt once\r')
  assert.equal(await stopped, 71, stripAnsi(first.output()).slice(-700))
  assert.equal(readFileSync(file, 'utf8'), 'first receipt')
  writeFileSync(file, 'external update')
  const second = startApp(home)
  try {
    t.signal.addEventListener('abort', () => resumed.reject(new Error(stripAnsi(second.output()).slice(-1500))), { once: true })
    await resumed.promise
    assert.match(requests[1]!, /The Harness was restarted/)
    assert.match(requests[1]!, /DSH session recovery/)
    assert.match(requests[2]!, /Unknown prior outcome for write/)
    assert.equal(readFileSync(file, 'utf8'), 'external update')
    const exit = second.waitExit()
    second.write('/q\r')
    assert.equal(await exit, 0)
  } finally { if (second.child.exitCode === null) second.child.kill('SIGKILL') }
})

test('native orchestration PTY: parallel children, verified dependency and Timeline versus direct reads', { skip: !canBoot(), timeout: 45000 }, async t => {
  const files = ['alpha', 'beta', 'sum']
  const values = ['red-31', 'blue-72', 'total-103']
  const goal = 'Research alpha and beta in parallel then check sum'
  for (const mode of ['direct', 'delegated', 'negative-controls', 'context-plan']) {
    const useTimeline = mode !== 'context-plan'
    const delegated = mode !== 'direct'
    const controls = mode === 'negative-controls'
    const home = mkdtempSync(join(tmpdir(), 'dsh-pi-orchestration-'))
    const target = (id: string) => join(home, 'ws', `${id}.txt`)
    const gate = Promise.withResolvers<void>()
    const seen = new Set<string>()
    const completed = new Set<string>()
    const assessed = new Set<string>()
    const proof = new Set<string>()
    const issued = new Set<string>()
    const trace: string[] = []
    let tokens = 0, started = 0, dispatched = 0, firstWave = 0, lastWave = 0
    const read = (id: string) => ({ id: `read_${id}`, name: 'read', args: { file_path: target(id) } })
    const provider = await startFakeProvider({ script: async body => {
      started ||= performance.now()
      tokens += estimateContent([{ type: 'text', text: body }])
      const request = JSON.parse(body) as { messages: { role: string, content: unknown, tool_call_id?: string }[] }
      const messages = request.messages
      const users = messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content)).join('\n')
      const results = messages.filter(m => m.role === 'tool')
      const result = (id: string) => results.find(m => m.tool_call_id === id)
      const worker = files.find(id => users.includes(`Inspect fixture ${id}`) && users.includes('bounded worker'))
      const failure = results.find(m => JSON.stringify(m.content).includes('Error:') && !['early', 'unknown', 'denied', 'direct-call', 'incomplete', 'shell'].includes(m.tool_call_id ?? ''))
      trace.push(`${worker ?? 'lead'}:${results.map(m => m.tool_call_id).join(',')}`)
      if (failure || trace.length > 40) {
        trace.push(JSON.stringify(failure?.content ?? 'too many requests').slice(0, 500))
        return 'ORCH ERROR'
      }
      if (worker) {
        if (worker === 'sum' && assessed.size !== 2) return 'ORCH ERROR'
        if (controls && worker === 'alpha' && !result('denied')) return [{ id: 'denied', name: 'write', args: { file_path: target('alpha'), content: 'unauthorized' } }]
        if (controls && worker === 'alpha' && !JSON.stringify(result('denied')?.content).includes('tool scope')) return 'ORCH ERROR'
        seen.add(worker)
        if (seen.size === 2 && !firstWave) { firstWave = performance.now(); gate.resolve() }
        await gate.promise
        if (!result(`read_${worker}`)) return [read(worker)]
        completed.add(worker)
        if (completed.size === 2) lastWave = performance.now()
        return `worker evidence ${worker}: ${JSON.stringify(result(`read_${worker}`)?.content)}`
      }
      if (!delegated) {
        if (!results.length) return files.slice(0, 2).map(read)
        if (!result('read_sum')) return [read('sum')]
      } else {
        if (useTimeline && !result('tree')) return [{ id: 'tree', name: 'timeline_tree', args: { action: 'start', title: 'Fixture comparison' } }]
        if (useTimeline && !result('leaves')) return [{ id: 'leaves', name: 'timeline_tasks', args: { tasks: [
          { id: 'group', title: 'Compare fixtures' }, ...files.map(id => ({ id, title: `Check ${id}`, parent: 'group' })),
        ] } }]
        if (controls) {
          if (!result('direct-call')) return [{ id: 'direct-call', name: 'subagent', args: { name: 'alpha', description: 'Review alpha', prompt: 'Review alpha' } }]
          if (!JSON.stringify(result('direct-call')?.content).includes('dsh_decide then dsh_dispatch')) return 'ORCH ERROR'
          const review = { id: 'alpha', objective: 'Review alpha', agent: 'subagent', scope: target('alpha'), context: [], artifacts: [], requiredCapabilities: ['read'], deliverables: ['report'], acceptance: ['value matches'] }
          if (!result('incomplete')) return [{ id: 'incomplete', name: 'dsh_decide', args: { intent: recognize(goal), decision: { kind: 'delegate', plan: { tasks: [review] } } } }]
          if (!JSON.stringify(result('incomplete')?.content).includes('decision.plan.tasks[0].allowedTools')) return 'ORCH ERROR'
          const shell = { ...review, allowedTools: ['bash'], requiredCapabilities: ['bash'], restrictions: 'read only', dependencies: [], files: [], priority: 'P1' }
          if (!result('shell')) return [{ id: 'shell', name: 'dsh_decide', args: { intent: recognize(goal), decision: { kind: 'delegate', plan: { tasks: [shell] } } } }]
          if (!JSON.stringify(result('shell')?.content).includes('bash in alpha')) return 'ORCH ERROR'
        }
        if (!result('plan')) return [{ id: 'plan', name: 'dsh_decide', args: { intent: recognize(goal), decision: { kind: 'delegate', plan: { tasks: files.map(id => ({
          id, objective: `Inspect fixture ${id}`, scope: target(id), artifacts: [target(id)], agent: 'subagent', requiredCapabilities: ['read'], allowedTools: ['read'], context: [], files: [], priority: 'P1',
          restrictions: 'read only', acceptance: ['value matches'], deliverables: ['report exact value'], dependencies: id === 'sum' ? ['alpha', 'beta'] : [],
        })) } } } }]
        if (controls && !result('unknown')) return [{ id: 'unknown', name: 'dsh_decide', args: { intent: recognize(goal), decision: { kind: 'tool', tool: 'unavailable_tool', arguments: {} } } }]
        if (controls && !JSON.stringify(result('unknown')?.content).includes('Unknown tool')) return 'ORCH ERROR'
        if (controls && !result('early')) return [{ id: 'early', name: 'timeline_tasks', args: { tasks: [{ id: 'alpha', status: 'done', note: 'premature completion' }] } }]
        if (controls && !JSON.stringify(result('early')?.content).includes('Verify alpha')) return 'ORCH ERROR'
        if (!result('wave')) { dispatched = performance.now(); return [{ id: 'wave', name: 'dsh_dispatch', args: { yield: true } }] }
        for (const id of files) {
          if (result(`assess_${id}`)) assessed.add(id)
          if (!users.includes(`worker evidence ${id}:`) || assessed.has(id)) continue
          if (!result(`read_${id}`)) return [read(id)]
          if (!JSON.stringify(result(`read_${id}`)?.content).includes(values[files.indexOf(id)]!)) return 'ORCH ERROR'
          proof.add(id)
          return [{ id: `assess_${id}`, name: 'dsh_assess', args: { id, complete: true, correct: true, evidenceQuality: 'strong', acceptance: ['value matches'], evidence: [`read_${id}`], conflicts: [], missing: [], blockers: [], status: 'verified', conclusion: `Confirmed ${id}` } }]
        }
        if (assessed.size === 2 && !result('dependent')) return [{ id: 'dependent', name: 'dsh_dispatch', args: { yield: true } }]
        if (assessed.size < 3) return 'Waiting for native delivery'
        if (useTimeline && !result('done')) return [{ id: 'done', name: 'timeline_tasks', args: { tasks: files.map(id => ({ id, status: 'done', note: 'Independently verified' })) } }]
        if (useTimeline && !result('remaining')) return [{ id: 'remaining', name: 'timeline_pull', args: {} }]
      }
      const confirmed = files.flatMap((id, index) => JSON.stringify(result(`read_${id}`)?.content ?? '').includes(values[index]!) ? [values[index]!] : [])
      for (const value of confirmed) issued.add(value)
      return `ORCH FINAL ${confirmed.join(' ')}`
    } })
    createProfile(home, provider.port, 'dsh-pi-test', 131072, ['orchestration: true'])
    const patch = join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml')
    appendFileSync(patch, '- id: session-title-llm\n  disabled: true\n')
    if (useTimeline) appendFileSync(patch, '- insert:\n    - id: timeline-experimental\n      name: "@deepseek-ai/dsh-timeline"\n      config:\n        reportsEnabled: false\n')
    files.forEach((id, i) => writeFileSync(target(id), values[i]!))
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 10000)
      app.write(`${goal}\r`)
      const output = stripAnsi(await app.waitFor(text => /ORCH (?:FINAL|ERROR)/.test(stripAnsi(text)), 10000))
      const elapsed = performance.now() - started
      assert.match(output, /ORCH FINAL red-31 blue-72 total-103/, JSON.stringify(trace))
      assert.equal(issued.size, 3)
      assert.equal(seen.size, delegated ? 3 : 0)
      assert.equal(readFileSync(target('alpha'), 'utf8'), values[0])
      if (delegated) {
        assert.equal(assessed.size, 3)
        assert.equal(proof.size, 3)
        assert.match(output, /Subagent alpha/)
        assert.match(output, /Verified/)
        assert.doesNotMatch(output, /Waiting for native delivery/)
        const db = new DatabaseSync(join(home, 'dsh-pi.sqlite'), { readOnly: true })
        try {
          const events = db.prepare('SELECT event FROM session_events WHERE session_id LIKE ? ORDER BY seq').all('main-session-%').map(row => JSON.parse(String(row.event)))
          const trees = events.filter(e => e.type === 'plugin:timeline/tree')
          const tasks = trees.at(-1)?.data.tree.tasks
          if (useTimeline) {
            assert.deepEqual(tasks.filter((task: { parent: string }) => task.parent === 'group').map((task: { status: string }) => task.status), ['done', 'done', 'done'])
            assert.ok(trees.some(e => e.data.tree.tasks.some((task: { note: string }) => task.note.includes('verified: Confirmed alpha'))))
          } else assert.equal(trees.length, 0)
          assert.equal(events.filter(e => e.type === 'user/message' && e.data.source.kind === 'subagent-settled').length, 3)
        } finally { db.close() }
      }
      t.diagnostic(JSON.stringify({ mode, modelRequests: trace.length, estimatedRequestTokens: tokens, elapsedMs: Math.round(elapsed), dispatchToBothMs: Math.round(firstWave - dispatched), parallelWaveMs: Math.round(lastWave - dispatched), complete: issued.size, children: completed.size, verified: assessed.size }))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      gate.resolve()
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
      provider.server.closeAllConnections()
      provider.server.close()
      rmSync(home, { recursive: true, force: true })
      if (issued.size !== 3) t.diagnostic(trace.join(' | '))
    }
  }
})
test('chat secrets are masked before render, history, persisted inbox and provider requests', { skip: !canBoot() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-chat-secrets-'))
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  createProfile(home, provider.port)
  const app = startApp(home)
  t.after(() => {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  const apiKey = `sk-proj-${'synthetic'.repeat(4)}`
  const other = 'private-fixture-65729'
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 10000)
  app.write(`\x1b[200~please check ${apiKey}\x1b[201~`)
  await app.waitFor(text => stripAnsi(text).includes('••••••'))
  app.write(`\x1b[200~password=${other}\n${'sample line\n'.repeat(25)}\x1b[201~`)
  await app.waitFor(text => stripAnsi(text).includes('paste #1'))
  app.write('\r')
  await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'))
  const request = capture.bodies.find(body => body.includes('please check'))!
  assert.equal(new Set(request.match(/DSH_CHAT_[A-F0-9]{16}/gu)).size, 2)
  const beforeHistory = app.output().length
  app.write('\x1b[A')
  await app.waitFor(text => stripAnsi(text.slice(beforeHistory)).includes('DSH_CHAT_'))
  app.write('\x1b[B')
  const beforePanel = app.output().length
  app.write('/secrets\r')
  await app.waitFor(text => stripAnsi(text.slice(beforePanel)).includes('Add secret'), 5000)
  const panelText = stripAnsi(app.output().slice(beforePanel))
  assert.match(panelText, /DSH_CHAT_[A-F0-9]{16}/u)
  assert.doesNotMatch(panelText, /Add API key|DEEPSEEK_API_KEY|Environment/u)
  const beforeAdd = app.output().length
  app.write('\r')
  await app.waitFor(text => stripAnsi(text.slice(beforeAdd)).includes('Temporary variable name'), 5000)
  app.write('\r')
  await app.waitFor(text => stripAnsi(text.slice(beforeAdd)).includes('Variable'), 5000)
  const manualSecret = 'manual-session-password-9911'
  app.write(`${manualSecret}\r`)
  await app.waitFor(
    text => new Set(stripAnsi(text).match(/DSH_CHAT_[A-F0-9]{16}/gu) ?? []).size >= 3,
    5000,
  )
  assert.ok(!stripAnsi(app.output()).includes(manualSecret))
  const beforeClose = app.output().length
  app.write('\x1b')
  await app.waitFor(text => text.length > beforeClose, 3000)
  await new Promise(resolve => setTimeout(resolve, 300))
  const namedSecret = 'named-session-secret-7712'
  const beforeNamed = app.output().length
  app.write('/secrets add MY_TEMP_KEY\r')
  await app.waitFor(text => {
    const added = stripAnsi(text.slice(beforeNamed))
    return added.includes('Session secret') && added.includes('MY_TEMP_KEY')
  }, 5000)
  app.write(`${namedSecret}\r`)
  await app.waitFor(
    text => stripAnsi(text.slice(beforeNamed)).includes('Stored [secret'),
    5000,
  )
  assert.ok(!stripAnsi(app.output()).includes(namedSecret))
  const beforeList = app.output().length
  app.write('/secrets list\r')
  await app.waitFor(text => stripAnsi(text.slice(beforeList)).includes('MY_TEMP_KEY'), 5000)
  assert.match(stripAnsi(app.output().slice(beforeList)), /\[secret DSH_CHAT_[A-F0-9]{16}\]/u)
  const beforeRemove = app.output().length
  app.write('/secrets rm MY_TEMP_KEY\r')
  await app.waitFor(text => stripAnsi(text.slice(beforeRemove)).includes('Removed'), 5000)
  const path = join(home, 'dsh-pi.sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM credentials').get()?.n, 0)
    assert.match(JSON.stringify(db.prepare('SELECT prompt FROM prompt_history').all()), /DSH_CHAT_/u)
    assert.match(JSON.stringify(db.prepare('SELECT event FROM session_events').all()), /DSH_CHAT_/u)
    for (const value of [apiKey, other]) {
      assert.ok(!stripAnsi(app.output()).includes(value))
      assert.ok(!capture.bodies.join('').includes(value))
      for (const file of [path, `${path}-wal`]) if (existsSync(file)) assert.ok(!readFileSync(file).includes(value))
    }
  } finally { db.close() }
  // Let the terminal close its log before the temporary home is removed.
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('the real app streams a single Agent row before the final Markdown report', { skip: !canBoot() }, async t => {
  const next = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  async function* response() {
    yield 'First part'
    await next.promise
    yield '\nsecond part'
    await finish.promise
    yield ' finished'
  }
  const provider = await startFakeProvider({ streamText: response() })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-stream-'))
  createProfile(home, provider.port)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const app = startApp(home, 'stty rows 16 cols 80 && dsh --profile dsh-pi-test')
  t.after(() => {
    next.resolve()
    finish.resolve()
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('stream a reply\r')
  await app.waitFor(text => stripAnsi(text).includes('Agent · First part'), 5000)
  next.resolve()
  const live = await app.waitFor(text => stripAnsi(text).includes('Agent · First part second part'), 5000)
  assert.doesNotMatch(stripAnsi(live), /Final result · Completed/u)
  assert.doesNotMatch(live, /\x1b\]9;4;/u)
  app.write('\x0c')
  await app.waitFor(text => stripAnsi(text.slice(live.length)).includes('Agent · First part second part'), 5000)
  finish.resolve()
  await app.waitFor(text => stripAnsi(text).includes('Final result · Completed') && text.includes('second part finished'), 5000)
  const offset = app.output().length
  app.write('\x0c')
  const replay = await app.waitFor(text => text.slice(offset).includes('second part finished'), 5000)
  assert.doesNotMatch(stripAnsi(replay.slice(offset)), /Agent · First part/u)
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('the real app shows tool progress before publishing only the completed report', { skip: !canBoot() }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  const probe = join(home, 'ws', 'probe.txt')
  const release = Promise.withResolvers<void>()
  const provider = await startFakeProvider({ toolFile: probe, toolCount: 5, beforeToolReply: () => release.promise })
  try {
    createProfile(home, provider.port)
    writeTuiSettings(settingsFilePath(home), { fullscreen: false })
    writeFileSync(probe, 'PTY TOOL LINE\nsecond line\n', 'utf8')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('read it\r')
      const working = stripAnsi(await app.waitFor(text => /1 more action \(1 Read\) · Ctrl\+O to expand/u.test(stripAnsi(text)) && stripAnsi(text).includes('● Read ·')))
      assert.match(working, /Agent · /u)
      assert.doesNotMatch(working, /TOOL DONE|PTY TOOL LINE|Model wait/u)
      release.resolve()
      await app.waitFor(text => text.includes('TOOL DONE') && stripAnsi(text).includes('Final result · Completed'))
      const replayStart = app.output().length
      await sendCommand(app, '/details expanded')
      await app.waitFor(text => (stripAnsi(text).match(/Tool \/ Read/gu) ?? []).length >= 5)
      assert.match(stripAnsi(app.output()), /Final result · Completed/u)
      assert.doesNotMatch(stripAnsi(app.output().slice(replayStart)), /Checking the requested file/u)
      await sendCommand(app, '/tools list')
      await app.waitFor(text => /⬢ Tools · \d+/u.test(stripAnsi(text)))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    release.resolve()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app runs a shell line without starting a model turn', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await sendCommand(app, '!echo hello && echo world')
      await app.waitFor(text => stripAnsi(text).includes('$ echo hello && echo world'))
      await app.waitFor(text => stripAnsi(text).includes('exit 0'))
      const rendered = stripAnsi(app.output())
      assert.ok(rendered.includes('hello'), 'the first output line is painted')
      assert.ok(rendered.includes('world'), 'the second output line is painted')
      // The line never became a turn: the fake provider answers anything it
      // receives, so its reply would be proof of a model call.
      assert.equal(rendered.includes('FAKE REPLY 42'), false, 'no model turn started')
      // Leading whitespace is trimmed before routing, so a stray space must not
      // turn the line into a model prompt.
      await sendCommand(app, '  !echo spaced')
      await app.waitFor(text => stripAnsi(text).includes('$ echo spaced'))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('a shell line waits for a password in a masked prompt', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-shell-password-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port)
  writeFileSync(join(home, 'ws', 'prompt-fixture.sh'), [
    '#!/bin/sh',
    "printf 'Password: '",
    'IFS= read -r pw',
    `printf 'TTY=%s LEN=%s\\n' "$([ -t 0 ] && echo yes || echo no)" "\${#pw}"`,
    '',
  ].join('\n'))
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 10000)
  const before = app.output().length
  await sendCommand(app, '!sh prompt-fixture.sh')
  await app.waitFor(text => stripAnsi(text.slice(before)).includes('Password required'), 6000)
  assert.doesNotMatch(stripAnsi(app.output().slice(before)), /secret-42/u)
  app.write('secret-42')
  await app.waitFor(text => stripAnsi(text.slice(before)).includes('*********'), 4000)
  assert.doesNotMatch(stripAnsi(app.output().slice(before)), /secret-42/u)
  app.write('\r')
  await app.waitFor(text => stripAnsi(text.slice(before)).includes('LEN=9'), 6000)
  const rendered = stripAnsi(app.output().slice(before))
  assert.match(rendered, /TTY=yes/u)
  assert.doesNotMatch(rendered, /secret-42/u)
  const beforeSecret = app.output().length
  app.write('/secrets add SUDO_PASSWORD\r')
  await app.waitFor(text => {
    const added = stripAnsi(text.slice(beforeSecret))
    return added.includes('Session secret') && added.includes('SUDO_PASSWORD')
  }, 5000)
  const savedPassword = 'reuse-sudo-pass'
  app.write(`${savedPassword}\r`)
  await app.waitFor(text => stripAnsi(text.slice(beforeSecret)).includes('Stored [secret'), 5000)
  const beforeSaved = app.output().length
  await sendCommand(app, '!sh prompt-fixture.sh')
  await app.waitFor(text => stripAnsi(text.slice(beforeSaved)).includes('Password required'), 6000)
  await app.waitFor(text => stripAnsi(text.slice(beforeSaved)).includes('SUDO_PASSWORD'), 5000)
  app.write('\x1b[B')
  await app.waitFor(text => /❯\s+SUDO_PASSWORD/u.test(stripAnsi(text.slice(beforeSaved))), 4000)
  app.write('\r')
  await app.waitFor(text => stripAnsi(text.slice(beforeSaved)).includes('LEN=15'), 6000)
  assert.doesNotMatch(stripAnsi(app.output().slice(beforeSaved)), new RegExp(savedPassword, 'u'))
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('a shell line exports named session secrets to its child environment only', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-shell-env-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port)
  writeFileSync(join(home, 'ws', 'export-fixture.sh'), [
    '#!/bin/sh',
    'printf "%s" "${SHELL_EXPORT_KEY:-unset}" > exported.txt',
    '',
  ].join('\n'))
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 10000)
  const secretValue = 'exported-session-value-8241'
  const beforeSecret = app.output().length
  app.write('/secrets add SHELL_EXPORT_KEY\r')
  await app.waitFor(text => {
    const added = stripAnsi(text.slice(beforeSecret))
    return added.includes('Session secret') && added.includes('SHELL_EXPORT_KEY')
  }, 5000)
  app.write(`${secretValue}\r`)
  await app.waitFor(text => stripAnsi(text.slice(beforeSecret)).includes('Stored [secret'), 5000)
  const exported = join(home, 'ws', 'exported.txt')
  await sendCommand(app, '!sh export-fixture.sh')
  await app.waitFor(() => existsSync(exported) && readFileSync(exported, 'utf8') === secretValue, 6000)
  assert.ok(!stripAnsi(app.output()).includes(secretValue), 'the masked secret never enters the transcript')
  const beforeRemove = app.output().length
  app.write('/secrets rm SHELL_EXPORT_KEY\r')
  await app.waitFor(text => stripAnsi(text.slice(beforeRemove)).includes('Removed'), 5000)
  await sendCommand(app, '!sh export-fixture.sh')
  await app.waitFor(() => readFileSync(exported, 'utf8') === 'unset', 6000)
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('model shell calls receive named session secrets for the session without exposing values', { skip: !canBoot() }, async t => {
  const secretValue = 'model-shell-secret-58291'
  const seen: string[] = []
  const provider = await startFakeProvider({
    capture: { bodies: seen },
    script: async body => {
      const messages = (JSON.parse(body) as { messages?: { role?: string }[] }).messages ?? []
      if (!messages.some(message => message.role === 'tool')) {
        return [{
          id: 'call_secret_env',
          name: 'bash',
          args: {
            description: 'Read session secret environment',
            command: 'printf "%s|%s" "${MODEL_SHELL_KEY:-unset}" "${UNNAMED_SHELL_KEY:-unset}" > model-secret.txt',
          },
        }]
      }
      return 'MODEL SECRET DONE'
    },
  })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-model-secret-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 10000)
  const beforeAdd = app.output().length
  app.write('/secrets add MODEL_SHELL_KEY\r')
  await app.waitFor(text => {
    const added = stripAnsi(text.slice(beforeAdd))
    return added.includes('Session secret') && added.includes('MODEL_SHELL_KEY')
  }, 5000)
  app.write(`${secretValue}\r`)
  await app.waitFor(text => stripAnsi(text.slice(beforeAdd)).includes('Stored [secret'), 5000)
  assert.ok(!stripAnsi(app.output()).includes(secretValue), 'the masked secret never enters the transcript')
  await sendCommand(app, 'read the session secret variable')
  const exported = join(home, 'ws', 'model-secret.txt')
  await app.waitFor(() => existsSync(exported) && readFileSync(exported, 'utf8') === `${secretValue}|unset`, 12000)
  await app.waitFor(text => stripAnsi(text).includes('MODEL SECRET DONE'), 12000)
  assert.ok(seen.some(body => body.includes('Session secret variables available in your shell tool child environments')))
  assert.ok(seen.some(body => body.includes('$MODEL_SHELL_KEY')))
  assert.ok(!seen.join('\n').includes(secretValue), 'the secret value never reaches the model')
  assert.ok(!stripAnsi(app.output()).includes(secretValue), 'the masked secret never enters the transcript')
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('a suggested skill never replaces a typed command on Enter', { skip: !canBoot() }, async (t) => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-usage-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  let requests = 0
  provider.server.on('request', req => { if (req.method === 'POST') requests += 1 })
  createProfile(home, provider.port)
  mkdirSync(join(home, 'ws', '.git'))
  const skill = join(home, 'ws', '.dsh', 'skills', 'usage-evidence')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: usage-evidence\ndescription: Isolated fixture skill.\n---\n\nFIXTURE SKILL BODY\n')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 5_000)
  app.write('/usage')
  await app.waitFor(text => stripAnsi(text).includes('❯ skill:usage-evidence'), 4_000)
  app.write('\r')
  await app.waitFor(text => stripAnsi(text).includes('Unknown command "/usage"'), 4_000)
  const before = app.output().length
  await sendCommand(app, '/help')
  await app.waitFor(text => stripAnsi(text.slice(before)).includes('Aliases: /search'), 4_000)
  assert.doesNotMatch(stripAnsi(app.output().slice(before)), /\/skill:usage-evidence/u)
  const search = app.output().length
  await sendCommand(app, '/help usage-evidence')
  await app.waitFor(text => stripAnsi(text.slice(search)).includes('/skill:usage-evidence'), 4_000)
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
  assert.equal(requests, 0)
})

test('launcher unions the current directory and shared skill libraries alongside bundled skills', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-general-skills-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port, 'dsh-pi')
  appendFileSync(join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  // Keep the git root above the launch directory so the cwd skill only comes
  // from the launcher's own current-directory root, not DSH's project root.
  mkdirSync(join(home, '.git'))
  const shared = join(home, 'shared-skills')
  const general = join(shared, 'general-example')
  const project = join(home, 'ws', '.agents', 'skills', 'project-example')
  mkdirSync(general, { recursive: true })
  mkdirSync(project, { recursive: true })
  writeFileSync(join(general, 'SKILL.md'), '---\nname: general-example\ndescription: Shared library fixture.\n---\n\nGENERAL LIBRARY BODY\n')
  writeFileSync(join(project, 'SKILL.md'), '---\nname: project-example\ndescription: Current directory fixture.\n---\n\nPROJECT LIBRARY BODY\n')
  const app = startApp(home, `node ${JSON.stringify(installedLauncher(home))}`, { DSH_PI_GENERAL_SKILLS_DIR: shared })
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 10_000)
  await sendCommand(app, '/skills')
  await app.waitFor(text => {
    const plain = stripAnsi(text)
    return plain.includes('general-example') && plain.includes('Shared library fixture.')
      && plain.includes('project-example') && plain.includes('Current directory fixture.')
      && plain.includes('dsh-workflow')
  }, 8000)
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
  assert.equal(capture.bodies.length, 0)
})

test('linked checkout skill roots still load when the DSH installation shadows an older dsh-pi bundle', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-shadowed-skills-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port, 'dsh-pi')
  appendFileSync(join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  // The shadow's bundle patch predates the skill-roots row, like a globally
  // installed @deepseek-harness-pi/dsh-pi shadowing the linked checkout.
  const shadow = join(home, 'shadow-dsh-pi')
  mkdirSync(shadow, { recursive: true })
  const manifest = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { name: string, version: string }
  writeFileSync(join(shadow, 'package.json'), JSON.stringify({
    name: manifest.name,
    version: manifest.version,
    type: 'module',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }))
  const localPatch = readFileSync(join(repo, 'cordis.patch.yml'), 'utf8')
  const stalePatch = localPatch.replace(/customSkillDirs: !!js >-[\s\S]*?(?=\n\n- insert:)/, 'customSkillDirs: []')
  assert.notEqual(stalePatch, localPatch)
  writeFileSync(join(shadow, 'cordis.patch.yml'), stalePatch)
  mkdirSync(join(home, '.git'))
  const shared = join(home, 'shared-skills')
  const general = join(shared, 'general-example')
  const project = join(home, 'ws', '.agents', 'skills', 'project-example')
  mkdirSync(general, { recursive: true })
  mkdirSync(project, { recursive: true })
  writeFileSync(join(general, 'SKILL.md'), '---\nname: general-example\ndescription: Shadowed shared fixture.\n---\n\nGENERAL BODY\n')
  writeFileSync(join(project, 'SKILL.md'), '---\nname: project-example\ndescription: Shadowed cwd fixture.\n---\n\nPROJECT BODY\n')
  const shadowEnv = { ...isolatedDshEnv(home, { shadowBundle: shadow }), DSH_PI_GENERAL_SKILLS_DIR: shared }
  const app = startApp(home, `node ${JSON.stringify(installedLauncher(home))}`, shadowEnv)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 10_000)
  await sendCommand(app, '/skills')
  await app.waitFor(text => {
    const plain = stripAnsi(text)
    return plain.includes('general-example') && plain.includes('Shadowed shared fixture.')
      && plain.includes('project-example') && plain.includes('Shadowed cwd fixture.')
      && plain.includes('dsh-workflow')
  }, 8000)
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
  assert.equal(capture.bodies.length, 0)
})

test('/reload-plugins discovers edits, removes stale commands and refreshes skills in a live chat', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-reload-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi-test', 8192, ['commands: true'])
  mkdirSync(join(home, 'ws', '.git'))
  const commands = join(home, 'ws', '.dsh-pi', 'commands')
  const skill = join(home, 'ws', '.dsh', 'skills', 'reloaded-example')
  mkdirSync(commands, { recursive: true })
  writeFileSync(join(commands, 'obsolete.md'), 'Old command before reload')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('/')
  await app.waitFor(text => /reload-plugins\s+Reload plugins/u.test(stripAnsi(text)), 4000)
  app.write('help dsh-obsolete\r')
  await app.waitFor(text => stripAnsi(text).includes('Old command before reload'), 5000)
  rmSync(join(commands, 'obsolete.md'))
  writeFileSync(join(commands, 'fresh.md'), 'Run refreshed prompt $1')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: reloaded-example\ndescription: Newly discovered example\n---\nReloaded skill body')
  app.write('/reload-plugins\r')
  await app.waitFor(text => stripAnsi(text).includes('Available skills:'), 8000)
  assert.match(stripAnsi(app.output()), /Reloaded 1 prompt commands and 5 bundled skills/u)
  app.write('/dsh-obsolete\r')
  await app.waitFor(text => stripAnsi(text).includes('Unknown command "/dsh-obsolete"'), 4000)
  app.write('/help skill:reloaded-example\r')
  await app.waitFor(text => stripAnsi(text).includes('Newly discovered example'), 4000)
  app.write('/dsh-fresh now\r')
  await app.waitFor(text => text.includes('FAKE REPLY 42'), 6000)
  assert.ok(capture.bodies.some(body => body.includes('Run refreshed prompt now')))
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('/retry recovers a failed skill turn and refuses a completed turn', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture, failFirst: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-retry-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  mkdirSync(join(home, 'ws', '.git'))
  // Title generation uses the same endpoint; isolate the simulated failure
  // and the completion marker to this turn's two requests.
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const skill = join(home, 'ws', '.dsh', 'skills', 'retry-example')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: retry-example\ndescription: Retry example\n---\nExact retry body')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('/skill:retry-example inspect\r')
  await app.waitFor(text => stripAnsi(text).includes('Use /retry'), 6500)
  app.write('/')
  await app.waitFor(text => /retry\s+Retry turn 1/u.test(stripAnsi(text)), 4000)
  app.write('retry\r')
  await app.waitFor(text => text.includes('FAKE REPLY 42'), 6000)
  const turns = capture.bodies.filter(body => body.includes('Exact retry body'))
  assert.equal(turns.length, 2, 'both agent requests include the skill body')
  const repeated = JSON.parse(turns[1]!).messages as { role: string; content: unknown }[]
  const userText = repeated.filter(row => row.role === 'user').map(row => JSON.stringify(row.content)).join('\n')
  assert.equal(userText.match(/Exact retry body/gu)?.length, 2, 'the original and retried skill contexts both reached the model')
  assert.equal(userText.match(/\/skill:retry-example inspect/gu)?.length, 2)
  app.write('/retry\r')
  await app.waitFor(text => stripAnsi(text).includes('The last turn completed'), 4000)
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
  assert.equal(capture.bodies.filter(body => body.includes('Exact retry body')).length, 2)
})

test('F5 retries the most recent failed turn', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture, failFirst: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-retry-f5-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('retry via f5\r')
  await app.waitFor(text => stripAnsi(text).includes('Use /retry or F5'), 6500)
  app.write('\x1b[15~')
  await app.waitFor(text => text.includes('FAKE REPLY 42'), 6000)
  const requests = capture.bodies.filter(body => body.includes('retry via f5'))
  assert.equal(requests.length, 2, 'the failed turn and the F5 retry both carry the original prompt')
  const beforeSecond = app.output().length
  app.write('\x1b[15~')
  await app.waitFor(text => stripAnsi(text.slice(beforeSecond)).includes('The last turn completed'), 4000)
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('/btw reopens the previous answer without sending a second question', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-btw-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  writeTuiSettings(settingsFilePath(home), { fullscreen: true })
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('/btw\r')
  await app.waitFor(text => text.includes('No side questions yet'), 4000)
  app.write('/btw side question example\r')
  await app.waitFor(text => text.includes('FAKE REPLY 42'), 5000)
  const before = app.output().length
  app.write('\x1b')
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text.slice(before))), 3000)
  app.write('/btw\r')
  await app.waitFor(text => stripAnsi(text.slice(before)).includes('side question example'), 4000)
  const selected = app.output().length
  app.write('\r')
  await app.waitFor(text => text.slice(selected).includes('FAKE REPLY 42'), 4000)
  assert.equal(capture.bodies.length, 1)
  const closing = app.output().length
  app.write('\x1b')
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text.slice(closing))), 3000)
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('/skill:<name> keeps the transcript compact while the model receives the skill body', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-skill-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  mkdirSync(join(home, 'ws', '.git'))
  const skill = join(home, 'ws', '.dsh', 'skills', 'usage-evidence')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: usage-evidence\ndescription: Isolated fixture skill.\n---\n\nSECRET SKILL BODY LINE\n')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 5_000)
  app.write('/skill:usage-evidence do the thing\r')
  await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'), 10_000)
  const request = capture.bodies.join('\n')
  assert.ok(request.includes('SECRET SKILL BODY LINE'), 'the model receives the full skill body')
  assert.ok(request.includes('/skill:usage-evidence do the thing'), 'the user prompt stays compact')
  const transcript = stripAnsi(app.output())
  assert.ok(transcript.includes('/skill:usage-evidence do the thing'), 'the typed prompt is shown')
  assert.ok(transcript.includes('Skill · usage-evidence'), 'the injection is a compact chip')
  assert.doesNotMatch(transcript, /SECRET SKILL BODY LINE/u, 'the skill body is never expanded in the transcript')
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('/skill:<name> carries pasted attachments with the skill body', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-skill-attachment-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  mkdirSync(join(home, 'ws', '.git'))
  const skill = join(home, 'ws', '.dsh', 'skills', 'usage-evidence')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: usage-evidence\ndescription: Isolated fixture skill.\n---\n\nSECRET SKILL BODY LINE\n')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 5_000)
  const payload = Array.from({ length: 20 }, (_, index) => `skill-attachment-line-${index}`).join('\n')
  app.write('/skill:usage-evidence ')
  app.write(`\x1b[200~${payload}\x1b[201~`)
  await app.waitFor(text => stripAnsi(text).includes('[paste #1 · 20 lines]'), 4_000)
  app.write('\r')
  await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'), 10_000)
  const request = capture.bodies.join('\n')
  assert.ok(request.includes('SECRET SKILL BODY LINE'), 'the model receives the full skill body')
  assert.ok(request.includes('skill-attachment-line-0') && request.includes('skill-attachment-line-19'), 'the model receives the pasted payload whole')
  assert.ok(request.includes('[paste #1') && request.includes('attachment'), 'the attachment association reaches the model')
  const transcript = stripAnsi(app.output())
  assert.ok(transcript.includes('/skill:usage-evidence'), 'the typed skill prompt is shown')
  assert.ok(transcript.includes('Skill · usage-evidence'), 'the injection is a compact chip')
  assert.ok(transcript.includes('[paste #1 · 20 lines]'), 'the attachment stays compact in the transcript')
  assert.doesNotMatch(transcript, /Send attachments in a chat message|attachment missing/u, 'the submission is accepted with its attachment')
  assert.doesNotMatch(transcript, /skill-attachment-line-10/u, 'the transcript never expands the paste')
  const firstBodies = capture.bodies.length
  const secondPayload = Array.from({ length: 21 }, (_, index) => `skills-attachment-line-${index}`).join('\n')
  app.write('/skills usage-evidence ')
  app.write(`\x1b[200~${secondPayload}\x1b[201~`)
  await app.waitFor(text => stripAnsi(text).includes('[paste #1 · 21 lines]'), 4_000)
  app.write('\r')
  await app.waitFor(() => capture.bodies.length > firstBodies, 10_000)
  const secondRequest = capture.bodies.slice(firstBodies).join('\n')
  assert.ok(secondRequest.includes('SECRET SKILL BODY LINE'), '/skills loads the full skill body')
  assert.ok(secondRequest.includes('skills-attachment-line-0') && secondRequest.includes('skills-attachment-line-20'), '/skills carries the pasted payload whole')
  assert.doesNotMatch(stripAnsi(app.output()), /Send attachments in a chat message|attachment missing/u, '/skills is accepted with its attachment')
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('a command rejects a pasted attachment and keeps it for a chat message', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-command-attachment-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 5_000)
  const payload = Array.from({ length: 12 }, (_, index) => `command-attachment-line-${index}`).join('\n')
  app.write('/goal ')
  app.write(`\x1b[200~${payload}\x1b[201~`)
  await app.waitFor(text => stripAnsi(text).includes('[paste #1 · 12 lines]'), 5_000)
  const submittedAt = app.output().length
  app.write('\r')
  await app.waitFor(text => stripAnsi(text.slice(submittedAt)).includes('Send attachments in a chat message. Commands cannot carry attachments.'), 5_000)
  await new Promise(resolve => setTimeout(resolve, 400))
  assert.doesNotMatch(stripAnsi(app.output().slice(submittedAt)), /attachment missing/u)
  // Remove the command prefix and submit the same draft as a normal chat message.
  app.write('\x01')
  for (let index = 0; index < '/goal '.length; index++) app.write('\x1b[3~')
  await new Promise(resolve => setTimeout(resolve, 200))
  app.write('\r')
  await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'), 10_000)
  const request = capture.bodies.join('\n')
  assert.ok(request.includes('command-attachment-line-0') && request.includes('command-attachment-line-11'), 'the restored attachment reaches the model through a chat message')
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('/init loads the btae-coding-agent skill by default', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-init-skill-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  mkdirSync(join(home, 'ws', '.git'))
  const skill = join(home, 'ws', '.dsh', 'skills', 'btae-coding-agent')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: btae-coding-agent\ndescription: Isolated BTAE bootstrap fixture.\n---\n\nBTAE SKILL BODY LINE\n')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 5_000)
  app.write('/init inspect the tests\r')
  await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'), 10_000)
  const request = capture.bodies.join('\n')
  assert.ok(request.includes('BTAE SKILL BODY LINE'), 'the model receives the btae skill body')
  assert.ok(request.includes('/skill:btae-coding-agent /init inspect the tests'), 'the visible prompt stays compact')
  assert.ok(request.includes('Initialize this workspace as a BTAE project'), 'the init instructions ride the skill context')
  assert.ok(request.includes('epe init'), 'the init instructions keep the EPE probe')
  const transcript = stripAnsi(app.output())
  assert.ok(transcript.includes('Queued BTAE initialization via skill btae-coding-agent.'))
  assert.ok(transcript.includes('Skill · btae-coding-agent'))
  assert.doesNotMatch(transcript, /BTAE SKILL BODY LINE|git check-ignore/u, 'the skill context is not expanded in the transcript')
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('/init falls back to the packaged prompt when initSkill is empty', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-init-fallback-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  const patch = join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml')
  writeFileSync(patch, readFileSync(patch, 'utf8').replace('    promptPrediction: false', "    promptPrediction: false\n    initSkill: ''"), 'utf8')
  mkdirSync(join(home, 'ws', '.git'))
  const skill = join(home, 'ws', '.dsh', 'skills', 'btae-coding-agent')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: btae-coding-agent\ndescription: Isolated BTAE bootstrap fixture.\n---\n\nBTAE SKILL BODY LINE\n')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 5_000)
  app.write('/init\r')
  await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'), 10_000)
  const request = capture.bodies.join('\n')
  assert.ok(request.includes('Initialize this workspace as a BTAE project'), 'the packaged prompt is delivered directly')
  assert.ok(request.includes('git check-ignore'), 'the packaged prompt carries the bootstrap checks')
  assert.ok(!request.includes('BTAE SKILL BODY LINE'), 'an empty initSkill ignores the installed skill')
  const transcript = stripAnsi(app.output())
  assert.ok(transcript.includes('Queued BTAE project initialization.'))
  assert.ok(!transcript.includes('Skill · btae-coding-agent'))
  const exit = app.waitExit()
  app.write('/exit\r')
  assert.equal(await exit, 0)
})

test('a launcher-seeded initial prompt cannot run a shell line', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  let requests = 0
  provider.server.on('request', req => { if (req.method === 'POST') requests += 1 })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  const sentinel = join(home, 'ws', 'sentinel')
  try {
    createProfile(home, provider.port, 'dsh-pi')
    const launcher = `node ${JSON.stringify(installedLauncher(home))}`
    const app = startApp(home, `${launcher} '!touch sentinel'`, { DSH_PI_AUTO_UPDATE: '0' })
    try {
      await app.waitFor(text => stripAnsi(text).includes('An initial prompt cannot run a shell line'))
      assert.equal(existsSync(sentinel), false, 'no child process ran')
      assert.equal(requests, 0, 'no model request was started')
      app.write('\r')
      await app.waitFor(() => existsSync(sentinel), 4_000)
      await app.waitFor(text => stripAnsi(text).includes('exit 0'))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
      assert.equal(requests, 0, 'deliberate shell execution did not start a model request')
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app presents the plan review and approves it', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider({ planReview: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/plan')
      await app.waitFor(text => text.includes('Plan mode on'))
      app.write('make a plan\r')
      await app.waitFor(text => text.includes('Approve this plan'))
      app.write('\r')
      await app.waitFor(text => text.includes('PLAN APPROVED'))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the launcher reopens the session in a new workspace after /move', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port, 'dsh-pi')
    const moved = join(home, 'moved')
    mkdirSync(moved, { recursive: true })
    const app = startApp(home, `node ${JSON.stringify(installedLauncher(home))}`)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 60_000)
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const before = app.output().length
      await sendCommand(app, `/move ${moved}`)
      await app.waitFor(() => stripAnsi(app.output().slice(before)).includes('moved'), 60_000)
      await app.waitFor(() => /dsh\s+>/.test(stripAnsi(app.output().slice(before))), 90_000)
      await new Promise(resolve => setTimeout(resolve, 1_500))
      app.write('hello again\r')
      await app.waitFor(text => text.includes('FAKE REPLY 42'))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the launcher resumes a persisted session from the picker', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port, 'dsh-pi')
    const launcher = `node ${JSON.stringify(installedLauncher(home))}`
    const first = startApp(home, launcher)
    try {
      await first.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 60_000)
      first.write('remember this\r')
      await first.waitFor(text => text.includes('FAKE REPLY 42'))
      await new Promise(resolve => setTimeout(resolve, 1_500))
      const exit = first.waitExit()
      first.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (first.child.exitCode === null) first.child.kill('SIGKILL')
    }

    const second = startApp(home, launcher)
    try {
      await second.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 60_000)
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const before = second.output().length
      await sendCommand(second, '/resume')
      await second.waitFor(() => stripAnsi(second.output().slice(before)).includes('Resume session'), 30_000)
      second.write('\u001B[B')
      await new Promise(resolve => setTimeout(resolve, 250))
      const switched = second.output().length
      second.write('\r')
      // The handoff relaunches the UI; wait for the new screen's paste-mode
      // marker so keystrokes land in the resumed app instead of the transition.
      await second.waitFor(() => {
        const tail = second.output().slice(switched)
        const ready = tail.lastIndexOf('\x1B[?2004h')
        return ready >= 0 && stripAnsi(tail.slice(ready)).includes('FAKE REPLY 42')
      }, 60_000)
      await new Promise(resolve => setTimeout(resolve, 1_500))
      const exit = second.waitExit()
      second.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (second.child.exitCode === null) second.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app opens a local file in the external editor and restores the UI', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const notes = workspaceDataDir(join(home, 'ws'), home)
    mkdirSync(notes, { recursive: true })
    writeFileSync(join(notes, 'second.md'), 'seed\n', 'utf8')
    const app = startApp(home, undefined, { EDITOR: `sh -c 'printf edited >> "$1"' sh`, VISUAL: undefined })
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/local notes')
      await app.waitFor(text => text.includes('Edited notes.md.'), 30_000)
      const file = join(notes, 'notes.md')
      assert.equal(readFileSync(file, 'utf8'), 'edited')
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await sendCommand(app, '/local')
      await app.waitFor(text => /⬢ Local files · 2/u.test(stripAnsi(text)))
      app.write('\u001B[B')
      await new Promise(resolve => setTimeout(resolve, 250))
      app.write('\r')
      await app.waitFor(text => text.includes('Edited second.md.'))
      assert.equal(readFileSync(join(notes, 'second.md'), 'utf8'), 'seed\nedited')
      app.write('hello\r')
      await app.waitFor(text => text.includes('FAKE REPLY 42'))
      await new Promise(resolve => setTimeout(resolve, 1_500))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('provider add writes the route into the profile patch', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, `/provider add local --base-url http://127.0.0.1:${String(provider.port)}/v1 --model m2 --default`)
      await app.waitFor(text => text.includes('Add provider "local"'))
      app.write('\r')
      await app.waitFor(text => text.includes('saved and set as the default'))
      const patch = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
      assert.match(patch, /local/u)
      assert.match(patch, /m2/u)
      assert.match(patch, new RegExp(`127\\.0\\.0\\.1:${String(provider.port)}`, 'u'))
      await sendCommand(app, '/provider remove local')
      await app.waitFor(text => text.includes('Remove provider "local"'))
      app.write('\r')
      await app.waitFor(text => text.includes('it was the new-session default'))
      const removed = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
      assert.doesNotMatch(removed, /^\s{6}local:/mu)
      assert.match(removed, /model: m2/u)
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('built-in provider onboarding asks for the API key and lets the user choose the default model', { skip: !canBoot() }, async (t) => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port)
  const app = startApp(home, undefined, { DEEPSEEK_API_KEY: undefined })
  try {
    await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
    app.write('/provider add\r')
    await app.waitFor(text => stripAnsi(text).includes('Choose a model provider'))
    app.write('deepseek\r')
    await app.waitFor(text => stripAnsi(text).includes('Add provider · DeepSeek'))
    const keyFrame = stripAnsi(app.output())
    const keyTail = keyFrame.slice(keyFrame.lastIndexOf('Add provider · DeepSeek'))
    assert.match(keyTail, /API key:/u)
    assert.doesNotMatch(keyTail, /Default model|Endpoint\s+https:\/\/api\.deepseek\.com/u)
    const quickKey = 'quick-fixture-key'
    app.write(`${quickKey}\r`)
    await app.waitFor(text => stripAnsi(text).includes('Choose default model · DeepSeek'))
    const pickerFrame = stripAnsi(app.output())
    const pickerTail = pickerFrame.slice(pickerFrame.lastIndexOf('Choose default model · DeepSeek'))
    assert.match(pickerTail, /deepseek-v4-pro/u)
    assert.match(pickerTail, /deepseek-flash/u)
    app.write('\r')
    await app.waitFor(text => stripAnsi(text).includes('Provider "deepseek" saved and set as the default (deepseek/deepseek-v4-pro).'))
    const patch = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
    const route = patch.slice(patch.indexOf('deepseek:'))
    assert.match(route, /apiKeyEnv: DEEPSEEK_API_KEY/u)
    assert.match(route, /api: openai-responses/u)
    assert.match(route, /baseURL: https:\/\/api\.deepseek\.com\s/u)
    await sendCommand(app, '/model deepseek/deepseek-flash')
    await app.waitFor(text => stripAnsi(text).includes('Model selected: deepseek/deepseek-flash.'))
    assert.doesNotMatch(patch + stripAnsi(app.output()), new RegExp(quickKey, 'u'))
    const sql = new DatabaseSync(join(home, 'dsh-pi.sqlite'), { readOnly: true })
    assert.equal(sql.prepare('SELECT count(*) AS n FROM credentials').get()?.n, 1)
    sql.close()
    const exit = app.waitExit()
    app.write('/q\r')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('provider onboarding saves a packaged preset missing from the installed catalog and Enter skips the connectivity check', { skip: !canBoot() }, async (t) => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port)
  const app = startApp(home, undefined, { COMMAND_CODE_API_KEY: undefined })
  try {
    await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
    const start = app.output().length
    app.write('/provider add\r')
    await app.waitFor(text => stripAnsi(text.slice(start)).includes('Choose a model provider'))
    app.write('commandcode')
    await app.waitFor(text => stripAnsi(text.slice(start)).includes('Command Code'))
    app.write('\r')
    await app.waitFor(text => stripAnsi(text.slice(start)).includes('Add provider · Command Code'))
    const keyStart = app.output().length
    app.write('commandcode-fixture-key\r')
    await app.waitFor(text => {
      const tail = stripAnsi(text.slice(keyStart))
      return tail.includes('Checking connectivity') || tail.includes('Provider "commandcode" saved')
    })
    if (!stripAnsi(app.output().slice(keyStart)).includes('Provider "commandcode" saved')) {
      app.write('\r')
    }
    await app.waitFor(text => stripAnsi(text.slice(start)).includes('Provider "commandcode" saved and set as the default'))
    const patch = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
    const route = patch.slice(patch.indexOf('commandcode:'))
    assert.match(route, /apiKeyEnv: COMMAND_CODE_API_KEY/u)
    assert.match(route, /api: openai-responses/u)
    assert.match(route, /baseURL: https:\/\/api\.commandcode\.ai\/provider\/v1\s/u)
    assert.match(route, /id: claude-sonnet-5/u)
    assert.doesNotMatch(stripAnsi(app.output()), /resolves no models/u)
    await new Promise(resolve => setTimeout(resolve, 500))
    const exit = app.waitExit()
    app.write('/q\r')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('models.yml custom providers load into the catalog and accept keys without endpoint editing', { skip: !canBoot() }, async (t) => {
  const provider = await startFakeProvider({ listModels: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port)
  const base = `http://127.0.0.1:${String(provider.port)}/v1`
  mkdirSync(join(home, '.dsh-pi', 'agent'), { recursive: true })
  const modelsFile = join(home, '.dsh-pi', 'agent', 'models.yml')
  const originalModels = [
    'providers:',
    '  custom-gw:',
    `    baseUrl: ${base}`,
    '    api: openai-completions',
    '    apiKey: CUSTOM_GW_KEY',
    '    models: [fixture-custom]',
    '  openai:',
    `    baseUrl: ${base}`,
    '    api: openai-responses',
    '    apiKey: PROXY_OPENAI_KEY',
    '    models: [fixture-override]',
    '',
  ].join('\n')
  writeFileSync(modelsFile, originalModels)
  const app = startApp(home, undefined, { CUSTOM_GW_KEY: undefined })
  try {
    await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
    await sendCommand(app, '/model custom-gw/fixture-custom')
    await app.waitFor(text => stripAnsi(text).includes('Model selected: custom-gw/fixture-custom.'))
    const patch = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
    assert.ok(patch.includes('custom-gw:'))
    assert.ok(patch.includes(base))
    assert.match(patch, /api: openai-completions/u)
    assert.match(patch, /apiKeyEnv: CUSTOM_GW_KEY/u)
    assert.match(patch, /id: fixture-custom/u)

    const before = app.output().length
    await sendCommand(app, '/provider edit custom-gw')
    await app.waitFor(text => stripAnsi(text.slice(before)).includes('Edit provider "custom-gw"'))
    const beforeKey = app.output().length
    app.write('custom-typed-key\r')
    await app.waitFor(text => stripAnsi(text.slice(beforeKey)).includes('Provider "custom-gw" saved'))
    assert.equal(readFileSync(modelsFile, 'utf8'), originalModels)
    const edited = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
    assert.ok(edited.includes(base))
    assert.match(edited, /api: openai-completions/u)
    assert.match(edited, /id: fixture-custom/u)
    assert.doesNotMatch(edited + stripAnsi(app.output()), /custom-typed-key/u)

    // A models.yml override of a built-in route keeps its endpoint and key reference
    // through the `/provider add` picker path, not only through `/provider edit`.
    const beforePicker = app.output().length
    app.write('/provider add\r')
    await app.waitFor(text => stripAnsi(text.slice(beforePicker)).includes('Choose a model provider'))
    app.write('openai\r')
    await app.waitFor(text => stripAnsi(text.slice(beforePicker)).includes('Add provider · OpenAI'))
    const openaiKeyFrame = stripAnsi(app.output())
    const openaiKeyTail = openaiKeyFrame.slice(openaiKeyFrame.lastIndexOf('Add provider · OpenAI'))
    assert.match(openaiKeyTail, /API key:/u)
    assert.equal(openaiKeyTail.includes(base), false)
    assert.doesNotMatch(openaiKeyTail, /openai-responses/u)
    const beforeOpenaiKey = app.output().length
    app.write('proxy-openai-key\r')
    await app.waitFor(text => stripAnsi(text.slice(beforeOpenaiKey)).includes('Provider "openai" saved'))
    const overridden = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
    const openaiRoute = overridden.slice(overridden.indexOf('openai:'))
    assert.ok(openaiRoute.includes(base))
    assert.match(openaiRoute, /apiKeyEnv: PROXY_OPENAI_KEY/u)
    assert.match(openaiRoute, /api: openai-responses/u)
    assert.match(openaiRoute, /id: fixture-override/u)
    assert.doesNotMatch(openaiRoute, /OPENAI_API_KEY/u)
    assert.doesNotMatch(overridden + stripAnsi(app.output()), /proxy-openai-key/u)
    const beforeReopen = app.output().length
    await sendCommand(app, '/provider edit openai')
    await app.waitFor(text => stripAnsi(text.slice(beforeReopen)).includes('#1 PROXY_OPENAI_KEY · file'))
    app.write('\u001B')
    await new Promise(resolve => setTimeout(resolve, 500))

    const dbFile = join(home, 'dsh-pi.sqlite')
    const sql = new DatabaseSync(dbFile, { readOnly: true })
    assert.equal(sql.prepare('SELECT count(*) AS n FROM credentials').get()?.n, 2)
    sql.close()
    assert.equal(existsSync(join(home, '.credentials.yaml')), false)
    for (const file of [dbFile, `${dbFile}-wal`]) if (existsSync(file)) {
      assert.doesNotMatch(readFileSync(file, 'latin1'), /custom-typed-key|proxy-openai-key/u)
    }
    const exit = app.waitExit()
    app.write('/q\r')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the real app reports an estimated cost from logged usage', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    mkdirSync(join(home, '.dsh-pi'), { recursive: true })
    writeFileSync(join(home, '.dsh-pi', 'pricing.json'), JSON.stringify({
      'fake/fake-model': { input: 1, output: 2 },
    }))
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('hello\r')
      await app.waitFor(text => text.includes('FAKE REPLY 42'))
      await app.waitFor(text => text.includes('↓500'), 30_000)
      app.write('/cost\r')
      await app.waitFor(text => text.includes('estimated · fake/fake-model'), 30_000)
      await app.waitFor(text => text.includes('$0.0020'))
      app.write('/tokens\r')
      await app.waitFor(text => stripAnsi(text).includes('input 1.0k · output 500 (reasoning 0)'))
      app.write('/context\r')
      await app.waitFor(text => /⬢ Context ·/u.test(stripAnsi(text)))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app runs a background command, lists and tails it', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/bg printf BG-OK')
      await app.waitFor(text => text.includes('Started bg-1'))
      await app.waitFor(text => text.includes('Background bg-1 exited'), 20_000)
      await sendCommand(app, '/bg list')
      await app.waitFor(text => text.includes('bg-1  exited'))
      await sendCommand(app, '/bg tail bg-1')
      await app.waitFor(text => text.includes('BG-OK'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await sendCommand(app, '/bg restart bg-1')
      await app.waitFor(text => text.includes('Restarted bg-1 as bg-2'))
      await app.waitFor(text => text.includes('Background bg-2 exited'), 20_000)
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app validates /join links without opening them', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/join\r')
      await app.waitFor(text => text.includes('No local collab is running'))
      app.write('/join file:///etc/passwd\r')
      await app.waitFor(text => text.includes('Only http(s) links can be joined'))
      app.write('/join http://127.0.0.1:1/\r')
      await app.waitFor(text => text.includes('Could not reach http://127.0.0.1:1/'))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app shows the team board, toggles team mode and reports account state', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/team on\r')
      await app.waitFor(text => text.includes('Team mode on.'))
      app.write('/team\r')
      await app.waitFor(text => text.includes('No team tasks yet.'))
      await app.waitFor(text => text.includes('mode      on'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      app.write('/team off\r')
      await app.waitFor(text => text.includes('Team mode off.'))
      app.write('/team\r')
      await app.waitFor(text => text.includes('Team mode is off; /team on enables it.'))
      app.write('/balance\r')
      await app.waitFor(text => text.includes('Signed out; run /login to store a credential.'))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app searches the online dsh-plugin catalog and reports install prerequisites', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  const catalog = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify([{
      s: 'acme-plugin', o: 'acme', n: 'acme-plugin', vr: 'v1.0.0', c: 'tools',
      t: ['dsh-plugin'], f: ['does acme things'], d: 'Acme test plugin',
      r: { repo: 'acme/acme-plugin', npmPackage: 'acme-plugin' },
      v: 'verified', u: '2026-12-22', a: '2026-12-22', sg: 42, fk: 1,
    }]))
  })
  await new Promise<void>(resolve => { catalog.listen(0, '127.0.0.1', resolve) })
  t.after(() => { catalog.closeAllConnections(); catalog.close() })
  const address = catalog.address()
  const catalogPort = typeof address === 'object' && address !== null ? address.port : 0
  try {
    createProfile(home, provider.port)
    const app = startApp(home, undefined, {
      DSH_PI_DSH_PLUGIN_CATALOG_URL: `http://127.0.0.1:${String(catalogPort)}/plugins.json`,
    })
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/marketplace search acme')
      await app.waitFor(text => text.includes('acme-plugin') && text.includes('Acme test plugin'), 8000)
      assert.match(stripAnsi(app.output()), /dsh-plugin Hub/u)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await sendCommand(app, '/marketplace')
      await app.waitFor(text => /Search dsh-plugin online…/u.test(stripAnsi(text)), 8000)
      app.write('\r')
      await app.waitFor(text => stripAnsi(text).includes('Name, description, features'), 5000)
      app.write('acme\r')
      await app.waitFor(text => text.includes('Acme test plugin'), 8000)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await sendCommand(app, '/marketplace upgrade')
      await app.waitFor(text => text.includes('/upgrade is not ported'))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app queues a follow-up turn', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/queue hello from queue')
      await app.waitFor(text => text.includes('Queued for after the current turn.'))
      await app.waitFor(text => text.includes('FAKE REPLY 42'))
      await new Promise(resolve => setTimeout(resolve, 1_500))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app records the screen to a cast file', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/record')
      await app.waitFor(text => text.includes('Recording to'))
      await sendCommand(app, '/record')
      await app.waitFor(text => text.includes('Recording stopped:'))
      await sendCommand(app, '/record status')
      await app.waitFor(text => text.includes('Not recording.'))
      const dir = join(home, '.dsh-pi', 'recordings')
      const files = readdirSync(dir).filter(name => name.endsWith('.cast'))
      assert.equal(files.length, 1)
      const lines = readFileSync(join(dir, files[0]!), 'utf8').trim().split('\n')
      const header = JSON.parse(lines[0]!) as { version?: number }
      assert.equal(header.version, 2)
      assert.ok(lines.length > 1, 'the cast carries output events')
      assert.equal(JSON.parse(lines[1]!)[1], 'o')
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app serves the stats dashboard', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/stats view')
      const text = await app.waitFor(text => /Stats dashboard: http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f-]+/u.test(stripAnsi(text)))
      const match = /Stats dashboard: (http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f-]+)/u.exec(stripAnsi(text))
      assert.ok(match !== null)
      const url = match[1]!
      const response = await fetch(url.replace('/?t=', '/stats.json?t='))
      assert.equal(response.status, 200)
      const stats = await response.json() as Record<string, unknown>
      assert.equal(typeof stats['turns'], 'number')
      assert.equal(typeof stats['toolCalls'], 'number')
      await sendCommand(app, '/stats stop')
      await app.waitFor(text => text.includes('Stats dashboard stopped.'))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app renders the todo list after a todo tool call', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider({ todoWrite: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('plan it\r')
      await app.waitFor(text => text.includes('TODO DONE'))
      app.write('/todo\r')
      await app.waitFor(text => text.includes('0/2 done · 1 in progress'))
      await app.waitFor(text => text.includes('write tests'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('TypeSafe settings persist across restart and answer a real terminal question via System One', { skip: !canBoot() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-judge-'))
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ askUser: true, capture })
  const requests: string[] = []
  const judge = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/systemone' || request.headers.authorization !== 'Bearer test-judge-key') {
      response.writeHead(400).end()
      return
    }
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      requests.push(body)
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ answers: { q0: { type: 'choice', choice: 'No', confidence: 0.98 } } }))
    })
  })
  t.after(() => {
    judge.closeAllConnections()
    judge.close()
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  const ready = Promise.withResolvers<void>()
  judge.once('error', ready.reject)
  judge.listen(0, '127.0.0.1', ready.resolve)
  await ready.promise
  const address = judge.address()
  assert.ok(address && typeof address === 'object')
  createProfile(home, provider.port, 'dsh-pi-test', 131072, ['typesafe: auto', 'ocrProvider: auto', 'webSearch: true', 'hooks: true'])
  const env = { TYPESAFE_API_KEY: '', TYPESAFE_BASE_URL: `http://127.0.0.1:${address.port}` }
  const setup = startApp(home, undefined, env)
  try {
    await setup.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 8000)
    setup.write('/settings\r')
    await setup.waitFor(text => stripAnsi(text).includes('Host settings'), 4000)
    // TypeSafe sits three rows above the bottom (followed by OCR providers, Web Search providers and Hooks).
    setup.write('\x1b[F\x1b[A\x1b[A\x1b[A')
    await setup.waitFor(text => /TypeSafe\s+off/u.test(stripAnsi(text)), 4000)
    setup.write('\r')
    await setup.waitFor(text => stripAnsi(text).includes('TypeSafe · System One'), 4000)
    setup.write('\x1b[B\x1b[B\x1b[B\r')
    await setup.waitFor(text => stripAnsi(text).includes('Enter save'), 4000)
    setup.write('test-judge-key\r')
    await setup.waitFor(text => stripAnsi(text).includes('Encrypted'), 4000)
    setup.write('\x1b[H\r')
    await setup.waitFor(text => stripAnsi(text).includes('Enable TypeSafe?'), 4000)
    setup.write('y')
    await setup.waitFor(text => /Judge\s+on/u.test(stripAnsi(text)), 5000)
    setup.write('q')
    setup.write('/dsh judge status\r')
    await setup.waitFor(text => stripAnsi(text).includes('TypeSafe judge: on · provider'), 5000)
    assert.doesNotMatch(setup.output(), /test-judge-key/u)
    assert.doesNotMatch(readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8'), /test-judge-key/u)
    const exit = setup.waitExit()
    setup.write('/q\r')
    assert.equal(await exit, 0)
  } finally {
    if (setup.child.exitCode === null) setup.child.kill('SIGKILL')
  }
  const app = startApp(home, undefined, env)
  try {
    await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 8000)
    app.write('/dsh judge status\r')
    await app.waitFor(text => stripAnsi(text).includes('TypeSafe judge: on · provider'), 5000)
    app.write('ask me\r')
    await app.waitFor(text => text.includes('ANSWERED'), 6000)
    assert.equal(requests.length, 1)
    assert.deepEqual(JSON.parse(requests[0]!).questions.q0.criteria, { Yes: 'Yes', No: 'No' })
    const answer = JSON.parse(capture.bodies.at(-1)!).messages.find((message: { role: string }) => message.role === 'tool')
    assert.match(JSON.stringify(answer.content), /No/u)
    app.write('/dsh judge status\r')
    await app.waitFor(text => stripAnsi(text).includes('questions: 1 answered'), 5000)
    const exit = app.waitExit()
    app.write('/q\r')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the real app answers an ask_user_question dialog', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider({ askUser: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('ask me\r')
      await app.waitFor(text => text.includes('Pick one'))
      app.write('\r')
      await app.waitFor(text => text.includes('ANSWERED'))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('a timed ask_user_question continues and Shift+Left reopens it for a late answer', { skip: !canBoot(), timeout: 30_000 }, async t => {
  const seen: string[] = []
  const provider = await startFakeProvider({
    script: async body => {
      seen.push(body)
      const messages = (JSON.parse(body) as { messages?: { role?: string; content?: unknown }[] }).messages ?? []
      if (messages.some(message => message.role === 'user' && JSON.stringify(message.content).includes('answer_to_pending_question'))) {
        return 'LATE ANSWER RECEIVED'
      }
      if (messages.some(message => message.role === 'tool')) return 'CONTINUED WORK'
      return [{
        id: 'call_ask_later',
        name: 'ask_user_question',
        args: {
          questions: [{
            id: 'q1',
            header: 'Later',
            question: 'Pick later',
            options: [{ label: 'Yes' }, { label: 'No' }],
          }],
          timeout: 1,
        },
      }]
    },
  })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('ask later\r')
  await app.waitFor(text => text.includes('Pick later'), 6000)
  await app.waitFor(text => text.includes('CONTINUED WORK'), 8000)
  await app.waitFor(text => stripAnsi(text).includes('Work continues — press Shift+←'), 4000)
  const offset = app.output().length
  app.write('\x1b[1;2D')
  await app.waitFor(text => stripAnsi(text.slice(offset)).includes('Pick later'), 5000)
  app.write('\r')
  await app.waitFor(text => text.includes('LATE ANSWER RECEIVED'), 8000)
  assert.ok(seen.some(body => body.includes('answer_to_pending_question') && body.includes('Yes')), 'the late reply reaches the model')
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('the real app shows the host goal in the DSH Hub', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/goal ship parity')
      await app.waitFor(text => text.includes('ship parity'), 20_000)
      app.write('/agents\r')
      await app.waitFor(text => /⬢ DSH Hub/u.test(stripAnsi(text)))
      await app.waitFor(text => text.includes('ship parity'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app forks into a new session that runs a turn', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider({ sequence: ['REPLY ONE', 'REPLY TWO'] })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('first\r')
      await app.waitFor(text => text.includes('REPLY ONE'))
      await sendCommand(app, '/fork custom branch')
      await new Promise(resolve => setTimeout(resolve, 2_000))
      app.write('second\r')
      await app.waitFor(text => text.includes('REPLY TWO'), 30_000)
      await sendCommand(app, '/tree')
      await app.waitFor(text => /⬢ Session tree · \d+/u.test(stripAnsi(text)))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app rewinds to a turn and continues', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider({ sequence: ['REPLY ONE', 'REPLY TWO', 'REPLY THREE'] })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('one\r')
      await app.waitFor(text => text.includes('REPLY ONE'))
      app.write('two\r')
      await app.waitFor(text => text.includes('REPLY TWO'))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/rewind 1')
      await new Promise(resolve => setTimeout(resolve, 2_000))
      app.write('three\r')
      await app.waitFor(text => text.includes('REPLY THREE'), 30_000)
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app pins a session and the resume picker marks it', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('hello\r')
      await app.waitFor(text => text.includes('FAKE REPLY 42'))
      await new Promise(resolve => setTimeout(resolve, 1_500))
      await sendCommand(app, '/pin')
      await app.waitFor(text => text.includes('to the top of /resume'))
      await sendCommand(app, '/resume')
      await app.waitFor(text => /★/u.test(stripAnsi(text)), 30_000)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app shows the git panel for the workspace', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const ws = join(home, 'ws')
    execFileSync('git', ['init', '-q'], { cwd: ws })
    execFileSync('git', ['config', 'user.name', 'T'], { cwd: ws })
    execFileSync('git', ['config', 'user.email', 't@e'], { cwd: ws })
    writeFileSync(join(ws, 'tracked.txt'), 'one\n', 'utf8')
    execFileSync('git', ['add', 'tracked.txt'], { cwd: ws })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: ws })
    writeFileSync(join(ws, 'tracked.txt'), 'one\ntwo\n', 'utf8')
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ws, encoding: 'utf8' }).trim()
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/git\r')
      await app.waitFor(text => new RegExp(`⬢ Git · ${branch.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`, 'u').test(stripAnsi(text)), 30_000)
      await app.waitFor(text => text.includes('tracked.txt'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '!git checkout -b switched-branch')
      await app.waitFor(text => stripAnsi(text).includes('(switched-branch)'), 10_000)
      await sendCommand(app, '/setup')
      await app.waitFor(text => /Branch\s+switched-branch/u.test(stripAnsi(text)), 10_000)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app previews Git changes, direct paths and Command-clicks without submitting a draft', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-preview-'))
  createProfile(home, provider.port)
  writeTuiSettings(settingsFilePath(home), { fullscreen: true, mouseTracking: true })
  const cwd = join(home, 'ws')
  execFileSync('git', ['init', '-q'], { cwd })
  const file = join(cwd, 'guide.md')
  writeFileSync(file, Array.from({ length: 80 }, (_, i) => 'SOURCE-ROW-' + (i + 1)).join('\n'))
  const app = startApp(home, 'stty rows 18 cols 96 && dsh --profile dsh-pi-test')
  t.after(() => {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  const press = async (keys: string, expected: RegExp) => {
    const offset = app.output().length
    app.write(keys)
    return stripAnsi((await app.waitFor(text => expected.test(stripAnsi(text.slice(offset))), 6000)).slice(offset))
  }
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  await press('/changes\r', /\+ SOURCE-ROW-1/u)
  await press('\t', /1 │ SOURCE-ROW-1/u)
  await press('\x1b[<65;84;7M', /SOURCE-ROW-9/u)
  await press('q', /dsh\s+>/u)
  await press('/preview guide.md:47\r', /SOURCE-ROW-47/u)
  await press('q', /dsh\s+>/u)
  await press('see guide.md:64', /guide\.md:64/u)
  await press('\x1b[57444;9u\x1b[<0;15;18M\x1b[<0;15;18m\x1b[57444;1:3u', /SOURCE-ROW-64/u)
  // The composer is below the overlay. Edit it to verify focus and the retained draft.
  await press('q!', /guide\.md:64!/u)
  assert.equal(capture.bodies.length, 0)
  const exit = app.waitExit()
  app.write('\x03/q\r')
  assert.equal(await exit, 0)
})

test('modified clicks on a rendered assistant path open the local file over SSH', { skip: !canBoot() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-chat-link-'))
  const capture = { bodies: [] as string[] }
  const reply = Array.from({ length: 28 }, (_, i) => '- `docs/中文 guide.md:32` item-' + i).join('\n')
  const provider = await startFakeProvider({ capture, sequence: [reply] })
  createProfile(home, provider.port)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  writeTuiSettings(settingsFilePath(home), { fullscreen: true, mouseTracking: true })
  const docs = join(home, 'ws', 'docs')
  mkdirSync(docs)
  writeFileSync(join(docs, '中文 guide.md'), 'before\n'.repeat(31) + 'LOCAL-PREVIEW-ONLY\n')
  const app = startApp(home, 'stty rows 16 cols 80 && dsh --profile dsh-pi-test', { SSH_TTY: '/dev/pts/test' })
  t.after(() => {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('where is the guide?\r')
  await app.waitFor(text => text.includes('item-27'), 8000)
  for (const click of ['\x1b[<16;16;6M\x1b[<16;16;6m', '\x1b[57444;9u\x1b[<0;10;6M\x1b[<0;10;6m\x1b[57444;1:3u']) {
    const start = app.output().length
    app.write(click)
    await app.waitFor(text => /32 › LOCAL-PREVIEW-ONLY/u.test(stripAnsi(text.slice(start))), 5000)
    const close = app.output().length
    app.write('q')
    await app.waitFor(text => text.slice(close).includes('guide.md:32'), 5000)
  }
  assert.equal(capture.bodies.length, 1)
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('the real app previews completed edits in live and rebuilt chat views outside Git', { skip: !canBoot() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-chat-preview-'))
  const provider = await startFakeProvider({ toolFile: join(home, 'ws', 'note.md'), writeContent: 'text from a completed edit\n' })
  createProfile(home, provider.port)
  appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
  const app = startApp(home, 'stty rows 22 cols 94 && dsh --profile dsh-pi-test')
  t.after(() => {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('write my note\r')
  await app.waitFor(text => text.includes('TOOL DONE'), 8500)
  await app.waitFor(text => stripAnsi(text).includes('Task edits'), 6000)
  app.write('q')
  for (const command of ['/changes chat\r', '\x1bOS']) {
    const start = app.output().length
    app.write(command)
    await app.waitFor(text => stripAnsi(text.slice(start)).includes('+ text from a completed edit'), 6000)
    app.write('q')
    if (command.startsWith('/')) {
      app.write('/view 1\r')
      await app.waitFor(text => text.includes('viewing turn 1'), 5000)
    }
  }
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('the real app finds transcript matches', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('alpha beta gamma\r')
      await app.waitFor(text => text.includes('FAKE REPLY 42'))
      await new Promise(resolve => setTimeout(resolve, 1_500))
      app.write('/find beta\r')
      await app.waitFor(text => /⬢ Transcript · \d+ match/u.test(stripAnsi(text)), 30_000)
      await app.waitFor(text => text.includes('beta'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app applies and resets a session accent color', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/color #ff0000\r')
      await app.waitFor(text => text.includes('Accent: #ff0000'))
      await app.waitFor(text => text.includes('\u001B[38;2;255;0;0m'), 20_000)
      app.write('/color reset\r')
      await app.waitFor(text => text.includes('Accent reset to the theme.'))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('settings defaults to English on a Chinese system and switches language live across launches', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-lang-'))
  t.after(() => {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port, 'dsh-pi-test', 8192, ['ocrProvider: auto'])
  const file = settingsFilePath(home)
  const languageIndex = settingsRows(settingsSnapshot({})).findIndex(row => row.key === 'lang')
  assert.ok(languageIndex >= 0)
  const down = '\x1b[B'.repeat(languageIndex)
  const launch = async (env: NodeJS.ProcessEnv): Promise<AppRun> => {
    const app = startApp(home, 'stty rows 32 cols 110 && dsh --profile dsh-pi-test', env)
    t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
    await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
    app.write('/settings\r')
    return app
  }
  const close = async (app: AppRun) => {
    const exit = app.waitExit()
    app.write('q/q\r')
    assert.equal(await exit, 0)
  }
  const english = (text: string) => /⬢ Settings/u.test(text) && /Language\s+English/u.test(text) && text.includes('OCR providers')
  const chinese = (text: string) => /⬢ 设置/u.test(text) && /语言\s+中文/u.test(text) && text.includes('OCR 供应商')
  const app = await launch({ LANG: 'zh_CN.UTF-8', LC_ALL: 'zh_CN.UTF-8', LC_MESSAGES: 'zh_CN.UTF-8' })
  await app.waitFor(text => english(stripAnsi(text)))
  assert.equal(readTuiSettings(file).lang, undefined)
  app.write(down + '\r')
  await app.waitFor(text => chinese(stripAnsi(text)))
  assert.equal(readTuiSettings(file).lang, 'zh')
  await close(app)

  const reopened = await launch({})
  await reopened.waitFor(text => chinese(stripAnsi(text)))
  reopened.write(down + '\r')
  await reopened.waitFor(text => english(stripAnsi(text)))
  assert.equal(readTuiSettings(file).lang, 'en')
  await close(reopened)
})

test('the real app toggles a setting and persists it', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/settings\r')
      await app.waitFor(text => /⬢ Settings/u.test(stripAnsi(text)), 20_000)
      // Row order: fullscreen, exit replay, reasoning, palette, cursor, vim.
      // Two steps land on the reasoning switch, which ships on.
      for (let step = 0; step < 2; step += 1) {
        app.write('\u001B[B')
        await new Promise(resolve => setTimeout(resolve, 120))
      }
      app.write('\r')
      await new Promise(resolve => setTimeout(resolve, 1_500))
      const file = join(home, '.dsh-pi', 'settings.json')
      assert.match(readFileSync(file, 'utf8'), /"showReasoning":\s*false/u)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app switches the model from the picker', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/model\r')
      await app.waitFor(text => text.includes('Switch Model'), 20_000)
      app.write('fake-model-2')
      await new Promise(resolve => setTimeout(resolve, 400))
      app.write('\r')
      await app.waitFor(text => text.includes('Model selected: fake/fake-model-2'), 20_000)
      app.write('/provider\r')
      await app.waitFor(text => /⬢ Providers · \d+/u.test(stripAnsi(text)), 20_000)
      await app.waitFor(text => text.includes('fake'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('/model persists while reconciling a profile patch that changed on disk', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      const patch = join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml')
      // A config row changed on disk since this process booted. Saving the model
      // reconciles it through the running Loader; the terminal must stay mounted
      // on this conversation rather than replacing it with a fresh session.
      appendFileSync(patch, [
        '- id: sandbox-policy',
        '  config:',
        '    mode: danger-full-access',
        '',
      ].join('\n'))
      const sessions = () => {
        const db = new DatabaseSync(join(home, 'dsh-pi.sqlite'), { readOnly: true })
        try {
          return (db.prepare('SELECT id FROM sessions').all() as { id: string }[]).map(row => row.id)
        } finally { db.close() }
      }
      const before = sessions()
      assert.equal(before.length, 1)
      await sendCommand(app, '/model fake/fake-model-2')
      await app.waitFor(text => stripAnsi(text).includes('Model selected: fake/fake-model-2.'), 8000)
      assert.match(readFileSync(patch, 'utf8'), /model: fake-model-2/u)
      assert.deepEqual(sessions(), before, 'the model switch keeps the live conversation')
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app lists the timeline and freezes a past turn', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider({ sequence: ['REPLY ONE', 'REPLY TWO'] })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('one\r')
      await app.waitFor(text => text.includes('REPLY ONE'))
      app.write('two\r')
      await app.waitFor(text => text.includes('REPLY TWO'))
      await new Promise(resolve => setTimeout(resolve, 1_500))
      await sendCommand(app, '/timeline')
      await app.waitFor(text => /⬢ Timeline · 2/u.test(stripAnsi(text)), 20_000)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      app.write('/view 1\r')
      await app.waitFor(text => text.includes('viewing turn 1'))
      app.write('/view all\r')
      await app.waitFor(text => text.includes('Viewing the live transcript.'))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app opens the details selector and cycles a mode', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/details\r')
      await app.waitFor(text => text.includes('Tool cards'), 20_000)
      // The transcript starts on the hidden phase, so Tab walks to collapsed.
      app.write('\t')
      await app.waitFor(text => text.includes('collapsed'))
      app.write('\t')
      await app.waitFor(text => text.includes('expanded'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app toggles the right-hand session panel', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/panel on\r')
      await app.waitFor(text => /model\s+fake\/fake-model/.test(stripAnsi(text)), 20_000)
      app.write('/panel off\r')
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app opens the session status panel', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/status\r')
      await app.waitFor(text => /⬢ Session status/u.test(stripAnsi(text)), 30_000)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app prints tips and the session trace', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('hello\r')
      await app.waitFor(text => text.includes('FAKE REPLY 42'))
      await new Promise(resolve => setTimeout(resolve, 1_500))
      app.write('/tips\r')
      await app.waitFor(text => text.includes('Tips:'))
      app.write('/trace\r')
      await app.waitFor(text => /⬢ Session trace · \d+ events/u.test(stripAnsi(text)), 20_000)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app lists directories and background jobs', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/dirs\r')
      await app.waitFor(text => text.includes('Workspace'))
      app.write('/jobs\r')
      await app.waitFor(text => /⬢ Background jobs · \d+/u.test(stripAnsi(text)), 20_000)
      await app.waitFor(text => text.includes('No background jobs in this session.'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app shows credentials, plugins and workspaces', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/login\r')
      await app.waitFor(text => text.includes('Add API key') && text.includes('FAKE_KEY · Environment'))
      assert.doesNotMatch(stripAnsi(app.output()), /test-key/u)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      app.write('/plugin\r')
      await app.waitFor(text => text.includes('The plugin inventory is not mounted in this profile.'))
      app.write('/workspace\r')
      await app.waitFor(text => /⬢ Workspaces · \d+/u.test(stripAnsi(text)), 20_000)
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      app.write('/mcp\r')
      await app.waitFor(text => text.includes('The MCP manager is not mounted in this profile.'))
      app.write('/preset\r')
      await app.waitFor(text => text.includes('No agent-preset registry is mounted in this profile.'))
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the configuration center switches sections and toggles a setting', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-config-center-'))
  t.after(() => { provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('/config\r')
  await app.waitFor(text => /Configuration center/u.test(stripAnsi(text))
    && /\[Settings\]/u.test(stripAnsi(text)), 8000)
  const initial = stripAnsi(app.output())
  assert.match(initial, /\[Settings\]/u)
  assert.match(initial, /Providers/u)
  assert.match(initial, /Plugins/u)
  assert.match(initial, /Full screen \(alternate buffer\)/u)
  app.write('2')
  await app.waitFor(text => /\[Providers\] · Models/u.test(stripAnsi(text)), 5000)
  assert.match(stripAnsi(app.output()), /Add model provider/u)
  app.write('4')
  await app.waitFor(text => /\[Plugins\]/u.test(stripAnsi(text)), 5000)
  assert.match(stripAnsi(app.output()), /Orchestration & swarm/u)
  app.write('5')
  await app.waitFor(text => /\[Advanced\]/u.test(stripAnsi(text)), 5000)
  assert.match(stripAnsi(app.output()), /Data center/u)
  app.write('\u001B')
  await new Promise(resolve => setTimeout(resolve, 300))
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('the configuration center edits the shared auxiliary model row', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-aux-model-'))
  t.after(() => { provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('/config models\r')
  await app.waitFor(text => /Auxiliary models/u.test(stripAnsi(text))
    && /Shared default · automatic/u.test(stripAnsi(text)), 10_000)
  // End selects the last task row (Auto review); four rows up is Shared default.
  app.write('\x1b[F')
  await new Promise(resolve => setTimeout(resolve, 100))
  for (let step = 0; step < 4; step += 1) {
    app.write('\x1b[A')
    await new Promise(resolve => setTimeout(resolve, 80))
  }
  app.write('\r')
  await app.waitFor(text => /Shared auxiliary model/u.test(stripAnsi(text))
    && /fake\/fake-model-2/u.test(stripAnsi(text)), 6000)
  // The editor lists Automatic first; End selects the last sorted route.
  app.write('\x1b[F')
  await new Promise(resolve => setTimeout(resolve, 100))
  app.write('\r')
  await app.waitFor(text => /Shared auxiliary model: fake\/fake-model-2/u.test(stripAnsi(text)), 6000)
  const patch = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /- id: auxiliary-model[\s\S]*?model:\s*\n\s*provider: fake[\s\S]*?model: fake-model-2/u)
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('the plugin marketplace lists built-in plugins enabled and toggles one for the next start', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-plugins-'))
  t.after(() => { provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  const app = startApp(home)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('/marketplace\r')
  await app.waitFor(text => /Built-in plugins · installed · enabled by default/u.test(stripAnsi(text)), 8000)
  assert.match(stripAnsi(app.output()), /● Orchestration & swarm · installed · enabled/u)
  assert.match(stripAnsi(app.output()), /● TypeSafe judge · installed · enabled/u)
  assert.match(stripAnsi(app.output()), /Search dsh-plugin online…/u)
  // The first selectable row is the online search; the next is Orchestration.
  app.write('\x1b[B')
  app.write('\r')
  await app.waitFor(text => /○ Orchestration & swarm · installed · disabled/u.test(stripAnsi(text)), 8000)
  assert.match(stripAnsi(app.output()), /restart to[\s\S]{0,120}apply/u)
  const patch = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /orchestration: false/u)
  app.write('\u001B')
  await new Promise(resolve => setTimeout(resolve, 300))
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('fullscreen copies the header and settings page only on Ctrl+C over SSH while retaining keyboard focus', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  t.after(() => { provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  writeTuiSettings(settingsFilePath(home), { fullscreen: true, mouseTracking: true })
  const app = startApp(home, 'stty rows 16 cols 80 && dsh --profile dsh-pi-test', { SSH_TTY: '/dev/pts/test', SSH_CONNECTION: 'test', COLORTERM: 'truecolor' })
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  const copy = async (start: string, end: string, shortcut: string) => {
    const offset = app.output().length
    const osc = /\x1b\]52;c;([A-Za-z0-9+/=]+)\x07/u
    app.write(`\x1b[<0;${start}M\x1b[<32;${end}M\x1b[<0;${end}m`)
    // OMP coalesces adjacent SGRs, e.g. bold and the selection background.
    const highlighted = await app.waitFor(text => /\x1b\[(?:\d+;)*0;48;2;/u.test(text.slice(offset)), 5_000)
    assert.doesNotMatch(highlighted.slice(offset), osc, 'releasing the mouse must leave the clipboard intact')
    app.write(shortcut)
    const output = await app.waitFor(text => osc.test(text.slice(offset)), 5_000)
    return Buffer.from(osc.exec(output.slice(offset))![1]!, 'base64').toString('utf8')
  }
  assert.equal(await copy('5;1', '20;1', '\x03'), 'DeepSeek Harness')
  app.write('/settings\r')
  await app.waitFor(text => stripAnsi(text).includes('⬢ Settings'))
  const dialog = await copy('1;1', '80;16', '\x1b[57442;5u\x1b[99;5u\x1b[99;5:2u\x1b[99;5:3u')
  assert.match(dialog, /⬢ Settings/u)
  assert.match(dialog, /Full screen \(alternate buffer\)/u)
  assert.match(dialog, /Esc close/u)
  assert.doesNotMatch(dialog, /\x1b/u)
  assert.doesNotMatch(stripAnsi(app.output()), /Press Ctrl\+C again to exit/u)
  const exit = app.waitExit()
  app.write('q/q\r')
  assert.equal(await exit, 0)
})

test('fullscreen scrolls and copies through the transcript while the prompt stays live', { skip: !canBoot() }, async t => {
  const lines = Array.from({ length: 60 }, (_, index) => `ROW-${String(index).padStart(3, '0')} 中文`)
  const provider = await startFakeProvider({ sequence: ['```text\n' + lines.join('\n') + '\n```'] })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  t.after(() => { provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  writeTuiSettings(settingsFilePath(home), { fullscreen: true, mouseTracking: true })
  const app = startApp(home, 'stty rows 16 cols 80 && dsh --profile dsh-pi-test', {
    TERM: 'xterm-ghostty', SSH_TTY: '/dev/pts/test', SSH_CONNECTION: 'test', SHPOOL_SESSION_NAME: 'fixture', TMUX: '',
  })
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  assert.match(app.output(), /\u001B\[\?1006h\u001B\[\?1002h/u)
  app.write('print rows\r')
  await app.waitFor(text => text.includes('ROW-059'))
  // A reattached client can lose its modes. Redraw must reassert tracking
  // without clearing the alternate screen or discarding the transcript.
  const offset = app.output().length
  app.write('\x0c')
  const redraw = await app.waitFor(text => text.slice(offset).includes('\x1b[?1006h\x1b[?1002h'))
  assert.doesNotMatch(redraw.slice(offset), /\x1b\[\?1049h/u)
  // Fast drags can leap straight into the pinned header or prompt before the wheel.
  for (const { from, to, wheel } of [
    { from: '20;7', to: '1;1', wheel: 64 },
    { from: '1;5', to: '80;16', wheel: 65 },
  ]) {
    const before = app.output().length
    app.write(`\x1b[<0;${from}M\x1b[<32;${to}M` + `\x1b[<${wheel};${to}M`.repeat(6))
    if (wheel === 64) await app.waitFor(text => /scrolled back/u.test(stripAnsi(text.slice(before))))
    app.write(`\x1b[<0;${to}m\x03`)
    const osc = /\x1b\]52;c;([A-Za-z0-9+/=]+)\x07/u
    const output = await app.waitFor(text => osc.test(text.slice(before)))
    const copied = Buffer.from(osc.exec(output.slice(before))![1]!, 'base64').toString('utf8')
    const rows = copied.match(/ROW-\d+ 中文/gu) ?? []
    assert.ok(rows.length > 16, copied)
    const start = lines.indexOf(rows[0]!)
    assert.deepEqual(rows, lines.slice(start, start + rows.length))
    assert.doesNotMatch(copied, /DeepSeek Harness|dsh >|scrolled back|\x1b/u)
  }
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
})

test('fullscreen keeps native mouse selection through redraw and keyboard scrolling', { skip: !canBoot() }, async t => {
  const lines = Array.from({ length: 60 }, (_, index) => `ROW-${String(index).padStart(3, '0')}`)
  const provider = await startFakeProvider({ sequence: ['```text\n' + lines.join('\n') + '\n```'] })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  t.after(() => { provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port)
  writeTuiSettings(settingsFilePath(home), { fullscreen: true })
  const app = startApp(home, 'stty rows 16 cols 80 && dsh --profile dsh-pi-test')
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
  app.write('print rows\r')
  await app.waitFor(text => text.includes('ROW-059'))
  const offset = app.output().length
  app.write('\x0c')
  await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text.slice(offset))))
  app.write('\x1b[5~')
  await app.waitFor(text => stripAnsi(text).includes('scrolled back'))
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
  assert.match(app.output(), /\x1b\[\?1049h/u)
  assert.doesNotMatch(app.output(), /\x1b\[\?100[02367]h/u)
})

test('default mode leaves the wheel to the terminal and browses commands with arrows', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      app.write('/status print\r')
      await app.waitFor(text => text.includes('Registered tools'), 20_000)
      const beforeUp = app.output().length
      app.write('\x1b[A')
      await app.waitFor(text => stripAnsi(text.slice(beforeUp)).includes('/status print'), 5000)
      const beforeDown = app.output().length
      app.write('\x1b[B')
      await app.waitFor(text => stripAnsi(text.slice(beforeDown)).includes('Describe a task'), 5000)
      // Distinct wheel input forwarded by a multiplexer must not recall history.
      app.write('\u001B[<64;3;5M')
      await app.waitFor(text => /scrolled back/u.test(stripAnsi(text)), 20_000)
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
      // Check the whole session, including viewport changes and shutdown.
      const output = app.output()
      const clear = output.indexOf('\x1b[2J\x1b[H\x1b[3J')
      assert.ok(clear >= 0, 'clear visible cells and saved lines on startup')
      assert.doesNotMatch(stripAnsi(output.slice(0, clear)), /dsh\s+>/u, 'clear before the first prompt')
      assert.doesNotMatch(output, /\u001B\[\?(?:47|1047|1049)[hl]/u, 'stay in the primary buffer')
      // ProcessTerminal defensively disables mouse tracking on every stop.
      assert.doesNotMatch(output, /\u001B\[\?100[02367]h/u, 'never take mouse ownership')
      assert.equal(output.match(/\u001B\[3J/gu)?.length, 1, 'redraws must preserve this session’s scrollback')
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

/** Every live process under one pid, with its command line, found through `ps`. */
function sessionProcesses(pid: number): { pid: number, args: string }[] {
  let children: { pid: number, args: string }[] = []
  try {
    const out = execFileSync('ps', ['-o', 'pid=', '--ppid', String(pid)], { encoding: 'utf8' })
    children = out.trim().split('\n')
      .map(line => Number(line.trim()))
      .filter(child => Number.isInteger(child) && child > 0)
      .map((child) => {
        let args = ''
        try {
          args = execFileSync('ps', ['-o', 'args=', '-p', String(child)], { encoding: 'utf8' }).trim()
        } catch {
          // A process that exited between the two calls has no command line.
        }
        return { pid: child, args }
      })
  } catch {
    // No children: the pid is the session itself.
  }
  return children.flatMap(child => [child, ...sessionProcesses(child.pid)])
}

test('the real app hands the screen back when a signal ends it', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    writeTuiSettings(settingsFilePath(home), { fullscreen: true })
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      assert.ok(app.output().includes('\u001B[?1049h'), 'the app owns the alternate buffer')
      // A signal ends the process without running an `exit` handler, so the
      // controller's own handler has to restore the terminal before dying. The
      // signal has to reach the app itself: `script` and its shell are between.
      const target = sessionProcesses(app.child.pid ?? 0).filter(proc => /dsh\b/u.test(proc.args)).at(-1)
      assert.ok(target !== undefined, 'the app process is running')
      const exit = app.waitExit()
      process.kill(target.pid, 'SIGTERM')
      await exit
      const shutdown = app.output()
      assert.doesNotMatch(shutdown, /\u001B\[\?100[02367]h/u, 'fullscreen leaves the mouse with the terminal by default')
      assert.match(shutdown, /\u001B\[0m\u001B\[\?1049l/u)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app only exits on Ctrl+D from an empty prompt', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 500))
      // A half-typed turn must survive the exit key: the draft stays on screen
      // and the process keeps running.
      app.write('draft-marker')
      await app.waitFor(text => /dsh\s+>\s+draft-marker/u.test(stripAnsi(text)), 20_000)
      app.write('\u0004')
      await new Promise(resolve => setTimeout(resolve, 1_000))
      assert.equal(app.child.exitCode, null, 'Ctrl+D with a draft must not exit')
      assert.match(stripAnsi(app.output()).slice(-1_500), /dsh\s+>\s+draft-marker/u, 'the draft is still there')

      // Clearing the draft hands the exit key back.
      app.write('\u0003')
      await new Promise(resolve => setTimeout(resolve, 500))
      const exit = app.waitExit()
      app.write('\u0004')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('pasted multi-line text collapses and the agent receives it whole', { skip: !canBoot() }, async () => {
  const capture: { bodies: string[] } = { bodies: [] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 300))
      // The draft previews just the first four lines beside a compact reference.
      const lines = Array.from({ length: 20 }, (_, index) => `payload-line-${index}`).join('\n')
      app.write(`\x1b[200~${lines}\x1b[201~`)
      await new Promise(resolve => setTimeout(resolve, 400))
      const rendered = stripAnsi(app.output())
      assert.ok(rendered.includes('[paste #1 · 20 lines]'), `compact placeholder renders, got:\n${rendered.slice(-1500)}`)
      assert.ok(rendered.includes('payload-line-0') && !rendered.includes('payload-line-5'))
      // Submit: the model receives the reference plus the complete text.
      app.write('\r')
      await app.waitFor(text => text.includes('FAKE REPLY 42'), 20_000)
      const wire = capture.bodies.map(body => String(body)).join('\n')
      assert.ok(wire.includes('payload-line-19'), 'the agent receives the final payload line')
      assert.ok(wire.includes('payload-line-0'), 'the agent receives the first payload line')
      assert.ok(wire.includes('attachment'), 'the model text names the attachment reference')
      assert.ok(wire.includes('[paste #1'), 'the reference number survives to the model')
      // The transcript keeps the compact reference rather than the payload.
      const transcriptZone = stripAnsi(app.output()).slice(0, stripAnsi(app.output()).indexOf('FAKE REPLY 42'))
      assert.ok(!transcriptZone.includes('payload-line-10'), 'transcript never expands the paste')
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('short pastes stay inline and multiple pastes number sequentially', { skip: !canBoot() }, async () => {
  const capture: { bodies: string[] } = { bodies: [] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 300))
      // Short paste: inline, no attachment.
      app.write('\x1b[200~inline text\x1b[201~')
      await new Promise(resolve => setTimeout(resolve, 250))
      assert.ok(!stripAnsi(app.output()).includes('[paste #'), 'a short paste creates no attachment')
      // Two long pastes in one message number in insertion order.
      const first = Array.from({ length: 15 }, (_, index) => `first-${index}`).join('\n')
      const second = Array.from({ length: 12 }, (_, index) => `second-${index}`).join('\n')
      app.write(`\x1b[200~${first}\x1b[201~`)
      await new Promise(resolve => setTimeout(resolve, 250))
      app.write(`\x1b[200~${second}\x1b[201~`)
      await new Promise(resolve => setTimeout(resolve, 250))
      const rendered = stripAnsi(app.output())
      assert.ok(rendered.includes('[paste #1 · 15 lines]'), 'first paste is #1')
      assert.ok(rendered.includes('[paste #2 · 12 lines]'), 'second paste is #2')
      app.write('\r')
      await app.waitFor(text => text.includes('FAKE REPLY 42'), 20_000)
      const wire = capture.bodies.map(body => String(body)).join('\n')
      assert.ok(wire.includes('first-14') && wire.includes('second-11'), 'both payloads reach the model whole')
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})


test('a pasted image file attaches as an image with a durable log association', { skip: !canBoot() }, async () => {
  const capture: { bodies: string[] } = { bodies: [] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 300))
      // Write a decodable raster into the workspace and paste its path: the
      // editor must collapse it to the image placeholder, bytes unseen.
      const shot = join(home, 'ws', 'shot.png')
      writeFileSync(shot, tinyPng())
      app.write(`\x1b[200~${shot}\x1b[201~`)
      await new Promise(resolve => setTimeout(resolve, 400))
      const rendered = stripAnsi(app.output())
      assert.ok(/\[image #1 · /u.test(rendered), `image placeholder renders, got:\n${rendered.slice(-1200)}`)
      app.write('\r')
      await app.waitFor(text => text.includes('FAKE REPLY 42'), 20_000)
      // The model receives a vision input, not a text description of one.
      const wire = capture.bodies.map(body => String(body)).join('\n')
      assert.ok(wire.includes('image') || wire.includes('base64'), 'the request carries the image payload')
      // The transcript row is the compact reference, no payload expansion.
      const transcriptZone = stripAnsi(app.output()).slice(0, stripAnsi(app.output()).indexOf('FAKE REPLY 42'))
      assert.ok(transcriptZone.includes('[image #1 · 4×4]'), 'the transcript keeps the compact reference')
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)

      // The durable session log preserves the attachment association: the
      // user message event carries the compact reference in its text and the
      // image as a durable content block — readable after the process exits.
      const db = new DatabaseSync(join(home, 'dsh-pi.sqlite'), { readOnly: true })
      const logText = db.prepare('SELECT event FROM session_events').all().map(row => row.event).join('\n')
      db.close()
      assert.equal(existsSync(join(home, 'sessions')), false)
      assert.ok(logText.includes('[image #1'), 'the compact reference is durable')
      assert.ok(logText.includes('attachmentId') || logText.includes('"image"'), 'the image block is durable')
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})


test('remote clipboard images stay collapsed and persist with their original message', { skip: !canBoot() }, async t => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-remote-'))
  t.after(() => {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port, 'dsh-pi')
  const profilePatch = join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml')
  const yaml = readFileSync(profilePatch, 'utf8').replaceAll('            maxTokens: 1024', '            maxTokens: 1024\n            input: [text, image]')
  writeFileSync(profilePatch, yaml)
  // Title generation shares the fake provider and also answers FAKE REPLY 42;
  // disable it so only the prompt's image request can satisfy the wait below.
  appendFileSync(profilePatch, '- id: session-title-llm\n  disabled: true\n')
  const launcher = `node ${JSON.stringify(installedLauncher(home))}`
  const env = { DSH_PI_AUTO_UPDATE: '0', SSH_TTY: '/dev/pts/1', TMUX: '', STY: '', ZELLIJ: '' }
  const app = startApp(home, launcher, env)
  t.after(() => { if (app.child.exitCode === null) app.child.kill('SIGKILL') })
  await app.waitFor(text => text.includes('\x1b[?5522$p') && /dsh\s+>/.test(stripAnsi(text)))
  app.write('\x1b[?5522;1$y')
  await app.waitFor(text => text.includes('\x1b[?5522h'))
  const osc = '\x1b]5522;type=read:status='
  const st = '\x1b\\'
  const password = Buffer.from('one-time').toString('base64')
  const mimeList = Buffer.from('image/png text/plain').toString('base64')
  app.write(`${osc}OK:pw=${password}${st}${osc}DATA:mime=Lg==:pw=${password};${mimeList}${st}${osc}DONE:pw=${password}${st}`)
  const idPattern = /\x1b\]5522;type=read:id=([\w-]+):pw=([\w+/=]+):name=UGFzdGUgZXZlbnQ=;aW1hZ2UvcG5n/u
  const responseId = idPattern.exec(await app.waitFor(text => idPattern.test(text)))?.[1]
  assert.ok(responseId)
  const png = tinyPng()
  const encoded = png.toString('base64')
  app.write(`${osc}OK:id=${responseId}${st}${osc}DATA:id=${responseId}:mime=aW1hZ2UvcG5n;${encoded}${st}`)
  const pasted = Array.from({ length: 12 }, (_, index) => `remote-line-${index}`).join('\r\n')
  app.write(`\x1b[200~${pasted}\x1b[201~${osc}DONE:id=${responseId}${st}`)
  await app.waitFor(text => stripAnsi(text).includes('[image #1 · 4×4]') && stripAnsi(text).includes('[paste #2 · 12 lines]'))
  assert.doesNotMatch(stripAnsi(app.output()), /remote-line-5|iVBORw0KGgo/u)
  app.write('compare #1 and #2\r')
  await app.waitFor(text => text.includes('FAKE REPLY 42'))
  const request = capture.bodies.join('\n')
  assert.ok(request.includes('data:image/png;base64,') && request.includes('image_url'))
  assert.ok(request.includes('Image #1 is vision input 1'))
  assert.ok(request.includes('remote-line-0') && request.includes('remote-line-11'))
  assert.ok(!stripAnsi(app.output()).includes('remote-line-5'))
  const exit = app.waitExit()
  app.write('/q\r')
  assert.equal(await exit, 0)
  assert.ok(app.output().includes('\x1b[?5522l'))
  const id = /dsh-pi --resume (main-session-[\da-f-]{36})/u.exec(stripAnsi(app.output()))?.[1]
  assert.ok(id)
  const resumed = startApp(home, `${launcher} --resume ${id}`, env)
  t.after(() => { if (resumed.child.exitCode === null) resumed.child.kill('SIGKILL') })
  await resumed.waitFor(text => stripAnsi(text).includes('[image #1 · 4×4]') && stripAnsi(text).includes('[paste #2 · 12 lines]'))
  assert.doesNotMatch(stripAnsi(resumed.output()), /remote-line-5|iVBORw0KGgo/u)
  capture.bodies.length = 0
  resumed.write('recall the attachments\r')
  await resumed.waitFor(() => capture.bodies.some(body => body.includes('recall the attachments')))
  assert.ok(capture.bodies.some(body => body.includes('remote-line-11') && body.includes('data:image/png;base64,')))
  await resumed.waitFor(text => stripAnsi(text).includes('recall the attachments'))
  const path = join(home, 'local file.ts')
  const source = 'const clientSource = 42\r\n\t// complete source'
  writeFileSync(path, source)
  const encode = (...flags: string[]) => execFileSync(process.execPath, [join(repo, 'bin', 'dsh-pi'), 'attach', '--stdout', ...flags, path], { encoding: 'utf8' })
  const code = encode('--code')
  const file = encode()
  assert.equal(file, `data:application/x-dsh-file;name=local%20file.ts;base64,${Buffer.from(source).toString('base64')}`)
  rmSync(path)
  resumed.write(`\x1b[200~${code}\x1b[201~\x1b[200~${file}\x1b[201~`)
  await resumed.waitFor(text => text.includes('[code #1 · 2 lines]') && text.includes('[file #2 · '))
  resumed.write(' explain the code\r')
  await resumed.waitFor(() => capture.bodies.some(body => body.includes('explain the code')))
  assert.ok(capture.bodies.some(body => body.includes(JSON.stringify(source).slice(1, -1)) && body.includes('local file.ts')))
  assert.doesNotMatch(resumed.output(), /clientSource|x-dsh-code|x-dsh-file/u)
  const resumedExit = resumed.waitExit()
  resumed.write('/q\r')
  assert.equal(await resumedExit, 0)
})

test('a steering message keeps the rest of the turn below it', { skip: !canBoot() }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  const probe = join(home, 'ws', 'probe.txt')
  const provider = await startFakeProvider({ slowCommand: 'sleep 3', afterSlowCommandFile: probe })
  try {
    createProfile(home, provider.port)
    writeTuiSettings(settingsFilePath(home), { fullscreen: true })
    writeFileSync(probe, 'STEER PROBE FILE\n', 'utf8')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('run it\r')
      // Steer while the blocking command still runs: the second tool call of the
      // turn arrives after this message, so its row has to render below it.
      await app.waitFor(text => stripAnsi(text).includes('slow step'), 30_000)
      await new Promise(resolve => setTimeout(resolve, 800))
      app.write('STEERING MARKER TEXT\r')
      await app.waitFor(text => stripAnsi(text).includes('TOOL DONE'), 60_000)
      // The tool rows the exit replay needs are behind the card visibility.
      await sendCommand(app, '/details expanded')
      await app.waitFor(text => stripAnsi(text).includes('Read ') && stripAnsi(text).includes('STEER PROBE FILE'))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
      // The exit transcript is the rendered conversation in component order, so
      // it is the transcript a reader actually sees, replayed top to bottom.
      const raw = app.output()
      const replay = stripAnsi(raw.slice(raw.lastIndexOf('\u001B[?1049l')))
      const steering = replay.indexOf('STEERING MARKER TEXT')
      const read = replay.lastIndexOf('STEER PROBE FILE')
      assert.ok(steering > 0, `the steering message is in the replay:\n${replay}`)
      assert.ok(read > steering, `the tool row that ran after the message renders below it:\n${replay}`)
      assert.ok(replay.indexOf('slow step') < steering, 'the command before the message stays above it')
      assert.doesNotMatch(replay.slice(0, steering), /STEER PROBE FILE/u)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('Alt+Up re-edits a queued follow-up and keeps its turn boundary', { skip: !canBoot() }, async () => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ slowCommand: 'sleep 5', capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-queue-edit-'))
  try {
    createProfile(home, provider.port)
    appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('run it\r')
      await app.waitFor(text => stripAnsi(text).includes('slow step'), 30_000)
      app.write('/queue ORIGINAL QUEUED\r')
      await app.waitFor(text => stripAnsi(text).includes('after turn ORIGINAL QUEUED'), 5000)
      const beforeRecall = app.output().length
      app.write('\x1b[1;3A')
      await app.waitFor(
        text => stripAnsi(text.slice(beforeRecall)).includes('Restored the queued message to the input for editing.'),
        5000,
      )
      app.write(' EDITED\r')
      await app.waitFor(() => capture.bodies.some(body => body.includes('ORIGINAL QUEUED EDITED')), 30_000)
      await app.waitFor(() => capture.bodies.length >= 3, 30_000)
      assert.equal(capture.bodies.length, 3, 'the edited message runs as its own follow-up turn')
      assert.ok(capture.bodies.every(body => !/ORIGINAL QUEUED(?! EDITED)/u.test(body)))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('double Enter interrupts the running turn and immediately sends every queued message', { skip: !canBoot() }, async () => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ slowCommand: 'sleep 5', capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-double-enter-'))
  try {
    createProfile(home, provider.port)
    appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('run it\r')
      await app.waitFor(text => stripAnsi(text).includes('slow step'), 30_000)
      const beforeQueue = app.output().length
      app.write('STEER FIRST\r')
      await app.waitFor(text => stripAnsi(text.slice(beforeQueue)).includes('steering STEER FIRST'), 5000)
      const beforeFollowup = app.output().length
      app.write('/queue AFTER SECOND\r')
      await app.waitFor(text => stripAnsi(text.slice(beforeFollowup)).includes('after turn AFTER SECOND'), 5000)
      // Space the gesture past the command's own submit key so it is one
      // double-Enter tap pair, not three rapid Enter presses.
      await new Promise(resolve => setTimeout(resolve, 450))
      app.write('\r\r')
      await app.waitFor(() => capture.bodies.some(body => body.includes('STEER FIRST') && body.includes('AFTER SECOND')), 30_000)
      await app.waitFor(text => stripAnsi(text).includes('Turn cancelled.'), 10_000)
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('Esc cancels a running turn and restores every queued message to the editor', { skip: !canBoot() }, async () => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ slowCommand: 'sleep 5', capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-esc-recall-'))
  try {
    createProfile(home, provider.port)
    appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('run it\r')
      await app.waitFor(text => stripAnsi(text).includes('slow step'), 30_000)
      const beforeFirst = app.output().length
      app.write('/queue QUEUED ONE\r')
      await app.waitFor(text => stripAnsi(text.slice(beforeFirst)).includes('after turn QUEUED ONE'), 5000)
      const beforeSecond = app.output().length
      app.write('/queue QUEUED TWO\r')
      await app.waitFor(text => stripAnsi(text.slice(beforeSecond)).includes('after turn QUEUED TWO'), 5000)
      const beforeEscape = app.output().length
      app.write('\u001B')
      await app.waitFor(text => {
        const output = stripAnsi(text.slice(beforeEscape))
        return output.includes('Turn cancelled.')
          && output.includes('Restored 2 queued messages to the input for editing.')
      }, 10_000)
      app.write(' EDITED\r')
      await app.waitFor(() => capture.bodies.some((body) => {
        if (!body.includes('QUEUED ONE') || !body.includes('QUEUED TWO')) return false
        const parsed = JSON.parse(body) as { messages?: readonly { role?: string; content?: unknown }[] }
        const lastUser = [...(parsed.messages ?? [])].reverse().find(message => message.role === 'user')
        const content = JSON.stringify(lastUser?.content ?? '')
        return content.includes('QUEUED ONE')
          && content.includes('QUEUED TWO')
          && content.includes('EDITED')
          && content.indexOf('QUEUED ONE') < content.indexOf('QUEUED TWO')
      }), 30_000)
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('/queue lists pending messages and edits or removes the selected one', { skip: !canBoot() }, async () => {
  const capture = { bodies: [] as string[] }
  const provider = await startFakeProvider({ slowCommand: 'sleep 8', capture })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-queue-panel-'))
  try {
    createProfile(home, provider.port)
    appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('run it\r')
      await app.waitFor(text => stripAnsi(text).includes('slow step'), 30_000)
      app.write('/queue ALPHA-REMOVED\r')
      await app.waitFor(text => stripAnsi(text).includes('Queued for after the current turn.'), 5000)
      app.write('/queue BETA-TARGET\r')
      await app.waitFor(text => stripAnsi(text).includes('after turn BETA-TARGET'), 5000)
      app.write('/queue\r')
      await app.waitFor(text => stripAnsi(text).includes('Message queue · 2'), 5000)
      await app.waitFor(text => stripAnsi(text).includes('after turn · BETA-TARGET'), 5000)
      app.write('d')
      await app.waitFor(text => stripAnsi(text).includes('Message queue · 1'), 5000)
      app.write('\r')
      await app.waitFor(text => stripAnsi(text).includes('Restored the queued message to the input for editing.'), 5000)
      app.write('-EDITED\r')
      await app.waitFor(() => capture.bodies.some(body => body.includes('BETA-TARGET-EDITED')), 30_000)
      await app.waitFor(() => capture.bodies.length >= 3, 30_000)
      assert.equal(capture.bodies.length, 3, 'only the edited follow-up runs after the current turn')
      assert.ok(capture.bodies.every(body => !body.includes('ALPHA-REMOVED')))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('Escape in a model dialog never cancels the running turn', { skip: !canBoot() }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  const probe = join(home, 'ws', 'probe.txt')
  const holds: (() => void)[] = []
  const hold = (): Promise<void> => new Promise(resolve => { holds.push(resolve) })
  const provider = await startFakeProvider({ toolFile: probe, beforeToolReply: hold })
  try {
    createProfile(home, provider.port)
    writeFileSync(probe, 'PROBE\n', 'utf8')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('read it\r')
      await app.waitFor(text => stripAnsi(text).includes('● Read'), 30_000)
      // While the reply is held the turn is running; open the picker over it.
      app.write('/model\r')
      await app.waitFor(text => text.includes('fake-model-2'), 30_000)
      await new Promise(resolve => setTimeout(resolve, 400))
      // A held or repeated Escape closes the picker and must stop there: the
      // remaining presses belong to the dialog that just disappeared.
      for (let press = 0; press < 3; press += 1) {
        app.write('\u001B')
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      await new Promise(resolve => setTimeout(resolve, 700))
      assert.doesNotMatch(stripAnsi(app.output()), /Turn cancelled/u, 'closing the picker must not cancel the turn')
      holds.shift()?.()
      await app.waitFor(text => stripAnsi(text).includes('TOOL DONE'), 30_000)

      // Escape still cancels once it is the turn's key again.
      const before = app.output().length
      app.write('hold it\r')
      await app.waitFor(() => /Esc cancel.*Enter steer/u.test(stripAnsi(app.output().slice(before))), 20_000)
      await new Promise(resolve => setTimeout(resolve, 400))
      app.write('\u001B')
      await app.waitFor(() => stripAnsi(app.output().slice(before)).includes('Turn cancelled'), 20_000)

      holds.shift()?.()
      await new Promise(resolve => setTimeout(resolve, 300))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    for (const resolve of holds) resolve()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('the real app only exits on a repeated Ctrl+C from an empty prompt and never on a held one', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 500))
      // Two interrupt bytes delivered together are one keystroke however the
      // terminal splits the chunk: they arm the exit and say so where the
      // prompt's placeholder goes, and the process keeps running.
      app.write('\u0003\u0003')
      await app.waitFor(text => stripAnsi(text).includes('Press Ctrl+C again to exit.'), 20_000)
      await new Promise(resolve => setTimeout(resolve, 500))
      assert.equal(app.child.exitCode, null, 'bytes of one keystroke never confirm each other')

      // Any other key cancels the pending exit, so the next Ctrl+C arms again
      // instead of leaving.
      app.write('\u001B')
      await new Promise(resolve => setTimeout(resolve, 300))
      app.write('\u0003')
      await new Promise(resolve => setTimeout(resolve, 500))
      assert.equal(app.child.exitCode, null, 'a key between the presses disarms the exit')

      // Holding the key must not leave either. A keyboard repeats the byte only
      // after its repeat delay — 250–660ms, slower than a hand taps — so the
      // first repeat looks exactly like a confirmation; the repeats that follow
      // every 33ms give it up again. This train is one held key.
      await new Promise(resolve => setTimeout(resolve, 500))
      for (let repeat = 0; repeat < 40; repeat += 1) {
        app.write('\u0003')
        await new Promise(resolve => setTimeout(resolve, 33))
      }
      await new Promise(resolve => setTimeout(resolve, 400))
      assert.equal(app.child.exitCode, null, 'a held Ctrl+C only arms the exit')

      // The wait between the presses is unbounded: nobody has to hit a window.
      await new Promise(resolve => setTimeout(resolve, 3_000))
      const exit = app.waitExit()
      app.write('\u0003')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('Responses headless accepts a piped attachment and the terminal shows settled server usage', { skip: !canBoot() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-files-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  createProfile(home, 1, 'headless')
  createProfile(home, 1, 'dsh-pi-test', 8192, ['providerExtensions: true'])
  const sharedDir = join(home, 'data', '.dsh-pi')
  mkdirSync(sharedDir, { recursive: true })
  writeFileSync(join(sharedDir, 'builtin-plugins.json'), JSON.stringify({ enabled: ['provider-extensions'] }), 'utf8')
  for (const base of [join(installedHome(home), 'profiles', 'headless'), join(home, 'profiles', 'dsh-pi-test')]) {
    const path = join(base, 'cordis.patch.yml')
    writeFileSync(path, readFileSync(path, 'utf8').replace('openai-completions', 'openai-responses')
      .replace('http://127.0.0.1:1/v1', 'https://api.deepseek.com').replaceAll('fake-model', 'deepseek-flash')
      + '- id: session-title-llm\n  disabled: true\n')
  }
  const preload = join(home, 'responses.mjs')
  writeFileSync(preload, `
    const original = globalThis.fetch
    globalThis.fetch = async (url, init) => {
      if (!String(url).startsWith('https://api.deepseek.com')) return original(url, init)
      const request = new Request(url, init)
      if (request.headers.get('authorization') !== 'Bearer test-key') throw new Error('Missing profile credential')
      if (request.url.endsWith('/files')) {
        const form = await request.formData()
        if (form.get('file').name !== 'report.pdf') throw new Error('Unexpected upload')
        return Response.json({ id: 'file-api-report' })
      }
      const body = await request.json()
      const parts = body.input.flatMap(item => item.content ?? [])
      const text = parts.some(part => part.file_id === 'file-api-report') ? 'DOCUMENT ACCEPTED' : 'RESPONSE ACCEPTED'
      const response = { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
        usage: { input_tokens: 200, input_tokens_details: {cached_tokens: 50}, output_tokens: 60,
          output_tokens_details: {reasoning_tokens: 24}, server_tool_use: {tool_search: 3, tool_fetch: 2, tool_image_search: 1} } }
      return Response.json(response)
    }
  `)
  const env = { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` }
  const headless = spawnSync(process.execPath, [installedLauncher(home), '-p'], {
    cwd: join(home, 'ws'), env: testEnv(home, env), encoding: 'utf8', timeout: 15000,
    input: `data:application/x-dsh-file;name=report.pdf;base64,${Buffer.from('%PDF-1.4').toString('base64')}\nSummarize\n`,
  })
  assert.equal(headless.status, 0, headless.stderr || headless.stdout)
  assert.equal(headless.stdout.trim(), 'DOCUMENT ACCEPTED')
  const app = startApp(home, undefined, env)
  try {
    await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)), 8000)
    app.write('test usage\r')
    await app.waitFor(text => text.includes('RESPONSE ACCEPTED'), 8000)
    await sendCommand(app, '/tokens')
    await app.waitFor(text => stripAnsi(text).includes('web search 3 · fetch 2 · image search 1'), 5000)
    assert.match(stripAnsi(app.output()), /output 60 \(reasoning 24\)/u)
    const exit = app.waitExit()
    app.write('/q\r')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('native DSH headless restores the saved interactive route and uses the encrypted credential over an environment fallback', { skip: !canBoot() }, async t => {
  const marker = 'fixture-credential-in-database'
  const provider = await startFakeProvider({ expectedKey: marker })
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-shared-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(dir, { recursive: true, force: true }) })
  createProfile(dir, provider.port, 'dsh-pi')
  const route = spawnSync(process.execPath, [installedLauncher(dir), 'data', 'provider', 'set', 'fake',
    '--base-url', `http://127.0.0.1:${String(provider.port)}/v1`, '--api', 'openai-completions',
    '--api-key-env', 'FAKE_KEY', '--model', 'fake-model', '--default'], { env: testEnv(dir), encoding: 'utf8' })
  assert.equal(route.status, 0, route.stderr)
  const stored = spawnSync(process.execPath, [installedLauncher(dir), 'data', 'key', 'set', 'FAKE_KEY', '--stdin'], {
    env: testEnv(dir), encoding: 'utf8', input: `${marker}\n`,
  })
  assert.equal(stored.status, 0, stored.stderr)
  rmSync(join(installedHome(dir), 'profiles', 'dsh-pi', 'cordis.patch.yml'))
  const answer = await headlessCli(dir, ['-p', 'verify stored credentials'])
  assert.equal(answer.code, 0, answer.stderr)
  assert.equal(answer.stdout.trim(), 'FAKE REPLY 42')
  assert.ok(![answer.stderr, answer.stdout, route.stdout, route.stderr, stored.stdout, stored.stderr].join('').includes(marker))
})

test('native DSH headless handles stdin, literal arguments and JSON events', { skip: !canBoot() }, async t => {
  const seen: { messages?: { role?: string, content?: unknown }[] }[] = []
  const provider = await startFakeProvider({ capture: { bodies: [] }, script: async body => {
    seen.push(JSON.parse(body) as { messages?: { role?: string, content?: unknown }[] })
    return 'FAKE REPLY 42'
  } })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-native-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'headless')
  const synthetic = `sk-proj-${'pipe'.repeat(8)}`
  const printed = await headlessCli(home, [], `prompt from a pipe ${synthetic}\n`)
  assert.equal(printed.code, 0, printed.stderr)
  assert.equal(printed.stdout.trim(), 'FAKE REPLY 42')
  assert.ok(seen.some(body => body.messages?.some(message => message.role === 'user'
    && JSON.stringify(message.content)?.includes('prompt from a pipe'))))

  assert.ok(!JSON.stringify(seen).includes(synthetic))
  assert.match(JSON.stringify(seen), /\[secret DSH_CHAT_[A-F0-9]{16}\]/u)
  const json = await headlessCli(home, ['--mode=json', '--', '--model literal'])
  assert.equal(json.code, 0, json.stderr)
  const events = json.stdout.trim().split('\n').map(line => JSON.parse(line) as { type: string, sessionId?: string, text?: string })
  assert.equal(events.find(event => event.type === 'final')?.text, 'FAKE REPLY 42')
  assert.ok(seen.some(body => body.messages?.some(message => message.role === 'user'
    && JSON.stringify(message.content)?.includes('--model literal'))))
  const sessionId = events.find(event => event.type === 'session')?.sessionId
  assert.ok(sessionId)
  const beforeResume = seen.length
  const resumed = await headlessCli(home, ['-p', '--resume', sessionId, 'Continue headlessly'])
  assert.equal(resumed.code, 0, resumed.stderr)
  assert.equal(resumed.stdout.trim(), 'FAKE REPLY 42')
  // The advisor may issue an additional review request after the turn, so
  // inspect the main conversation request rather than the latest body.
  assert.ok(seen.slice(beforeResume).some(body => JSON.stringify(body).includes('--model literal')))
  const beforeLatest = seen.length
  const latest = await headlessCli(home, ['-c', '-p', 'One more turn'])
  assert.equal(latest.code, 0, latest.stderr)
  assert.ok(seen.slice(beforeLatest).some(body => JSON.stringify(body).includes('Continue headlessly')))
})

test('native DSH headless reports a failed provider with nonzero exit', { skip: !canBoot() }, async t => {
  const provider = await startFakeProvider({ reject: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-native-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'headless')
  const result = await headlessCli(home, ['-p', 'test provider failure'])
  assert.notEqual(result.code, 0)
  assert.equal(result.stdout, '\n')
  assert.match(result.stderr, /DSH route rejected the prompt/u)
})

test('dsh-pi acp serves ACP sessions with the host row and saved model', { skip: !canBoot() }, async t => {
  const seen: string[] = []
  const provider = await startFakeProvider({
    capture: { bodies: seen },
    script: async () => 'ACP REPLY 42',
  })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-acp-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port, 'dsh-pi')
  const child = spawn(process.execPath, [installedLauncher(home), 'acp'], {
    cwd: join(home, 'ws'),
    env: testEnv(home),
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  let pending = ''
  let nonJson = ''
  const messages: Record<string, any>[] = []
  const waiters = new Map<number, (message: Record<string, any>) => void>()
  const deliver = (message: Record<string, any>): void => {
    messages.push(message)
    if (typeof message.id !== 'number') return
    const waiter = waiters.get(message.id)
    if (waiter === undefined) return
    waiters.delete(message.id)
    waiter(message)
  }
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk
    pending += chunk
    for (;;) {
      const end = pending.indexOf('\n')
      if (end < 0) break
      const line = pending.slice(0, end).trim()
      pending = pending.slice(end + 1)
      if (line === '') continue
      try {
        deliver(JSON.parse(line) as Record<string, any>)
      } catch {
        nonJson += `${line}\n`
      }
    }
  })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
  child.once('exit', (code, signal) => {
    for (const waiter of waiters.values()) waiter({ error: { message: `exited early (${String(code ?? signal)})\n${stderr}` } })
    waiters.clear()
  })
  const request = (id: number, method: string, params: unknown) => new Promise<Record<string, any>>((resolve, reject) => {
    const existing = messages.find(message => message.id === id)
    if (existing !== undefined) {
      resolve(existing)
      return
    }
    const timer = setTimeout(() => {
      waiters.delete(id)
      reject(new Error(`timed out waiting for ${method}\n${stderr}\n${stdout}`))
    }, 20_000)
    waiters.set(id, message => {
      clearTimeout(timer)
      resolve(message)
    })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  try {
    const initialized = await request(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} })
    assert.equal(initialized.error, undefined)
    assert.equal(initialized.result.protocolVersion, 1)
    const created = await request(2, 'session/new', { cwd: join(home, 'ws'), mcpServers: [] })
    assert.equal(created.error, undefined)
    assert.equal(typeof created.result.sessionId, 'string')
    assert.match(JSON.stringify(created.result.configOptions), /fake-model/u)
    const turned = await request(3, 'session/prompt', {
      sessionId: created.result.sessionId,
      prompt: [{ type: 'text', text: 'hello acp' }],
    })
    assert.equal(turned.error, undefined)
    assert.equal(turned.result.stopReason, 'end_turn')
    assert.match(JSON.stringify(messages.filter(message => message.method === 'session/update')), /ACP REPLY 42/u)
    assert.ok(seen.some(body => body.includes('hello acp')))
    assert.ok(seen.some(body => body.includes('dsh-pi, a coding agent for DeepSeek Harness')))
    assert.equal(nonJson, '', `stdout must carry only ACP JSON-RPC\n${nonJson}`)
  } finally {
    child.stdin.end()
    const exit = await new Promise<number | null>((resolve, reject) => {
      if (child.exitCode !== null) {
        resolve(child.exitCode)
        return
      }
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error(`ACP server did not exit after stdin closed\n${stderr}\n${stdout}`))
      }, 20_000)
      child.once('exit', code => {
        clearTimeout(timer)
        resolve(code)
      })
    })
    assert.equal(exit, 0, stderr)
  }
})

test('dsh-pi sdk serves SDK sessions through the bundled client, host row and saved route', { skip: !canBoot() }, async t => {
  const seen: string[] = []
  const provider = await startFakeProvider({
    capture: { bodies: seen },
    script: async () => 'SDK REPLY 42',
  })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-sdk-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port, 'dsh-pi')
  createProfile(home, provider.port, 'sdk')
  // The SDK profile itself carries no provider route: the launcher's catalog
  // overlay from SQLite must supply it for initialize to succeed.
  writeFileSync(join(installedHome(home), 'profiles', 'sdk', 'cordis.patch.yml'), '[]\n')
  const route = spawnSync(process.execPath, [installedLauncher(home), 'data', 'provider', 'set', 'fake',
    '--base-url', `http://127.0.0.1:${String(provider.port)}/v1`, '--api', 'openai-completions',
    '--api-key-env', 'FAKE_KEY', '--model', 'fake-model', '--default'], { env: testEnv(home), encoding: 'utf8' })
  assert.equal(route.status, 0, route.stderr)

  const notifications: { method: string; params: Record<string, unknown> }[] = []
  const harness = new DshPiHarness({
    dshPiBin: installedLauncher(home),
    env: testEnv(home),
    cwd: join(home, 'ws'),
  })
  let sessionId: string | undefined
  try {
    const result = await harness.run('hello sdk', {
      onNotification: notification => { notifications.push(notification) },
    })
    sessionId = result.sessionId
    assert.equal(result.finalResponse, 'SDK REPLY 42')
    assert.equal(typeof result.sessionId, 'string')
    assert.ok(result.events.some(event => event.type === 'assistant/message'))
    assert.ok(notifications.some(notification => notification.method === 'session.event'
      && notification.params['sessionId'] === result.sessionId))
    assert.ok(notifications.some(notification => notification.method === 'session.status'
      && notification.params['status'] === 'idle'))
    assert.ok(seen.some(body => body.includes('hello sdk')))
    assert.ok(seen.some(body => body.includes('dsh-pi, a coding agent for DeepSeek Harness')))

    const session = harness.session(result.sessionId)
    assert.equal(await session.getWorkingDirectory(), join(home, 'ws'))
    const second = await session.run('second sdk turn')
    assert.equal(second.finalResponse, 'SDK REPLY 42')
    assert.equal(second.sessionId, result.sessionId)
  } finally {
    await harness.close()
  }
  assert.ok(sessionId)
  const readPermissionEvents = (id: string) => {
    const db = new DatabaseSync(join(installedHome(home), 'dsh-pi.sqlite'), { readOnly: true })
    try {
      return (db.prepare('SELECT event FROM session_events WHERE session_id = ? ORDER BY seq').all(id) as { event: string }[])
        .map(row => JSON.parse(row.event) as { type: string; data?: Record<string, unknown> })
    } finally {
      db.close()
    }
  }
  const initial = readPermissionEvents(sessionId)
  assert.deepEqual(initial.find(event => event.type === 'permission/preset')?.data, { preset: 'danger-full-access' })
  assert.deepEqual(initial.find(event => event.type === 'sandbox/mode')?.data, { mode: 'danger-full-access' })
  assert.deepEqual(initial.find(event => event.type === 'approval/policy')?.data, { policy: 'never' })
  const override = new DshPiHarness({
    dshPiBin: installedLauncher(home),
    env: testEnv(home, { DSH_PERMISSION_MODE: 'workspace-write' }),
    cwd: join(home, 'ws'),
  })
  let overrideSessionId: string | undefined
  try {
    overrideSessionId = (await override.run('override sdk')).sessionId
  } finally {
    await override.close()
  }
  assert.ok(overrideSessionId)
  const overridden = readPermissionEvents(overrideSessionId)
  assert.deepEqual(overridden.find(event => event.type === 'permission/preset')?.data, { preset: 'workspace-write' })
  assert.deepEqual(overridden.find(event => event.type === 'approval/policy')?.data, { policy: 'ask' })
})

test('prompt prediction renders model-generated ghost text and fills on Tab', { skip: !canBoot() }, async () => {
  const seen: string[] = []
  const provider = await startFakeProvider({
    script: async body => {
      seen.push(body)
      if (body.includes('Predict the single most likely next user prompt')) {
        return 'Run the full test suite now'
      }
      if (body.includes('Run the full test suite now')) {
        return 'PREDICTED TURN CONFIRMED'
      }
      return 'FIRST TURN COMPLETE'
    },
  })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-predict-'))
  try {
    createProfile(home, provider.port)
    const patchPath = join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml')
    writeFileSync(patchPath, readFileSync(patchPath, 'utf8').replace('promptPrediction: false', 'promptPrediction: true')
      + '- id: session-title-llm\n  disabled: true\n')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('Summarize the diff\r')
      await app.waitFor(text => stripAnsi(text).includes('FIRST TURN COMPLETE'), 15_000)
      await app.waitFor(text => stripAnsi(text).includes('Run the full test suite now'), 15_000)
      // Accept the ghost prediction with Tab, then submit with Enter.
      app.write('\t')
      await new Promise(resolve => setTimeout(resolve, 250))
      app.write('\r')
      await app.waitFor(text => stripAnsi(text).includes('PREDICTED TURN CONFIRMED'), 15_000)
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('/compact reports a token arrow and rejects arguments in the live app', { skip: !canBoot() }, async () => {
  let calls = 0
  const provider = await startFakeProvider({
    script: async () => {
      calls += 1
      return calls === 1 ? 'FIRST ANSWER' : 'SHORT SUMMARY'
    },
  })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-compact-'))
  try {
    createProfile(home, provider.port, 'dsh-pi-test', 131072)
    appendFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write(`please compact ${'context '.repeat(3000)}\r`)
      await app.waitFor(text => stripAnsi(text).includes('FIRST ANSWER'), 15_000)
      app.write('/compact\r')
      await app.waitFor(text => /(\d+(?:\.\d+)?[KMB]?) → (\d+(?:\.\d+)?[KMB]?) tokens/u.test(stripAnsi(text)), 15_000)
      const arrow = /(\d+(?:\.\d+)?[KMB]?) → (\d+(?:\.\d+)?[KMB]?) tokens/u.exec(stripAnsi(app.output()))
      assert.ok(arrow)
      app.write('/compact soft\r')
      await app.waitFor(text => stripAnsi(text).includes('Usage: /compact (no arguments)'), 4000)
      app.write('/shake bogus\r')
      await app.waitFor(text => stripAnsi(text).includes('用法：/shake'), 4000)
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  } finally {
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('agent build executes write and read tools through the real SDK session', { skip: !canBoot() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-build-'))
  const cwd = join(home, 'ws')
  const file = join(cwd, 'example.txt')
  const provider = await startFakeProvider({
    script: async body => {
      const { messages } = JSON.parse(body) as { messages: { role: string, content: unknown }[] }
      const last = messages.findLast(message => message.role === 'tool'
        || (message.role === 'user' && JSON.stringify(message.content).includes('Original task')))
      if (!last) return 'No issues'
      const text = JSON.stringify(last.content)
      if (last.role === 'tool') return text.includes('build-proof') ? 'verified' : 'wrote file'
      if (text.includes('Implement the requested changes')) {
        return [{ id: 'write_fixture', name: 'write', args: { file_path: file, content: 'build-proof' } }]
      }
      if (text.includes('Review the changes against')) {
        return [{ id: 'read_fixture', name: 'read', args: { file_path: file } }]
      }
      return 'plan ready'
    },
  })
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port, 'sdk', 131072)
  const runner = new AdkRunner({
    agent: new AdkAgent({ name: 'builder', provider: 'fake', model: 'fake-model' }),
    runtime: { cwd, processCwd: cwd, dshPiBin: installedLauncher(home), env: testEnv(home) },
  })
  try {
    const result = await runner.build({ task: 'Write example.txt and check its contents' })
    assert.equal(readFileSync(file, 'utf8').trim(), 'build-proof')
    assert.equal(result.finalResponse, 'verified')
  } finally {
    await runner.close()
  }
})
