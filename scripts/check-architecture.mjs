#!/usr/bin/env node
/**
 * Architecture & ub-mode invariant gate for `src/`.
 *
 * Enforces:
 * 1. Zero `as any` / `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck` silencers.
 * 2. Zero core -> `src/terminal/` reverse imports outside `src/terminal/`.
 * 3. Non-regression ratchet on `as unknown as` casts across `src/`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const SRC_ROOT = join(process.cwd(), 'src')
const MAX_DOUBLE_CASTS = 12

function walkTs(dir) {
  const results = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const info = statSync(full)
    if (info.isDirectory()) results.push(...walkTs(full))
    else if (entry.endsWith('.ts')) results.push(full)
  }
  return results.sort()
}

const files = walkTs(SRC_ROOT)
const failures = []
let doubleCasts = 0

for (const file of files) {
  const rel = relative(process.cwd(), file).split(sep).join('/')
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n')
  const inTerminal = rel.startsWith('src/terminal/')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const loc = `${rel}:${i + 1}`
    if (/\bas\s+any\b/u.test(line)) failures.push(`Forbidden 'as any' at ${loc}`)
    if (/@ts-(?:ignore|expect-error|nocheck)\b/u.test(line)) failures.push(`Forbidden TS silencer at ${loc}`)
    if (/\bas\s+unknown\s+as\b/u.test(line)) doubleCasts++
    if (!inTerminal && /\bfrom\s+['"][^'"]*\/terminal(?:\/|['"])/u.test(line)) {
      failures.push(`Core-to-terminal reverse import at ${loc}: ${line.trim()}`)
    }
  }
}

if (doubleCasts > MAX_DOUBLE_CASTS) {
  failures.push(`'as unknown as' count regressed to ${doubleCasts} (ratchet max: ${MAX_DOUBLE_CASTS})`)
}

if (failures.length > 0) {
  for (const failure of failures) process.stderr.write(`FAIL: ${failure}\n`)
  process.exit(1)
}

process.stdout.write(`PASS: ${files.length} src files checked — 0 'as any', 0 TS silencers, 0 core->terminal imports, ${doubleCasts}/${MAX_DOUBLE_CASTS} double-casts\n`)
