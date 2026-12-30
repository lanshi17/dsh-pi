import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'
import { installedHome, installedLauncher } from './installed-launcher.ts'

const LAUNCHER = fileURLToPath(new URL('../bin/dsh-pi', import.meta.url))
const ROOT = fileURLToPath(new URL('..', import.meta.url))

function run(args: string[], env: NodeJS.ProcessEnv = process.env): { status: number | null; stdout: string; stderr: string } {
  const launcher = env.TEST_INSTALL ? installedLauncher(env.TEST_INSTALL) : LAUNCHER
  const result = spawnSync(process.execPath, [launcher, ...args], { encoding: 'utf8', timeout: 120_000, env })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

function runTerminal(env: NodeJS.ProcessEnv, cwd = env.TEST_INSTALL ?? process.cwd()) {
  const launcher = installedLauncher(env.TEST_INSTALL!)
  return spawnSync('script', process.platform === 'darwin'
    ? ['-q', '/dev/null', process.execPath, launcher]
    : ['-q', '-e', '-c', `"${process.execPath}" "${launcher}"`, '/dev/null'], {
    encoding: 'utf8', input: '', timeout: 5000, cwd, env: { ...env, SHELL: '/bin/sh' },
  })
}

test('the launcher answers --version and --help without dsh', () => {
  const version = run(['--version'])
  assert.equal(version.status, 0)
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+/u)

  const help = run(['--help'])
  assert.equal(help.status, 0)
  assert.match(help.stdout, /dsh-pi setup/u)
  assert.match(help.stdout, /dsh-pi doctor/u)
  assert.match(help.stdout, /dsh-pi acp/u)
  assert.match(help.stdout, /dsh-pi sdk/u)
  assert.match(help.stdout, /dsh-pi agent build/u)
  assert.match(help.stdout, /--resume <session>/u)
  assert.match(help.stdout, /--mode json/u)
  assert.doesNotMatch(help.stdout, /dsh-pi (?:omp|legacy)/u)
})

function updateFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-runtime-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const old = join(dir, 'dsh')
  const bun = join(dir, 'bun')
  const installs = join(dir, 'installs')
  const lookups = join(dir, 'lookups')
  writeFileSync(old, '#!/bin/sh\nprintf "%s\\n" "${PATH_VERSION:-0.3.0-rc.4}"\n', { mode: 0o755 })
  writeFileSync(bun, `#!/bin/sh
case "$1" in
  pm)
    [ "$2" = 'view' ] || exit 64
    [ "$3" = '@deepseek-ai/dsh' ] || exit 64
    [ "$4" = 'dist-tags' ] || exit 64
    [ "$5" = '--json' ] || exit 64
    printf '%s\\n' "$LATEST" >> "$LOOKUPS"
    [ "$OFFLINE" != '1' ] || exit 1
    if [ -n "$TAGS_JSON" ]; then printf '%s\\n' "$TAGS_JSON"; else printf '{"alpha":"%s"}\\n' "$LATEST"; fi
    ;;
  add)
    [ "$2" = '--exact' ] || exit 64
    [ "$3" = "@deepseek-ai/dsh@$LATEST" ] || exit 64
    [ "$4" = '--ignore-scripts' ] || exit 64
    printf '%s\\n' "$LATEST" >> "$INSTALLS"
    mkdir -p node_modules/.bin
    printf '#!/bin/sh\\nprintf "%%s\\\\n" "%s"\\n' "\${INSTALLED_VERSION:-$LATEST}" > node_modules/.bin/dsh
    chmod +x node_modules/.bin/dsh
    ;;
  *) exit 64 ;;
esac
`, { mode: 0o755 })
  const env = {
    ...process.env, DSH_PI_DSH: '', DSH_PI_AUTO_UPDATE: '', TEST_INSTALL: dir, DSH_HOME: installedHome(dir),
    PATH: `${dir}:${process.env.PATH ?? ''}`, INSTALLS: installs, LOOKUPS: lookups, LATEST: '0.4.0-rc.2',
  }
  return { dir, old, installs, lookups, env }
}

test('update-dsh switches only this launcher to the latest runnable host', { skip: process.platform === 'win32' }, t => {
  const { old, installs, env } = updateFixture(t)
  const update = (overrides: NodeJS.ProcessEnv = {}) => run(['update-dsh'], { ...env, ...overrides })
  const probe = (overrides: NodeJS.ProcessEnv = {}) => run(['headless', '--version'], { ...env, ...overrides })
  const version = (overrides: NodeJS.ProcessEnv = {}) => {
    const result = probe(overrides)
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }

  const unsupportedHost = probe()
  assert.equal(unsupportedHost.status, 1)
  assert.match(unsupportedHost.stderr, /DSH 0\.3\.0-rc\.4 is unsupported.*dsh-pi update-dsh/u)
  const rejected = run(['setup'], env)
  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /DSH 0\.3\.0-rc\.4 is unsupported.*dsh-pi update-dsh/u)
  for (const target of ['0.3.0-rc.4', '0.5.0', '0.5.0-alpha.1', 'not-a-version']) {
    const unsupported = update({ LATEST: target })
    assert.equal(unsupported.status, 1, target)
    assert.match(unsupported.stderr, /supported 0\.4 line/u)
  }
  for (const TAGS_JSON of ['[]', '{"stable":"0.3.0-rc.4"}', '{"alpha":"0.5.0"}']) {
    assert.match(update({ TAGS_JSON }).stderr, /supported 0\.4 line/u)
  }
  assert.equal(existsSync(installs), false)

  const first = update()
  assert.equal(first.status, 0, first.stderr)
  const unchanged = update()
  assert.equal(unchanged.status, 0, unchanged.stderr)
  assert.equal(readFileSync(installs, 'utf8'), '0.4.0-rc.2\n')
  assert.equal(version(), '0.4.0-rc.2')

  const broken = update({ LATEST: '0.4.0-rc.3', INSTALLED_VERSION: '0.4.0-rc.2' })
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /did not report the expected version/u)
  assert.equal(version(), '0.4.0-rc.2')

  const newer = update({ LATEST: '0.4.0-rc.3' })
  assert.equal(newer.status, 0, newer.stderr)
  assert.equal(version(), '0.4.0-rc.3')
  const overridden = probe({ DSH_PI_DSH: old })
  assert.equal(overridden.status, 1)
  assert.match(overridden.stderr, /DSH 0\.3\.0-rc\.4 is unsupported/u)

  const mixed = update({ TAGS_JSON: '{"latest":"0.3.0-rc.4","alpha":"0.4.0-rc.2"}' })
  assert.equal(mixed.status, 0, mixed.stderr)
  assert.equal(version(), '0.4.0-rc.2')

  const prerelease = update({ LATEST: '0.4.1-alpha.1' })
  assert.equal(prerelease.status, 0, prerelease.stderr)
  assert.equal(version(), '0.4.1-alpha.1')
})

