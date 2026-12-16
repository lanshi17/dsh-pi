import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

import { installedHome, installedLauncher, isolatedDshEnv } from './installed-launcher.ts'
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
  readonly expectedKey?: string
  readonly reject?: boolean
  readonly disconnectModel?: string
  readonly stallFirst?: { started(): void, closed(): void }
  /** Answer the `/supervisor` planning call with a two-task JSON plan. */
  readonly planReply?: boolean
  readonly holdReply?: (body: ProviderRequest) => Promise<void> | undefined
} = {}): Promise<{ port: number, server: Server }> {
  let requests = 0
  const server = createServer((request, response) => {
    if (options.expectedKey && request.headers.authorization !== `Bearer ${options.expectedKey}`) {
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
      if (options.disconnectModel !== undefined && parsed.model === options.disconnectModel) {
        response.destroy()
        return
      }
      if (requests++ === 0 && options.stallFirst !== undefined) {
        response.once('close', options.stallFirst.closed)
        options.stallFirst.started()
        response.write(chunk({ role: 'assistant', content: '' }))
        return
      }
      const sawToolResult = Array.isArray(parsed.messages) && parsed.messages.some(message => message?.role === 'tool')
      if (options.planReply === true) {
        const system = parsed.messages?.find(message => message?.role === 'system')?.content
        const systemText = typeof system === 'string' ? system : JSON.stringify(system ?? '')
        if (systemText.includes('You are the supervisor')) {
          response.write(chunk({ role: 'assistant', content: '' }))
          response.write(chunk({ content: JSON.stringify({ tasks: [
            { name: 'parse-syntax', title: 'Parse the syntax', instructions: 'Implement the parser slice.' },
            { name: 'cover-parser', title: 'Cover the parser', instructions: 'Add parser tests.' },
          ] }) }))
          response.write(chunk({}, 'stop'))
          response.write('data: [DONE]\n\n')
          response.end()
          return
        }
      }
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
      const hold = options.holdReply?.(parsed)
      if (hold !== undefined) await hold
      response.write(chunk({ role: 'assistant', content: '' }))
      response.write(chunk({ content: options.askUser === true && sawToolResult ? 'ANSWERED' : sawToolResult ? 'TOOL DONE' : 'FAKE REPLY 42' }))
      response.write(chunk({}, 'stop'))
      response.write(`data: ${JSON.stringify({ id: 'fake-1', object: 'chat.completion.chunk', created: 0, model: 'fake-model', choices: [], usage: { prompt_tokens: 4096, completion_tokens: 500, total_tokens: 4596 } })}\n\n`)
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
  const profile = join(installedHome(home), 'profiles', name)
  mkdirSync(join(home, 'tmp'), { recursive: true })
  mkdirSync(join(home, 'ws'), { recursive: true })
  mkdirSync(profile, { recursive: true })
  const headless = name === 'headless'
  if (!headless) {
    mkdirSync(join(profile, 'node_modules', '@deepseek-harness-pi'), { recursive: true })
    symlinkSync(repo, join(profile, 'node_modules', '@deepseek-harness-pi', 'dsh-pi'), 'dir')
  }
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-dsh-pi-test',
    private: true,
    dependencies: headless ? {} : { '@deepseek-harness-pi/dsh-pi': `link:${repo}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', headless ? '@deepseek-ai/dsh-headless' : '@deepseek-harness-pi/dsh-pi'] } },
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
    DSH_PI_AUTO_UPDATE: '0',
    HOME: home,
    TMPDIR: join(home, 'tmp'),
    TERM: 'xterm-256color',
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
    FAKE_KEY: 'test-key',
    ...isolatedDshEnv(home),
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
function startOmp(home: string, extraEnv: NodeJS.ProcessEnv = {}, args: readonly string[] = []): AppRun {
  const command = [process.execPath, installedLauncher(home), 'omp', ...args].map(arg => `'${arg.replaceAll("'", "'\\''")}'`).join(' ')
  return startApp(home, command, { PI_MOTION: 'none', ...extraEnv })
}

async function headlessCli(home: string, args: readonly string[], stdin?: string): Promise<{
  code: number | null, stdout: string, stderr: string
}> {
  const signal = AbortSignal.timeout(30_000)
  const child = spawn(process.execPath, [installedLauncher(home), ...args], {
    cwd: join(home, 'ws'),
    env: testEnv(home, { DSH_PI_OMP: join(home, 'omp-not-installed') }),
    stdio: ['pipe', 'pipe', 'pipe'],
    signal,
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
  child.stdin.end(stdin)
  const { promise, resolve, reject } = Promise.withResolvers<{ code: number | null, stdout: string, stderr: string }>()
  child.once('error', error => reject(new Error(`DSH headless could not run: ${error.message}\n${stderr}\n${stdout}`, { cause: error })))
  child.once('close', code => resolve({ code, stdout, stderr }))
  return await promise
}

test('first launch explains DSH login before a prompt and hides OMP login tips', { skip: !canBootOmp() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-login-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  createProfile(home, 0, 'dsh-pi')
  writeFileSync(join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml'), '[]\n')
  const app = startOmp(home, Object.fromEntries([['DEEPSEEK_API_KEY', undefined]]))
  try {
    const startup = await app.waitFor(text => stripAnsi(text).includes('save the key in the Models page'))
    assert.match(stripAnsi(startup), /DSH setup: API key required\./u)
    assert.match(stripAnsi(startup), /Set DEEPSEEK_API_KEY in your shell/u)
    assert.match(stripAnsi(startup), /DeepSeek[\s\S]*Harness/u, 'the startup brand carries DSH’s full name')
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
})

test('a configured DSH credential stays out of the UI and /login shows DSH instructions', { skip: !canBootOmp() }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-login-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  createProfile(home, 0, 'dsh-pi')
  writeFileSync(join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml'), '- id: llm-deepseek\n  config:\n    apiKeyEnv: UX_TEST_CREDENTIAL\n')
  const marker = 'credential-fixture-not-for-display'
  const reference = 'UX_TEST_CREDENTIAL'
  writeFileSync(join(home, '.credentials.yaml'), `version: 1\nrefs:\n  ${reference}: ${marker}\n`, { mode: 0o600 })
  const migrated = spawnSync(process.execPath, [installedLauncher(home), 'import-data', home], { env: testEnv(home), encoding: 'utf8' })
  assert.equal(migrated.status, 0, migrated.stderr)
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

test('the OMP renderer ignores standalone and project OMP settings while DSH handles the turn', { skip: !canBootOmp() }, async t => {
  const seen: ProviderRequest[] = []
  const provider = await startFakeProvider({ onRequest: request => seen.push(request) })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-config-boundary-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const project = join(home, 'ws', '.omp')
  const overlay = join(home, 'omp-overlay.yml')
  const settings = 'tui:\n  screen: fullscreen\n'
  for (const directory of [join(home, '.omp', 'profiles', 'dsh-pi', 'agent'), join(home, 'other-omp', 'profiles', 'dsh-pi-frontend', 'agent'), project]) {
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'config.yml'), settings)
  }
  writeFileSync(overlay, settings)
  const app = startOmp(home, { PI_CONFIG_DIR: 'other-omp', PI_CONFIG_FILES: overlay })
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    app.write('Use the selected DSH model\r')
    const transcript = await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'))
    assert.ok(!transcript.includes('\x1b[?1049h'), 'standalone OMP settings must not switch the renderer to the alternate screen')
    assert.ok(seen.some(request => request.model === 'fake-model' && JSON.stringify(request.messages).includes('Use the selected DSH model')))
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the original OMP TUI shows /supervisor alongside terminal commands and rejects retired commands', { skip: !canBootOmp() }, async t => {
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
    assert.doesNotMatch(stripAnsi(menu.slice(startup.length)), /\/models\b/u)
    assert.match(stripAnsi(menu.slice(startup.length)), /\/supervisor\b/u)
    assert.doesNotMatch(stripAnsi(menu.slice(startup.length)), /\/pi\b|\/plan\b/u)
    app.write('help\r')
    const help = await app.waitFor(text => stripAnsi(text.slice(menu.length)).includes('/hotkeys shows keyboard shortcuts'))
    assert.match(stripAnsi(help.slice(menu.length)), /\/dsh \/pi status/u)

    app.write('/dsh\r')
    const guide = await app.waitFor(text => stripAnsi(text.slice(help.length)).includes('╰─ /dsh '))
    app.write('/p')
    const matches = await app.waitFor(text => stripAnsi(text.slice(guide.length)).includes('dsh-pi status and diagnostics'))
    app.write('i')
    const narrowed = await app.waitFor(text => stripAnsi(text.slice(matches.length)).includes('❯ /pi '))
    app.write('\t')
    const completed = await app.waitFor(text => stripAnsi(text.slice(narrowed.length)).includes('/dsh /pi '))
    app.write('status\r')
    const status = await app.waitFor(text => stripAnsi(text.slice(completed.length)).includes('persona: on'))

    app.write('/dsh /plan\r')
    const plan = await app.waitFor(text => stripAnsi(text.slice(status.length)).includes('Plan mode on'))
    app.write('/dsh /plan off\r')
    let stopped = await app.waitFor(text => stripAnsi(text.slice(plan.length)).includes('Plan mode off'))
    for (const old of ['/pi status', '/plan', '/dispatch', '/models', '/provider', '/exit']) {
      app.write(`${old}\r`)
      const name = old.split(' ', 1)[0]
      const previous = stopped.length
      stopped = await app.waitFor(text => stripAnsi(text.slice(previous)).includes(`Unknown dsh-pi command ${name}.`))
    }
    app.write('/dsh pi status\r')
    const usageStart = stopped.length
    stopped = await app.waitFor(text => stripAnsi(text.slice(usageStart)).includes('Usage: /dsh /<command>'))
    app.write('/dsh /dispatch\r')
    const retiredStart = stopped.length
    stopped = await app.waitFor(text => stripAnsi(text.slice(retiredStart)).includes('Unknown DSH command: /dispatch'))
    app.write('/not-a-dsh-command\r')
    const unknown = await app.waitFor(text => stripAnsi(text.slice(stopped.length)).includes('Unknown dsh-pi command /not-a-dsh-command'))
    // Session switching stays in DSH: the refusal names the commands that work.
    app.write('/fork\r')
    await app.waitFor(text => stripAnsi(text.slice(unknown.length)).includes('OMP session switching is disabled in dsh-pi'))
    // `/resume` is real now; this fresh home has no other session yet.
    app.write('/resume\r')
    await app.waitFor(text => stripAnsi(text.slice(unknown.length)).includes('only persisted DSH session'))
    assert.equal(seen.length, 0)

    app.write('Hello after looking around\r')
    await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'))
    assert.ok(seen.some(request => request.messages?.some(message => message.role === 'user'
      && JSON.stringify(message.content ?? '').includes('Hello after looking around'))))
    const exit = app.waitExit()
    app.write('/quit\r')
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
    // The bridge model is registered before DSH answers; the ready packet's
    // exact window must replace the registration placeholder (8k here).
    await app.waitFor(text => /8\.2K|8192/u.test(stripAnsi(text)))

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

    // Skills are slash commands of their own, prefixed so they cannot shadow
    // a built-in command of the same name.
    const skillMenuStart = committed.length
    app.write('/skill')
    const skillMenu = await app.waitFor(text => stripAnsi(text.slice(skillMenuStart)).includes('/skill:proof-skill'))
    assert.match(stripAnsi(skillMenu.slice(skillMenuStart)), /project-dsh · Proof that \/skills/u)
    app.write('\u001b')
    await waitIdle()
    app.write('\u0015')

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

    // DSH's own usage drives the meter: the fake provider reports a 4096-token
    // prompt, so the footer anchors at exactly half of the 8k window instead of
    // OMP's own transcript estimate of the bridge stream (2% just before).
    await app.waitFor((text) => {
      const tail = stripAnsi(text).slice(-800)
      return tail.includes('50%') && tail.includes('8.2K')
    })

    const unknownStart = loaded.length
    const beforeUnknown = seen.length
    app.write('/skills no-such-skill\r')
    await app.waitFor(text => stripAnsi(text.slice(unknownStart)).includes('Unknown skill "no-such-skill"'))
    await waitIdle()
    assert.equal(seen.length, beforeUnknown, 'an unknown skill never reaches the model')
    assert.doesNotMatch(JSON.stringify(seen), /no-such-skill/u)

    // `/skills search` narrows the catalog; it must never be read as a skill
    // named "search", and a near miss must suggest the real name.
    const searchStart = unknownStart
    app.write('/skills search proof\r')
    const searched = await app.waitFor(text => /DSH skills matching "proof" \(\d+\)/u.test(stripAnsi(text.slice(searchStart))))
    assert.match(stripAnsi(searched.slice(searchStart)), /proof-skill/u)
    app.write('\u001b')
    await waitIdle()

    const missStart = searched.length
    app.write('/skills proof-skil\r')
    const miss = await app.waitFor(text => stripAnsi(text.slice(missStart)).includes('Did you mean "proof-skill"'))
    await waitIdle()
    assert.equal(seen.length, beforeUnknown, 'a near miss suggests the real name instead of loading')

    const usageStart = miss.length
    app.write('/skills search\r')
    const usage = await app.waitFor(text => stripAnsi(text.slice(usageStart)).includes('Usage: /skills search <query>'))

    // omp's registry-only verbs are explained, never looked up as skill names
    // and never forwarded to DSH.
    const unsupportedStart = usage.length
    app.write('/skills install proof\r')
    await app.waitFor(text => stripAnsi(text.slice(unsupportedStart)).includes("needs omp's remote skill registry"))
    await waitIdle()
    assert.equal(seen.length, beforeUnknown, 'a registry-only verb does not reach the model')

    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the OMP model picker sees a provider saved after startup', { skip: !canBootOmp() }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-live-provider-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const app = startOmp(home)
  try {
    const ready = await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    let offset = ready.length
    const openPicker = async (): Promise<string> => {
      app.write('/model\r')
      const output = await app.waitFor((text) => {
        const frame = stripAnsi(text.slice(offset))
        return frame.includes('Select the DSH model') && frame.includes('fake/fake-model')
      })
      const frame = stripAnsi(output.slice(offset))
      app.write('\u001b[27u')
      // A complete CSI-u Escape avoids waiting for the terminal's escape decoder.
      const closed = await app.waitFor(text => text.length > output.length)
      offset = closed.length
      return frame
    }

    assert.doesNotMatch(await openPicker(), /fresh-gateway\/fresh-model/u)
    const patch = join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml')
    const saved = readFileSync(patch, 'utf8').replace('- id: agent-default-model', [
      '      fresh-gateway:',
      '        apiKeyEnv: FAKE_KEY',
      '        api: openai-completions',
      `        baseURL: http://127.0.0.1:${String(provider.port)}/v1`,
      '        models:',
      '          - id: fresh-model',
      '- id: agent-default-model',
    ].join('\n'))
    // A separate configuration process replaces the profile patch atomically.
    writeFileSync(`${patch}.new`, saved)
    renameSync(`${patch}.new`, patch)

    const deadline = Date.now() + 5_000
    let picker: string
    do {
      picker = await openPicker()
    } while (!picker.includes('fresh-gateway/fresh-model') && Date.now() < deadline)
    assert.match(picker, /fresh-gateway\/fresh-model/u)

    app.write('/model fresh-gateway/fresh-model\r')
    await app.waitFor(text => stripAnsi(text.slice(offset)).includes('DSH model: fresh-gateway/fresh-model'))
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('first OMP launch completes DSH models and can recover from a disconnected default', { skip: !canBootOmp() }, async t => {
  const seen: ProviderRequest[] = []
  const provider = await startFakeProvider({ disconnectModel: 'fake-model', onRequest: request => seen.push(request) })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-first-model-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi', [
    '      configured:',
    '        apiKeyEnv: FAKE_KEY',
    '        api: openai-completions',
    `        baseURL: http://127.0.0.1:${String(provider.port)}/v1`,
    '        models:',
    '          - id: vendor/chat',
    '            name: Configured Chat',
  ])
  const patch = join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml')
  // Use machine-wide DSH settings with no per-profile provider configuration.
  const shared = readFileSync(patch, 'utf8').replace('      fake:\n', '      fake:\n        retryPolicy: { mode: normal, maxRetries: 0 }\n')
  writeFileSync(join(installedHome(home), 'cordis.patch.yml'), shared)
  writeFileSync(patch, '[]\n')
  const app = startOmp(home)
  try {
    const ready = await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    app.write('/model ')
    const menu = await app.waitFor(text => /configured\/vendor\/chat|dsh-bridge\/agent/u.test(stripAnsi(text.slice(ready.length))))
    assert.match(stripAnsi(menu.slice(ready.length)), /configured\/vendor\/chat/u)
    assert.doesNotMatch(stripAnsi(menu.slice(ready.length)), /dsh-bridge\/agent/u)
    app.write('\r')
    const picker = await app.waitFor(text => stripAnsi(text.slice(menu.length)).includes('Select the DSH model'))
    assert.match(stripAnsi(picker.slice(menu.length)), /configured\/vendor\/chat/u)
    app.write('\u001b[27u')
    const closed = await app.waitFor(text => text.length > picker.length)
    assert.equal(seen.length, 0, 'model discovery does not call the configured endpoint')

    app.write('/model dsh-bridge/agent\r')
    const guard = await app.waitFor(text => stripAnsi(text.slice(closed.length)).includes('dsh-bridge/agent is internal to dsh-pi'))
    assert.doesNotMatch(stripAnsi(guard.slice(closed.length)), /Unknown DSH provider/u)
    app.write('Can you connect?\r')
    const failure = await app.waitFor(text => stripAnsi(text.slice(guard.length)).includes('DSH model fake/fake-model: Connection error.'))
    assert.ok(seen.some(request => request.model === 'fake-model'))

    app.write('/model configured')
    const matching = await app.waitFor(text => stripAnsi(text.slice(failure.length)).includes('configured/vendor/chat'))
    app.write('\t\r')
    const selected = await app.waitFor(text => stripAnsi(text.slice(matching.length)).includes('DSH model: configured/vendor/chat'))
    assert.ok(seen.every(request => request.model === 'fake-model'), 'switching routes does not call a model')
    app.write('Use the configured gateway\r')
    await app.waitFor(text => stripAnsi(text.slice(selected.length)).includes('FAKE REPLY 42'))
    assert.equal(seen.at(-1)?.model, 'vendor/chat')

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

test('the OMP frontend reopens a persisted DSH session from the /resume list', { skip: !canBootOmp(), timeout: 180_000 }, async t => {
  const provider = await startFakeProvider()
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-resume-list-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const sessionId = (text: string): string | undefined => stripAnsi(text).match(/main-session-[\da-f-]{36}/u)?.[0]

  /** One finished conversation: prompt, read the reply, note the id, quit. */
  const converse = async (prompt: string): Promise<string> => {
    const app = startOmp(home)
    try {
      await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
      app.write(`${prompt}\r`)
      await app.waitFor(text => stripAnsi(text).includes('FAKE REPLY 42'))
      app.write('/dsh-session\r')
      const session = sessionId(await app.waitFor(text => sessionId(text) !== undefined))
      assert.ok(session)
      const exit = app.waitExit()
      app.write('\u0004')
      assert.equal(await exit, 0)
      return session
    } finally {
      if (app.child.exitCode === null) app.child.kill('SIGKILL')
    }
  }
  const first = await converse('Remember the first proof')
  const second = await converse('Remember the second proof')
  assert.notEqual(first, second)

  const app = startOmp(home)
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    const mark = (await app.waitFor(() => true)).length
    app.write('/resume\r')
    await app.waitFor(text => stripAnsi(text.slice(mark)).includes('Resume Session'), 60_000)
    await new Promise(resolve => setTimeout(resolve, 500))
    // The picker is the pi-style view: rows newest first, a preview on demand.
    const listed = await app.waitFor(text => stripAnsi(text.slice(mark)).includes('Remember the second proof'), 30_000)
    assert.match(stripAnsi(listed.slice(mark)), /⇥ all workspaces \(2\)/u)
    app.write('\u0010')
    await app.waitFor(text => stripAnsi(text.slice(mark)).includes('Assistant: FAKE REPLY 42'), 30_000)
    app.write('\u001b[B')
    await new Promise(resolve => setTimeout(resolve, 300))
    app.write('\r')
    // The launcher re-execs the frontend in the chosen session and the earlier
    // conversation is replayed above the prompt under a marker naming that id.
    const resumed = await app.waitFor((text) => {
      const fresh = stripAnsi(text.slice(mark))
      return fresh.includes('Remember the first proof') && fresh.includes(`Resumed DSH session ${first}`)
    }, 120_000)
    assert.match(stripAnsi(resumed.slice(mark)), /FAKE REPLY 42/u)
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('top-level supervisor runs the local fan-out directly and shows early worker progress', { skip: !canBootOmp(), timeout: 120_000 }, async t => {
  const held = Promise.withResolvers<void>()
  let requests = 0
  const provider = await startFakeProvider({
    planReply: true,
    onRequest: () => { requests += 1 },
    holdReply: body => JSON.stringify(body.messages).includes('Add parser tests.') ? held.promise : undefined,
  })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-supervisor-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'dsh-pi')
  const app = startOmp(home)
  try {
    await app.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
    const mark = (await app.waitFor(() => true)).length
    app.write('/supervisor --workers 2 split the work\r')
    // No picker: a local fan-out has nothing to choose, so work starts at once.
    const progress = stripAnsi((await app.waitFor(text => {
      const rendered = stripAnsi(text.slice(mark))
      return rendered.includes('parse-syntax: completed') && rendered.includes('cover-parser: running')
    })).slice(mark))
    assert.doesNotMatch(progress, /A2A agent/u)
    assert.doesNotMatch(progress, /2\/2 workers completed/u)
    held.resolve()
    const rendered = stripAnsi((await app.waitFor(text => stripAnsi(text.slice(mark)).includes('2/2 workers completed'))).slice(mark))
    assert.match(rendered, /✓ parse-syntax/u)
    assert.match(rendered, /✓ cover-parser/u)
    assert.match(rendered, /FAKE REPLY 42/u, 'each worker turn reached the model')
    assert.equal(requests, 3, 'one plan and one model request per worker; no duplicate dispatch')
    // --agent is rejected without any model traffic.
    const before = requests
    app.write('/dsh /supervisor --agent reviewer audit this\r')
    await app.waitFor(text => stripAnsi(text.slice(mark)).includes('A2A agents are not supported'))
    assert.equal(requests, before, 'the rejection never reaches the model')
    const exit = app.waitExit()
    app.write('\u0004')
    assert.equal(await exit, 0)
  } finally {
    held.resolve()
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('the OMP TUI drives a DSH tool turn and resumes the DSH session', { skip: !canBootOmp() }, async t => {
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

    const resumed = startOmp(home, {}, ['--resume', session])
    try {
      await resumed.waitFor(text => stripAnsi(text).includes('DSH: fake/fake-model'))
      resumed.write('What did you remember?\r')
      await resumed.waitFor(() => seen.some(body => body.messages?.some(message => message.role === 'user'
        && JSON.stringify(message.content).includes('What did you remember?'))))
      assert.ok(seen.at(-1)?.messages?.some(message => message.role === 'user'
        && JSON.stringify(message.content).includes('Remember the host proof')))
      await resumed.waitFor(text => stripAnsi(text).includes('TOOL DONE'))
      const exitResumed = resumed.waitExit()
      resumed.write('\u0004')
      assert.equal(await exitResumed, 0)
    } finally {
      if (resumed.child.exitCode === null) resumed.child.kill('SIGKILL')
    }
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
  const source = join(dir, 'old')
  mkdirSync(source)
  writeFileSync(join(source, '.credentials.yaml'), `version: 1\nrefs:\n  FAKE_KEY: ${marker}\n`, { mode: 0o600 })
  const migrated = spawnSync(process.execPath, [installedLauncher(dir), 'import-data', source], { env: testEnv(dir), encoding: 'utf8' })
  assert.equal(migrated.status, 0, migrated.stderr)
  rmSync(join(installedHome(dir), 'profiles', 'dsh-pi', 'cordis.patch.yml'))
  const answer = await headlessCli(dir, ['-p', 'verify stored credentials'])
  assert.equal(answer.code, 0, answer.stderr)
  assert.equal(answer.stdout.trim(), 'FAKE REPLY 42')
  assert.ok(![answer.stderr, answer.stdout, migrated.stderr, migrated.stdout].join('').includes(marker))
  assert.equal(existsSync(join(installedHome(dir), '.credentials.yaml')), false)
})
test('native DSH headless handles stdin, literal arguments and JSON events without OMP', { skip: spawnSync('dsh', ['--version'], { stdio: 'ignore' }).status !== 0 }, async t => {
  const seen: ProviderRequest[] = []
  const provider = await startFakeProvider({ onRequest: body => seen.push(body) })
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
  const resumed = await headlessCli(home, ['-p', '--resume', sessionId, 'Continue headlessly'])
  assert.equal(resumed.code, 0, resumed.stderr)
  assert.equal(resumed.stdout.trim(), 'FAKE REPLY 42')
  assert.match(JSON.stringify(seen.at(-1)), /--model literal/u)
  const latest = await headlessCli(home, ['-c', '-p', 'One more turn'])
  assert.equal(latest.code, 0, latest.stderr)
  assert.match(JSON.stringify(seen.at(-1)), /Continue headlessly/u)
})

test('the original OMP TUI answers a DSH question', { skip: !canBootOmp() }, async t => {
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
  appendFileSync(join(installedHome(home), 'profiles', 'dsh-pi', 'cordis.patch.yml'), `- insert:\n    - id: read-approval\n      name: ${JSON.stringify(gate)}\n`)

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
  } finally {
    if (app.child.exitCode === null) app.child.kill('SIGKILL')
  }
})

test('native DSH headless reports a failed provider with nonzero exit', { skip: spawnSync('dsh', ['--version'], { stdio: 'ignore' }).status !== 0 }, async t => {
  const provider = await startFakeProvider({ reject: true })
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-native-'))
  t.after(() => { provider.server.closeAllConnections(); provider.server.close(); rmSync(home, { recursive: true, force: true }) })
  createProfile(home, provider.port, 'headless')
  const result = await headlessCli(home, ['-p', 'test provider failure'])
  assert.notEqual(result.code, 0)
  assert.equal(result.stdout, '\n')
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

