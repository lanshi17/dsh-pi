/**
 * `/marketplace` request parsing, profile package reading, command shaping and
 * outcome reporting.
 * @module dsh-pi/test/marketplace
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  MAX_PACKAGE_SPEC_CHARS,
  dshHome,
  isValidPackageSpec,
  marketplaceRows,
  parseMarketplaceRequest,
  profileCommand,
  profileCommandReport,
  profileDir,
  profilePackagePath,
  readProfilePackages,
} from '../src/terminal/chat/marketplace/marketplace.ts'

function tempFile(t: { after(fn: () => void): void }, content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-market-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const path = join(dir, 'package.json')
  writeFileSync(path, content, 'utf8')
  return path
}

test('dshHome and the profile paths follow DSH_HOME', () => {
  assert.equal(dshHome('/home/u', {}), join('/home/u', '.dsh'))
  assert.equal(dshHome('/home/u', { DSH_HOME: '/custom' }), '/custom')
  assert.equal(profileDir('/home/u', {}), join('/home/u', '.dsh', 'profiles', 'dsh-pi'))
  assert.equal(profilePackagePath('/home/u', {}), join('/home/u', '.dsh', 'profiles', 'dsh-pi', 'package.json'))
})

test('readProfilePackages reads dependencies and declared bundles', t => {
  const path = tempFile(t, JSON.stringify({
    name: 'dsh-profile-dsh-pi',
    dependencies: { '@deepseek-harness-pi/dsh-pi': 'link:../dsh-pi', '@deepseek-ai/dsh-base': '0.2.2' },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'] } },
  }))
  const packages = readProfilePackages(path)
  assert.deepEqual(packages.dependencies.map(dep => dep.name), ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'])
  assert.deepEqual(packages.bundles, ['@deepseek-ai/dsh-base', '@deepseek-harness-pi/dsh-pi'])
})

test('readProfilePackages tolerates a missing or corrupt file', t => {
  assert.deepEqual(readProfilePackages('/no/such/package.json').dependencies, [])
  const corrupt = tempFile(t, '{not json')
  assert.deepEqual(readProfilePackages(corrupt), { path: corrupt, dependencies: [], bundles: [] })
  const noDeps = tempFile(t, '{"name":"x"}')
  assert.deepEqual(readProfilePackages(noDeps).bundles, [])
})

test('isValidPackageSpec accepts names, scopes and ranges', () => {
  for (const spec of ['dsh-plugin', '@scope/pkg', 'pkg@1.2.3', '@scope/pkg@^2.0.0', 'pkg@>=1 <2']) {
    assert.equal(isValidPackageSpec(spec), true, spec)
  }
  for (const spec of ['', '-flag', '--registry=https://evil.test', '../escape', '.hidden', 'pkg;rm -rf /', 'pkg`x`', 'pkg$(x)', 'pkg|other', 'pkg\u0000', 'x'.repeat(MAX_PACKAGE_SPEC_CHARS + 1)]) {
    assert.equal(isValidPackageSpec(spec), false, spec)
  }
})

test('parseMarketplaceRequest covers the documented verbs', () => {
  assert.deepEqual(parseMarketplaceRequest(''), { verb: 'list' })
  assert.deepEqual(parseMarketplaceRequest('list'), { verb: 'list' })
  assert.deepEqual(parseMarketplaceRequest('installed'), { verb: 'list' })
  assert.deepEqual(parseMarketplaceRequest('install @scope/pkg'), { verb: 'install', spec: '@scope/pkg' })
  assert.deepEqual(parseMarketplaceRequest('add pkg@1.2.3'), { verb: 'install', spec: 'pkg@1.2.3' })
  assert.deepEqual(parseMarketplaceRequest('remove pkg'), { verb: 'remove', spec: 'pkg' })
  assert.deepEqual(parseMarketplaceRequest('uninstall pkg'), { verb: 'remove', spec: 'pkg' })
  assert.match((parseMarketplaceRequest('install') as { error: string }).error, /Usage: \/marketplace install/u)
  assert.match((parseMarketplaceRequest('install a;b') as { error: string }).error, /Not an npm package spec/u)
  assert.deepEqual(parseMarketplaceRequest('search x'), { verb: 'search', text: 'x' })
  assert.match((parseMarketplaceRequest('search') as { error: string }).error, /Usage: \/marketplace search/u)
  assert.match((parseMarketplaceRequest('upgrade') as { error: string }).error, /not ported/u)
  assert.match((parseMarketplaceRequest('nope') as { error: string }).error, /Unknown \/marketplace/u)
  assert.match((parseMarketplaceRequest('list extra') as { error: string }).error, /Usage/u)
})

test('profileCommand targets the host CLI and profile', () => {
  const previous = process.env['DSH_BIN']
  try {
    delete process.env['DSH_BIN']
    assert.deepEqual(profileCommand('dsh-pi', 'add', '@scope/pkg'), {
      command: 'dsh',
      args: ['plugin', '--profile', 'dsh-pi', 'add', '@scope/pkg'],
    })
    process.env['DSH_BIN'] = '/opt/dsh'
    assert.equal(profileCommand('dsh-pi', 'remove', 'pkg').command, '/opt/dsh')
  } finally {
    if (previous === undefined) delete process.env['DSH_BIN']
    else process.env['DSH_BIN'] = previous
  }
})

test('marketplaceRows lists packages and bundles', () => {
  const rows = marketplaceRows({
    path: '/home/u/.dsh/profiles/dsh-pi/package.json',
    dependencies: [{ name: 'a', version: '1.0.0' }, { name: 'b', version: 'link:../b' }],
    bundles: ['a', 'b'],
  })
  const text = rows.map(row => row.text).join('\n')
  assert.match(text, /Profile {2}\/home\/u\/\.dsh/u)
  assert.match(text, / {2}a {2}1\.0\.0/u)
  assert.match(text, /Bundles/u)
  assert.match(text, /restart dsh-pi/u)
  const empty = marketplaceRows({ path: '/p', dependencies: [], bundles: [] })
  assert.equal(empty.filter(row => row.text === '  none declared').length, 2)
})

test('profileCommandReport distinguishes success, failure and spawn errors', () => {
  assert.match(profileCommandReport('install', 'pkg', { code: 0, stdout: '', stderr: '' }), /Installed pkg .*Restart/u)
  assert.match(profileCommandReport('remove', 'pkg', { code: 0, stdout: '', stderr: '' }), /Removed pkg/u)
  assert.match(profileCommandReport('install', 'pkg', { code: 1, stdout: '', stderr: 'E404 not found' }), /Install failed \(exit 1\): E404 not found/u)
  assert.match(profileCommandReport('remove', 'pkg', { code: null, stdout: '', stderr: '', error: 'spawn dsh ENOENT' }), /Could not run the profile command: spawn dsh ENOENT/u)
})

test('index verbs parse and validate URLs', () => {
  assert.deepEqual(parseMarketplaceRequest('indexes'), { verb: 'indexes' })
  assert.deepEqual(parseMarketplaceRequest('sources'), { verb: 'indexes' })
  assert.deepEqual(parseMarketplaceRequest('add https://x.test/index.json'), { verb: 'add-index', url: 'https://x.test/index.json' })
  assert.deepEqual(parseMarketplaceRequest('add http://127.0.0.1:8080/index.json'), { verb: 'add-index', url: 'http://127.0.0.1:8080/index.json' })
  assert.match((parseMarketplaceRequest('add http://y.test/i.json') as { error: string }).error, /https/u)
  assert.deepEqual(parseMarketplaceRequest('remove http://y.test/i.json'), { verb: 'remove-index', url: 'http://y.test/i.json' })
  assert.match((parseMarketplaceRequest('add') as { error: string }).error, /Usage: \/marketplace install/u)
  assert.match((parseMarketplaceRequest('add ftp://x/i.json') as { error: string }).error, /https/u)
  assert.match((parseMarketplaceRequest('remove ftp://x/i.json') as { error: string }).error, /http\(s\)/u)
})