test('interactive startup checks for updates, keeps a runnable host offline, and respects overrides', { skip: process.platform === 'win32' }, t => {
  const { dir, old, lookups, installs, env } = updateFixture(t)
  const profile = join(env.DSH_HOME, 'profiles', 'dsh-pi')
  const scope = join(profile, 'node_modules', '@deepseek-harness-pi')
  mkdirSync(scope, { recursive: true })
  symlinkSync(ROOT, join(scope, 'dsh-pi'), 'dir')
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${ROOT}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
  }))
  const start = (expected: string, overrides: NodeJS.ProcessEnv = {}) => {
    const result = runTerminal({ ...env, ...overrides })
    assert.equal(result.status, 0, result.error?.message ?? result.stdout)
    assert.ok(result.stdout.replaceAll('\r', '').split('\n').includes(expected), result.stdout)
    return result.stdout
  }
  const history = () => readFileSync(lookups, 'utf8').trim().split('\n')
  const expire = () => utimesSync(join(env.DSH_HOME, 'state', 'dsh-pi-runtime', 'last-check'), 0, 0)

  const unsupportedHost = run(['headless', '--version'], env)
  assert.equal(unsupportedHost.status, 1)
  assert.match(unsupportedHost.stderr, /DSH 0\.3\.0-rc\.4 is unsupported/u)
  start('0.4.0-rc.2', { DSH_PI_AUTO_UPDATE: '0', PATH_VERSION: '0.4.0-rc.2' })
  start('0.4.0-rc.2', { DSH_PI_DSH: old, PATH_VERSION: '0.4.0-rc.2' })
  assert.equal(existsSync(lookups), false)

  start('0.4.0-rc.2', {})
  assert.deepEqual(history(), ['0.4.0-rc.2'])
  start('0.4.0-rc.2', {})
  assert.deepEqual(history(), ['0.4.0-rc.2'])

  expire()
  assert.match(start('0.4.0-rc.2', { OFFLINE: '1' }), /automatic DSH update skipped/u)
  start('0.4.0-rc.2')
  assert.deepEqual(history(), ['0.4.0-rc.2', '0.4.0-rc.2'])

  expire()
  assert.match(start('0.4.0-rc.2', { LATEST: '0.4.0-rc.3', INSTALLED_VERSION: '0.3.0-rc.4' }), /automatic DSH update skipped/u)
  expire()
  start('0.4.0-rc.3', { LATEST: '0.4.0-rc.3' })
  expire()
  start('0.4.0', { LATEST: '0.4.0' })
  expire()
  start('0.4.1', { LATEST: '0.4.1' })
  expire()
  start('0.4.1', { LATEST: '0.4.0-rc.2' })
  assert.deepEqual(readFileSync(installs, 'utf8').trim().split('\n'), ['0.4.0-rc.2', '0.4.0-rc.3', '0.4.0-rc.3', '0.4.0', '0.4.1'])
})

/**
 * Drive the launcher against a fake `dsh` that records every boot and leaves
 * one handoff request behind. The profile is pre-linked to this checkout, so
 * the launcher never tries to install anything.
 */
