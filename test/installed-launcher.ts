import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compatibleDshVersion } from '../bin/dsh-child.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const REQUIRED_DSH_RANGE = '>=0.4.0-rc.2 <0.5.0'

/** A real launcher rooted in the temporary install. No production data-directory override. */
export function installedLauncher(dir: string): string {
  const executable = join(dir, 'bin', 'dsh-pi')
  if (!existsSync(executable)) {
    mkdirSync(dir, { recursive: true })
    cpSync(join(root, 'bin'), join(dir, 'bin'), { recursive: true })
    cpSync(join(root, 'package.json'), join(dir, 'package.json'))
    for (const path of ['lib', 'node_modules', 'scripts']) {
      symlinkSync(join(root, path), join(dir, path), process.platform === 'win32' ? 'junction' : 'dir')
    }
  }
  return executable
}

export function installedHome(dir: string) { return join(dir, 'data', 'dsh') }

interface TestDsh {
  readonly binary: string
  readonly packageDir: string
}

let testDshResolution: { ok: true; value: TestDsh } | { ok: false; reason: string } | undefined

function dshVersionOf(binary: string): string | undefined {
  const result = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 20_000 })
  if (result.error !== undefined || result.status !== 0 || typeof result.stdout !== 'string') return undefined
  return result.stdout.trim().split('\n')[0]
}

function realExecutable(binary: string): string | undefined {
  try {
    return realpathSync(binary)
  } catch {
    const lookup = spawnSync('sh', ['-c', 'command -v "$1"', 'sh', binary], { encoding: 'utf8' })
    if (lookup.status !== 0 || typeof lookup.stdout !== 'string' || lookup.stdout.trim() === '') return undefined
    try {
      return realpathSync(lookup.stdout.trim().split('\n')[0] ?? '')
    } catch {
      return undefined
    }
  }
}

function dshPackageDir(binary: string): string | undefined {
  const resolved = realExecutable(binary)
  if (resolved === undefined) return undefined
  let directory = dirname(resolved)
  for (;;) {
    const manifest = join(directory, 'package.json')
    if (existsSync(manifest)) {
      try {
        const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }
        if (parsed.name === '@deepseek-ai/dsh') return directory
      } catch {
        // An unrelated malformed manifest is not the DSH installation.
      }
    }
    const parent = dirname(directory)
    if (parent === directory) return undefined
    directory = parent
  }
}

function pathDsh(): string | undefined {
  const lookup = spawnSync('sh', ['-c', 'command -v dsh'], { encoding: 'utf8' })
  if (lookup.status !== 0 || typeof lookup.stdout !== 'string' || lookup.stdout.trim() === '') return undefined
  return lookup.stdout.trim().split('\n')[0]
}

function managedDshCandidates(): string[] {
  const roots = new Set<string>()
  const configuredHome = process.env.DSH_HOME?.trim()
  if (configuredHome !== undefined && configuredHome !== '') roots.add(join(configuredHome, 'state', 'dsh-pi-runtime'))
  roots.add(join(root, 'data', 'dsh', 'state', 'dsh-pi-runtime'))
  try {
    roots.add(join(homedir(), '.dsh', 'state', 'dsh-pi-runtime'))
  } catch {
    // A missing home directory leaves only the checkout and explicit homes.
  }
  const candidates: string[] = []
  const binName = process.platform === 'win32' ? 'dsh.cmd' : 'dsh'
  for (const dir of roots) {
    try {
      const active = readFileSync(join(dir, 'active'), 'utf8').trim()
      if (!/^dsh-[A-Za-z0-9]+$/u.test(active)) continue
      const candidate = join(dir, active, 'node_modules', '.bin', binName)
      if (existsSync(candidate)) candidates.push(candidate)
    } catch {
      // No managed runtime under this home.
    }
  }
  return candidates
}

function checkDshCandidate(binary: string): TestDsh | string {
  const version = dshVersionOf(binary)
  if (version === undefined) return `${binary} --version failed`
  if (!compatibleDshVersion(version)) {
    return `DSH ${version} at ${binary} is unsupported (required ${REQUIRED_DSH_RANGE})`
  }
  const packageDir = dshPackageDir(binary)
  if (packageDir === undefined) return `cannot locate the @deepseek-ai/dsh package for ${binary}`
  return { binary, packageDir }
}

