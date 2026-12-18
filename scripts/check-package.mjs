#!/usr/bin/env node
/**
 * Package-integrity gate: pack the package in dry-run mode and assert the
 * published tarball contains every runtime artifact and none of the checkout's
 * source, tests, reference repos, or local state.
 *
 * Run by `pnpm run check`; CI runs the same gate. It needs a built `lib/`.
 */

import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const REQUIRED = [
  'lib/types/index.js',
  'lib/omp-tui.js',
  'lib/omp-tui.LICENSE.txt',
  'lib/omp-types/index.d.ts',
  'lib/omp-types/native.d.ts',
  ...(process.argv.includes('--release')
    ? ['linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64', 'win32-x64']
    : [`${process.platform}-${process.arch}`]).map(platform => `lib/dsh-tui.${platform}.node`),
  'lib/types/database.js',
  'lib/types/sqlite-sessions.js',
  'lib/types/sqlite-credentials.js',
  'lib/types/sqlite-catalog.js',
  'bin/local-data.mjs',
  'bin/installation-lock.mjs',
  'lib/types/data-backups.js',
  'lib/types/data-history.js',
  'lib/types/data-center.js',
  'lib/types/terminal/chat/data-center.js',
  'lib/types/terminal/components/credential-input.js',
  'bin/import-data.mjs',
  'bin/headless.patch.yml',
  'bin/acp.patch.yml',
  'lib/types/terminal/index.js',
  'lib/types/session-workspace.js',
  'lib/types/workspace-default.js',
  'lib/types/memory.js',
  'lib/types/memory-tool.js',
  'lib/types/custom-commands.js',
  'lib/types/agents-command.js',
  'lib/types/workflow-commands.js',
  'bin/dsh-pi',
  'bin/dsh-child.mjs',
  'bin/workspace.patch.yml',
  'cordis.patch.yml',
  'dsh-plugin.json',
  'prompts/persona.md',
  'prompts/prompt-predict.md',
  'skills/dsh-workflow/SKILL.md',
  'skills/system-prompts/SKILL.md',
  'skills/semantic-compression/SKILL.md',
  'skills/tool-prompt-optimization/SKILL.md',
  'docs/FEATURES.md',
  'docs/COMMANDS.md',
  'docs/CONFIGURATION.md',
  'docs/README.zh-CN.md',
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
]

const FORBIDDEN = [
  'src/',
  'test/',
  'node_modules/',
  'data/',
  '.git/',
  '.github/',
  '.omp/',
  '.dsh-pi/',
  'oh-my-pi/',
  'deepseek-harness/',
  'tsconfig',
  'pnpm-lock.yaml',
  // Legacy frontends and development-only docs stay out of the tarball.
  'omp/',
  'scripts/check-manifest.mjs',
  'scripts/check-package.mjs',
  // Deleted sources must not survive in a rebuilt lib.
  'lib/types/tui/',
  'lib/types/tui-entry',
  'lib/types/omp-bridge',
  'docs/PARITY',
]

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const pack = spawnSync(npm, ['pack', '--dry-run', '--json'], {
  cwd: ROOT,
  encoding: 'utf8',
  timeout: 120_000,
})
if (pack.error !== undefined || pack.status !== 0) {
  console.error(`FAIL: npm pack --dry-run failed: ${pack.error?.message ?? pack.stderr ?? 'unknown error'}`)
  process.exit(1)
}

let payload
try {
  payload = JSON.parse(pack.stdout)
} catch (error) {
  console.error(`FAIL: could not parse npm pack output: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
const packRecord = Array.isArray(payload)
  ? payload[0]
  : Array.isArray(payload?.files)
    ? payload
    : payload?.[Object.keys(payload)[0]]
const files = Array.isArray(packRecord?.files)
  ? packRecord.files.map(entry => String(entry.path ?? '')).filter(Boolean)
  : []
if (files.length === 0) {
  console.error('FAIL: npm pack returned no files')
  process.exit(1)
}

let failures = 0
for (const required of REQUIRED) {
  if (files.includes(required)) {
    console.log(`PASS: ships ${required}`)
  } else {
    failures += 1
    console.error(`FAIL: tarball is missing ${required}`)
  }
}
for (const prefix of FORBIDDEN) {
  const leaked = files.filter(file => file === prefix || file.startsWith(prefix))
  if (leaked.length === 0) {
    console.log(`PASS: excludes ${prefix}`)
  } else {
    failures += 1
    console.error(`FAIL: tarball leaks ${leaked.slice(0, 5).join(', ')}${leaked.length > 5 ? ` (+${String(leaked.length - 5)} more)` : ''}`)
  }
}

if (failures > 0) {
  console.error(`${String(failures)} package-integrity failure${failures === 1 ? '' : 's'}`)
  process.exit(1)
}
console.log(`OK: ${String(files.length)} packaged files, all required artifacts present`)
