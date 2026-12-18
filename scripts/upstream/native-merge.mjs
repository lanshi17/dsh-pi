import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const repository = 'can1357/oh-my-pi'
const pinPath = 'native/upstream.json'
const libPath = 'native/src/lib.rs'
const sha = /^[0-9a-f]{40}$/
const release = /^\d+\.\d+\.\d+$/
const header = (version, commit) => `//! Node-API subset of oh-my-pi v${version} (${commit}).`

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Native upstream: ${url} returned HTTP ${response.status}`)
  const body = await response.text()
  if (!body.trim()) throw new Error(`Native upstream: empty response from ${url}`)
  return body
}

async function resolveTag(version) {
  const api = `https://api.github.com/repos/${repository}/git`
  let { object } = JSON.parse(await download(`${api}/ref/tags/v${version}`))
  if (object?.type === 'tag' && sha.test(object.sha)) {
    ;({ object } = JSON.parse(await download(`${api}/tags/${object.sha}`)))
  }
  if (object?.type !== 'commit' || !sha.test(object.sha)) throw new Error(`Invalid upstream commit for OMP v${version}`)
  return object.sha
}

async function merge(dir, local, base, incoming) {
  await Promise.all([writeFile(join(dir, 'local'), local), writeFile(join(dir, 'base'), base),
    writeFile(join(dir, 'incoming'), incoming)])
  const result = spawnSync('git', ['merge-file', 'local', 'base', 'incoming'], { cwd: dir, encoding: 'utf8' })
  if (result.error) throw result.error
  // Git caps the number of conflicts at 127; negative error codes wrap above that.
  if (result.status > 0 && result.status <= 127) return null
  if (result.status !== 0) throw new Error(`git merge-file failed: ${result.stderr || result.signal}`)
  return readFile(join(dir, 'local'), 'utf8')
}

export async function planNative(root, current, target) {
  const read = path => readFile(join(root, path), 'utf8')
  const pin = JSON.parse(await read(pinPath))
  const lib = await read(libPath)
  const previous = header(current, pin.commit)
  if (!release.test(current) || !release.test(target) || pin.version !== current || !sha.test(pin.commit) ||
      pin.source !== 'crates/pi-natives/src' || !Array.isArray(pin.files) || pin.files.length !== 5 ||
      !['js.rs', 'keys.rs', 'text.rs', 'sixel.rs', 'fd.rs'].every(file => pin.files.includes(file)) ||
      lib.split(/\r?\n/, 1)[0] !== previous) {
    throw new Error(`Invalid native provenance: check ${pinPath}, ${libPath} and OMP ${current} → ${target}`)
  }

  const changes = new Map()
  const conflicts = []
  const report = [`Native base: v${current} (${pin.commit})`]
  if (current === target) return { changes, report, conflicts }

  const commit = await resolveTag(target)
  report.push(`Native target: v${target} (${commit})`)
  const dir = await mkdtemp(join(tmpdir(), 'dsh-native-'))
  try {
    for (const file of pin.files) {
      const path = `native/src/${file}`
      const source = revision => download(`https://raw.githubusercontent.com/${repository}/${revision}/${pin.source}/${file}`)
      const [base, incoming] = await Promise.all([source(pin.commit), source(commit)])
      if (incoming === base) {
        report.push(`${path}: unchanged upstream`)
        continue
      }
      const local = await read(path)
      const merged = await merge(dir, local, base, incoming)
      if (merged === null) {
        conflicts.push(path)
        report.push(`${path}: merge conflict`)
      } else if (merged !== local) {
        changes.set(path, merged)
        report.push(`${path}: merged`)
      } else {
        report.push(`${path}: already applied`)
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  if (conflicts.length) changes.clear()
  else {
    changes.set(pinPath, `${JSON.stringify({ ...pin, version: target, commit }, null, 2)}\n`)
    changes.set(libPath, header(target, commit) + lib.slice(previous.length))
  }
  return { changes, report, conflicts }
}
