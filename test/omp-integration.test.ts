import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const launcher = fileURLToPath(new URL('../bin/dsh-pi', import.meta.url))
const repo = fileURLToPath(new URL('..', import.meta.url))

/** Drop SGR/OSC sequences so rendered text can be matched. */
function stripAnsi(text: string): string {
  return text
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/gu, '')
    .replace(/\u001B\[[0-9?;]*[ -/]*[@-~]/gu, '')
}

function canBoot(): boolean {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return false
  if (spawnSync('sh', ['-c', 'command -v script'], { stdio: 'ignore' }).status !== 0) return false
  if (spawnSync('sh', ['-c', 'command -v dsh'], { stdio: 'ignore' }).status !== 0) return false
  return existsSync(join(repo, 'lib', 'types', 'index.js'))
}

function canBootOmp(): boolean {
  return canBoot() && existsSync(join(repo, 'lib', 'types', 'omp-bridge.js'))
    && spawnSync(process.env.DSH_PI_OMP || 'omp', ['--version'], { stdio: 'ignore' }).status === 0
}

interface ProviderRequest {
  readonly model?: string
  readonly messages?: readonly { readonly role?: string, readonly content?: unknown }[]
}

/** OpenAI-compatible SSE server: plain text, or one `read` tool call first. */
async function startFakeProvider(options: {
  readonly toolFile?: string
  readonly askUser?: boolean
  readonly onRequest?: (body: ProviderRequest) => void
  readonly reject?: boolean
  readonly stallFirst?: { started(): void, closed(): void }
} = {}): Promise<{ port: number, server: Server }> {
  let requests = 0
  const server = createServer((request, response) => {
    if (request.method !== 'POST' || !(request.url ?? '').includes('chat/completions')) {
      response.writeHead(404, { 'content-type': 'application/json' })
      response.end('{}')
      return
    }
    let body = ''
    request.on('data', (chunk: Buffer) => { body += chunk.toString('utf8') })
    request.on('end', () => {
      if (options.reject === true) {
        response.writeHead(400, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'DSH route rejected the prompt', type: 'invalid_request_error' } }))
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
      let parsed: ProviderRequest = {}
      try {
        parsed = JSON.parse(body) as ProviderRequest
      } catch {
        // An unparsable request still gets a plain answer.
      }
      options.onRequest?.(parsed)
      if (requests++ === 0 && options.stallFirst !== undefined) {
        response.once('close', options.stallFirst.closed)
        options.stallFirst.started()
        response.write(chunk({ role: 'assistant', content: '' }))
        return
      }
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
      if (options.toolFile !== undefined && !sawToolResult) {
        response.write(chunk({ role: 'assistant', content: '' }))
        response.write(chunk({
          tool_calls: [{
            index: 0,
            id: 'call_1',
            type: 'function',
            function: { name: 'read', arguments: JSON.stringify({ file_path: options.toolFile }) },
          }],
        }))
        response.write(chunk({}, 'tool_calls'))
        response.write('data: [DONE]\n\n')
        response.end()
        return
      }
      response.write(chunk({ role: 'assistant', content: '' }))
      response.write(chunk({ content: options.askUser === true && sawToolResult ? 'ANSWERED' : sawToolResult ? 'TOOL DONE' : 'FAKE REPLY 42' }))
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
  waitFor(predicate: (text: string) => boolean, timeoutMs?: number): Promise<string>
  write(text: string): void
  waitExit(timeoutMs?: number): Promise<number | null>
}

/** Create the temp DSH_HOME profile that boots this checkout against `port`. */
function createProfile(home: string, port: number, name: string, extraProviders: readonly string[] = []): void {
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
    '            name: Fake Model',
    '            contextWindow: 8192',
    '            maxTokens: 1024',
    '            input: [text, image]',
    '          - id: other-model',
    '            name: Other Model',
    '            contextWindow: 16384',
    '            maxTokens: 2048',
    '            input: [text, image]',
    ...extraProviders,
    '- id: agent-default-model',
    '  config:',
    '    provider: fake',
    '    model: fake-model',
    '',
  ].join('\n'))
}

