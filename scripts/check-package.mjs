#!/usr/bin/env bun
/**
 * Package-integrity gate: pack the package in dry-run mode and assert the
 * published tarball contains every runtime artifact and none of the checkout's
 * source, tests, reference repos, or local state.
 *
 * Run by `bun run check`; CI runs the same gate. It needs a built `lib/`.
 */

import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const REQUIRED = [
  'lib/types/app/index.js',
  'lib/omp-tui.js',
  'lib/omp-tui.LICENSE.txt',
  'lib/omp-native.js',
  'lib/types/shared/runtime/database.js',
  'lib/types/storage/sqlite/sqlite-sessions.js',
  'lib/types/storage/sqlite/sqlite-credentials.js',
  'lib/types/storage/sqlite/sqlite-catalog.js',
  'bin/local-data.mjs',
  'bin/installation-lock.mjs',
  'lib/types/storage/data/data-backups.js',
  'lib/types/storage/data/data-history.js',
  'lib/types/app/self-update.js',
  'lib/types/terminal/chat/commands/update.js',
  'lib/types/storage/data/data-center.js',
  'lib/types/terminal/chat/settings/data-center.js',
  'lib/types/terminal/components/dialogs/credential-input.js',
  'bin/headless.patch.yml',
  'bin/acp.patch.yml',
  'bin/sdk.patch.yml',
  'lib/types/terminal/app/index.js',
  'lib/types/app/sdk.js',
  'lib/types/session/session-workspace.js',
  'lib/types/shared/config/workspace-default.js',
  'lib/types/tools/memory/memory.js',
  'lib/types/tools/memory/memory-tool.js',
  'lib/types/tools/custom-commands.js',
  'lib/types/commands/agents-command.js',
  'lib/types/commands/workflow-commands.js',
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
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
]

// Everything in the tarball must be a runtime asset or package metadata.
// Docs, examples, build/test scripts and checkout state stay in the repository.
const ALLOWED = [
  /^package\.json$/,
  /^README\.md$/,
  /^CHANGELOG\.md$/,
  /^LICENSE$/,
  /^THIRD_PARTY_NOTICES\.md$/,
  /^lib\//,
  /^skills\//,
  /^prompts\//,
  /^bin\//,
  /^scripts\/doctor\.mjs$/,
  /^cordis\.patch\.yml$/,
  /^dsh-plugin\.json$/,
  /^providers\.json$/,
]

const FORBIDDEN = [
  'src/',
  'native/',
  'lib/omp-types/',
  'lib/pi_natives.',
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
  'bun.lock',
  'bunfig.toml',
  // Legacy frontends and development-only docs stay out of the tarball.
  'omp/',
  'docs/',
  'examples/',
  'scripts/check-manifest.mjs',
  'scripts/check-package.mjs',
  'scripts/verify-copy.mjs',
  // Deleted sources must not survive in a rebuilt lib.
  'lib/types/tui/',
  'lib/types/tui-entry',
  'lib/types/omp-bridge',
]

const bun = process.platform === 'win32' ? 'bun.exe' : 'bun'
const pack = spawnSync(bun, ['pm', 'pack', '--dry-run'], {
  cwd: ROOT,
  encoding: 'utf8',
  timeout: 120_000,
})
if (pack.error !== undefined || pack.status !== 0) {
  console.error(`FAIL: bun pm pack --dry-run failed: ${pack.error?.message ?? pack.stderr ?? 'unknown error'}`)
  process.exit(1)
}

const files = pack.stdout.split(/\r?\n/u)
  .map(line => /^packed\s+\S+\s+(.+)$/u.exec(line)?.[1])
  .filter(Boolean)
if (files.length === 0) {
  console.error('FAIL: bun pm pack returned no files')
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
const unexpected = files.filter(file => !ALLOWED.some(pattern => pattern.test(file)))
if (unexpected.length === 0) {
  console.log('PASS: only allowlisted runtime files are packed')
} else {
  failures += 1
  console.error(`FAIL: unexpected packaged files: ${unexpected.slice(0, 5).join(', ')}${unexpected.length > 5 ? ` (+${String(unexpected.length - 5)} more)` : ''}`)
}

if (failures > 0) {
  console.error(`${String(failures)} package-integrity failure${failures === 1 ? '' : 's'}`)
  process.exit(1)
}
console.log(`OK: ${String(files.length)} packaged files, all required artifacts present`)
