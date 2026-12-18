import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { entries } from 'tar'
import ts from 'typescript'

// Inspect declarations in memory. Candidate package code never runs during diff.
async function declarations({ name, version, dist }) {
  const url = new URL(dist.tarball)
  if (url.origin !== 'https://registry.npmjs.org') throw new Error(`Unexpected tarball origin for ${name}`)
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' })
  if (!response.ok) throw new Error(`${name}@${version} tarball HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== dist.integrity) throw new Error(`Integrity mismatch for ${name}`)
  const files = new Map()
  for await (const entry of entries(bytes, { strict: true })) {
    if (entry.type === 'File' && entry.path.endsWith('.d.ts')) {
      files.set(entry.path.replace(/^package\//, ''), await entry.text())
    }
  }
  return files
}

export function apiChanges(before, after) {
  const changed = []
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(path) === after.get(path)) continue
    const surface = text => {
      const file = ts.createSourceFile(path, text ?? '', ts.ScriptTarget.Latest)
      return file.statements.filter(s => ts.isExportDeclaration(s) || ts.isExportAssignment(s) ||
        s.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)).map(s => s.getText(file))
    }
    const old = new Set(surface(before.get(path)))
    const next = new Set(surface(after.get(path)))
    for (const [prefix, from, to] of [['-', old, next], ['+', next, old]]) {
      for (const item of from) if (!to.has(item)) changed.push(`${prefix} ${path} ${item.replace(/\s+/g, ' ').slice(0, 160)}`)
    }
  }
  return changed
}

export async function diff(root, result) {
  if (result.current === result.target) return ['Already pinned to this release']
  const lines = []
  for (const name of result.packages) {
    const candidate = result.metadata.get(name)
    if (!candidate) continue
    const dir = join(root, 'node_modules', name)
    const installed = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    if (installed.version !== result.current) throw new Error(`Install the lockfile before diffing ${name}`)
    const before = new Map()
    for (const file of await readdir(dir, { recursive: true })) {
      if (file.endsWith('.d.ts') && !file.includes('node_modules')) {
        before.set(file.replaceAll('\\', '/'), await readFile(join(dir, file), 'utf8'))
      }
    }
    const after = await declarations(candidate)
    const changes = apiChanges(before, after)
    const fields = ['exports', 'engines', 'dependencies', 'peerDependencies'].filter(key => !isDeepStrictEqual(installed[key], candidate[key]))
    lines.push(`${name} — ${changes.length} export edits, manifest changes ${fields.join(', ') || 'none'}`, ...changes.slice(0, 12))
    if (changes.length > 12) lines.push(`… ${changes.length - 12} more export edits`)
  }
  return lines
}
