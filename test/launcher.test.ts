import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const LAUNCHER = fileURLToPath(new URL('../bin/dsh-pi', import.meta.url))
const ROOT = fileURLToPath(new URL('..', import.meta.url))

function run(args: string[], env: NodeJS.ProcessEnv = process.env): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [LAUNCHER, ...args], { encoding: 'utf8', timeout: 120_000, env })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test('the launcher answers --version and --help without dsh', () => {
  const version = run(['--version'])
  assert.equal(version.status, 0)
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+/u)

  const help = run(['--help'])
  assert.equal(help.status, 0)
  assert.match(help.stdout, /dsh-pi setup/u)
  assert.match(help.stdout, /dsh-pi doctor/u)
  assert.match(help.stdout, /--resume <session>/u)
  assert.match(help.stdout, /--mode json/u)
  assert.match(help.stdout, /dsh-pi legacy/u)
})

/**
 * Drive the launcher against a fake `dsh` that records every boot and leaves
 * one handoff request behind. The profile is pre-linked to this checkout, so
 * the launcher never tries to install anything.
 */
function relaunch(request: object): { status: number | null; launches: string[]; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-launcher-'))
  try {
    const home = join(dir, 'home')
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
if [ "$1" = "--version" ]; then printf '0.2.2-rc.5\\n'; exit 0; fi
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
      DSH_HOME: home,
      FAKE_LOG: log,
      FAKE_DONE: done,
      FAKE_REQUEST: JSON.stringify({ ...request, cwd: workspace }),
    }
    const result = run(['legacy'], env)
    const launches = readFileSync(log, 'utf8').trim().split('\n').filter(line => line !== '')
    return { status: result.status, launches, stderr: result.stderr }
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

test('a stale checkout builds with the local compiler, never pnpm', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-rebuild-'))
  try {
    // A miniature checkout: the launcher, the sources, the tsconfig, a stale
    // build and a module whose source no longer exists.
    const checkout = join(dir, 'checkout')
    cpSync(join(ROOT, 'src'), join(checkout, 'src'), { recursive: true })
    cpSync(join(ROOT, 'bin'), join(checkout, 'bin'), { recursive: true })
    cpSync(join(ROOT, 'omp'), join(checkout, 'omp'), { recursive: true })
    for (const file of ['package.json', 'tsconfig.json']) cpSync(join(ROOT, file), join(checkout, file))
    mkdirSync(join(checkout, 'lib', 'types'), { recursive: true })
    const staleEntry = join(checkout, 'lib', 'types', 'index.js')
    writeFileSync(staleEntry, 'stale build')
    writeFileSync(join(checkout, 'lib', 'types', 'ghost.js'), 'no source owns this')
    const past = new Date(Date.now() - 60_000)
    utimesSync(staleEntry, past, past)
    symlinkSync(join(ROOT, 'node_modules'), join(checkout, 'node_modules'), 'dir')

    // A pnpm that fails loudly: the build must not need it.
    const bin = join(dir, 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\nexit 7\n')
    chmodSync(join(bin, 'pnpm'), 0o755)
    const log = join(dir, 'launches.txt')
    writeFileSync(join(bin, 'dsh'), `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.2.2-rc.5\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then exit 0; fi
printf 'boot\\n' >> "$FAKE_LOG"
exit 0
`)
    chmodSync(join(bin, 'dsh'), 0o755)

    const home = join(dir, 'home')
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
      DSH_HOME: home,
      FAKE_LOG: log,
    }
    const result = spawnSync(process.execPath, [join(checkout, 'bin', 'dsh-pi'), 'legacy'], { encoding: 'utf8', timeout: 120_000, env })
    assert.equal(result.status, 0, result.stderr)
    assert.match(readFileSync(log, 'utf8'), /^boot$/mu)
    assert.notEqual(readFileSync(staleEntry, 'utf8'), 'stale build', 'the launcher rebuilds a stale checkout')
    assert.equal(existsSync(join(checkout, 'lib', 'types', 'ghost.js')), false, 'an output without a source is pruned')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the launcher rejects malformed compatibility options', () => {
  for (const [args, message] of [
    [['--resume', '--print'], /--resume requires a value/u],
    [['--mode=rpc'], /--mode must be text or json/u],
  ] as const) {
    const result = run([...args])
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, message)
  }
})

