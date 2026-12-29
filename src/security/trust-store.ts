/**
 * Shared SHA-256 file-trust persistence for repository-local hooks and custom tools.
 * @module dsh-pi/trust-store
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { writeAtomic } from '../shared/config/data-paths.js'
import { isRecord } from '../shared/contracts/guards.js'

/** SHA-256 hex digest of UTF-8 file text. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Read a `{ version: 1, files: Record<string, string> }` trust store; returns empty on missing/corrupt file. */
export function readTrustFile(filePath: string): Record<string, string> {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return {}
  }
  const files = isRecord(parsed) ? parsed['files'] : undefined
  if (!isRecord(files)) return {}
  const trust: Record<string, string> = {}
  for (const [path, hash] of Object.entries(files)) {
    if (typeof hash === 'string') trust[path] = hash
  }
  return trust
}

/** Atomically write a `{ version: 1, files }` trust store. */
export function writeTrustFile(filePath: string, files: Readonly<Record<string, string>>): void {
  writeAtomic(filePath, `${JSON.stringify({ version: 1, files }, null, 2)}\n`)
}
