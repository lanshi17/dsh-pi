import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import semver from 'semver'
import { ompDevPackages, pins } from './releases.mjs'

export function runBun(args, cwd) {
  const executable = process.versions.bun !== undefined
    ? process.execPath
    : (process.platform === 'win32' ? 'bun.exe' : 'bun')
  execFileSync(executable, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
}

export async function updateFiles(root, originals, changes) {
  const written = []
  async function replace(path, text) {
    const file = join(root, path)
    const temp = `${file}.${process.pid}.tmp`
    await writeFile(temp, text, { flag: 'wx' })
    try { await rename(temp, file) } finally { await rm(temp, { force: true }) }
  }
  try {
    for (const [path, text] of changes) {
      if (await readFile(join(root, path), 'utf8') !== originals.get(path)) throw new Error(`Concurrent edit to ${path}`)
      await replace(path, text)
      written.push(path)
    }
  } catch (error) {
    for (const path of written.reverse()) {
      if (await readFile(join(root, path), 'utf8') === changes.get(path)) await replace(path, originals.get(path))
    }
    throw error
  }
}

export async function sync(root, results, dryRun, resolve = runBun, release = false) {
  const plans = Array.isArray(results) ? results : [results]
  const issues = plans.flatMap(result => result.issues)
  if (issues.length) throw new Error(issues.join('\n'))
  const updates = plans.filter(result => result.current !== result.target)
  if (!updates.length) return ['Already current. No files changed.']
  const originals = new Map()
  const read = async path => {
    const text = await readFile(join(root, path), 'utf8')
    originals.set(path, text)
    return text
  }
  const pkg = JSON.parse(await read('package.json'))
  const changes = new Map()
  const report = []
  for (const { channel, current, target, packages } of updates) {
    const dependencies = pins(pkg, channel)
    for (const key of packages) {
      if (dependencies[key] !== current) throw new Error(`Pin changed for ${key}`)
      dependencies[key] = target
    }
    if (channel === 'omp') {
      for (const key of ompDevPackages) {
        if (pkg.devDependencies?.[key] === undefined) continue
        if (pkg.devDependencies[key] !== current) throw new Error(`Pin changed for ${key}`)
        pkg.devDependencies[key] = target
      }
    }
  }
  if (release) {
    const plugin = JSON.parse(await read('dsh-plugin.json'))
    if (plugin.version !== pkg.version || !semver.valid(pkg.version)) {
      throw new Error('Automatic releases require matching package and plugin versions')
    }
    const bumped = semver.prerelease(pkg.version)
      ? semver.inc(pkg.version, 'prerelease')
      : semver.inc(pkg.version, 'patch')
    if (bumped === null) throw new Error(`Could not bump version from ${pkg.version}`)
    pkg.version = plugin.version = bumped
    changes.set('dsh-plugin.json', JSON.stringify(plugin, null, 2) + '\n')
    report.push(`Release ${pkg.version}`)
  }
  changes.set('package.json', JSON.stringify(pkg, null, 2) + '\n')
  const dir = await mkdtemp(join(tmpdir(), 'dsh-upgrade-'))
  try {
    for (const path of ['package.json', 'bun.lock']) {
      await writeFile(join(dir, path), changes.get(path) ?? await read(path))
    }
    await resolve(['install', '--lockfile-only', '--ignore-scripts'], dir)
    changes.set('bun.lock', await readFile(join(dir, 'bun.lock'), 'utf8'))
    if (changes.get('bun.lock') === originals.get('bun.lock')) throw new Error('Resolver did not update bun.lock')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  if (!dryRun) await updateFiles(root, originals, changes)
  return [...report, `${dryRun ? 'Would update' : 'Updated'} ${[...changes.keys()].join(', ')}`]
}
