/**
 * Resolve a file shipped at the package root from either source (`src/`) or
 * build (`lib/types/`). Tests run the TypeScript sources; production loads the
 * emitted JavaScript. Both must find `skills/`, `prompts/` and friends
 * regardless of module nesting depth.
 *
 * @module dsh-pi/shared/config/package-files
 */

import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Locate a package-relative file; relative is path below the package root, using `/` separators; returns the first existing absolute path, or undefined. */
export function findPackageFile(relative: string, start?: string): string | undefined {
  let current = start === undefined ? dirname(fileURLToPath(import.meta.url)) : resolve(start)
  for (;;) {
    const candidate = join(current, relative)
    if (existsSync(candidate)) return candidate
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  if (start !== undefined) return undefined
  const fromCwd = resolve(process.cwd(), relative)
  return existsSync(fromCwd) ? fromCwd : undefined
}
