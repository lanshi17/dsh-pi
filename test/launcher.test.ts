import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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

test('native CLI refuses options that would switch away from the DSH agent', () => {
  for (const [args, message] of [
    [['--model', 'local/other'], /unsupported option --model/u],
    [['--resume', '--print'], /--resume requires a value/u],
    [['--mode=rpc'], /--mode must be text or json/u],
  ] as const) {
    const result = run([...args])
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, message)
  }
})
