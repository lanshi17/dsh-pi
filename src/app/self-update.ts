/**
 * Self-update for the installed `@deepseek-harness-pi/dsh-pi` package.
 *
 * The update check and install use the user's package manager configuration:
 * `bun pm view` reads the latest release for the selected dist-tag, and the
 * package manager that owns the installation performs the global install.
 * Source checkouts update through git and are refused rather than replaced.
 *
 * @module dsh-pi/self-update
 */

import { spawnSync, type StdioOptions } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

/** Published package name of dsh-pi. */
export const SELF_UPDATE_PACKAGE = '@deepseek-harness-pi/dsh-pi'

/** Package manager that owns the active installation. */
export type UpdateManager = 'bun' | 'npm'

/** Captured command result, matching the subset of `spawnSync` this module uses. */
export interface UpdateRunResult {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
  readonly error?: Error
}

/** Options passed to an updater command. */
export interface UpdateRunOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly stdio?: StdioOptions
  readonly timeout?: number
}

/** Command runner seam; tests inject deterministic responses. */
export type UpdateRunner = (
  command: string,
  args: readonly string[],
  options?: UpdateRunOptions,
) => UpdateRunResult

/** Input for one self-update check or install. */
export interface SelfUpdateOptions {
  /** Package root of the running installation. */
  readonly root: string
  /** Currently running package version. */
  readonly currentVersion: string
  /** Report an available update without installing it. */
  readonly check?: boolean
  /** Reinstall the selected release even when it is not newer. */
  readonly force?: boolean
  /** Dist-tag or exact version to resolve; defaults to `next` for prereleases and `latest` otherwise. */
  readonly tag?: string
  /** Exact version to install without another registry lookup (used by a checked handoff). */
  readonly version?: string
  /** Environment for registry and package-manager commands. */
  readonly env?: NodeJS.ProcessEnv
  /** Registry lookup timeout in milliseconds. */
  readonly timeoutMs?: number
  /** Package install timeout in milliseconds. */
  readonly installTimeoutMs?: number
  /** Injectable command runner. */
  readonly run?: UpdateRunner
}

/** Outcome of a self-update check or install. */
export type SelfUpdateResult =
  | { readonly kind: 'current'; readonly currentVersion: string; readonly version: string; readonly tag: string }
  | { readonly kind: 'available'; readonly currentVersion: string; readonly version: string; readonly tag: string }
  | {
    readonly kind: 'updated'
    readonly currentVersion: string
    readonly version: string
    readonly tag: string
    readonly manager: UpdateManager
  }
  | { readonly kind: 'unsupported'; readonly currentVersion: string; readonly reason: string }

interface ParsedVersion {
  readonly main: readonly [number, number, number]
  readonly prerelease?: readonly string[]
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u
const TAG = /^[0-9A-Za-z][0-9A-Za-z._-]*$/u

function parseVersion(version: string): ParsedVersion | undefined {
  const match = SEMVER.exec(version)
  if (match === null) return undefined
  return {
    main: [Number(match[1]), Number(match[2]), Number(match[3])],
    ...(match[4] === undefined ? {} : { prerelease: match[4].split('.') }),
  }
}

/** Whether `version` is a complete SemVer version. */
export function isValidVersion(version: string): boolean {
  return parseVersion(version) !== undefined
}

/**
 * Compare two SemVer versions, including prerelease precedence.
 * Build metadata is ignored.
 */
export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === undefined || b === undefined) {
    throw new Error(`cannot compare non-SemVer versions ${JSON.stringify(left)} and ${JSON.stringify(right)}`)
  }
  for (let index = 0; index < 3; index += 1) {
    const l = a.main[index] ?? 0
    const r = b.main[index] ?? 0
    if (l !== r) return l < r ? -1 : 1
  }
  if (a.prerelease === undefined && b.prerelease === undefined) return 0
  if (a.prerelease === undefined) return 1
  if (b.prerelease === undefined) return -1
  const length = Math.max(a.prerelease.length, b.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const l = a.prerelease[index]
    const r = b.prerelease[index]
    if (l === undefined) return -1
    if (r === undefined) return 1
    const lNumeric = /^\d+$/u.test(l)
    const rNumeric = /^\d+$/u.test(r)
    if (lNumeric && rNumeric) {
      const difference = Number(l) - Number(r)
      if (difference !== 0) return difference < 0 ? -1 : 1
      continue
    }
    if (lNumeric !== rNumeric) return lNumeric ? -1 : 1
    if (l !== r) return l < r ? -1 : 1
  }
  return 0
}

