/**
 * Full-app PTY boot: a temporary DSH profile with a local fake provider, the
 * real dsh-pi terminal row, real prompts and real slash commands.
 *
 * Skipped unless `script`, `dsh` and a built `lib/types` exist.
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

function canBoot(): boolean {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return false
  if (spawnSync('sh', ['-c', 'command -v script'], { stdio: 'ignore' }).status !== 0) return false
  if (spawnSync('sh', ['-c', 'command -v dsh'], { stdio: 'ignore' }).status !== 0) return false
  return existsSync(join(repo, 'lib', 'types', 'index.js'))
}

/** OpenAI-compatible SSE server: plain text, or one `read` tool call first. */
async function startFakeProvider(options: { readonly toolFile?: string, readonly toolCount?: number, readonly beforeToolReply?: () => Promise<void>, readonly planReview?: boolean, readonly todoWrite?: boolean, readonly askUser?: boolean, readonly sequence?: readonly string[], readonly listModels?: boolean, readonly echoUserContent?: boolean, readonly slowCommand?: string, readonly afterSlowCommandFile?: string, readonly capture?: { bodies: string[] } } = {}): Promise<{ port: number, server: Server }> {
  let calls = 0
  let modelLists = 0
  const server = createServer((request, response) => {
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
        response.write(chunk({ role: 'assistant', content: 'INTERMEDIATE PROSE MUST NOT RENDER' }))
        response.write(chunk({
          tool_calls: Array.from({ length: options.toolCount ?? 1 }, (_, index) => ({
            index,
            id: `call_${index + 1}`,
            type: 'function',
            function: { name: 'read', arguments: JSON.stringify({ file_path: options.toolFile }) },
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

/** Create the temp DSH_HOME profile that boots this checkout against `port`. */
function createProfile(home: string, port: number, name = 'dsh-pi-test'): void {
  const profile = join(home, 'profiles', name)
  mkdirSync(join(home, 'tmp'), { recursive: true })
  mkdirSync(join(home, 'ws'), { recursive: true })
  mkdirSync(join(profile, 'node_modules', '@deepseek-harness-pi'), { recursive: true })
  symlinkSync(repo, join(profile, 'node_modules', '@deepseek-harness-pi', 'dsh-pi'), 'dir')
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-dsh-pi-test',
    private: true,
    dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${repo}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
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
    '            contextWindow: 8192',
    '            maxTokens: 1024',
    '          - id: fake-model-2',
    '            contextWindow: 8192',
    '            maxTokens: 1024',
    '- id: dsh-pi',
    '  config:',
    '    collab: true',
    '- id: tui',
    '  config:',
    '    background: true',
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
    env: {
      ...process.env,
      DSH_HOME: home,
      HOME: home,
      TMPDIR: join(home, 'tmp'),
      TERM: 'xterm-256color',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'en_US.UTF-8',
      FAKE_KEY: 'test-key',
      ...extraEnv,
    },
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

test('the default launcher submits a literal prompt and resumes directly in its saved workspace', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port, 'dsh-pi')
    const launcher = `node ${JSON.stringify(join(repo, 'bin', 'dsh-pi'))}`
    const env = { DSH_PI_OMP: join(home, 'missing-omp'), DSH_PI_AUTO_UPDATE: '0' }
    const app = startApp(home, `${launcher} -- --literal prompt`, env)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await app.waitFor(text => text.includes('FAKE REPLY 42'))
      await sendCommand(app, '/save out.md')
      await app.waitFor(text => text.includes('Saved session'))
      const saved = readFileSync(join(home, 'ws', 'out.md'), 'utf8')
      assert.match(saved, /FAKE REPLY 42/u)
      assert.match(saved, /--literal prompt/u)
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
      const id = /dsh-pi --resume (main-session-[\da-f-]{36})/u.exec(stripAnsi(app.output()))?.[1]
      assert.ok(id, 'the launcher prints a resumable session id')
      const mismatched = startApp(home, `${launcher} --resume ${id} --cwd ${JSON.stringify(home)}`, env)
      assert.equal(await mismatched.waitExit(), 1)
      assert.match(stripAnsi(mismatched.output()), /--cwd does not match the resumed session workspace/u)

      const resumed = startApp(home, `cd ${JSON.stringify(home)} && ${launcher} --resume ${id}`, env)
      try {
        await resumed.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'))
        await sendCommand(resumed, '/save resumed.md')
        await resumed.waitFor(text => text.includes('Saved session'))
        assert.match(readFileSync(join(home, 'ws', 'resumed.md'), 'utf8'), /--literal prompt/u)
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

test('the real app runs language, help and collab commands', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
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

test('the real app shows tool progress before publishing only the completed report', { skip: !canBoot() }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  const probe = join(home, 'ws', 'probe.txt')
  const release = Promise.withResolvers<void>()
  const provider = await startFakeProvider({ toolFile: probe, toolCount: 5, beforeToolReply: () => release.promise })
  try {
    createProfile(home, provider.port)
    writeFileSync(probe, 'PTY TOOL LINE\nsecond line\n', 'utf8')
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      app.write('read it\r')
      const working = stripAnsi(await app.waitFor(text => /1 more action \(1 read\) · Ctrl\+O to expand/u.test(stripAnsi(text)) && stripAnsi(text).includes('● Explored ·')))
      assert.match(working, /Agent · .*\./u)
      assert.doesNotMatch(working, /INTERMEDIATE PROSE MUST NOT RENDER|TOOL DONE|PTY TOOL LINE|Model wait/u)
      release.resolve()
      const finished = stripAnsi(await app.waitFor(text => text.includes('TOOL DONE')))
      assert.doesNotMatch(finished, /INTERMEDIATE PROSE MUST NOT RENDER/u)
      await sendCommand(app, '/details expanded')
      await app.waitFor(text => (stripAnsi(text).match(/Tool \/ read/gu) ?? []).length >= 5)
      assert.match(stripAnsi(app.output()), /Final result · Completed/u)
      // Replay uses the same filtering, rather than exposing old model preambles.
      assert.doesNotMatch(stripAnsi(app.output()), /INTERMEDIATE PROSE MUST NOT RENDER/u)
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
  await app.waitFor(text => stripAnsi(text).includes('→ skill:usage-evidence'), 4_000)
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

test('a launcher-seeded initial prompt cannot run a shell line', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  let requests = 0
  provider.server.on('request', req => { if (req.method === 'POST') requests += 1 })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  const sentinel = join(home, 'ws', 'sentinel')
  try {
    createProfile(home, provider.port, 'dsh-pi')
    const launcher = `node ${JSON.stringify(join(repo, 'bin', 'dsh-pi'))}`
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
    const app = startApp(home, `node ${JSON.stringify(join(repo, 'bin', 'dsh-pi'))}`, { DSH_PI_OMP: join(home, 'missing-omp') })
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
    const launcher = `node ${JSON.stringify(join(repo, 'bin', 'dsh-pi'))}`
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
      second.write('\r')
      await second.waitFor(() => stripAnsi(second.output().slice(before)).includes('FAKE REPLY 42'), 60_000)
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
    mkdirSync(join(home, 'ws', '.dsh-pi'), { recursive: true })
    writeFileSync(join(home, 'ws', '.dsh-pi', 'second.md'), 'seed\n', 'utf8')
    const app = startApp(home, undefined, { EDITOR: `sh -c 'printf edited >> "$1"' sh`, VISUAL: undefined })
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/local notes')
      await app.waitFor(text => text.includes('Edited notes.md.'), 30_000)
      const file = join(home, 'ws', '.dsh-pi', 'notes.md')
      assert.equal(readFileSync(file, 'utf8'), 'edited')
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await sendCommand(app, '/local')
      await app.waitFor(text => /⬢ Local files · 2/u.test(stripAnsi(text)))
      app.write('\u001B[B')
      await new Promise(resolve => setTimeout(resolve, 250))
      app.write('\r')
      await app.waitFor(text => text.includes('Edited second.md.'))
      assert.equal(readFileSync(join(home, 'ws', '.dsh-pi', 'second.md'), 'utf8'), 'seed\nedited')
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

test('provider search prefills an editable route and saves the selected discovered model', { skip: !canBoot() }, async (t) => {
  const provider = await startFakeProvider({ listModels: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  t.after(() => {
    provider.server.closeAllConnections()
    provider.server.close()
    rmSync(home, { recursive: true, force: true })
  })
  createProfile(home, provider.port)
  const app = startApp(home, undefined, { TOKENSPLUS_API_KEY: undefined })
  try {
    await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
    app.write('/provider add\r')
    await app.waitFor(text => stripAnsi(text).includes('Choose a model provider'))
    app.write('token\r')
    await app.waitFor(text => {
      const rendered = stripAnsi(text)
      return rendered.includes('Add a model provider') && rendered.includes('https://api.tokenplus.cn/v1')
        && rendered.includes('TOKENSPLUS_API_KEY')
    })

    // From Model, move back to Base URL and direct discovery at the test server.
    const base = `http://127.0.0.1:${String(provider.port)}/v1`
    app.write(`\x1b[Z\x1b[Z\x1b[Z\x15${base}\x0b`)
    await app.waitFor(text => stripAnsi(text).includes('Enter accepts'))
    app.write('wrong-key\r\t\t\t\t\t\r')
    await app.waitFor(text => stripAnsi(text).includes('No models discovered'))
    const beforeRetry = app.output().length
    app.write('\x0b')
    await app.waitFor(text => stripAnsi(text.slice(beforeRetry)).includes('Enter accepts'))
    app.write('\x15test-key\r\r')
    await app.waitFor(text => stripAnsi(text).includes('Provider "tokensplus" saved'))
    const patch = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
    const route = patch.slice(patch.indexOf('tokensplus:'))
    assert.ok(route.includes(base))
    assert.match(route, /api: openai-responses/u)
    assert.match(route, /apiKeyEnv: TOKENSPLUS_API_KEY/u)
    assert.match(route, /id: fixture-listed-model/u)
    assert.doesNotMatch(route, /test-key/u)
    assert.doesNotMatch(stripAnsi(app.output()), /test-key/u)
    // Shape the saved route like a real user profile: extra retry policy and several models.
    const seeded = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
    writeFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), seeded.replace('id: fixture-listed-model', 'id: fixture-listed-model\n        retryPolicy:\n          mode: normal\n          maxRetries: 5'))
    await sendCommand(app, '/model tokensplus/fixture-new-model')
    await app.waitFor(text => stripAnsi(text).includes('Model selected: tokensplus/fixture-new-model.'))
    const beforePanel = app.output().length
    await sendCommand(app, '/provider')
    await app.waitFor(text => /❯\s+● tokensplus/u.test(stripAnsi(text.slice(beforePanel))))
    app.write('\r')
    await app.waitFor(text => stripAnsi(text).includes('Edit provider "tokensplus"'))
    const beforeKey = app.output().length
    app.write('\x0b')
    await app.waitFor(text => stripAnsi(text.slice(beforeKey)).includes('Enter accepts'))
    const beforeSave = app.output().length
    // Switch to Chat Completions for the fixture and keep the existing model selection.
    app.write('rotated-key\r\t \t\t\t\t\r')
    await app.waitFor(text => stripAnsi(text.slice(beforeSave)).includes('Provider "tokensplus" saved'))
    const edited = readFileSync(join(home, 'profiles', 'dsh-pi-test', 'cordis.patch.yml'), 'utf8')
    assert.match(edited.slice(edited.indexOf('tokensplus:')), /api: openai-completions/u)
    assert.match(edited, /id: fixture-listed-model/u)
    assert.match(edited, /id: fixture-new-model/u)
    assert.match(edited.slice(edited.indexOf('tokensplus:')), /retryPolicy:/u)
    assert.doesNotMatch(edited + stripAnsi(app.output()), /rotated-key|wrong-key/u)
    app.write('hello after key rotation\r')
    await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'))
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
      await app.waitFor(text => text.includes('↑1.0k ↓500'))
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

test('the real app reports the marketplace search prerequisites', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      await sendCommand(app, '/marketplace search acme')
      await app.waitFor(text => text.includes('The plugin market service is not mounted'))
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

test('the real app shows the host goal in the Pi Hub', { skip: !canBoot() }, async () => {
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
      await app.waitFor(text => /⬢ Pi Hub/u.test(stripAnsi(text)))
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
      // Row order: fullscreen, exit replay, wheel, reasoning, palette, cursor,
      // vim. Two steps land on the wheel switch, which ships on.
      for (let step = 0; step < 2; step += 1) {
        app.write('\u001B[B')
        await new Promise(resolve => setTimeout(resolve, 120))
      }
      app.write('\r')
      await new Promise(resolve => setTimeout(resolve, 1_500))
      const file = join(home, '.dsh-pi', 'settings.json')
      assert.match(readFileSync(file, 'utf8'), /"mouseWheel":\s*false/u)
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
      await app.waitFor(text => text.includes('Select model'), 20_000)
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
      await app.waitFor(text => text.includes('model fake/fake-model'), 20_000)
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
      await app.waitFor(text => /⬢ Credentials · \d+/u.test(stripAnsi(text)), 20_000)
      await app.waitFor(text => text.includes('No stored credentials'))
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

test('the real app scrolls the transcript with the wheel and copies a drag selection', { skip: !canBoot() }, async () => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-app-'))
  try {
    createProfile(home, provider.port)
    const app = startApp(home)
    try {
      await app.waitFor(text => /dsh\s+>/.test(stripAnsi(text)))
      await new Promise(resolve => setTimeout(resolve, 1_000))
      // The screen is taken with button-drag tracking reported: DEC 1002/1006
      // carry the notch and the drags the in-app selection reads, and the hover
      // mode (1003) is never set.
      const startup = app.output()
      assert.ok(startup.includes('\u001B[?1049h'), 'fullscreen takes the alternate buffer')
      assert.ok(startup.includes('\u001B[?1002h'), 'button-drag tracking is reported for the in-app selection')
      assert.ok(!startup.includes('\u001B[?1003h'), 'pointer motion must never be reported')

      // Enough rows to scroll: `/status print` appends the status block (summary,
      // system prompt, tool inventory) to the transcript instead of an overlay,
      // so the viewport itself is what has to move.
      app.write('/status print\r')
      await app.waitFor(text => text.includes('Registered tools'), 20_000)
      await new Promise(resolve => setTimeout(resolve, 1_000))
      for (let notch = 0; notch < 4; notch += 1) {
        app.write('\u001B[<64;5;10M')
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      await app.waitFor(text => /scrolled back/u.test(stripAnsi(text)), 20_000)

      // Up/Down stay with the prompt editor's history: they never move the
      // viewport, and the viewport keeps its anchor while history changes.
      app.write('\u001B[A')
      await app.waitFor(text => /dsh\s+>\s+\/status print/u.test(stripAnsi(text).slice(-2_000)), 20_000)
      assert.match(stripAnsi(app.output()).slice(-2_000), /scrolled back/u, 'history navigation must not move the window')

      // Back down to the live bottom: the follow indicator clears.
      for (let notch = 0; notch < 6; notch += 1) {
        app.write('\u001B[<65;5;10M')
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      await app.waitFor(text => !/scrolled back/u.test(stripAnsi(text).slice(-1_500)), 20_000)

      // A left drag across visible rows copies the covered text on release:
      // the gesture rides in one coalesced chunk — press, two motions, release —
      // the way a fast real drag arrives from the pty, and the copy notice is
      // the in-transcript evidence of the clipboard write.
      app.write('\u001B[<0;3;8M\u001B[<32;12;9M\u001B[<32;20;10M\u001B[<0;20;10m')
      await app.waitFor(text => /Copied the selection \(\d+ lines, \d+ bytes\)/u.test(stripAnsi(text)), 20_000)

      // Down from the newest history entry restores the empty draft, so `/q`
      // is not appended to the recalled prompt.
      app.write('\u001B[B')
      await new Promise(resolve => setTimeout(resolve, 500))
      const exit = app.waitExit()
      app.write('/q\r')
      assert.equal(await exit, 0)
      const shutdown = app.output()
      assert.ok(shutdown.includes('\u001B[?1002l'), 'mouse reporting is handed back on exit')
      assert.ok(shutdown.includes('\u001B[?1049l'), 'the alternate buffer is released on exit')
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
      assert.ok(shutdown.includes('\u001B[?1002l'), 'mouse reporting stops')
      assert.ok(shutdown.includes('\u001B[?1049l'), 'the alternate buffer is released')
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
      // Bracketed paste of 20 lines: the editor must show the compact
      // placeholder, never the payload lines themselves.
      const lines = Array.from({ length: 20 }, (_, index) => `payload-line-${index}`).join('\n')
      app.write(`\x1b[200~${lines}\x1b[201~`)
      await new Promise(resolve => setTimeout(resolve, 400))
      const rendered = stripAnsi(app.output())
      assert.ok(rendered.includes('[paste #1 · 20 lines]'), `compact placeholder renders, got:\n${rendered.slice(-1500)}`)
      assert.ok(!rendered.includes('payload-line-5'), 'payload lines never expand in the editor')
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
      const { readdirSync, statSync } = await import('node:fs')
      const { execFileSync } = await import('node:child_process')
      const sessionsDir = join(home, 'sessions')
      const logPaths: string[] = []
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir)) {
          const full = join(dir, entry)
          if (statSync(full).isDirectory()) walk(full)
          else if (/session\.v\d+\.jsonl/u.test(entry)) logPaths.push(full)
        }
      }
      walk(sessionsDir)
      assert.ok(logPaths.length > 0, 'a session log exists')
      const compressed = readFileSync(logPaths[0] as string)
      // zstd frames carry the payload verbatim once inflated; the CLI is
      // already a test dependency through `dsh` itself.
      const logText = compressed.toString('utf8').includes('[image #1')
        ? compressed.toString('utf8')
        : execFileSync('zstd', ['-dc', logPaths[0] as string]).toString('utf8')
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
  const profilePatch = join(home, 'profiles', 'dsh-pi', 'cordis.patch.yml')
  const yaml = readFileSync(profilePatch, 'utf8').replaceAll('            maxTokens: 1024', '            maxTokens: 1024\n            input: [text, image]')
  writeFileSync(profilePatch, yaml)
  const launcher = `node ${JSON.stringify(join(repo, 'bin', 'dsh-pi'))}`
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
      await app.waitFor(text => stripAnsi(text).includes('Explored'), 30_000)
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
      await app.waitFor(() => stripAnsi(app.output().slice(before)).includes('press enter to steer'), 20_000)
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