function relaunch(request: object): { status: number | null; launches: string[]; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-launcher-'))
  try {
    const home = installedHome(dir)
    const profile = join(home, 'profiles', 'dsh-pi')
    const workspace = join(dir, 'workspace')
    const bin = join(dir, 'bin')
    mkdirSync(profile, { recursive: true })
    mkdirSync(workspace, { recursive: true })
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(profile, 'package.json'), JSON.stringify({
      dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${ROOT}` },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
    }))
    const scope = join(profile, 'node_modules', '@deepseek-harness-pi')
    mkdirSync(scope, { recursive: true })
    symlinkSync(ROOT, join(scope, 'dsh-pi'), 'dir')
    const log = join(dir, 'launches.txt')
    const done = join(dir, 'handoff-done')
    const fake = join(bin, 'dsh')
    writeFileSync(fake, `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.4.0-rc.2\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then exit 0; fi
printf 'resume=%s cwd=%s\\n' "\${DSH_RESUME_SESSION:-none}" "$PWD" >> "$FAKE_LOG"
if [ ! -f "$FAKE_DONE" ]; then
  mkdir -p "$(dirname "$DSH_PI_HANDOFF_FILE")"
  printf '%s\\n' "$FAKE_REQUEST" > "$DSH_PI_HANDOFF_FILE"
  : > "$FAKE_DONE"
fi
exit 0
`)
    chmodSync(fake, 0o755)
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      TEST_INSTALL: dir, DSH_HOME: home,
      DSH_PI_AUTO_UPDATE: '0',
      FAKE_LOG: log,
      FAKE_DONE: done,
      FAKE_REQUEST: JSON.stringify({ ...request, cwd: workspace }),
    }
    const result = runTerminal(env)
    const launches = readFileSync(log, 'utf8').trim().split('\n').filter(line => line !== '')
    return { status: result.status, launches, stderr: result.stderr ?? '' }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a new-session handoff relaunches cold in the requested workspace', { skip: process.platform === 'win32' }, () => {
  const { status, launches } = relaunch({ kind: 'new' })
  assert.equal(status, 0)
  assert.equal(launches.length, 2, 'the launcher boots once, then once more for the handoff')
  assert.match(launches[0] ?? '', /^resume=none cwd=.*$/u)
  assert.match(launches[1] ?? '', /^resume=none cwd=.*workspace$/u, 'a fresh session carries no resume id')
})

test('an id-only handoff still resumes that session', { skip: process.platform === 'win32' }, () => {
  const { status, launches } = relaunch({ id: 'main-session-abc' })
  assert.equal(status, 0)
  assert.equal(launches.length, 2)
  assert.match(launches[1] ?? '', /^resume=main-session-abc cwd=.*workspace$/u)
})

test('a stale checkout builds with the local compiler', { skip: process.platform === 'win32', timeout: 300_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-rebuild-'))
  try {
    // A miniature checkout: the launcher, the sources, the tsconfig, a stale
    // build and a module whose source no longer exists.
    const checkout = join(dir, 'checkout')
    cpSync(join(ROOT, 'src'), join(checkout, 'src'), { recursive: true })
    cpSync(join(ROOT, 'scripts'), join(checkout, 'scripts'), { recursive: true })
    symlinkSync(join(ROOT, 'native'), join(checkout, 'native'), 'dir')
    cpSync(join(ROOT, 'bin'), join(checkout, 'bin'), { recursive: true })
    for (const file of ['package.json', 'tsconfig.json']) cpSync(join(ROOT, file), join(checkout, file))
    mkdirSync(join(checkout, 'lib', 'types', 'app'), { recursive: true })
    const staleEntry = join(checkout, 'lib', 'types', 'app', 'index.js')
    writeFileSync(staleEntry, 'stale build')
    writeFileSync(join(checkout, 'lib', 'types', 'ghost.js'), 'no source owns this')
    const past = new Date(Date.now() - 60_000)
    utimesSync(staleEntry, past, past)
    symlinkSync(join(ROOT, 'node_modules'), join(checkout, 'node_modules'), 'dir')

    const bin = join(dir, 'bin')
    mkdirSync(bin, { recursive: true })
    const log = join(dir, 'launches.txt')
    writeFileSync(join(bin, 'dsh'), `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.4.0-rc.2\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then exit 0; fi
printf 'boot\\n' >> "$FAKE_LOG"
exit 0
`)
    chmodSync(join(bin, 'dsh'), 0o755)

    const home = installedHome(checkout)
    const profile = join(home, 'profiles', 'dsh-pi')
    mkdirSync(profile, { recursive: true })
    writeFileSync(join(profile, 'package.json'), JSON.stringify({
      dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${checkout}` },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
    }))
    const scope = join(profile, 'node_modules', '@deepseek-harness-pi')
    mkdirSync(scope, { recursive: true })
    symlinkSync(checkout, join(scope, 'dsh-pi'), 'dir')

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      DSH_HOME: home, DSH_PI_AUTO_UPDATE: '0',
      FAKE_LOG: log,
    }
    const result = spawnSync(process.execPath, [join(checkout, 'bin', 'dsh-pi')], { encoding: 'utf8', timeout: 120_000, env })
    assert.equal(result.status, 0, result.stderr)
    assert.match(readFileSync(log, 'utf8'), /^boot$/mu)
    assert.notEqual(readFileSync(staleEntry, 'utf8'), 'stale build', 'the launcher rebuilds a stale checkout')
    assert.equal(existsSync(join(checkout, 'lib', 'types', 'ghost.js')), false, 'an output without a source is pruned')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ensureBuild fails fast when the build lock cannot be created for a non-EEXIST error', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-lock-eacces-'))
  const nodeModules = join(dir, 'checkout', 'node_modules')
  try {
    const checkout = join(dir, 'checkout')
    cpSync(join(ROOT, 'src'), join(checkout, 'src'), { recursive: true })
    cpSync(join(ROOT, 'bin'), join(checkout, 'bin'), { recursive: true })
    for (const file of ['package.json', 'tsconfig.json']) cpSync(join(ROOT, file), join(checkout, file))
    mkdirSync(join(checkout, 'lib', 'types', 'app'), { recursive: true })
    const staleEntry = join(checkout, 'lib', 'types', 'app', 'index.js')
    writeFileSync(staleEntry, 'stale build')
    const past = new Date(Date.now() - 60_000)
    utimesSync(staleEntry, past, past)
    mkdirSync(nodeModules, { recursive: true })
    chmodSync(nodeModules, 0o555)

    const result = spawnSync(process.execPath, [join(checkout, 'bin', 'dsh-pi'), 'data', '--help'], {
      encoding: 'utf8',
      timeout: 3_000,
      env: { ...process.env, DSH_HOME: installedHome(checkout), DSH_PI_AUTO_UPDATE: '0' },
    })
    assert.equal(result.signal, null, `launcher hung instead of failing fast: ${result.stderr}`)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /EACCES|permission denied/iu)
  } finally {
    chmodSync(nodeModules, 0o755)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ensureBuild releases the build lock when the build command fails', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-build-fail-'))
  try {
    const checkout = join(dir, 'checkout')
    cpSync(join(ROOT, 'bin'), join(checkout, 'bin'), { recursive: true })
    for (const file of ['package.json', 'tsconfig.json']) cpSync(join(ROOT, file), join(checkout, file))
    mkdirSync(join(checkout, 'src'), { recursive: true })
    writeFileSync(join(checkout, 'src', 'index.ts'), 'export const changed = true\n')
    mkdirSync(join(checkout, 'lib', 'types', 'app'), { recursive: true })
    const staleEntry = join(checkout, 'lib', 'types', 'app', 'index.js')
    writeFileSync(staleEntry, 'stale build')
    const past = new Date(Date.now() - 60_000)
    utimesSync(staleEntry, past, past)
    const tsc = join(checkout, 'node_modules', '.bin', 'tsc')
    mkdirSync(join(checkout, 'node_modules', '.bin'), { recursive: true })
    writeFileSync(tsc, '#!/bin/sh\necho "compiler failed" >&2\nexit 7\n', { mode: 0o755 })

    const result = spawnSync(process.execPath, [join(checkout, 'bin', 'dsh-pi'), 'data', '--help'], {
      encoding: 'utf8',
      timeout: 3_000,
      env: { ...process.env, DSH_HOME: installedHome(checkout), DSH_PI_AUTO_UPDATE: '0' },
    })
    assert.equal(result.status, 7)
    assert.match(result.stderr, /compiler failed|exit code 7/u)
    assert.equal(
      existsSync(join(checkout, 'node_modules', '.dsh-pi-build.lock')),
      false,
      'a failed build must not leave its lock behind',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a read-only stale checkout reuses its existing build without touching the lock', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-readonly-'))
  const checkout = join(dir, 'checkout')
  const nodeModules = join(checkout, 'node_modules')
  try {
    cpSync(join(ROOT, 'bin'), join(checkout, 'bin'), { recursive: true })
    for (const file of ['package.json', 'tsconfig.json']) cpSync(join(ROOT, file), join(checkout, file))
    mkdirSync(join(checkout, 'src'), { recursive: true })
    writeFileSync(join(checkout, 'src', 'index.ts'), 'export const changed = true\n')
    mkdirSync(join(checkout, 'lib', 'types', 'app'), { recursive: true })
    mkdirSync(join(checkout, 'lib', 'types', 'storage', 'data'), { recursive: true })
    writeFileSync(join(checkout, 'lib', 'types', 'storage', 'data', 'data-center.js'), 'export async function dataCommand() { return "ok" }\n')
    mkdirSync(join(checkout, 'data'), { recursive: true, mode: 0o700 })
    const staleEntry = join(checkout, 'lib', 'types', 'app', 'index.js')
    writeFileSync(staleEntry, 'stale build')
    const past = new Date(Date.now() - 60_000)
    utimesSync(staleEntry, past, past)
    mkdirSync(nodeModules, { recursive: true })
    const lock = join(nodeModules, '.dsh-pi-build.lock')
    writeFileSync(lock, 'crashed-builder')
    utimesSync(lock, past, past)
    chmodSync(nodeModules, 0o555)
    chmodSync(checkout, 0o555)

    const result = spawnSync(process.execPath, [join(checkout, 'bin', 'dsh-pi'), 'data', '--help'], {
      encoding: 'utf8',
      timeout: 3_000,
      env: { ...process.env, DSH_HOME: installedHome(checkout), DSH_PI_AUTO_UPDATE: '0' },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), 'ok')
    assert.match(result.stderr, /read-only and its build is stale; using the existing build/u)
    assert.equal(existsSync(lock), true, 'a read-only checkout must not remove the existing lock')
  } finally {
    chmodSync(checkout, 0o755)
    if (existsSync(nodeModules)) chmodSync(nodeModules, 0o755)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the launcher rejects malformed compatibility options', () => {
  for (const [args, message] of [
    [['--resume', '--print'], /--resume requires a value/u],
    [['-c', '-r', 'abc'], /cannot be combined with --resume/u],
    [['--resume=abc', '--continue'], /cannot be combined with --resume/u],
    [['--mode=rpc'], /--mode must be text or json/u],
  ] as const) {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-args-'))
    const result = run([...args], { ...process.env, TEST_INSTALL: dir })
    rmSync(dir, { recursive: true, force: true })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, message)
  }
})

