import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { probeProfile } from '../src/app/profile.js'
import { createFakeContext } from './helpers.js'

function fixture(): { dir: string; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-profile-'))
  mkdirSync(join(dir, 'node_modules', '@deepseek-harness-pi', 'dsh-pi'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
  }))
  writeFileSync(
    join(dir, 'node_modules', '@deepseek-harness-pi', 'dsh-pi', 'package.json'),
    JSON.stringify({ name: '@deepseek-harness-pi/dsh-pi', version: '0.11.0' }),
  )
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test('probeProfile reads bundles and the installed dsh-pi version', t => {
  const { dir, cleanup } = fixture()
  t.after(cleanup)
  const fake = createFakeContext({ profileContext: { dir } })
  const probe = probeProfile(fake.ctx)
  assert.ok(probe)
  assert.equal(probe.dir, dir)
  assert.deepEqual(probe.bundles, ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'])
  assert.equal(probe.dshPiVersion, '0.11.0')
})

test('probeProfile degrades without a profile context', () => {
  const fake = createFakeContext()
  assert.equal(probeProfile(fake.ctx), undefined)
})

test('probeProfile omits the version when the profile does not install dsh-pi', t => {
  const { dir, cleanup } = fixture()
  t.after(cleanup)
  rmSync(join(dir, 'node_modules', '@deepseek-harness-pi'), { recursive: true, force: true })
  const fake = createFakeContext({ profileContext: { dir } })
  assert.equal(probeProfile(fake.ctx)?.dshPiVersion, undefined)
})
