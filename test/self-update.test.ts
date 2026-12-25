/**
 * Self-update checks, version ordering, install verification and package-manager
 * selection are pure enough to pin without touching the network or a global
 * install. The launcher tests cover the CLI and automatic startup paths.
 * @module dsh-pi/test/self-update
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  SELF_UPDATE_PACKAGE,
  checkSelfUpdate,
  compareVersions,
  defaultUpdateTag,
  installedVersion,
  isSourceCheckout,
  isValidUpdateTag,
  isValidVersion,
  resolveUpdateManager,
  selfUpdate,
  selfUpdateInstallArgs,
  type SelfUpdateResult,
  type UpdateRunner,
  type UpdateRunOptions,
  type UpdateRunResult,
} from '../src/app/self-update.ts'

function packageFixture(t: { after(fn: () => void): void }, currentVersion = '0.17.2-rc.4', nested = false): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-self-update-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = nested
    ? join(dir, 'lib', 'node_modules', '@deepseek-harness-pi', 'dsh-pi')
    : join(dir, 'package')
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name: SELF_UPDATE_PACKAGE, version: currentVersion }, null, 2)}\n`)
  return root
}

function writeVersion(root: string, version: string): void {
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name: SELF_UPDATE_PACKAGE, version }, null, 2)}\n`)
}

interface RunnerOptions {
  readonly latest?: string
  readonly latestByTag?: Readonly<Record<string, string>>
  readonly writeVersion?: string
  readonly installStatus?: number
  readonly viewStatus?: number
  readonly viewError?: Error
  readonly viewRaw?: string
  readonly bunBin?: string
  readonly npmPrefix?: string
}

interface RecordedCall {
  readonly command: string
  readonly args: readonly string[]
}

function fakeRunner(root: string, options: RunnerOptions = {}): { calls: RecordedCall[]; run: UpdateRunner } {
  const calls: RecordedCall[] = []
  const run: UpdateRunner = (command: string, args: readonly string[], _options: UpdateRunOptions = {}): UpdateRunResult => {
    calls.push({ command, args: [...args] })
    if (command === 'bun' && args[0] === 'pm' && args[1] === 'bin') {
      return options.bunBin === undefined
        ? { status: 64, stdout: '', stderr: 'unsupported' }
        : { status: 0, stdout: `${options.bunBin}\n`, stderr: '' }
    }
    if (command === 'npm' && args[0] === 'prefix') {
      return options.npmPrefix === undefined
        ? { status: 1, stdout: '', stderr: 'unsupported' }
        : { status: 0, stdout: `${options.npmPrefix}\n`, stderr: '' }
    }
    if (command === 'bun' && args[0] === 'pm' && args[1] === 'view') {
      if (options.viewError !== undefined) return { status: null, stdout: '', stderr: '', error: options.viewError }
      if (options.viewStatus !== undefined && options.viewStatus !== 0) {
        return { status: options.viewStatus, stdout: '', stderr: 'registry down' }
      }
      if (options.viewRaw !== undefined) return { status: 0, stdout: options.viewRaw, stderr: '' }
      const spec = args[2] ?? ''
      const tag = spec.slice(spec.lastIndexOf('@') + 1)
      const latest = options.latestByTag?.[tag] ?? options.latest ?? '0.18.0-rc.1'
      return { status: 0, stdout: `${JSON.stringify([latest])}\n`, stderr: '' }
    }
    if ((command === 'bun' || command === 'npm') && args[0] === 'install') {
      if (options.installStatus !== undefined && options.installStatus !== 0) {
        return { status: options.installStatus, stdout: '', stderr: 'install failed' }
      }
      const spec = args.find(argument => argument.startsWith(`${SELF_UPDATE_PACKAGE}@`)) ?? ''
      const version = spec.slice(spec.lastIndexOf('@') + 1)
      writeVersion(root, options.writeVersion ?? version)
      return { status: 0, stdout: '', stderr: '' }
    }
    return { status: 64, stdout: '', stderr: `unexpected ${command} ${args.join(' ')}` }
  }
  return { calls, run }
}

function expectResult(result: SelfUpdateResult, kind: SelfUpdateResult['kind']): void {
  assert.equal(result.kind, kind)
}

test('SemVer comparison orders prereleases, stable releases and build metadata', () => {
  assert.equal(compareVersions('0.17.2', '0.17.2-rc.4'), 1)
  assert.equal(compareVersions('0.17.2-rc.4', '0.17.2'), -1)
  assert.equal(compareVersions('0.17.2-rc.4', '0.17.2-rc.4'), 0)
  assert.equal(compareVersions('0.17.2-rc.10', '0.17.2-rc.4'), 1)
  assert.equal(compareVersions('0.17.2-rc.2', '0.17.2-rc.10'), -1)
  assert.equal(compareVersions('0.18.0-rc.1', '0.17.2-rc.9'), 1)
  assert.equal(compareVersions('0.17.2+build.1', '0.17.2+build.2'), 0)
  assert.equal(compareVersions('1.0.0-alpha.1', '1.0.0-alpha.beta'), -1)
  assert.equal(compareVersions('1.0.0-1', '1.0.0-alpha'), -1)
  assert.throws(() => compareVersions('not-a-version', '0.17.2'), /non-SemVer/u)
})

test('version helpers choose channels and validate tags', () => {
  assert.equal(isValidVersion('0.17.2-rc.4'), true)
  assert.equal(isValidVersion('0.17.2'), true)
  assert.equal(isValidVersion('v0.17.2'), false)
  assert.equal(defaultUpdateTag('0.17.2-rc.4'), 'next')
  assert.equal(defaultUpdateTag('0.17.2'), 'latest')
  assert.equal(isValidUpdateTag('next'), true)
  assert.equal(isValidUpdateTag('0.17.2-rc.4'), true)
  assert.equal(isValidUpdateTag(''), false)
  assert.equal(isValidUpdateTag('../latest'), false)
  assert.equal(selfUpdateInstallArgs('bun', '0.18.0-rc.1').join(' '), 'install -g --exact @deepseek-harness-pi/dsh-pi@0.18.0-rc.1 --ignore-scripts')
  assert.equal(selfUpdateInstallArgs('npm', '0.18.0').join(' '), 'install -g --ignore-scripts @deepseek-harness-pi/dsh-pi@0.18.0')
})

test('a source checkout reports unsupported and runs no registry command', t => {
  const root = packageFixture(t)
  mkdirSync(join(root, 'src'))
  const { calls, run } = fakeRunner(root)
  const result = selfUpdate({ root, currentVersion: '0.17.2-rc.4', run })
  expectResult(result, 'unsupported')
  assert.equal(isSourceCheckout(root), true)
  assert.match(result.kind === 'unsupported' ? result.reason : '', /source checkout/u)
  assert.deepEqual(calls, [])
})

test('checking a prerelease queries next and never installs', t => {
  const root = packageFixture(t)
  const { calls, run } = fakeRunner(root, { latestByTag: { next: '0.18.0-rc.1', latest: '0.17.2' } })
  const result = checkSelfUpdate({ root, currentVersion: '0.17.2-rc.4', run })
  expectResult(result, 'available')
  assert.deepEqual(result, { kind: 'available', currentVersion: '0.17.2-rc.4', version: '0.18.0-rc.1', tag: 'next' })
  assert.deepEqual(calls, [{ command: 'bun', args: ['pm', 'view', `${SELF_UPDATE_PACKAGE}@next`, 'version', '--json'] }])
})

test('checking a stable release queries latest', t => {
  const root = packageFixture(t, '0.17.2')
  const { calls, run } = fakeRunner(root, { latestByTag: { next: '0.18.0-rc.1', latest: '0.17.3' } })
  const result = selfUpdate({ root, currentVersion: '0.17.2', check: true, run })
  expectResult(result, 'available')
  assert.equal(result.kind === 'available' ? result.tag : '', 'latest')
  assert.equal(result.kind === 'available' ? result.version : '', '0.17.3')
  assert.equal(calls[0]?.args[2], `${SELF_UPDATE_PACKAGE}@latest`)
})

test('a current installation reports up to date without installing', t => {
  const root = packageFixture(t)
  const { calls, run } = fakeRunner(root, { latest: '0.17.2-rc.4' })
  const result = selfUpdate({ root, currentVersion: '0.17.2-rc.4', run })
  expectResult(result, 'current')
  assert.equal(calls.some(call => call.args[0] === 'install'), false)
})

test('update installs the exact target with bun and verifies the installed version', t => {
  const root = packageFixture(t)
  const { calls, run } = fakeRunner(root, { latest: '0.18.0-rc.1' })
  const result = selfUpdate({ root, currentVersion: '0.17.2-rc.4', run })
  expectResult(result, 'updated')
  assert.deepEqual(result, {
    kind: 'updated',
    currentVersion: '0.17.2-rc.4',
    version: '0.18.0-rc.1',
    tag: 'next',
    manager: 'bun',
  })
  assert.equal(installedVersion(root), '0.18.0-rc.1')
  assert.ok(calls.some(call => call.command === 'bun'
    && call.args.join(' ') === `install -g --exact ${SELF_UPDATE_PACKAGE}@0.18.0-rc.1 --ignore-scripts`))
})

test('force reinstalls the same version and an explicit channel switch allows a downgrade', t => {
  const firstRoot = packageFixture(t)
  const first = fakeRunner(firstRoot, { latest: '0.17.2-rc.4' })
  const forced = selfUpdate({ root: firstRoot, currentVersion: '0.17.2-rc.4', force: true, run: first.run })
  expectResult(forced, 'updated')
  assert.equal(first.calls.filter(call => call.args[0] === 'install').length, 1)

  const secondRoot = packageFixture(t, '0.18.0')
  const second = fakeRunner(secondRoot, { latestByTag: { next: '0.17.2-rc.9', latest: '0.18.0' } })
  const switched = selfUpdate({ root: secondRoot, currentVersion: '0.18.0', tag: 'next', run: second.run })
  expectResult(switched, 'updated')
  assert.equal(switched.kind === 'updated' ? switched.version : '', '0.17.2-rc.9')
})

test('an explicit target version skips the registry lookup', t => {
  const root = packageFixture(t)
  const { calls, run } = fakeRunner(root)
  const result = selfUpdate({ root, currentVersion: '0.17.2-rc.4', version: '0.18.0-rc.2', run })
  expectResult(result, 'updated')
  assert.equal(calls.some(call => call.args[1] === 'view'), false)
  assert.equal(installedVersion(root), '0.18.0-rc.2')
})

test('npm-owned global installs use npm and its global node_modules layout', { skip: process.platform === 'win32' }, t => {
  const root = packageFixture(t, '0.17.2-rc.4', true)
  const prefix = join(root, '..', '..', '..', '..')
  const { calls, run } = fakeRunner(root, {
    npmPrefix: prefix,
    bunBin: join(prefix, 'bun', 'bin'),
    latest: '0.18.0-rc.1',
  })
  assert.equal(resolveUpdateManager(root, process.env, run), 'npm')
  const result = selfUpdate({ root, currentVersion: '0.17.2-rc.4', run })
  expectResult(result, 'updated')
  assert.equal(result.kind === 'updated' ? result.manager : '', 'npm')
  assert.ok(calls.some(call => call.command === 'npm'
    && call.args.join(' ') === `install -g --ignore-scripts ${SELF_UPDATE_PACKAGE}@0.18.0-rc.1`))
})

test('an install that leaves a different version fails verification', t => {
  const root = packageFixture(t)
  const { run } = fakeRunner(root, { latest: '0.18.0-rc.1', writeVersion: '0.18.0-rc.0' })
  assert.throws(
    () => selfUpdate({ root, currentVersion: '0.17.2-rc.4', run }),
    /did not report the expected version 0\.18\.0-rc\.1 \(got 0\.18\.0-rc\.0\)/u,
  )
  assert.equal(installedVersion(root), '0.18.0-rc.0')
})

test('install and registry failures surface actionable errors', t => {
  const root = packageFixture(t)
  assert.throws(
    () => selfUpdate({ root, currentVersion: '0.17.2-rc.4', run: fakeRunner(root, { latest: '0.18.0-rc.1', installStatus: 2 }).run }),
    /could not install dsh-pi 0\.18\.0-rc\.1 with bun \(exit 2\)/u,
  )
  assert.throws(
    () => selfUpdate({ root, currentVersion: '0.17.2-rc.4', run: fakeRunner(root, { viewStatus: 1 }).run }),
    /could not look up the latest dsh-pi release from next: registry down/u,
  )
  assert.throws(
    () => selfUpdate({ root, currentVersion: '0.17.2-rc.4', run: fakeRunner(root, { viewError: new Error('timed out') }).run }),
    /could not look up the latest dsh-pi release: timed out/u,
  )
  assert.throws(
    () => selfUpdate({ root, currentVersion: '0.17.2-rc.4', run: fakeRunner(root, { viewRaw: 'not json' }).run }),
    /could not parse the dsh-pi release version/u,
  )
  assert.throws(
    () => selfUpdate({ root, currentVersion: '0.17.2-rc.4', run: fakeRunner(root, { latest: 'v0.18.0' }).run }),
    /not a valid version/u,
  )
  assert.throws(() => selfUpdate({ root, currentVersion: 'not-version', run: fakeRunner(root).run }), /invalid version/u)
  assert.throws(
    () => selfUpdate({ root, currentVersion: '0.17.2-rc.4', tag: '../latest', run: fakeRunner(root).run }),
    /invalid update tag/u,
  )
})

test('installedVersion tolerates missing or malformed manifests', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-self-update-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(installedVersion(dir), undefined)
  assert.equal(existsSync(join(dir, 'package.json')), false)
  writeFileSync(join(dir, 'package.json'), '{bad json')
  assert.equal(installedVersion(dir), undefined)
})
