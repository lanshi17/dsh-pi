import semver from 'semver'
import { compatibleDshVersion } from '../../bin/dsh-child.mjs'

const tui = '@oh-my-pi/pi-tui'
const natives = '@oh-my-pi/pi-natives'
const dsh = '@deepseek-ai/dsh'
const core = name => name.startsWith(`${dsh}-`)

export function pinned(pkg, channel) {
  const packages = channel === 'omp' ? [tui, natives] : Object.keys(pkg.devDependencies).filter(core)
  const current = pkg.devDependencies[packages[0]]
  if (!current || semver.valid(current) !== current || packages.some(name => pkg.devDependencies[name] !== current)) {
    throw new Error(`${channel} development packages must share one exact version`)
  }
  if (channel === 'dsh') {
    for (const [name, range] of Object.entries(pkg.peerDependencies)) {
      if (core(name) && (!packages.includes(name) || range !== pkg.engines.dsh)) throw new Error(`DSH peer mismatch: ${name}`)
    }
    if (!compatibleDshVersion(current) || !semver.satisfies(current, pkg.engines.dsh)) throw new Error(`Unsupported DSH pin ${current}`)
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
  const latest = index['dist-tags']?.latest
  if (!latest || semver.valid(latest) !== latest || !index.versions[latest]) throw new Error(`Invalid latest tag for ${name}`)
  const patch = channel === 'omp' ? semver.maxSatisfying(Object.keys(index.versions), `~${current}`) : latest
  const target = requested === 'latest' ? latest : requested ?? (patch && semver.gt(patch, current) ? patch : current)
  if (semver.valid(target) !== target || !index.versions[target]) throw new Error(`Unknown release ${name}@${target}`)
  const issues = []
  if (semver.lt(target, current)) issues.push('Downgrades require manual review')
  if (channel === 'omp') {
    if (semver.major(current) !== semver.major(target) || semver.prerelease(target)) issues.push('OMP major or prerelease requires manual migration')
  } else if (!compatibleDshVersion(target) || !semver.satisfies(target, pkg.engines.dsh)) {
    issues.push(`DSH ${target} is outside ${pkg.engines.dsh}`)
  }
  const release = index.versions[target]
  const runtime = channel === 'omp' ? 'bun' : 'node'
  const engine = release.engines?.[runtime]
  if (runtime === 'node' && engine && !semver.satisfies(process.version, engine)) issues.push(`DSH requires Node ${engine}`)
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