function resolveTestDshUncached(): { ok: true; value: TestDsh } | { ok: false; reason: string } {
  const configured = process.env.DSH_PI_DSH?.trim()
  if (configured !== undefined && configured !== '') {
    const checked = checkDshCandidate(configured)
    if (typeof checked === 'string') return { ok: false, reason: `DSH_PI_DSH: ${checked}` }
    return { ok: true, value: checked }
  }
  const candidates = [pathDsh(), ...managedDshCandidates()].filter((value): value is string => value !== undefined)
  const problems: string[] = []
  for (const candidate of candidates) {
    const checked = checkDshCandidate(candidate)
    if (typeof checked !== 'string') return { ok: true, value: checked }
    problems.push(checked)
  }
  return {
    ok: false,
    reason: problems.length === 0
      ? `cannot locate an installed DSH executable (required ${REQUIRED_DSH_RANGE})`
      : `no compatible DSH runtime (required ${REQUIRED_DSH_RANGE}): ${problems.join('; ')}`,
  }
}

function resolveTestDsh(): TestDsh {
  testDshResolution ??= resolveTestDshUncached()
  if (!testDshResolution.ok) throw new Error(testDshResolution.reason)
  return testDshResolution.value
}

/** Why app-boot cannot select a compatible DSH runtime, or undefined when it can. */
export function testDshFailureReason(): string | undefined {
  try {
    resolveTestDsh()
    return undefined
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/**
 * Build a private DSH installation whose install anchor contains no
 * `@deepseek-harness-pi/dsh-pi`. DSH resolves bundles from its installation
 * before the profile, so a globally installed copy of dsh-pi would otherwise
 * shadow the checkout these tests are meant to exercise.
 */
export function isolatedDshEnv(dir: string, options: { shadowBundle?: string } = {}): { DSH_PI_DSH: string, PATH: string } {
  const runtime = join(dir, 'isolated-dsh')
  const pkg = join(runtime, 'node_modules', '@deepseek-ai', 'dsh')
  const script = join(pkg, 'lib', 'bin.js')
  if (!existsSync(script)) {
    const source = resolveTestDsh().packageDir
    const globalModules = dirname(dirname(source))
    const modules = join(runtime, 'node_modules')
    mkdirSync(join(modules, '@deepseek-ai'), { recursive: true })
    for (const entry of readdirSync(globalModules, { withFileTypes: true })) {
      if (entry.name === '@deepseek-ai' || entry.name === '@deepseek-harness-pi' || entry.name.startsWith('.')) continue
      symlinkSync(join(globalModules, entry.name), join(modules, entry.name))
    }
    for (const entry of readdirSync(join(globalModules, '@deepseek-ai'))) {
      if (entry === 'dsh') continue
      symlinkSync(join(globalModules, '@deepseek-ai', entry), join(modules, '@deepseek-ai', entry))
    }
    mkdirSync(join(pkg, 'lib'), { recursive: true })
    cpSync(join(source, 'lib'), join(pkg, 'lib'), { recursive: true })
    cpSync(join(source, 'package.json'), join(pkg, 'package.json'))
    if (existsSync(join(source, 'node_modules'))) symlinkSync(join(source, 'node_modules'), join(pkg, 'node_modules'))
    chmodSync(script, 0o755)
    mkdirSync(join(runtime, 'bin'), { recursive: true })
    symlinkSync(script, join(runtime, 'bin', 'dsh'))
  }
  if (options.shadowBundle !== undefined) {
    const scope = join(runtime, 'node_modules', '@deepseek-harness-pi')
    mkdirSync(scope, { recursive: true })
    const shadow = join(scope, 'dsh-pi')
    if (!existsSync(shadow)) symlinkSync(options.shadowBundle, shadow, process.platform === 'win32' ? 'junction' : 'dir')
  }
  return { DSH_PI_DSH: script, PATH: `${join(runtime, 'bin')}:${process.env.PATH ?? ''}` }
}
