#!/usr/bin/env bun
/**
 * Architecture & ub-mode invariant gate for `src/`.
 *
 * Enforces:
 * 1. Zero `as any` / `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck` silencers.
 * 2. Zero core -> `src/terminal/` reverse imports outside `src/terminal/`.
 * 3. Terminal row imports outside itself only from `src/shared/`; host feature
 *    access goes through the bridges declared in
 *    `src/shared/contracts/events.ts` and implemented in
 *    `src/app/terminal-bridges.ts`.
 * 4. `src/shared/` is a leaf kernel: its modules import only `src/shared/`.
 * 5. `src/terminal/core/` and `src/terminal/components/` stay below the
 *    feature controllers: core imports core/shared/extension types; components
 *    import components/core/shared/extension types.
 * 6. `src/terminal/app/` is a composition root: no other terminal layer imports
 *    it; only the entry/facade modules may import each other's upstream wiring.
 * 7. Host domain boundaries: `providers` never import `tools`; `security`
 *    never imports `providers` or `tools`; `storage` never imports `providers`,
 *    `security` or `tools`; `storage/memory` is a shared leaf.
 * 8. Non-regression ratchet on `as unknown as` casts across `src/`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'

const SRC_ROOT = join(process.cwd(), 'src')
const MAX_DOUBLE_CASTS = 8

function sharedWithTerminal(rel) {
  return rel.startsWith('shared/')
}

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
  const relativeImports = [...text.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.\.?\/[^'"]+)['"]/gu)].map(match => ({
    spec: match[1],
    target: posix.normalize(posix.join(posix.dirname(rel), match[1].replace(/\.(?:js|ts)$/u, ''))) + '.ts',
  }))
  if (inTerminal) {
    for (const { spec, target } of relativeImports) {
      if (!target.startsWith('src/') || target.startsWith('src/terminal/')) {
        if (target.startsWith('src/terminal/app/') && !rel.startsWith('src/terminal/app/')) {
          failures.push(`Terminal-app reverse import at ${rel}: ${spec} (${target})`)
        }
        continue
      }
      const shared = target.slice('src/'.length)
      if (!sharedWithTerminal(shared)) {
        failures.push(`Terminal-to-host feature import at ${rel}: ${spec} (${shared})`)
      }
    }
  }
  if (rel.startsWith('src/shared/')) {
    for (const { spec, target } of relativeImports) {
      if (!target.startsWith('src/shared/')) {
        failures.push(`Shared-kernel layering violation at ${rel}: ${spec} (${target})`)
      }
    }
  }
  if (rel.startsWith('src/terminal/core/')) {
    for (const { spec, target } of relativeImports) {
      const allowed = target.startsWith('src/terminal/core/') || target.startsWith('src/shared/')
        || target === 'src/terminal/extension/types.ts'
      if (!allowed) failures.push(`Terminal-core layering violation at ${rel}: ${spec} (${target})`)
    }
  }
  if (rel.startsWith('src/terminal/components/')) {
    for (const { spec, target } of relativeImports) {
      const allowed = target.startsWith('src/terminal/components/') || target.startsWith('src/terminal/core/')
        || target.startsWith('src/shared/') || target === 'src/terminal/extension/types.ts'
      if (!allowed) failures.push(`Terminal-components layering violation at ${rel}: ${spec} (${target})`)
    }
  }
  if (rel.startsWith('src/providers/')) {
    for (const { spec, target } of relativeImports) {
      if (target.startsWith('src/tools/')) failures.push(`Providers-to-tools dependency at ${rel}: ${spec} (${target})`)
      if (target.startsWith('src/security/')) failures.push(`Providers-to-security dependency at ${rel}: ${spec} (${target})`)
    }
  }
  if (rel.startsWith('src/storage/')) {
    for (const { spec, target } of relativeImports) {
      if (target.startsWith('src/providers/') || target.startsWith('src/security/') || target.startsWith('src/tools/')) {
        failures.push(`Storage-to-feature dependency at ${rel}: ${spec} (${target})`)
      }
    }
  }
  if (rel.startsWith('src/security/')) {
    for (const { spec, target } of relativeImports) {
      if (target.startsWith('src/providers/') || target.startsWith('src/tools/')) {
        failures.push(`Security-to-feature dependency at ${rel}: ${spec} (${target})`)
      }
    }
  }
  if (rel.startsWith('src/storage/memory/')) {
    for (const { spec, target } of relativeImports) {
      const allowed = target.startsWith('src/storage/memory/') || target.startsWith('src/shared/')
      if (!allowed) failures.push(`Storage-memory layering violation at ${rel}: ${spec} (${target})`)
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

process.stdout.write(`PASS: ${files.length} src files checked — 0 layer violations, ${doubleCasts}/${MAX_DOUBLE_CASTS} double-casts\n`)
