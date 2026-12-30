import { execFileSync } from 'node:child_process'
import semver from 'semver'
import { compatibleDshVersion } from '../../bin/dsh-child.mjs'

const tui = '@oh-my-pi/pi-tui'
const natives = '@oh-my-pi/pi-natives'
const codingAgent = '@oh-my-pi/pi-coding-agent'
const dsh = '@deepseek-ai/dsh'
const core = name => name.startsWith(`${dsh}-`)

/** Optional same-version devDependencies bundled into the OMP compatibility entry. */
export const ompDevPackages = [codingAgent]

export function pins(pkg, channel) {
  return channel === 'omp' ? pkg.dependencies : pkg.devDependencies
}

export function pinned(pkg, channel) {
  const dependencies = pins(pkg, channel)
  const packages = channel === 'omp' ? [tui, natives] : Object.keys(pkg.devDependencies).filter(core)
  const current = dependencies[packages[0]]
  if (!current || semver.valid(current) !== current || packages.some(name => dependencies[name] !== current)) {
    throw new Error(`${channel} packages must share one exact version`)
  }
  if (channel === 'omp' && (!pkg.upstreamLimits.ompRange || !semver.satisfies(current, pkg.upstreamLimits.ompRange))) {
    throw new Error(`Unsupported OMP pin ${current}`)
  }
  if (channel === 'omp') {
    for (const name of ompDevPackages) {
      const dev = pkg.devDependencies?.[name]
      if (dev !== undefined && dev !== current) throw new Error(`OMP devDependency ${name}@${dev} must match ${current}`)
    }
  }
  if (channel === 'dsh') {
    for (const [name, range] of Object.entries(pkg.peerDependencies)) {
      if (core(name) && (!packages.includes(name) || range !== pkg.engines.dsh)) throw new Error(`DSH peer mismatch: ${name}`)
    }
    if (!compatibleDshVersion(current) || !semver.satisfies(current, pkg.engines.dsh, { includePrerelease: true })) {
      throw new Error(`Unsupported DSH pin ${current}`)
    }
  }
  return { current, packages }
}

export async function registry(name, version) {
  const url = `https://registry.npmjs.org/${name.replace('/', '%2f')}${version ? `/${version}` : ''}`
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`${name}@${version ?? 'metadata'}: HTTP ${response.status}`)
  const data = await response.json()
  if (data.name !== name || (version && data.version !== version)) throw new Error(`Unexpected npm metadata for ${name}`)
  return data
}

export async function plan(pkg, channel, requested, lookup = registry) {
  const { current, packages } = pinned(pkg, channel)
  const name = channel === 'omp' ? tui : dsh
  const index = await lookup(name)
  const range = channel === 'omp' ? pkg.upstreamLimits.ompRange : pkg.engines.dsh
  let latest
  let candidate
  if (channel === 'omp') {
    latest = index['dist-tags']?.latest
    if (!latest || semver.valid(latest) !== latest || !index.versions[latest]) throw new Error(`Invalid latest tag for ${name}`)
    // A new major on latest must not starve updates on the supported line.
    const eligible = Object.keys(index.versions).filter(version =>
      semver.valid(version) && semver.lte(version, latest) && !index.versions[version].deprecated &&
      !semver.prerelease(version))
    candidate = semver.maxSatisfying(eligible, range)
  } else {
    // The preview channel follows the supported prerelease line rather than
    // the registry's stable `latest` tag, which may still be on 0.3.x.
    const eligible = Object.keys(index.versions).filter(version =>
      semver.valid(version) && !index.versions[version].deprecated && compatibleDshVersion(version))
    candidate = semver.maxSatisfying(eligible, range, { includePrerelease: true })
    latest = candidate ?? index['dist-tags']?.latest
  }
  const target = requested === 'latest'
    ? (channel === 'omp' ? latest : (candidate ?? latest))
    : requested ?? (candidate && semver.gt(candidate, current) ? candidate : current)
  if (semver.valid(target) !== target || !index.versions[target]) throw new Error(`Unknown release ${name}@${target}`)
  const issues = []
  if (semver.lt(target, current)) issues.push('Downgrades require manual review')
  if (channel === 'omp') {
    if (!semver.satisfies(target, range) || semver.prerelease(target)) issues.push(`OMP ${target} is outside the stable range ${range}`)
  } else if (!compatibleDshVersion(target) || !semver.satisfies(target, pkg.engines.dsh, { includePrerelease: true })) {
    issues.push(`DSH ${target} is outside ${pkg.engines.dsh}`)
  }
  const release = index.versions[target]
  const runtime = channel === 'omp' ? 'bun' : 'node'
  const engine = release.engines?.[runtime]
  if (engine) {
    // Bun's process.version describes its Node compatibility, not DSH's executable.
    const actual = runtime === 'node' ? execFileSync('node', ['--version'], { encoding: 'utf8' }).trim() : process.versions.bun
    if (actual && !semver.satisfies(actual, engine)) issues.push(`${channel} requires ${runtime} ${engine} (found ${actual})`)
  }
  if (release.deprecated) issues.push(`${name}@${target} is deprecated`)
  const metadata = new Map([[name, release]])
  // DSH subpackages have independent latest tags. Only the CLI release is authoritative.
  if (!issues.length || requested) {
    await Promise.all(packages.filter(key => key !== name).map(async key => {
      const data = await lookup(key, target)
      if (data.version !== target || data.deprecated) throw new Error(`Unavailable package ${key}@${target}`)
      metadata.set(key, data)
    }))
    if (channel === 'omp' && release.dependencies?.[natives] !== target) issues.push('OMP TUI and native package versions diverge')
    if (channel === 'dsh') {
      for (const [key, spec] of Object.entries(release.dependencies ?? {})) {
        if (core(key) && !semver.satisfies(target, spec)) issues.push(`${key}@${spec} does not match the CLI`)
      }
    }
  }
  return { channel, current, latest, target, packages, issues, runtime, engine, metadata }
}
