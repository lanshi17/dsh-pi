/**
 * Package version for `/dsh status`, read from the shipped manifest once.
 *
 * @module dsh-pi/version
 */

import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { findPackageFile } from './package-files.js'

let cached: string | undefined

/** Read the package version; returns the `package.json` version, or `0.0.0` when the file is unavailable. */
export function pluginVersion(root?: string): string {
  if (cached !== undefined) return cached
  const path = findPackageFile('package.json', root)
  if (path === undefined) {
    cached = '0.0.0'
    return cached
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown }
    cached = typeof parsed.version === 'string' && parsed.version !== '' ? parsed.version : '0.0.0'
  } catch {
    cached = '0.0.0'
  }
  return cached
}

/** Locate the package root that owns the running plugin; returns the directory containing package.json, or undefined when unavailable. */
export function pluginRoot(root?: string): string | undefined {
  const path = findPackageFile('package.json', root)
  return path === undefined ? undefined : dirname(path)
}