test('non-interactive runs inherit native argv, streams and exit status', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-headless-'))
  try {
    const dsh = join(dir, 'dsh.cjs')
    writeFileSync(dsh, `#!${process.execPath}
if (process.argv.includes('--version')) { process.stdout.write('0.4.0-rc.2\\n'); process.exit(0) }
process.stdout.write(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), stdin: require('node:fs').readFileSync(0, 'utf8') })); process.stderr.write('native diagnostic\\n'); process.exitCode = 7;
`, { mode: 0o755 })
    const cases: [string[], string[], string?][] = [
      [[], []],
      [['--print'], []],
      [['-p', '--', '-c'], ['--', '-c']],
      [['-p', '--cwd', dir, '--resume=abc', 'one task'], ['--session-id', 'abc', 'one task'], dir],
      [['--mode=json', '--', '--model literal'], ['--json', '--', '--model literal']],
      [['headless', '--permission-mode', 'workspace-write', '-'], ['--permission-mode', 'workspace-write', '-']],
    ]
    for (const [args, expected, cwd = dir] of cases) {
      const result = spawnSync(process.execPath, [installedLauncher(dir), ...args], {
        encoding: 'utf8', input: 'piped task\n', timeout: 5000,
        cwd: dir,
        env: { ...process.env, DSH_HOME: dir, DSH_PI_DSH: dsh },
      })
      assert.equal(result.status, 7, result.stderr)
      assert.equal(result.stderr, 'native diagnostic\n')
      assert.deepEqual(JSON.parse(result.stdout), { args: ['--profile', 'headless', '--patch', join(dir, 'bin', 'headless.patch.yml'), ...expected], cwd, stdin: 'piped task\n' })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('acp serves the shipped profile with the host overlay and saved route', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-acp-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = installedHome(dir)
  const profile = join(home, 'profiles', 'dsh-pi')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'cordis.patch.yml'), [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      fake:',
    '        apiKeyEnv: FAKE_KEY',
    '        api: openai-completions',
    '        baseURL: http://127.0.0.1:1/v1',
    '        models:',
    '          - id: fake-model',
    '- id: agent-default-model',
    '  config:',
    '    provider: fake',
    '    model: fake-model',
    '',
  ].join('\n'))
  const dsh = join(dir, 'dsh.cjs')
  writeFileSync(dsh, `#!${process.execPath}
if (process.argv.includes('--version')) { process.stdout.write('0.4.0-rc.2\\n'); process.exit(0) }
const fs = require('node:fs');
const argv = process.argv.slice(2);
const patches = [];
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] !== '--patch') continue;
  const file = argv[++index];
  patches.push(file.endsWith('acp.patch.yml')
    ? { file }
    : { file, rows: JSON.parse(fs.readFileSync(file, 'utf8')) });
}
process.stdout.write(JSON.stringify({ argv, patches }));
process.stderr.write('acp diagnostic\\n');
process.exitCode = 7;
`, { mode: 0o755 })
  const result = spawnSync(process.execPath, [installedLauncher(dir), 'acp', '--help'], {
    encoding: 'utf8', timeout: 15_000,
    env: { ...process.env, DSH_PI_DSH: dsh, DSH_PI_AUTO_UPDATE: '0' },
  })
  assert.equal(result.status, 7, result.stderr)
  assert.equal(result.stderr, 'acp diagnostic\n')
  const launch = JSON.parse(result.stdout) as {
    argv: string[]
    patches: { file: string; rows?: { id: string; config: { provider?: string; model?: string } }[] }[]
  }
  assert.deepEqual(launch.argv.slice(0, 4), ['--profile', 'acp', '--patch', join(dir, 'bin', 'acp.patch.yml')])
  assert.equal(launch.argv.at(-1), '--help')
  assert.equal(launch.patches.length, 2)
  const rows = launch.patches[1]?.rows ?? []
  assert.ok(rows.some(row => row.id === 'llm-pi-ai'))
  assert.deepEqual(rows.find(row => row.id === 'acp')?.config, { provider: 'fake', model: 'fake-model' })
})