/** Dist-tag followed by an installation: prereleases track `next`, stables track `latest`. */
export function defaultUpdateTag(version: string): 'latest' | 'next' {
  return parseVersion(version)?.prerelease === undefined ? 'latest' : 'next'
}

/** Whether a typed dist-tag or exact version is safe to pass to the registry lookup. */
export function isValidUpdateTag(tag: string): boolean {
  return TAG.test(tag)
}

/** Whether `root` is a source checkout that updates through git instead of npm. */
export function isSourceCheckout(root: string): boolean {
  return existsSync(join(root, 'src'))
}

function realDirectory(path: string): string | undefined {
  try {
    return realpathSync.native(path)
  } catch {
    return undefined
  }
}

function packageNodeModules(root: string): string | undefined {
  const resolved = realDirectory(root) ?? resolve(root)
  const parts = resolved.split(sep)
  const index = parts.lastIndexOf('node_modules')
  return index >= 0 ? parts.slice(0, index + 1).join(sep) : undefined
}

function probeNodeModules(
  manager: UpdateManager,
  nodeModules: string | undefined,
  env: NodeJS.ProcessEnv,
  run: UpdateRunner,
): boolean {
  if (nodeModules === undefined) return false
  const args = manager === 'bun' ? ['pm', 'bin', '-g'] : ['prefix', '-g']
  const probe = run(manager, args, {
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 5_000,
  })
  if (probe.error !== undefined || probe.status !== 0) return false
  const where = probe.stdout.trim()
  if (where === '') return false
  const prefixes = manager === 'bun'
    ? [
      join(dirname(where), 'lib', 'node_modules'),
      join(dirname(where), 'install', 'global', 'node_modules'),
      ...(process.platform === 'win32' ? [join(dirname(where), 'node_modules')] : []),
    ]
    : [
      process.platform === 'win32' ? join(where, 'node_modules') : join(where, 'lib', 'node_modules'),
    ]
  return prefixes.some(prefix => realDirectory(prefix) === nodeModules)
}

/**
 * Resolve which package manager owns the global installation at `root`.
 * Probes both managers' global roots and defaults to bun when neither matches.
 */
export function resolveUpdateManager(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
  run: UpdateRunner = defaultRunner,
): UpdateManager {
  const nodeModules = packageNodeModules(root)
  if (probeNodeModules('bun', nodeModules, env, run)) return 'bun'
  if (probeNodeModules('npm', nodeModules, env, run)) return 'npm'
  const resolved = realDirectory(root) ?? resolve(root)
  if (resolved.split(sep).includes('.bun')) return 'bun'
  return 'bun'
}

function defaultRunner(command: string, args: readonly string[], options: UpdateRunOptions = {}): UpdateRunResult {
  const result = spawnSync(command, [...args], {
    env: options.env,
    encoding: 'utf8',
    stdio: options.stdio ?? 'inherit',
    timeout: options.timeout,
    shell: process.platform === 'win32',
  })
  const stdout = typeof result.stdout === 'string' ? result.stdout : ''
  const stderr = typeof result.stderr === 'string' ? result.stderr : ''
  return {
    status: result.status,
    stdout,
    stderr,
    ...(result.error === undefined ? {} : { error: result.error }),
  }
}

