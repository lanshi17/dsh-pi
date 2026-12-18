/**
 * `/marketplace`: the profile's plugin packages.
 *
 * oh-my-pi's marketplace manages sources, discovery and upgrades. dsh-pi's
 * unit of extension is a DSH profile bundle, so the honest subset is the
 * profile's `package.json`: list what is installed, and add or remove one npm
 * package through the host's own `dsh plugin --profile … add|remove` path
 * (the package manager inside the profile). Installs and removals are confirmed first and
 * only take effect after a restart.
 *
 * @module dsh-pi/terminal/chat/marketplace
 */

import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import { homeDirectory } from '../../utils.js'
import type { PanelRow } from '../pi.ts'

/** The profile this product boots. */
export const PROFILE_NAME = 'dsh-pi'

/** Bound on one install/remove command. */
export const MARKETPLACE_TIMEOUT_MS = 180_000

/** Longest package spec accepted. */
export const MAX_PACKAGE_SPEC_CHARS = 214

/** One installed package. */
export interface ProfilePackage {
  readonly name: string
  readonly version: string
}

/** The profile's package facts. */
export interface ProfilePackages {
  readonly path: string
  readonly dependencies: readonly ProfilePackage[]
  readonly bundles: readonly string[]
}

/** One parsed `/marketplace` request. */
export type MarketplaceRequest =
  | { readonly verb: 'list' }
  | { readonly verb: 'install', readonly spec: string }
  | { readonly verb: 'remove', readonly spec: string }
  | { readonly verb: 'search', readonly text: string }
  | { readonly verb: 'indexes' }
  | { readonly verb: 'add-index', readonly url: string }
  | { readonly verb: 'remove-index', readonly url: string }
  | { readonly error: string }

/** `$DSH_HOME`, matching the launcher and dsh's own default. */
export function dshHome(home: string = homeDirectory(), env: NodeJS.ProcessEnv = process.env): string {
  const configured = env['DSH_HOME']
  return configured !== undefined && configured.trim() !== '' ? configured : join(home, '.dsh')
}

/** The profile directory. */
export function profileDir(home: string = homeDirectory(), env: NodeJS.ProcessEnv = process.env, profile = PROFILE_NAME): string {
  return join(dshHome(home, env), 'profiles', profile)
}

/** The profile's package.json path. */
export function profilePackagePath(home: string = homeDirectory(), env: NodeJS.ProcessEnv = process.env, profile = PROFILE_NAME): string {
  return join(profileDir(home, env, profile), 'package.json')
}

/**
 * Read the profile's declared packages, tolerating absence and corruption.
 * @param path - profile package.json path.
 * @returns dependencies and declared bundles; empty when unreadable.
 */
export function readProfilePackages(path: string): ProfilePackages {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return { path, dependencies: [], bundles: [] }
  }
  const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {}
  const dependencies: ProfilePackage[] = []
  const rawDeps = record['dependencies']
  if (typeof rawDeps === 'object' && rawDeps !== null) {
    for (const [name, version] of Object.entries(rawDeps as Record<string, unknown>)) {
      dependencies.push({ name, version: typeof version === 'string' ? version : 'unknown' })
    }
  }
  dependencies.sort((left, right) => left.name.localeCompare(right.name))
  const bundles: string[] = []
  const profile = record['dsh']
  const profileRecord = typeof profile === 'object' && profile !== null ? profile as Record<string, unknown> : undefined
  const profileBundles = profileRecord?.['profile']
  const bundleRecord = typeof profileBundles === 'object' && profileBundles !== null ? profileBundles as Record<string, unknown> : undefined
  const rawBundles = bundleRecord?.['bundles']
  if (Array.isArray(rawBundles)) {
    for (const bundle of rawBundles) if (typeof bundle === 'string') bundles.push(bundle)
  }
  return { path, dependencies, bundles }
}

/** Whether one string is a safe marketplace index URL (`add` requires HTTPS or loopback HTTP). */
function isValidIndexUrl(value: string, allowRemoteHttp = false): boolean {
  const parsed = URL.parse(value)
  if (parsed === null || parsed.username !== '' || parsed.password !== '' || parsed.hash !== '') return false
  if (parsed.protocol === 'https:') return true
  if (parsed.protocol === 'http:') {
    if (allowRemoteHttp) return true
    return ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname.toLowerCase())
  }
  return false
}