test('sdk serves the shipped profile with the host overlay, saved catalog and SDK argv grammar', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-sdk-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = installedHome(dir)
  const profile = join(home, 'profiles', 'dsh-pi')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'cordis.patch.yml'), [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      fake:',
    '        apiKeyEnv: FAKE_KEY',
    '        api: openai-completions',
    '        baseURL: http://127.0.0.1:1/v1',
    '        models:',
    '          - id: fake-model',
    '- id: agent-default-model',
    '  config:',
    '    provider: fake',
    '    model: fake-model',
    '',
  ].join('\n'))
  const dsh = join(dir, 'dsh.cjs')
  writeFileSync(dsh, `#!${process.execPath}
if (process.argv.includes('--version')) { process.stdout.write('0.4.0-rc.2\\n'); process.exit(0) }
const fs = require('node:fs');
const argv = process.argv.slice(2);
const patches = [];
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] !== '--patch') continue;
  const file = argv[++index];
  patches.push(file === process.env.SDK_PATCH_PATH
    ? { file }
    : { file, rows: JSON.parse(fs.readFileSync(file, 'utf8')) });
}
process.stdout.write(JSON.stringify({ argv, patches }));
process.stderr.write('sdk diagnostic\\n');
process.exitCode = 7;
`, { mode: 0o755 })
  const launch = (launcherArgs: string[]) => {
    const result = spawnSync(process.execPath, [installedLauncher(dir), ...launcherArgs], {
      encoding: 'utf8', timeout: 15_000,
      env: { ...process.env, DSH_PI_DSH: dsh, DSH_PI_AUTO_UPDATE: '0', SDK_PATCH_PATH: join(dir, 'bin', 'sdk.patch.yml') },
    })
    assert.equal(result.status, 7, result.stderr)
    assert.equal(result.stderr, 'sdk diagnostic\n')
    return JSON.parse(result.stdout) as {
      argv: string[]
      patches: { file: string; rows?: { id: string; config: { provider?: string; model?: string } }[] }[]
    }
  }
  for (const [launcherArgs, tail] of [
    [['sdk', '--help'], '--help'],
    [['--profile', 'sdk', '--extra'], '--extra'],
    [['--profile=sdk', '--extra'], '--extra'],
  ] as const) {
    const result = launch([...launcherArgs])
    assert.deepEqual(result.argv.slice(0, 4), ['--profile', 'sdk', '--patch', join(dir, 'bin', 'sdk.patch.yml')])
    assert.equal(result.argv.at(-1), tail)
    assert.equal(result.patches.length, 2)
    const rows = result.patches[1]?.rows ?? []
    assert.ok(rows.some(row => row.id === 'llm-pi-ai'))
    assert.deepEqual(rows.find(row => row.id === 'agent-default-model')?.config, { provider: 'fake', model: 'fake-model' })
  }
})

test('non-interactive surfaces reject an incompatible DSH before launching', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-version-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const log = join(dir, 'launches.log')
  const dsh = join(dir, 'dsh.cjs')
  writeFileSync(dsh, `#!${process.execPath}
if (process.argv.includes('--version')) { process.stdout.write('0.3.0-rc.3\\n'); process.exit(0) }
require('node:fs').appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n')
process.exit(0)
`, { mode: 0o755 })
  const launcher = installedLauncher(dir)
  for (const args of [
    ['headless', '--version'],
    ['acp', '--help'],
    ['sdk', '--help'],
    ['--profile', 'sdk'],
    ['--profile=sdk'],
  ] as const) {
    const result = spawnSync(process.execPath, [launcher, ...args], {
      encoding: 'utf8', timeout: 5000,
      env: { ...process.env, DSH_PI_DSH: dsh, DSH_PI_AUTO_UPDATE: '0' },
    })
    assert.equal(result.status, 1, result.stderr)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /DSH 0\.3\.0-rc\.3 is unsupported.*dsh-pi update-dsh/u)
  }
  assert.equal(existsSync(log), false, 'an incompatible DSH must never be launched for a surface')
})

test('launcher passes the host general skill library to DSH while isolating data', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-skills-env-'))
  try {
    const host = join(dir, 'host')
    const override = join(dir, 'shared-skills')
    mkdirSync(host)
    mkdirSync(override)
    const dsh = join(dir, 'dsh.cjs')
    writeFileSync(dsh, `#!${process.execPath}
if (process.argv.includes('--version')) { process.stdout.write('0.4.0-rc.2\\n'); process.exit(0) }
process.stdout.write(JSON.stringify({ general: process.env.DSH_PI_GENERAL_SKILLS_DIR, home: process.env.HOME, agents: process.env.DSH_AGENTS_HOME }));
`, { mode: 0o755 })
    const launch = (overrides: NodeJS.ProcessEnv = {}) => JSON.parse(spawnSync(process.execPath, [installedLauncher(dir), 'headless'], {
      encoding: 'utf8', input: '', timeout: 5000,
      cwd: dir,
      env: {
        ...process.env,
        HOME: host,
        DSH_HOME: join(dir, 'ignored'),
        DSH_PI_GENERAL_SKILLS_DIR: '',
        DSH_PI_DSH: dsh,
        DSH_PI_AUTO_UPDATE: '0',
        ...overrides,
      },
    }).stdout) as { general: string; home: string; agents: string }

    const local = launch()
    assert.equal(local.general, join(host, '.agents', 'skills'))
    assert.equal(local.home, join(dir, 'data'))
    assert.equal(local.agents, join(dir, 'data', '.agents'))

    const shared = launch({ DSH_PI_GENERAL_SKILLS_DIR: override })
    assert.equal(shared.general, override)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

function setupStoreFixture(oldStore: boolean): { dir: string; run: () => { status: number | null; stdout: string; stderr: string } } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-setup-store-'))
  const home = installedHome(dir)
  const profile = join(home, 'profiles', 'dsh-pi')
  const oldRoot = join(dir, 'old-install')
  const storeDir = join(oldStore ? oldRoot : dir, 'data', 'pnpm', 'store', 'v11')
  mkdirSync(join(profile, 'node_modules'), { recursive: true })
  writeFileSync(join(profile, 'node_modules', '.modules.yaml'), JSON.stringify({ storeDir }))
  writeFileSync(join(profile, 'node_modules', 'market-marker'), 'preserved until plugin add')
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${oldRoot}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
  }))
  const bin = join(dir, 'fake-bin')
  const log = join(dir, 'calls.log')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'dsh'), `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.4.0-rc.2\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then
  printf '%s\\n' "$*" >> "$FAKE_LOG"
  if [ "$4" = "add" ]; then
    [ -e "$PROFILE/node_modules/market-marker" ] && echo marker-present > "$MARKER_LOG" || echo marker-removed > "$MARKER_LOG"
  fi
  exit 0
fi
exit 0
`, { mode: 0o755 })
  return {
    dir,
    run: () => run(['setup'], {
      ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, TEST_INSTALL: dir,
      DSH_PI_AUTO_UPDATE: '0', FAKE_LOG: log, PROFILE: profile, MARKER_LOG: join(dir, 'marker'),
    }),
  }
}

test('setup clears profile dependencies that belong to an old package store', { skip: process.platform === 'win32' }, t => {
  const fixture = setupStoreFixture(true)
  t.after(() => rmSync(fixture.dir, { recursive: true, force: true }))
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout + result.stderr, /clearing profile dependencies left on an old package store/u)
  assert.equal(readFileSync(join(fixture.dir, 'marker'), 'utf8').trim(), 'marker-removed')
  assert.deepEqual(readFileSync(join(fixture.dir, 'calls.log'), 'utf8').trim().split('\n'), [
    'plugin --profile dsh-pi add ' + fixture.dir,
    'plugin --profile dsh-pi install',
  ])
})

test('setup keeps profile dependencies already linked to the current package store', { skip: process.platform === 'win32' }, t => {
  const fixture = setupStoreFixture(false)
  t.after(() => rmSync(fixture.dir, { recursive: true, force: true }))
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stdout + result.stderr, /clearing profile dependencies/u)
  assert.equal(readFileSync(join(fixture.dir, 'marker'), 'utf8').trim(), 'marker-present')
})

