import { existsSync, readFileSync, rmSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

function recordedStore(modules) {
  const file = join(modules, '.modules.yaml')
  if (!existsSync(file)) return undefined
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
  try {
    const parsed = JSON.parse(text)
    if (typeof parsed?.storeDir === 'string') return parsed.storeDir
  } catch {
    // Older package-manager metadata may be YAML instead of JSON.
  }
  const match = /^\s*storeDir:\s*(.*?)\s*$/mu.exec(text)
  if (match === null) return undefined
  return match[1].replace(/,$/u, '').trim().replace(/^(['"])(.*)\1$/u, '$2')
}

function isInside(root, path) {
  const rel = relative(root, path)
  return rel === '' || (!rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && rel !== '..' && !isAbsolute(rel))
}

/**
 * Drop a profile's installed tree when its recorded package store belongs to
 * another installation location. The package manager refuses to reuse those
 * links, so setup must reinstall from the profile's manifest and lockfile with
 * the current store.
 */
export function removeStaleProfileDependencies(dir, dataHome) {
  const modules = join(dir, 'node_modules')
  const stored = recordedStore(modules)
  if (stored === undefined || stored === '') return false
  const root = resolve(dataHome)
  const store = resolve(root, stored)
  if (isInside(root, store)) return false
  rmSync(modules, { recursive: true, force: true })
  return true
}