function lookupVersion(
  tag: string,
  env: NodeJS.ProcessEnv,
  run: UpdateRunner,
  timeoutMs: number | undefined,
): string {
  const result = run('bun', ['pm', 'view', `${SELF_UPDATE_PACKAGE}@${tag}`, 'version', '--json'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
  })
  if (result.error !== undefined) throw new Error(`could not look up the latest dsh-pi release: ${result.error.message}`)
  if (result.status !== 0) {
    const detail = result.stderr.trim()
    throw new Error(`could not look up the latest dsh-pi release from ${tag}${detail === '' ? '' : `: ${detail}`}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(result.stdout.trim())
  } catch {
    throw new Error(`could not parse the dsh-pi release version returned for ${tag}`)
  }
  const target = Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed
  if (typeof target !== 'string' || !isValidVersion(target)) {
    throw new Error(`registry returned dsh-pi ${JSON.stringify(target)}, not a valid version`)
  }
  return target
}

/** The installed package.json version under `root`, or undefined when unreadable. */
export function installedVersion(root: string): string | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : undefined
  } catch {
    return undefined
  }
}

/**
 * Global install arguments for the owning package manager.
 * The target version is exact so a moving dist-tag cannot change mid-install.
 */
export function selfUpdateInstallArgs(manager: UpdateManager, version: string): string[] {
  const spec = `${SELF_UPDATE_PACKAGE}@${version}`
  return manager === 'bun'
    ? ['install', '-g', '--exact', spec, '--ignore-scripts']
    : ['install', '-g', '--ignore-scripts', spec]
}

function installVersion(
  manager: UpdateManager,
  version: string,
  root: string,
  env: NodeJS.ProcessEnv,
  run: UpdateRunner,
  timeoutMs: number | undefined,
): void {
  const result = run(manager, selfUpdateInstallArgs(manager, version), {
    env,
    stdio: 'inherit',
    ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
  })
  if (result.error !== undefined) {
    throw new Error(`could not install dsh-pi ${version} with ${manager}: ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`could not install dsh-pi ${version} with ${manager} (exit ${result.status ?? 'unknown'})`)
  }
  const installed = installedVersion(root)
  if (installed !== version) {
    throw new Error(`installed dsh-pi did not report the expected version ${version} (got ${installed ?? 'no version'})`)
  }
}

/**
 * Check for or install a newer dsh-pi release.
 * Installs use the package manager owning `root`; source checkouts return
 * `{ kind: 'unsupported' }` and stay under git.
 */
export function selfUpdate(options: SelfUpdateOptions): SelfUpdateResult {
  const env = options.env ?? process.env
  const run = options.run ?? defaultRunner
  const root = resolve(options.root)
  const currentVersion = options.currentVersion
  if (!isValidVersion(currentVersion)) {
    throw new Error(`dsh-pi reported invalid version ${JSON.stringify(currentVersion)}`)
  }
  const tag = options.tag ?? defaultUpdateTag(currentVersion)
  if (!isValidUpdateTag(tag)) throw new Error(`invalid update tag ${JSON.stringify(tag)}`)
  if (isSourceCheckout(root)) {
    return {
      kind: 'unsupported',
      currentVersion,
      reason: `dsh-pi at ${root} is a source checkout; update it with git pull, bun install and bun run build.`,
    }
  }
  const version = options.version === undefined
    ? lookupVersion(tag, env, run, options.timeoutMs)
    : options.version
  if (!isValidVersion(version)) throw new Error(`invalid target dsh-pi version ${JSON.stringify(version)}`)
  const switching = options.tag !== undefined && tag !== defaultUpdateTag(currentVersion)
  const comparison = compareVersions(version, currentVersion)
  if (!options.force && !switching && comparison <= 0) {
    return { kind: 'current', currentVersion, version, tag }
  }
  if (options.check) return { kind: 'available', currentVersion, version, tag }
  const manager = resolveUpdateManager(root, env, run)
  installVersion(manager, version, root, env, run, options.installTimeoutMs)
  return { kind: 'updated', currentVersion, version, tag, manager }
}

/**
 * Check for a newer dsh-pi release without installing it.
 * Transport, registry and version errors throw; source checkouts answer
 * `{ kind: 'unsupported' }`.
 */
export function checkSelfUpdate(options: Omit<SelfUpdateOptions, 'check' | 'force'>): SelfUpdateResult {
  return selfUpdate({ ...options, check: true })
}