test('setup replaces a profile package link that points at another dsh-pi copy', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-setup-link-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = installedHome(dir)
  const profile = join(home, 'profiles', 'dsh-pi')
  const stale = join(dir, 'stale-release')
  const link = join(profile, 'node_modules', '@deepseek-harness-pi', 'dsh-pi')
  const bin = join(dir, 'fake-bin')
  const log = join(dir, 'calls.log')
  const linkLog = join(dir, 'link.log')
  mkdirSync(join(profile, 'node_modules', '@deepseek-harness-pi'), { recursive: true })
  mkdirSync(stale, { recursive: true })
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(stale, 'package.json'), JSON.stringify({ name: '@deepseek-harness-pi/dsh-pi', version: '0.0.1' }))
  symlinkSync(stale, link, 'dir')
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${dir}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
  }))
  writeFileSync(join(bin, 'dsh'), `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.4.0-rc.2\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then
  printf '%s\\n' "$*" >> "$FAKE_LOG"
  if [ "$4" = "add" ]; then
    if [ -L "$PROFILE_LINK" ]; then echo linked > "$LINK_LOG"; else echo missing > "$LINK_LOG"; fi
    ln -s "$ROOT_DIR" "$PROFILE_LINK"
  fi
  exit 0
fi
exit 0
`, { mode: 0o755 })
  const result = run(['setup'], {
    ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, TEST_INSTALL: dir,
    DSH_PI_AUTO_UPDATE: '0', FAKE_LOG: log, LINK_LOG: linkLog,
    PROFILE_LINK: link, ROOT_DIR: dir,
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout + result.stderr, /clearing a profile link to another dsh-pi copy/u)
  assert.equal(readFileSync(linkLog, 'utf8').trim(), 'missing')
  assert.equal(realpathSync(link), realpathSync(dir))
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [
    'plugin --profile dsh-pi add ' + dir,
    'plugin --profile dsh-pi install',
  ])
})

test('a profile linked to another checkout keeps and drives that checkout', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-linked-'))
  try {
    const home = installedHome(dir)
    const profile = join(home, 'profiles', 'dsh-pi')
    const linked = join(dir, 'checkout')
    const bin = join(dir, 'fake-bin')
    const log = join(dir, 'log')
    for (const path of [
      join(profile, 'node_modules', '@deepseek-harness-pi'),
      join(linked, 'lib', 'types', 'app'),
      bin,
    ]) mkdirSync(path, { recursive: true })
    writeFileSync(join(linked, 'package.json'), JSON.stringify({ name: '@deepseek-harness-pi/dsh-pi', version: '9.9.9' }))
    writeFileSync(join(linked, 'lib', 'types', 'app', 'index.js'), '')
    writeFileSync(join(profile, 'package.json'), JSON.stringify({
      dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${linked}` },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
    }))
    symlinkSync(linked, join(profile, 'node_modules', '@deepseek-harness-pi', 'dsh-pi'), 'dir')
    // A plugin install would replace the checkout; failing it proves the
    // launcher never tried.
    writeFileSync(join(bin, 'dsh'), `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.4.0-rc.2\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then echo plugin >> "$FAKE_LOG"; exit 1; fi
printf '%s\\n' "$*" >> "$FAKE_LOG"
exit 0
`)
    chmodSync(join(bin, 'dsh'), 0o755)
    const result = runTerminal({
      ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, DSH_HOME: home,
      TEST_INSTALL: dir, DSH_PI_AUTO_UPDATE: '0', FAKE_LOG: log,
    })
    assert.equal(result.status, 0, result.stderr)
    const lines = readFileSync(log, 'utf8').trim().split('\n')
    assert.equal(lines.some(line => line === 'plugin'), false, 'the linked checkout is not replaced')
    assert.match(lines.join('\n'), /--profile dsh-pi/u, 'the in-tree terminal drives the linked checkout')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('launches in a repository root keep it while the user directory uses its tmp workspace', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-root-workspace-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const repo = join(dir, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
  const userHome = join(dir, 'user-home')
  mkdirSync(userHome)
  const dsh = join(dir, 'dsh.cjs')
  writeFileSync(dsh, `#!${process.execPath}
if (process.argv.length === 3 && process.argv[2] === '--version') { process.stdout.write('0.4.0-rc.2\\n'); process.exit(0) }
process.stdout.write(JSON.stringify({ cwd: process.cwd() }));
`, { mode: 0o755 })
  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env, HOME: userHome, DSH_HOME: join(dir, 'home'), DSH_PI_DSH: dsh, DSH_PI_AUTO_UPDATE: '0', TEST_INSTALL: dir,
  }
  const invoke = (args: string[], cwd = repo) => {
    const result = spawnSync(process.execPath, [installedLauncher(dir), ...args], {
      cwd, encoding: 'utf8', input: '', timeout: 5000, env: baseEnv,
    })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout) as { cwd: string }
  }

  assert.equal(invoke(['-p', 'task']).cwd, repo, 'a repository root keeps its own workspace')
  assert.equal(existsSync(join(repo, 'tmp')), false)

  assert.equal(invoke(['-p', '--cwd', repo, 'task']).cwd, repo, '--cwd keeps an explicit workspace')
  assert.equal(existsSync(join(repo, 'tmp')), false)

  assert.equal(invoke(['headless', '--session-id', 'main-session-1', 'task']).cwd, repo, 'resume keeps its recorded workspace')
  assert.equal(invoke(['headless', '--version']).cwd, repo, 'non-session headless commands keep the launch directory')
  assert.equal(existsSync(join(repo, 'tmp')), false)

  assert.equal(invoke(['-p', 'task'], userHome).cwd, join(userHome, 'tmp'))
  assert.equal(existsSync(join(userHome, 'tmp')), true)
  rmSync(join(userHome, 'tmp'), { recursive: true, force: true })
  assert.equal(invoke(['-p', '--cwd', userHome, 'task'], userHome).cwd, userHome, '--cwd keeps the explicit user directory')
  assert.equal(existsSync(join(userHome, 'tmp')), false)
})

test('interactive launch at the user directory runs in its tmp workspace', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-home-tui-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = installedHome(dir)
  const profile = join(home, 'profiles', 'dsh-pi')
  const userHome = join(dir, 'user-home')
  const bin = join(dir, 'fake-bin')
  mkdirSync(userHome, { recursive: true })
  mkdirSync(profile, { recursive: true })
  mkdirSync(join(profile, 'node_modules', '@deepseek-harness-pi'), { recursive: true })
  mkdirSync(bin, { recursive: true })
  symlinkSync(ROOT, join(profile, 'node_modules', '@deepseek-harness-pi', 'dsh-pi'), 'dir')
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${ROOT}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
  }))
  const log = join(dir, 'launches.txt')
  writeFileSync(join(bin, 'dsh'), `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.4.0-rc.2\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then exit 0; fi
printf '%s\\n' "$PWD" >> "$FAKE_LOG"
exit 0
`, { mode: 0o755 })
  chmodSync(join(bin, 'dsh'), 0o755)
  const result = runTerminal({
    ...process.env,
    HOME: userHome,
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    DSH_HOME: home, TEST_INSTALL: dir, DSH_PI_AUTO_UPDATE: '0', FAKE_LOG: log,
  }, userHome)
  assert.equal(result.status, 0, result.error?.message ?? result.stdout)
  assert.match(readFileSync(log, 'utf8').trim(), new RegExp(`${userHome.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&')}[/\\\\]tmp$`, 'u'))
})

// Exercise a fixed migration independently of the checkout's release number.
function installPreviousVersion(dir: string) {
  installedLauncher(dir)
  const path = join(dir, 'package.json')
  const pkg = JSON.parse(readFileSync(path, 'utf8'))
  writeFileSync(path, JSON.stringify({ ...pkg, version: '0.17.4' }))
}

function selfUpdateFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-self-update-cli-'))
  installPreviousVersion(dir)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bin = join(dir, 'fake-bin')
  mkdirSync(bin, { recursive: true })
  const calls = join(dir, 'calls.log')
  const bun = join(bin, 'bun')
  writeFileSync(bun, `#!/bin/sh
case "$1" in
  pm)
    if [ "$2" = "bin" ] && [ "$3" = "-g" ]; then exit 64; fi
    [ "$2" = "view" ] || exit 64
    printf '%s\\n' "$*" >> "$CALLS"
    [ "$OFFLINE" != '1' ] || exit 1
    case "$3" in
      @deepseek-harness-pi/dsh-pi@*) ;;
      *) exit 64 ;;
    esac
    if [ -n "$LATEST_JSON" ]; then printf '%s\\n' "$LATEST_JSON"; else printf '"%s"\\n' "$LATEST"; fi
    ;;
  install)
    printf '%s\\n' "$*" >> "$CALLS"
    [ "$2" = "-g" ] || exit 64
    [ "$3" = "--exact" ] || exit 64
    [ "$4" = "@deepseek-harness-pi/dsh-pi@$LATEST" ] || exit 64
    [ "$5" = "--ignore-scripts" ] || exit 64
    printf '%s\\n' "$LATEST" >> "$INSTALLS"
    printf '{"name":"@deepseek-harness-pi/dsh-pi","version":"%s"}\\n' "\${WRITTEN_VERSION:-$LATEST}" > "$TEST_INSTALL/package.json"
    ;;
  *) exit 64 ;;
esac
`, { mode: 0o755 })
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const installs = join(dir, 'installs.log')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DSH_PI_DSH: '',
    DSH_PI_AUTO_UPDATE: '0',
    TEST_INSTALL: dir,
    DSH_HOME: installedHome(dir),
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    CALLS: calls,
    INSTALLS: installs,
    LATEST: '0.18.0-rc.1',
    WRITTEN_VERSION: '',
    LATEST_JSON: '',
    OFFLINE: '',
  }
  return {
    dir,
    calls: () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean) : [],
    installs: () => existsSync(installs) ? readFileSync(installs, 'utf8').trim().split('\n').filter(Boolean) : [],
    version: () => (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version?: string }).version,
    env,
  }
}

