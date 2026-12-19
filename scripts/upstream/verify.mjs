import { execFileSync, spawnSync } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { dshInvocation } from '../../bin/dsh-child.mjs'
import { pinned } from './releases.mjs'
import { planNative } from './native-merge.mjs'
import { checkNative } from './native-check.mjs'
import { runBun } from './sync.mjs'

export function budgets(pkg, nativeBytes, bundleBytes) {
  const values = { nativeBytes, bundleBytes, dependencies: Object.keys(pkg.dependencies).length }
  for (const [name, value] of Object.entries(values)) {
    const limit = pkg.upstreamLimits[name]
    if (!Number.isSafeInteger(limit) || value > limit) throw new Error(`${name}: ${value} exceeds budget ${limit}`)
  }
  if (Object.keys(pkg.dependencies).some(name => name.startsWith('@oh-my-pi/'))) throw new Error('Full OMP packages must stay in devDependencies')
  return values
}

/** Bun prints the test summary on stderr; require the exact expected count. */
export function completeSmoke(stdout, stderr, count) {
  const output = `${stdout}\n${stderr}`
  return new RegExp(`^\\s*${String(count)} pass$`, 'mu').test(output) && /^\s*0 fail$/mu.test(output)
}

export async function verifyBuild(root, pkg) {
  let lock
  try {
    lock = Bun.JSONC.parse(await readFile(join(root, 'bun.lock'), 'utf8'))
  } catch (error) {
    throw new Error(`Invalid bun lockfile: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (lock?.lockfileVersion !== 2) throw new Error('Invalid bun lockfile')
  const workspace = lock.workspaces?.[''] ?? {}
  const specifiers = { ...(workspace.dependencies ?? {}), ...(workspace.devDependencies ?? {}) }
  const resolved = lock.packages ?? {}
  for (const channel of ['omp', 'dsh']) {
    const { packages, current } = pinned(pkg, channel)
    for (const name of packages) {
      const installed = JSON.parse(await readFile(join(root, 'node_modules', name, 'package.json'), 'utf8'))
      if (specifiers[name] !== current || resolved[name]?.[0] !== `${name}@${current}` || installed.version !== current) {
        throw new Error(`Lockfile or installation differs from ${name}@${current}`)
      }
    }
    if (channel === 'omp') await planNative(root, current, current)
  }
  const size = async file => (await stat(join(root, 'lib', file))).size
  console.log(budgets(pkg, await size(`dsh-tui.${process.platform}-${process.arch}.node`), await size('omp-tui.js')))
  const { required, missing } = await checkNative(root)
  if (!required.length || missing.length) throw new Error(`Native API mismatch: ${missing.join(', ') || 'no bindings detected'}`)
  console.log(`Native bindings (${required.length}): ${required.join(', ')}`)
}

export async function verify(root, pkg, channel) {
  const bun = (...args) => execFileSync(process.versions.bun !== undefined ? process.execPath : 'bun', args, { cwd: root, stdio: 'inherit' })
  if (channel !== 'omp') {
    const expected = pinned(pkg, 'dsh').current
    const { command, args, env } = dshInvocation(['--version'])
    const actual = execFileSync(command, args, { env, encoding: 'utf8' }).trim()
    if (actual !== expected) throw new Error(`Expected DSH ${expected}, found ${actual}. Set DSH_PI_DSH or update PATH.`)
  }
  runBun(['run', 'build'], root)
  await verifyBuild(root, pkg)
  bun('scripts/check-native.mjs')
  runBun(['run', 'typecheck:test'], root)
  bun('scripts/check-package.mjs')
  if (channel !== 'dsh') {
    bun('test', '--timeout', '120000', ...['pty', 'terminal-layout', 'attachment-editor', 'slash-autocomplete', 'transcript-viewport', 'theme'].map(name => `test/${name}.test.ts`))
  }
  if (channel !== 'omp') {
    const cases = ['the default launcher submits a literal prompt and resumes directly in its saved workspace',
      'the real app runs a shell line without starting a model turn', 'native DSH headless handles stdin, literal arguments and JSON events',
      'native DSH headless reports a failed provider with nonzero exit', 'dsh-pi acp serves ACP sessions with the host row and saved model']
    const bunBin = process.versions.bun !== undefined ? process.execPath : 'bun'
    const smoke = spawnSync(bunBin, ['test', '--timeout', '120000', '-t', `^(${cases.join('|')})$`, 'test/app-boot.test.ts'], {
      cwd: root, encoding: 'utf8', env: { ...process.env, DSH_PI_REQUIRE_APP_BOOT: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (smoke.error) throw smoke.error
    process.stdout.write(smoke.stdout)
    process.stderr.write(smoke.stderr)
    if (smoke.status !== 0 || !completeSmoke(smoke.stdout, smoke.stderr, cases.length)) {
      throw new Error('Incomplete DSH host coverage')
    }
  }
}