function testEnv(home: string, extraEnv: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DSH_HOME: home,
    HOME: home,
    TMPDIR: join(home, 'tmp'),
    TERM: 'xterm-256color',
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
    FAKE_KEY: 'test-key',
    ...extraEnv,
  }
}

function startApp(home: string, command: string, extraEnv: NodeJS.ProcessEnv = {}): AppRun {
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
function startOmp(home: string, extraEnv: NodeJS.ProcessEnv = {}): AppRun {
  const overlays = join(home, 'omp-test.yml')
  writeFileSync(overlays, 'tui:\n  motion: none\n')
  return startApp(home, `${JSON.stringify(process.execPath)} ${JSON.stringify(launcher)}`, { PI_CONFIG_FILES: overlays, ...extraEnv })
}

async function ompCli(home: string, args: readonly string[], stdin?: string, cwd = join(home, 'ws')): Promise<{
  code: number | null, stdout: string, stderr: string
}> {
  const signal = AbortSignal.timeout(30_000)
  const child = spawn(process.execPath, [launcher, ...args], {
    cwd,
    env: testEnv(home),
    stdio: ['pipe', 'pipe', 'pipe'],
    signal,
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
  child.stdin.end(stdin)
  const { promise, resolve, reject } = Promise.withResolvers<{ code: number | null, stdout: string, stderr: string }>()
  child.once('error', error => reject(new Error(`OMP could not run: ${error.message}\n${stderr}\n${stdout}`, { cause: error })))
  child.once('close', code => resolve({ code, stdout, stderr }))
  return await promise
}

test('first launch explains DSH login before a prompt and hides OMP login tips', { skip: !canBootOmp() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-login-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  createProfile(home, 0, 'dsh-pi')
  writeFileSync(join(home, 'profiles', 'dsh-pi', 'cordis.patch.yml'), '[]\n')
  const app = startOmp(home, Object.fromEntries([['DEEPSEEK_API_KEY', undefined]]))
  try {
    const startup = await app.waitFor(text => stripAnsi(text).includes('save the key in the Models page'))
    assert.match(stripAnsi(startup), /DSH setup: API key required\./u)
    assert.match(stripAnsi(startup), /Set DEEPSEEK_API_KEY in your shell/u)
    assert.doesNotMatch(stripAnsi(startup), /Tip:/u)
    app.write('/providers\r')
    const providers = await app.waitFor(text => stripAnsi(text).includes('API key at launch: missing DEEPSEEK_API_KEY'))
    app.write('/login\r')
    await app.waitFor(text => stripAnsi(text.slice(providers.length)).includes('save the key in the Models page'))
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
  const cliHelp = await ompCli(home, ['-p', '/dsh /login'])
  assert.equal(cliHelp.code, 0, cliHelp.stderr)
  assert.match(cliHelp.stdout, /(?:Set DEEPSEEK_API_KEY|configured at launch)/u)
})

test('a configured DSH credential stays out of the UI and /login shows DSH instructions', { skip: !canBootOmp() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-login-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  createProfile(home, 0, 'dsh-pi')
  writeFileSync(join(home, 'profiles', 'dsh-pi', 'cordis.patch.yml'), '- id: llm-deepseek\n  config:\n    apiKeyEnv: UX_TEST_CREDENTIAL\n')
  const marker = 'credential-fixture-not-for-display'
  const reference = 'UX_TEST_CREDENTIAL'
  writeFileSync(join(home, '.credentials.yaml'), `version: 1\nrefs:\n  ${reference}: ${marker}\n`, { mode: 0o600 })
  const app = startOmp(home, { [reference]: undefined })
  try {
    const startup = await app.waitFor(text => stripAnsi(text).includes('DSH: deepseek-official/'))
    assert.doesNotMatch(stripAnsi(startup), /API key required|Tip:/u)
    app.write('/login\r')
    const guidance = await app.waitFor(text => stripAnsi(text).includes('To replace it, update UX_TEST_CREDENTIAL'))
    assert.match(stripAnsi(guidance), /configured at launch/u)
    assert.doesNotMatch(guidance, new RegExp(marker, 'u'))
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the original OMP TUI discovers and runs DSH commands from the editor', { skip: !canBootOmp() }, async t => {
  const seen: ProviderRequest[] = []
  const provider = await startFakeProvider({ onRequest: request => seen.push(request) })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-command-menu-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const app = startOmp(home)
  try {
    const startup = await app.waitFor(text => stripAnsi(text).includes('Type a message to chat, or type / to see commands.'))
    app.write('/')
    const menu = await app.waitFor(text => stripAnsi(text.slice(startup.length)).includes('Browse DSH commands'))
    assert.doesNotMatch(stripAnsi(menu.slice(startup.length)), /Open provider setup|OMP-native security scans/u)
    assert.match(stripAnsi(menu.slice(startup.length)), /\/model\b/u)
    assert.doesNotMatch(stripAnsi(menu.slice(startup.length)), /\/models\b/u, 'the hidden /models alias is never completed')
    app.write('help\r')
    await app.waitFor(text => stripAnsi(text.slice(menu.length)).includes('/hotkeys shows keyboard shortcuts'))

    app.write('/p')
    const matches = await app.waitFor(text => stripAnsi(text).includes('dsh-pi status and diagnostics'))
    app.write('i\t')
    const completed = await app.waitFor(text => stripAnsi(text.slice(matches.length)).includes('/pi '))
    app.write('status\r')
    const status = await app.waitFor(text => stripAnsi(text.slice(completed.length)).includes('persona: on'))

    app.write('/plan\r')
    const plan = await app.waitFor(text => stripAnsi(text.slice(status.length)).includes('Plan mode on'))
    app.write('/dsh /plan off\r')
    const stopped = await app.waitFor(text => stripAnsi(text.slice(plan.length)).includes('Plan mode off'))
    app.write('/not-a-dsh-command\r')
    const unknown = await app.waitFor(text => stripAnsi(text.slice(stopped.length)).includes('Unknown dsh-pi command /not-a-dsh-command'))
    app.write('/resume\r')
    await app.waitFor(text => stripAnsi(text.slice(unknown.length)).includes('dsh-pi --resume <session-id>'))
    assert.equal(seen.length, 0)

    app.write('Hello after looking around\r')
    await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'))
    assert.ok(seen.some(request => request.messages?.some(message => message.role === 'user'
      && JSON.stringify(message.content ?? '').includes('Hello after looking around'))))
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the OMP frontend selects DSH models and loads DSH skills', { skip: !canBootOmp(), timeout: 60_000 }, async t => {
  const seen: ProviderRequest[] = []
  const provider = await startFakeProvider({ onRequest: request => seen.push(request) })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-model-skills-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  // Anchor the workspace at its own git root so DSH reads this project's
  // .dsh/skills, not a repository the temp home happens to sit inside.
  mkdirSync(join(home, 'ws', '.git'), { recursive: true })
  mkdirSync(join(home, 'ws', '.dsh', 'skills', 'proof-skill'), { recursive: true })
  writeFileSync(join(home, 'ws', '.dsh', 'skills', 'proof-skill', 'SKILL.md'), [
    '---',
    'name: proof-skill',
    'description: Proof that /skills reads the DSH project catalog.',
    '---',
    '',
    'PROOF SKILL BODY',
    '',
  ].join('\n'))
  const app = startOmp(home)
  const waitIdle = () => new Promise(resolve => setTimeout(resolve, 500))
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))

    app.write('/model other-model\r')
    await app.waitFor(text => stripAnsi(text).includes('DSH model: fake/other-model (Other Model)'))
    const switched = await app.waitFor(text => stripAnsi(text).includes('DSH: fake/other-model'))
    assert.equal(seen.length, 0, 'selecting a route does not call the model')

    // `/model` without an argument opens the picker on the current route, so
    // one arrow up plus Enter commits the other route.
    const pickerStart = switched.length
    app.write('/model\r')
    const picker = await app.waitFor(text => stripAnsi(text.slice(pickerStart)).includes('Select the DSH model'))
    assert.match(stripAnsi(picker.slice(pickerStart)), /fake\/other-model/u)
    const committedStart = picker.length
    app.write('\u001b[A\r')
    const committed = await app.waitFor(text => stripAnsi(text.slice(committedStart)).includes('DSH: fake/fake-model'))
    assert.equal(seen.length, 0, 'the picker commits a route without calling the model')

    const skillsStart = committed.length
    app.write('/skills\r')
    const catalog = await app.waitFor(text => stripAnsi(text.slice(skillsStart)).includes('DSH skills (5)'))
    assert.match(stripAnsi(catalog.slice(skillsStart)), /proof-skill/u)
    assert.equal(seen.length, 0, 'listing skills does not call the model')
    app.write('\u001b')
    await waitIdle()

    const loadStart = catalog.length
    app.write('/skills proof-skill\r')
    const loaded = await app.waitFor(text => stripAnsi(text.slice(loadStart)).includes('FAKE REPLY 42'))
    assert.ok(seen.some(request => request.model === 'fake-model'
      && JSON.stringify(request.messages ?? []).includes('PROOF SKILL BODY')), 'the picker-selected DSH route loads the skill')

    const unknownStart = loaded.length
    const beforeUnknown = seen.length
    app.write('/skills no-such-skill\r')
    await app.waitFor(text => stripAnsi(text.slice(unknownStart)).includes('Unknown skill "no-such-skill"'))
    await waitIdle()
    assert.equal(seen.length, beforeUnknown, 'an unknown skill never reaches the model')
    assert.doesNotMatch(JSON.stringify(seen), /no-such-skill/u)

    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the OMP model list shows a configured provider whose credential is missing', { skip: !canBootOmp() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-keyless-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  // A configured route whose credential never resolves: pi-ai answers `[]`
  // for it, so the declared models are the only ones a selector can offer.
  createProfile(home, provider.port, 'dsh-pi', [
    '      keyless:',
    '        displayName: Keyless Gateway',
    '        apiKeyEnv: DSH_PI_TEST_UNSET_KEY',
    '        api: openai-completions',
    '        baseURL: http://127.0.0.1:9/v1',
    '        models:',
    '          - id: keyless-model',
    '            name: Keyless Model',
    '            contextWindow: 4096',
    '            maxTokens: 512',
  ])
  const env = Object.fromEntries([['DSH_PI_TEST_UNSET_KEY', undefined]])
  const app = startOmp(home, env)
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    app.write('/model\r')
    const picker = await app.waitFor(text => stripAnsi(text).includes('Select the DSH model'))
    assert.match(stripAnsi(picker), /keyless\/keyless-model/u, 'a keyless configured route still lists its declared models')
    assert.match(stripAnsi(picker), /fake\/fake-model/u)
    app.write('\u001b')
    await new Promise(resolve => setTimeout(resolve, 500))
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the OMP frontend starts a fresh DSH session with /new', { skip: !canBootOmp(), timeout: 120_000 }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-new-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const app = startOmp(home)
  const sessionId = (text: string): string | undefined => stripAnsi(text).match(/main-session-[\da-f-]{36}/u)?.[0]
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    app.write('/dsh-session\r')
    const first = await app.waitFor(text => sessionId(text) !== undefined)
    const before = sessionId(first)
    assert.ok(before)
    // `/new` is refused while a turn is running; the session command settles first.
    await new Promise(resolve => setTimeout(resolve, 1_000))
    const mark = first.length
    app.write('/new\r')
    // The launcher re-execs OMP: the status line and startup guide come back.
    await app.waitFor(text => stripAnsi(text.slice(mark)).includes('DSH: fake/fake-model'), 90_000)
    app.write('/dsh-session\r')
    const after = await app.waitFor(
      text => sessionId(text.slice(mark)) !== undefined && sessionId(text.slice(mark)) !== before,
      30_000,
    )
    const next = sessionId(after.slice(mark))
    assert.ok(next)
    assert.notEqual(next, before)
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the original OMP TUI drives a DSH tool turn and the CLI resumes it', { skip: !canBootOmp() }, async t => {
  const seen: ProviderRequest[] = []
  const provider = await startFakeProvider({ toolFile: 'proof.txt', onRequest: body => seen.push(body) })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-native-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  writeFileSync(join(home, 'ws', 'proof.txt'), 'DSH HOST READ PROOF', 'utf8')
  const app = startOmp(home)
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    app.write('/providers\r')
    await app.waitFor(text => stripAnsi(text).includes('Current DSH model: fake/fake-model'))
    assert.equal(seen.length, 0, '/providers does not call the model')
    app.write('/dsh-session\r')
    const started = await app.waitFor(text => /main-session-[\da-f-]{36}/u.test(stripAnsi(text)))
    const session = stripAnsi(started).match(/main-session-[\da-f-]{36}/u)?.[0]
    assert.ok(session)
    app.write('Remember the host proof\r')
    await app.waitFor(text => stripAnsi(text).includes('TOOL DONE'))
    assert.ok(seen.some(body => body.messages?.some(message => message.role === 'tool'
      && JSON.stringify(message.content).includes('DSH HOST READ PROOF'))))
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)

    const other = join(home, 'other workspace')
    mkdirSync(other)
    writeFileSync(join(home, 'ws', 'attached.txt'), 'CORRECT RESUMED WORKSPACE', 'utf8')
    writeFileSync(join(other, 'attached.txt'), 'INCORRECT INVOCATION WORKSPACE', 'utf8')
    const result = await ompCli(home, ['--resume', session, '-p', '@attached.txt', 'What did you remember?'], undefined, other)
    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.stdout.trim(), 'TOOL DONE')
    assert.ok(seen.at(-1)?.messages?.some(message => message.role === 'user'
      && JSON.stringify(message.content).includes('Remember the host proof')))
    assert.match(JSON.stringify(seen.at(-1)), /CORRECT RESUMED WORKSPACE/u)
    assert.doesNotMatch(JSON.stringify(seen.at(-1)), /INCORRECT INVOCATION WORKSPACE/u)

    const mismatch = await ompCli(home, ['--resume', session, '--cwd', other, '-p', 'Do not submit'])
    assert.notEqual(mismatch.code, 0)
    assert.match(mismatch.stderr, /--cwd does not match/u)
    const missing = await ompCli(home, ['--resume', 'missing-session', '-p', 'Do not submit'])
    assert.notEqual(missing.code, 0)
    assert.equal(missing.stdout, '')
    assert.match(missing.stderr, /DSH session "missing-session" does not exist/u)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the original OMP CLI handles stdin, literal arguments and JSON events', { skip: !canBootOmp() }, async t => {
  const seen: ProviderRequest[] = []
  const provider = await startFakeProvider({ onRequest: body => seen.push(body) })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-native-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const printed = await ompCli(home, ['-p'], 'prompt from a pipe\n')
  assert.equal(printed.code, 0, printed.stderr)
  assert.equal(printed.stdout.trim(), 'FAKE REPLY 42')
  assert.ok(seen.some(body => body.messages?.some(message => message.role === 'user'
    && JSON.stringify(message.content)?.includes('prompt from a pipe'))))

  const json = await ompCli(home, ['--mode=json', '--', '--model literal'])
  assert.equal(json.code, 0, json.stderr)
  const events = json.stdout.trim().split('\n').map(line => JSON.parse(line) as { type?: string, message?: unknown })
  assert.ok(events.some(event => event.type === 'message_end' && JSON.stringify(event.message).includes('FAKE REPLY 42')))
  assert.ok(seen.some(body => body.messages?.some(message => message.role === 'user'
    && JSON.stringify(message.content)?.includes('--model literal'))))

  const workspace = join(home, 'ws', 'images with spaces')
  mkdirSync(workspace)
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
  writeFileSync(join(workspace, 'pixel.png'), Buffer.from(pixel, 'base64'))
  const attached = await ompCli(home, ['--cwd', workspace, '-p', '@pixel.png', 'Describe this image'])
  assert.equal(attached.code, 0, attached.stderr)
  assert.match(JSON.stringify(seen), /data:image\/(?:png|webp);base64,[\w+/]+/u)

  const requestCount = seen.length
  const hostCommand = await ompCli(home, ['-p', '/dsh /pi status'])
  assert.equal(hostCommand.code, 0, hostCommand.stderr)
  assert.match(hostCommand.stdout, /^dsh-pi \d/u)
  assert.equal(seen.length, requestCount, 'a DSH status command does not call the model')
})

test('the original OMP TUI answers a DSH question and print mode refuses it', { skip: !canBootOmp() }, async t => {
  const seen: ProviderRequest[] = []
  const provider = await startFakeProvider({ askUser: true, onRequest: body => seen.push(body) })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-native-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const app = startOmp(home)
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    app.write('Ask for a selection\r')
    await app.waitFor(text => stripAnsi(text).includes('Pick one'))
    app.write('\r')
    await app.waitFor(text => stripAnsi(text).includes('ANSWERED'))
    const reply = seen.at(-1)?.messages?.find(message => message.role === 'tool')
    assert.match(JSON.stringify(reply?.content ?? ''), /Yes/u)
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)

    const headless = await ompCli(home, ['-p', 'Ask without a terminal'])
    assert.notEqual(headless.code, 0, headless.stdout)
    assert.doesNotMatch(headless.stdout, /ANSWERED/u)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the original OMP TUI requires explicit DSH tool approval', { skip: !canBootOmp() }, async t => {
  const seen: ProviderRequest[] = []
  const provider = await startFakeProvider({ toolFile: 'approval.txt', onRequest: body => seen.push(body) })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-native-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  writeFileSync(join(home, 'ws', 'approval.txt'), 'APPROVED CONTENT ONLY', 'utf8')
  const gate = join(home, 'read-approval.mjs')
  writeFileSync(gate, `export function apply(ctx) {
    ctx.on('tools/pre-execute', async (exec, next) => {
      const decision = await next()
      return exec.name === 'read' && decision.kind === 'allow' ? { kind: 'ask', reason: 'Read fixture approval' } : decision
    })
  }`)
  appendFileSync(join(home, 'profiles', 'dsh-pi', 'cordis.patch.yml'), `- insert:\n    - id: read-approval\n      name: ${JSON.stringify(gate)}\n`)

  const app = startOmp(home)
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    app.write('Read after asking\r')
    await app.waitFor(text => {
      const rendered = stripAnsi(text)
      return rendered.includes('Read fixture approval') && rendered.includes('Allow once') && rendered.includes('Reject')
    })
    assert.doesNotMatch(JSON.stringify(seen), /APPROVED CONTENT ONLY/u, 'the file was not read before approval')
    app.write('\u001b[B\r')
    await app.waitFor(text => stripAnsi(text).includes('TOOL DONE'))
    assert.match(JSON.stringify(seen), /APPROVED CONTENT ONLY/u)
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)

    const requestCount = seen.length
    const headless = await ompCli(home, ['-p', 'Try to read without a UI'])
    assert.notEqual(headless.code, 0)
    assert.doesNotMatch(JSON.stringify(seen.slice(requestCount)), /APPROVED CONTENT ONLY/u)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the original OMP CLI reports a failed DSH provider with nonzero exit', { skip: !canBootOmp() }, async t => {
  const provider = await startFakeProvider({ reject: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-native-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const result = await ompCli(home, ['-p', 'test provider failure'])
  assert.notEqual(result.code, 0)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /DSH route rejected the prompt/u)
})

test('the original OMP TUI interrupts a live DSH turn and can continue', { skip: !canBootOmp(), timeout: 35_000 }, async t => {
  let started = false
  let closed = false
  const provider = await startFakeProvider({ stallFirst: {
    started: () => { started = true }, closed: () => { closed = true },
  } })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-native-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const app = startOmp(home)
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    app.write('Start a delayed turn\r')
    await app.waitFor(() => started)
    app.write('\u001b')
    await app.waitFor(() => closed)
    app.write('Continue after the interrupt\r')
    await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'))
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})