test('update --check reports an available dsh-pi release without installing', { skip: process.platform === 'win32' }, t => {
  const fixture = selfUpdateFixture(t)
  const result = run(['update', '--check'], fixture.env)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /dsh-pi 0\.17\.4 -> 0\.18\.0-rc\.1 is available \(latest\)\. Run dsh-pi update to install it\./u)
  assert.deepEqual(fixture.calls(), ['pm view @deepseek-harness-pi/dsh-pi@latest version --json'])
  assert.deepEqual(fixture.installs(), [])
  assert.equal(fixture.version(), '0.17.4')
})

test('update installs the exact latest dsh-pi release and verifies it, then stops when current', { skip: process.platform === 'win32' }, t => {
  const fixture = selfUpdateFixture(t)
  const first = run(['update'], fixture.env)
  assert.equal(first.status, 0, first.stderr)
  assert.match(first.stdout, /dsh-pi updated 0\.17\.4 -> 0\.18\.0-rc\.1 with bun\./u)
  assert.deepEqual(fixture.installs(), ['0.18.0-rc.1'])
  assert.deepEqual(fixture.calls(), [
    'pm view @deepseek-harness-pi/dsh-pi@latest version --json',
    'install -g --exact @deepseek-harness-pi/dsh-pi@0.18.0-rc.1 --ignore-scripts',
  ])
  assert.equal(fixture.version(), '0.18.0-rc.1')

  const second = run(['update'], fixture.env)
  assert.equal(second.status, 0, second.stderr)
  assert.match(second.stdout, /dsh-pi 0\.18\.0-rc\.1 is up to date\./u)
  assert.equal(fixture.installs().length, 1)

  const forced = run(['update', '--force'], fixture.env)
  assert.equal(forced.status, 0, forced.stderr)
  assert.match(forced.stdout, /dsh-pi updated 0\.18\.0-rc\.1 -> 0\.18\.0-rc\.1 with bun\./u)
  assert.equal(fixture.installs().length, 2)
})

test('update selects an explicit tag and accepts a pinned release', { skip: process.platform === 'win32' }, t => {
  const fixture = selfUpdateFixture(t)
  const result = run(['update', '--tag', 'next'], { ...fixture.env, LATEST: '0.18.0-rc.1' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /dsh-pi updated 0\.17\.4 -> 0\.18\.0-rc\.1 with bun\./u)
  assert.equal(fixture.calls()[0], 'pm view @deepseek-harness-pi/dsh-pi@next version --json')
  assert.equal(fixture.version(), '0.18.0-rc.1')
})

test('update rejects bad targets, install verification failures and source checkouts', { skip: process.platform === 'win32' }, t => {
  const fixture = selfUpdateFixture(t)
  const invalid = run(['update'], { ...fixture.env, LATEST: 'v0.18.0' })
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /not a valid version/u)
  const offline = run(['update'], { ...fixture.env, OFFLINE: '1' })
  assert.equal(offline.status, 1)
  assert.match(offline.stderr, /could not look up the latest dsh-pi release/u)
  const mismatch = run(['update'], { ...fixture.env, WRITTEN_VERSION: '0.18.0-rc.0' })
  assert.equal(mismatch.status, 1)
  assert.match(mismatch.stderr, /did not report the expected version 0\.18\.0-rc\.1 \(got 0\.18\.0-rc\.0\)/u)
  const usage = run(['update', '--bogus'], fixture.env)
  assert.equal(usage.status, 1)
  assert.match(usage.stderr, /usage: dsh-pi update \[--check\] \[--force\] \[--tag <tag>\]/u)

  const checkout = mkdtempSync(join(tmpdir(), 'dsh-pi-self-update-checkout-'))
  t.after(() => rmSync(checkout, { recursive: true, force: true }))
  installPreviousVersion(checkout)
  mkdirSync(join(checkout, 'src'))
  const refused = run(['update'], { ...fixture.env, TEST_INSTALL: checkout })
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /source checkout; update it with git pull, bun install and bun run build/u)
  assert.equal(existsSync(join(checkout, 'package.json')) && JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8')).version, '0.17.4')
})

