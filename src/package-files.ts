/**
 * Resolve a file shipped at the package root from either source (`src/`) or
 * build (`lib/types/`). Tests run the TypeScript sources; production loads
 * the emitted JavaScript. Both must find `skills/`, `prompts/` and friends.
 *
 * @module dsh-pi/package-files
 */

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Locate a package-relative file.
 * @param relative - path below the package root, using `/` separators.
 * @returns the first existing absolute path, or undefined.
 */
export function findPackageFile(relative: string): string | undefined {
  const candidates = [
    new URL(`../${relative}`, import.meta.url),
    new URL(`../../${relative}`, import.meta.url),
    resolve(process.cwd(), relative),
  ]
  for (const candidate of candidates) {
    const path = typeof candidate === 'string' ? candidate : fileURLToPath(candidate)
    if (existsSync(path)) return path
  }
  return undefined
}
