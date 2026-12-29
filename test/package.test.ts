import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as Record<string, unknown>
const manifest = JSON.parse(readFileSync(new URL('../dsh-plugin.json', import.meta.url), 'utf8')) as {
  id: string
  name: string
  version: string
  facets: { host: { entry: string; apiVersion: string } }
  permissions: unknown[]
}
const files = Array.isArray(pkg['files']) ? pkg['files'] as string[] : []

test('package.json and dsh-plugin.json agree', () => {
  // The npm package is scoped; the DSH plugin id stays the stable short name.
  assert.equal(manifest.id, 'dsh-pi')
  assert.equal(manifest.name, 'dsh-pi')
  assert.equal(manifest.version, pkg['version'])
  assert.equal(manifest.facets.host.entry, 'lib/types/app/index.js')
  assert.equal(manifest.facets.host.apiVersion, 'v1alpha1')
  assert.ok(Array.isArray(manifest.permissions))
  assert.equal(typeof pkg['repository'], 'object')
  assert.match(String((pkg['engines'] as Record<string, unknown>)['dsh']), /0\.4/u)
  assert.match(String(pkg['packageManager']), /^bun@/u)
  assert.match(String((pkg['engines'] as Record<string, unknown>)['bun']), /^>=?1\.4/u)
})

test('the published file list and bin target exist', () => {
  for (const required of ['lib', 'skills', 'prompts', 'bin', 'scripts/doctor.mjs', 'cordis.patch.yml', 'dsh-plugin.json', 'providers.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(files.includes(required), `package files is missing ${required}`)
  }
  for (const excluded of ['docs', 'docs/assets', 'examples', 'scripts/verify-copy.mjs']) {
    assert.equal(files.includes(excluded), false, `package files should not include ${excluded}`)
  }
  for (const present of ['skills/dsh-workflow/SKILL.md', 'skills/context-management/SKILL.md', 'prompts/persona.md', 'bin/dsh-pi', 'bin/dsh-child.mjs', 'bin/workspace.patch.yml', 'bin/headless.patch.yml', 'bin/acp.patch.yml', 'bin/sdk.patch.yml', 'examples/sdk-call.mjs', 'scripts/doctor.mjs', 'cordis.patch.yml', 'dsh-plugin.json']) {
    assert.ok(existsSync(`${ROOT}${present}`), `missing ${present}`)
  }
  if (process.platform !== 'win32') {
    assert.ok((statSync(`${ROOT}bin/dsh-pi`).mode & 0o111) !== 0, 'bin/dsh-pi is not executable')
  }
  assert.equal((pkg['bin'] as Record<string, string>)['dsh-pi'], './bin/dsh-pi')
  assert.deepEqual((pkg['exports'] as Record<string, unknown>)['./adk'], {
    types: './lib/types/app/adk.d.ts',
    import: './lib/types/app/adk.js',
  })
  assert.deepEqual((pkg['exports'] as Record<string, unknown>)['./sdk'], {
    types: './lib/types/app/sdk.d.ts',
    import: './lib/types/app/sdk.js',
  })
})