test('interactive startup self-updates dsh-pi once per interval, keeps failures runnable and respects opt-outs', { skip: process.platform === 'win32' }, t => {
  const fixture = selfUpdateFixture(t)
  const home = installedHome(fixture.dir)
  const profile = join(home, 'profiles', 'dsh-pi')
  mkdirSync(join(profile, 'node_modules', '@deepseek-harness-pi'), { recursive: true })
  symlinkSync(fixture.dir, join(profile, 'node_modules', '@deepseek-harness-pi', 'dsh-pi'), 'dir')
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${fixture.dir}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
  }))
  const fakeDsh = join(fixture.dir, 'fake-bin', 'dsh')
  const boots = join(fixture.dir, 'boots.log')
  writeFileSync(fakeDsh, `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.4.0-rc.2\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then exit 0; fi
printf 'BOOTED\\n' >> "$BOOTS_LOG"
exit 0
`, { mode: 0o755 })
  const base: NodeJS.ProcessEnv = {
    ...fixture.env,
    DSH_PI_DSH: fakeDsh,
    DSH_PI_AUTO_UPDATE: '',
    DSH_PI_SELF_UPDATE: '',
    DSH_PI_SELF_UPDATED: '',
    BOOTS_LOG: boots,
  }
  const start = (overrides: NodeJS.ProcessEnv = {}) => runTerminal({ ...base, ...overrides })
  const bootsCount = () => existsSync(boots) ? readFileSync(boots, 'utf8').trim().split('\n').filter(Boolean).length : 0
  const stamp = join(home, 'state', 'dsh-pi-runtime', 'self-last-check')
  const expire = () => utimesSync(stamp, 0, 0)

  const first = start()
  assert.equal(first.status, 0, first.error?.message ?? first.stdout)
  assert.match(first.stdout.replaceAll('\r', ''), /dsh-pi: updated to 0\.18\.0-rc\.1; restarting/u)
  assert.equal(bootsCount(), 1)
  assert.equal(fixture.version(), '0.18.0-rc.1')
  assert.deepEqual(fixture.installs(), ['0.18.0-rc.1'])
  assert.equal(existsSync(stamp), true)

  const throttled = start({ LATEST: '0.18.0-rc.2' })
  assert.equal(throttled.status, 0, throttled.error?.message ?? throttled.stdout)
  assert.equal(bootsCount(), 2)
  assert.equal(fixture.version(), '0.18.0-rc.1')
  assert.equal(fixture.installs().length, 1)

  expire()
  const offline = start({ LATEST: '0.18.0-rc.2', OFFLINE: '1' })
  assert.equal(offline.status, 0, offline.error?.message ?? offline.stdout)
  assert.match(offline.stdout.replaceAll('\r', ''), /automatic dsh-pi update skipped/u)
  assert.equal(bootsCount(), 3)
  assert.equal(fixture.version(), '0.18.0-rc.1')

  expire()
  const next = start({ LATEST: '0.18.0-rc.2' })
  assert.equal(next.status, 0, next.error?.message ?? next.stdout)
  assert.equal(bootsCount(), 4)
  assert.equal(fixture.version(), '0.18.0-rc.2')
  assert.deepEqual(fixture.installs(), ['0.18.0-rc.1', '0.18.0-rc.2'])

  expire()
  const callsBefore = fixture.calls().length
  const disabled = start({ LATEST: '0.18.0-rc.3', DSH_PI_SELF_UPDATE: '0' })
  assert.equal(disabled.status, 0, disabled.error?.message ?? disabled.stdout)
  assert.equal(bootsCount(), 5)
  assert.equal(fixture.calls().length, callsBefore)
  assert.equal(fixture.version(), '0.18.0-rc.2')
})


test('an update handoff installs the checked release and resumes the same session', { skip: process.platform === 'win32' }, t => {
  const fixture = selfUpdateFixture(t)
  const home = installedHome(fixture.dir)
  const profile = join(home, 'profiles', 'dsh-pi')
  const workspace = join(fixture.dir, 'workspace')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(join(profile, 'node_modules', '@deepseek-harness-pi'), { recursive: true })
  symlinkSync(fixture.dir, join(profile, 'node_modules', '@deepseek-harness-pi', 'dsh-pi'), 'dir')
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${fixture.dir}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
  }))
  const fakeDsh = join(fixture.dir, 'fake-bin', 'dsh')
  const boots = join(fixture.dir, 'boots.log')
  const done = join(fixture.dir, 'handoff-done')
  writeFileSync(fakeDsh, `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.4.0-rc.2\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then exit 0; fi
printf 'resume=%s\\n' "\${DSH_RESUME_SESSION:-none}" >> "$BOOTS_LOG"
if [ ! -f "$HANDOFF_DONE" ]; then
  printf '{"kind":"update","id":"main-session-1","cwd":"%s","target":"0.18.0-rc.1"}\\n' "$HANDOFF_CWD" > "$DSH_PI_HANDOFF_FILE"
  : > "$HANDOFF_DONE"
fi
exit 0
`, { mode: 0o755 })
  const result = runTerminal({
    ...fixture.env,
    DSH_PI_DSH: fakeDsh,
    DSH_PI_SELF_UPDATE: '0',
    BOOTS_LOG: boots,
    HANDOFF_DONE: done,
    HANDOFF_CWD: workspace,
  })
  assert.equal(result.status, 0, result.error?.message ?? result.stdout)
  assert.deepEqual(fixture.installs(), ['0.18.0-rc.1'])
  assert.equal(fixture.version(), '0.18.0-rc.1')
  assert.deepEqual(readFileSync(boots, 'utf8').trim().split('\n'), ['resume=none', 'resume=main-session-1'])
  assert.match(result.stdout.replaceAll('\r', ''), /updated 0\.17\.4 -> 0\.18\.0-rc\.1; restarting/u)
})
