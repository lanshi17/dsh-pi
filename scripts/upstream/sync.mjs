import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { planNative } from './native-merge.mjs'

export function runPnpm(args, cwd) {
  if (process.env.npm_execpath?.endsWith('.cjs') && process.env.npm_execpath.includes('pnpm')) {
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: 'inherit' })
  } else {
    execFileSync('pnpm', args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
  }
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

export async function sync(root, result, dryRun, resolve = runPnpm) {
  const { issues, current, target, packages, channel } = result
  if (issues.length) throw new Error(issues.join('\n'))
  const originals = new Map()
  const read = async path => {
    const text = await readFile(join(root, path), 'utf8')
    originals.set(path, text)
    return text
  }
  const pkg = JSON.parse(await read('package.json'))
  const changes = new Map()
  const report = []
  if (channel === 'omp') {
    const pin = JSON.parse(await read('native/upstream.json'))
    await planNative(root, current, current)
    await Promise.all(['native/src/lib.rs', ...pin.files.map(file => `native/src/${file}`)].map(read))
    const native = await planNative(root, current, target)
    if (native.conflicts.length) throw new Error(`Native merge conflict: ${native.conflicts.join(', ')}`)
    report.push(...native.report)
    for (const [path, text] of native.changes) changes.set(path, text)
    if (current !== target) {
      const notices = await read('THIRD_PARTY_NOTICES.md')
      const next = JSON.parse(changes.get('native/upstream.json'))
      const link = source => `[oh-my-pi ${source.version}](https://github.com/can1357/oh-my-pi/tree/${source.commit}/`
      if (!notices.includes(link(pin))) throw new Error('Native attribution differs from the recorded base')
      changes.set('THIRD_PARTY_NOTICES.md', notices.replace(link(pin), link(next)))
    }
  }
  if (current === target) return [...report, 'Already current. No files changed.']
  for (const key of packages) {
    if (pkg.devDependencies[key] !== current) throw new Error(`Pin changed for ${key}`)
    pkg.devDependencies[key] = target
  }
  changes.set('package.json', JSON.stringify(pkg, null, 2) + '\n')
  const dir = await mkdtemp(join(tmpdir(), 'dsh-upgrade-'))
  try {
    for (const path of ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml']) {
      await writeFile(join(dir, path), changes.get(path) ?? await read(path))
    }
    await resolve(['install', '--lockfile-only', '--no-frozen-lockfile', '--ignore-scripts'], dir)
    changes.set('pnpm-lock.yaml', await readFile(join(dir, 'pnpm-lock.yaml'), 'utf8'))
    if (changes.get('pnpm-lock.yaml') === originals.get('pnpm-lock.yaml')) throw new Error('Resolver did not update pnpm-lock.yaml')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  if (!dryRun) await updateFiles(root, originals, changes)
  return [...report, `${dryRun ? 'Would update' : 'Updated'} ${[...changes.keys()].join(', ')}`]
}