/** Whether one string looks like an npm package spec without CLI flag or traversal prefixes. */
export function isValidPackageSpec(value: string): boolean {
  if (value.length === 0 || value.length > MAX_PACKAGE_SPEC_CHARS) return false
  if (/[\u0000-\u001f\u007f]/u.test(value)) return false
  // Shell-free execFile, but keep the spec unambiguous: no shell operators,
  // leading option dashes, or relative traversal segments.
  if (/[;&|`$(){}'"\\]/u.test(value)) return false
  if (value.startsWith('-') || value.startsWith('.') || value.includes('..')) return false
  return /^(?:@[A-Za-z0-9][A-Za-z0-9._~-]*\/)?[A-Za-z0-9][A-Za-z0-9._~-]*(?:@[A-Za-z0-9.^~<>=* -]+)?$/u.test(value)
}

/**
 * Parse `/marketplace` arguments.
 * @param rawInput - text after the command.
 * @returns the request, or a usage error.
 */
export function parseMarketplaceRequest(rawInput: string): MarketplaceRequest {
  const tokens = rawInput.trim().split(/\s+/u).filter(token => token !== '')
  const verb = (tokens[0] ?? '').toLowerCase()
  if (verb === '' || verb === 'list' || verb === 'installed') {
    if (tokens.length > 1) return { error: 'Usage: /marketplace [list|install <package>|remove <package>]' }
    return { verb: 'list' }
  }
  if (verb === 'install' || verb === 'add') {
    const spec = tokens.slice(1).join(' ')
    if (verb === 'add' && spec.includes('://')) {
      return isValidIndexUrl(spec, false) ? { verb: 'add-index', url: spec } : { error: `Not a valid https (or loopback http) index URL: "${spec}".` }
    }
    if (spec === '') return { error: 'Usage: /marketplace install <package>' }
    if (!isValidPackageSpec(spec)) return { error: `Not an npm package spec: "${spec}".` }
    return { verb: 'install', spec }
  }
  if (verb === 'remove' || verb === 'uninstall') {
    const spec = tokens.slice(1).join(' ')
    if (verb === 'remove' && spec.includes('://')) {
      return isValidIndexUrl(spec, true) ? { verb: 'remove-index', url: spec } : { error: `Not an http(s) index URL: "${spec}".` }
    }
    if (spec === '') return { error: 'Usage: /marketplace remove <package>' }
    if (!isValidPackageSpec(spec)) return { error: `Not an npm package spec: "${spec}".` }
    return { verb: 'remove', spec }
  }
  if (verb === 'search' || verb === 'discover') {
    const text = tokens.slice(1).join(' ')
    if (text === '') return { error: 'Usage: /marketplace search <text>' }
    return { verb: 'search', text }
  }
  if (verb === 'indexes' || verb === 'sources') {
    if (tokens.length > 1) return { error: 'Usage: /marketplace indexes' }
    return { verb: 'indexes' }
  }
  if (verb === 'upgrade') {
    return { error: '/upgrade is not ported: dsh-pi installs profile bundles by exact npm spec, without a marketplace catalog.' }
  }
  return { error: `Unknown /marketplace subcommand "${tokens[0] ?? ''}". Usage: /marketplace [list|install <package>|remove <package>]` }
}

/** The host command that adds one package to the profile. */
export function profileCommand(profile: string, verb: 'add' | 'remove', spec: string): { readonly command: string, readonly args: readonly string[] } {
  return {
    command: process.env['DSH_BIN']?.trim() || 'dsh',
    args: ['plugin', '--profile', profile, verb, spec],
  }
}

/** Result of one profile command. */
export interface ProfileCommandResult {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  readonly error?: string
}

/** Runs one profile command; injected so tests never install anything. */
export type ProfileCommandRunner = (command: string, args: readonly string[]) => Promise<ProfileCommandResult>

/**
 * The production runner: the host CLI, scrubbed environment, bounded output.
 * @returns the runner used by `/marketplace`.
 */
export function createProfileCommandRunner(): ProfileCommandRunner {
  return (command, args) => new Promise<ProfileCommandResult>((resolve) => {
    execFile(command, [...args], {
      timeout: MARKETPLACE_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      env: scrubbedParentEnv(),
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error === null) {
        resolve({ code: 0, stdout, stderr })
        return
      }
      const code = (error as { readonly code?: unknown }).code
      resolve({
        code: typeof code === 'number' ? code : null,
        stdout,
        stderr,
        error: typeof code === 'number' ? undefined : error.message,
      })
    })
  })
}

/**
 * Rows for the installed-package panel.
 * @param packages - profile facts.
 * @returns one row per dependency plus the declared bundles.
 */
export function marketplaceRows(packages: ProfilePackages): PanelRow[] {
  const rows: PanelRow[] = [
    { text: `Profile  ${packages.path}`, tone: 'dim', selectable: false },
    { text: '', selectable: false },
    { text: 'Packages', tone: 'accent', bold: true, selectable: false },
  ]
  if (packages.dependencies.length === 0) {
    rows.push({ text: '  none declared', tone: 'dim', selectable: false })
  } else {
    for (const dependency of packages.dependencies) {
      rows.push({ text: `  ${dependency.name}  ${dependency.version}`, selectable: false })
    }
  }
  rows.push({ text: '', selectable: false }, { text: 'Bundles', tone: 'accent', bold: true, selectable: false })
  if (packages.bundles.length === 0) {
    rows.push({ text: '  none declared', tone: 'dim', selectable: false })
  } else {
    for (const bundle of packages.bundles) rows.push({ text: `  ${bundle}`, tone: 'dim', selectable: false })
  }
  rows.push(
    { text: '', selectable: false },
    { text: 'Install or remove a package with /marketplace install|remove <pkg>; restart dsh-pi to load it.', tone: 'dim', selectable: false },
  )
  return rows
}

/** One-line outcome for an install/remove command. */
export function profileCommandReport(verb: 'install' | 'remove', spec: string, result: ProfileCommandResult): string {
  if (result.error !== undefined) return `Could not run the profile command: ${result.error}`
  if (result.code !== 0) {
    const detail = (result.stderr.trim() || result.stdout.trim()).slice(0, 500)
    return `${verb === 'install' ? 'Install' : 'Removal'} failed (exit ${String(result.code ?? 'null')})${detail === '' ? '.' : `: ${detail}`}`
  }
  return verb === 'install'
    ? `Installed ${spec} into the dsh-pi profile. Restart dsh-pi to load it.`
    : `Removed ${spec} from the dsh-pi profile. Restart dsh-pi to unload it.`
}