test('non-interactive runs inherit native argv, streams and exit status without OMP', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-headless-'))
  try {
    const dsh = join(dir, 'dsh')
    writeFileSync(dsh, `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), stdin: require('node:fs').readFileSync(0, 'utf8') })); process.stderr.write('native diagnostic\\n'); process.exitCode = 7;\n`, { mode: 0o755 })
    const cases: [string[], string[], string?][] = [
      [[], []],
      [['--print'], []],
      [['-p', '--cwd', dir, '--resume=abc', 'one task'], ['--session-id', 'abc', 'one task'], dir],
      [['--mode=json', '--', '--model literal'], ['--json', '--', '--model literal']],
      [['headless', '--permission-mode', 'workspace-write', '-'], ['--permission-mode', 'workspace-write', '-']],
    ]
    for (const [args, expected, cwd = process.cwd()] of cases) {
      const result = spawnSync(process.execPath, [LAUNCHER, ...args], {
        encoding: 'utf8', input: 'piped task\n', timeout: 5000,
        env: { ...process.env, DSH_HOME: dir, DSH_PI_DSH: dsh, DSH_PI_OMP: join(dir, 'not-installed') },
      })
      assert.equal(result.status, 7, result.stderr)
      assert.equal(result.stderr, 'native diagnostic\n')
      assert.deepEqual(JSON.parse(result.stdout), { args: ['--profile', 'headless', ...expected], cwd, stdin: 'piped task\n' })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a profile linked to another checkout keeps and drives that checkout', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-linked-'))
  try {
    const home = join(dir, 'home')
    const profile = join(home, 'profiles', 'dsh-pi')
    const linked = join(dir, 'checkout')
    const bin = join(dir, 'bin')
    const log = join(dir, 'log')
    for (const path of [
      join(profile, 'node_modules', '@deepseek-harness-pi'),
      join(linked, 'lib', 'types'),
      join(linked, 'omp'),
      bin,
    ]) mkdirSync(path, { recursive: true })
    writeFileSync(join(linked, 'package.json'), JSON.stringify({ name: '@deepseek-harness-pi/dsh-pi', version: '9.9.9' }))
    for (const file of ['omp/dsh-extension.mjs', 'omp/host.patch.yml', 'omp/workspace.patch.yml', 'omp/frontend.yml', 'lib/types/index.js']) {
      writeFileSync(join(linked, file), '')
    }
    writeFileSync(join(profile, 'package.json'), JSON.stringify({
      dependencies: { '@deepseek-harness-pi/dsh-pi': `link:${linked}` },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
    }))
    symlinkSync(linked, join(profile, 'node_modules', '@deepseek-harness-pi', 'dsh-pi'), 'dir')
    // A plugin install would replace the checkout; failing it proves the
    // launcher never tried.
    writeFileSync(join(bin, 'dsh'), `#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.2.2-rc.5\\n'; exit 0; fi
if [ "$1" = "plugin" ]; then echo plugin >> "$FAKE_LOG"; exit 1; fi
exit 0
`)
    writeFileSync(join(bin, 'omp'), `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_LOG"
exit 0
`)
    chmodSync(join(bin, 'dsh'), 0o755)
    chmodSync(join(bin, 'omp'), 0o755)
    const result = spawnSync('script', process.platform === 'darwin'
      ? ['-q', '/dev/null', process.execPath, LAUNCHER]
      : ['-q', '-e', '-c', `"${process.execPath}" "${LAUNCHER}"`, '/dev/null'], {
      encoding: 'utf8', input: '', timeout: 5000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, DSH_HOME: home, FAKE_LOG: log },
    })
    assert.equal(result.status, 0, result.stderr)
    const lines = readFileSync(log, 'utf8').trim().split('\n')
    assert.equal(lines.some(line => line === 'plugin'), false, 'the linked checkout is not replaced')
    assert.match(lines.join('\n'), new RegExp(`--trusted-extension ${linked.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&')}/omp/dsh-extension\\.mjs`, 'u'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
