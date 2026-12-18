import { execFileSync, spawnSync } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseAllDocuments } from 'yaml'
import { dshInvocation } from '../../bin/dsh-child.mjs'
import { pinned } from './releases.mjs'
import { planNative } from './native-merge.mjs'
import { checkNative } from './native-check.mjs'
import { runPnpm } from './sync.mjs'

export function budgets(pkg, nativeBytes, bundleBytes) {
  const values = { nativeBytes, bundleBytes, dependencies: Object.keys(pkg.dependencies).length }
  for (const [name, value] of Object.entries(values)) {
    const limit = pkg.upstreamLimits[name]
    if (!Number.isSafeInteger(limit) || value > limit) throw new Error(`${name}: ${value} exceeds budget ${limit}`)
  }
  if (Object.keys(pkg.dependencies).some(name => name.startsWith('@oh-my-pi/'))) throw new Error('Full OMP packages must stay in devDependencies')
  return values
}

export async function verifyBuild(root, pkg) {
  const docs = parseAllDocuments(await readFile(join(root, 'pnpm-lock.yaml'), 'utf8'))
  if (docs.some(doc => doc.errors.length)) throw new Error('Invalid pnpm lockfile')
  const lock = docs.at(-1).toJS().importers['.'].devDependencies
  for (const channel of ['omp', 'dsh']) {
    const { packages, current } = pinned(pkg, channel)
    for (const name of packages) {
      const installed = JSON.parse(await readFile(join(root, 'node_modules', name, 'package.json'), 'utf8'))
      if (lock[name]?.specifier !== current || lock[name].version.split('(')[0] !== current || installed.version !== current) {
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
  const node = (...args) => execFileSync(process.execPath, args, { cwd: root, stdio: 'inherit' })
  if (channel !== 'omp') {
    const expected = pinned(pkg, 'dsh').current
    const { command, args, env } = dshInvocation(['--version'])
    const actual = execFileSync(command, args, { env, encoding: 'utf8' }).trim()
    if (actual !== expected) throw new Error(`Expected DSH ${expected}, found ${actual}. Set DSH_PI_DSH or update PATH.`)
  }
  runPnpm(['run', 'build'], root)
  await verifyBuild(root, pkg)
  node('scripts/check-native.mjs')
  runPnpm(['run', 'typecheck:test'], root)
  node('scripts/check-package.mjs')
  if (channel !== 'dsh') {
    node('--import', 'tsx', '--test', ...['pty', 'terminal-layout', 'attachment-editor', 'slash-autocomplete', 'transcript-viewport', 'theme'].map(name => `test/${name}.test.ts`))
  }
  if (channel !== 'omp') {
    const cases = ['the default launcher submits a literal prompt and resumes directly in its saved workspace',
      'the real app runs a shell line without starting a model turn', 'native DSH headless handles stdin, literal arguments and JSON events',
      'native DSH headless reports a failed provider with nonzero exit', 'dsh-pi acp serves ACP sessions with the host row and saved model']
    const smoke = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', `--test-name-pattern=^(${cases.join('|')})$`, 'test/app-boot.test.ts'], {
      cwd: root, encoding: 'utf8', env: { ...process.env, DSH_PI_REQUIRE_APP_BOOT: '1' }, stdio: ['ignore', 'pipe', 'inherit'],
    })
    if (smoke.error) throw smoke.error
    console.log(smoke.stdout)
    const lines = smoke.stdout.split(/\r?\n/)
    if (smoke.status !== 0 || !lines.includes(`# pass ${cases.length}`) || !lines.includes('# skipped 0')) {
      throw new Error('Incomplete DSH host coverage')
    }
  }
}
