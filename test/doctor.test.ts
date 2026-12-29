import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const DOCTOR = fileURLToPath(new URL('../scripts/doctor.mjs', import.meta.url))

test('doctor --json reports a broken environment as failed checks', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-doctor-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const result = spawnSync(process.execPath, [DOCTOR, '--json'], {
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      ...process.env,
      DSH_HOME: home,
      PATH: process.platform === 'win32' ? 'C:\\nonexistent' : '/nonexistent',
    },
  })
  assert.equal(result.status, 1)
  const payload = JSON.parse(result.stdout) as {
    ok: boolean
    profile: string
    checks: { level: string; label: string }[]
  }
  assert.equal(payload.ok, false)
  assert.equal(payload.profile, join(home, 'profiles', 'dsh-pi'))
  assert.ok(payload.checks.some(check => check.label === 'dependencies' && check.level === 'PASS'))
  assert.ok(payload.checks.some(check => check.label === 'OMP native' && check.level === 'PASS'))
  assert.ok(payload.checks.some(check => check.label === 'dsh' && check.level === 'FAIL'))
  assert.ok(payload.checks.some(check => check.label === 'profile' && check.level === 'FAIL'))
})
