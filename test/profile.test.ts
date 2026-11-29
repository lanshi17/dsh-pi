import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { probeProfile } from '../src/profile.js'
import { createFakeContext } from './helpers.js'

function fixture(): { dir: string; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-profile-'))
  mkdirSync(join(dir, 'node_modules', '@deepseek-harness-tui', 'dsh-tui', 'lib', 'types'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-tui/dsh-tui', 'dsh-pi'] } },
  }))
  writeFileSync(
    join(dir, 'node_modules', '@deepseek-harness-tui', 'dsh-tui', 'package.json'),
    JSON.stringify({ name: '@deepseek-harness-tui/dsh-tui', version: '0.20.2' }),
  )
  writeFileSync(
    join(dir, 'node_modules', '@deepseek-harness-tui', 'dsh-tui', 'lib', 'types', 'branding.js'),
    "export const BRAND_SETTING_VALUES = ['auto', 'deepseek', 'claude', 'codex', 'pi'];\n",
  )
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test('probeProfile reads bundles, dsh-tui version and patch state', t => {
  const { dir, cleanup } = fixture()
  t.after(cleanup)
  const fake = createFakeContext({ profileContext: { dir } })
  const probe = probeProfile(fake.ctx)
  assert.ok(probe)
  assert.equal(probe.dir, dir)
  assert.deepEqual(probe.bundles, ['@deepseek-ai/dsh-base', '@deepseek-harness-tui/dsh-tui', 'dsh-pi'])
  assert.equal(probe.tuiVersion, '0.20.2')
  assert.equal(probe.patchApplied, true)
})

test('probeProfile degrades without a profile context', () => {
  const fake = createFakeContext()
  assert.equal(probeProfile(fake.ctx), undefined)
})

test('probeProfile reports an unpatched dsh-TUI', t => {
  const { dir, cleanup } = fixture()
  t.after(cleanup)
  writeFileSync(
    join(dir, 'node_modules', '@deepseek-harness-tui', 'dsh-tui', 'lib', 'types', 'branding.js'),
    "export const BRAND_SETTING_VALUES = ['auto', 'deepseek'];\n",
  )
  const fake = createFakeContext({ profileContext: { dir } })
  assert.equal(probeProfile(fake.ctx)?.patchApplied, false)
})
