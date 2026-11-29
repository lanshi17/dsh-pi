import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const LAUNCHER = fileURLToPath(new URL('../bin/dsh-pi', import.meta.url))

function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [LAUNCHER, ...args], { encoding: 'utf8', timeout: 30_000 })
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
})
