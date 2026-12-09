#!/usr/bin/env node
/**
 * dsh-pi doctor: diagnose the runtime, the dsh-pi profile and the installed
 * package.
 *
 * Prints one PASS/WARN/FAIL line per check and exits non-zero when a FAIL
 * makes the default terminal unusable. It never writes; it verifies the
 * profile, shipped files, `dsh --version` and `omp --version`.
 *
 * Usage: node scripts/doctor.mjs [--json]
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compatibleDshVersion, dshInvocation } from '../bin/dsh-child.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DSH_HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')
const PROFILE = join(DSH_HOME, 'profiles', 'dsh-pi')
const PACKAGE = '@deepseek-harness-pi/dsh-pi'
const INSTALLED = join(PROFILE, 'node_modules', ...PACKAGE.split('/'))

const json = process.argv.includes('--json')
const lines = []
const checks = []
let failures = 0
let warnings = 0

function record(level, label, text) {
  if (level === 'FAIL') failures += 1
  if (level === 'WARN') warnings += 1
  checks.push({ level, label, text })
  lines.push(`${level.padEnd(4)}  ${label.padEnd(16)} ${text}`)
}

function packageVersion(dir) {
  try {
    const value = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
    return typeof value === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

function nodeSupported(version) {
  const [major = 0, minor = 0] = version.split('.').map(part => Number.parseInt(part, 10))
  if (major === 22) return minor >= 19
  return major >= 24
}

const version = packageVersion(ROOT) ?? '0.0.0'
lines.push(`dsh-pi doctor — ${ROOT}`)
lines.push(`dsh-pi ${version} · profile ${PROFILE}`)
lines.push('')

const node = process.versions.node
if (nodeSupported(node)) record('PASS', 'node', `v${node}`)
else record('FAIL', 'node', `v${node} is unsupported; need ^22.19 or >=24`)

try {
  const { command, args, ...options } = dshInvocation(['--version'])
  const dsh = spawnSync(command, args, { ...options, encoding: 'utf8', timeout: 20_000 })
  if (dsh.error !== undefined) throw dsh.error
  if (dsh.status !== 0) throw new Error(`dsh --version exited with status ${dsh.status}`)
  const version = dsh.stdout.trim().split('\n')[0]
  if (!compatibleDshVersion(version)) record('FAIL', 'dsh', `${version || 'unknown'} is unsupported; run dsh-pi update-dsh or check DSH_PI_DSH`)
  else record('PASS', 'dsh', version)
} catch (error) {
  record('FAIL', 'dsh', `install DeepSeek Harness or check DSH_PI_DSH: ${error.message}`)
}

const omp = spawnSync(process.env.DSH_PI_OMP || 'omp', ['--version'], { encoding: 'utf8', timeout: 20_000 })
if (omp.error !== undefined || omp.status !== 0) record('INFO', 'omp', 'not available; only the deprecated dsh-pi omp command needs it')
else record('PASS', 'omp', omp.stdout.trim())

if (!existsSync(PROFILE)) {
  record('FAIL', 'profile', `missing at ${PROFILE}`)
  record('INFO', 'setup', 'run: dsh-pi setup')
} else {
  record('PASS', 'profile', 'present')

  let bundles = []
  try {
    bundles = JSON.parse(readFileSync(join(PROFILE, 'package.json'), 'utf8'))?.dsh?.profile?.bundles ?? []
  } catch {
    bundles = []
  }
  const missingBundles = ['@deepseek-ai/dsh-base', PACKAGE].filter(bundle => !bundles.includes(bundle))
  if (missingBundles.length === 0) record('PASS', 'bundles', 'dsh-base + dsh-pi')
  else record('FAIL', 'bundles', `missing ${missingBundles.join(', ')}; run: dsh-pi setup`)

  const installedVersion = packageVersion(INSTALLED)
  if (installedVersion === undefined) record('FAIL', 'plugin', `not installed at ${INSTALLED}`)
  else record('PASS', 'plugin', installedVersion)

  let linked = false
  try {
    linked = resolve(realpathSync(INSTALLED)) === ROOT
  } catch {
    linked = false
  }
  if (linked) record('PASS', 'plugin link', `${PACKAGE} → this checkout`)
  else record('INFO', 'plugin link', `the profile resolves another copy; run: dsh plugin --profile dsh-pi add ${ROOT}`)
}

const packageFiles = [
  'bin/workspace.patch.yml',
  'prompts/persona.md',
  'skills/pi-workflow/SKILL.md',
  'skills/semantic-compression/SKILL.md',
  'skills/system-prompts/SKILL.md',
  'skills/tool-prompt-optimization/SKILL.md',
]
const frontendFiles = ['omp/dsh-extension.mjs', 'omp/dsh-transport.mjs', 'omp/dsh-usage.mjs', 'omp/dsh-welcome.mjs', 'omp/frontend.yml', 'omp/host.patch.yml']
const missingFrontend = frontendFiles.filter(file => !existsSync(join(ROOT, file)))
if (missingFrontend.length === 0) record('PASS', 'omp frontend', 'extension and configuration present')
else record('FAIL', 'omp frontend', `missing ${missingFrontend.join(', ')}`)

const missingFiles = packageFiles.filter(file => !existsSync(join(ROOT, file)))
if (missingFiles.length === 0) record('PASS', 'package files', `${String(packageFiles.length)} prompts/skills`)
else record('WARN', 'package files', `missing ${missingFiles.join(', ')}`)

if (existsSync(join(ROOT, 'node_modules', '@earendil-works', 'pi-tui'))) record('PASS', 'dependencies', 'node_modules installed')
else record('FAIL', 'dependencies', 'missing node_modules; run: pnpm install')

for (const entry of ['lib/types/index.js', 'lib/types/terminal/index.js', 'lib/types/session-workspace.js', 'lib/types/omp-bridge.js']) {
  if (existsSync(join(ROOT, entry))) record('PASS', 'build', entry)
  else record('FAIL', 'build', `missing ${entry}; run: pnpm build`)
}

const userRules = join(homedir(), '.dsh-pi', 'rules.md')
record(existsSync(userRules) ? 'PASS' : 'INFO', 'user rules', existsSync(userRules) ? userRules : `${userRules} (none yet)`)

const userMemory = join(homedir(), '.dsh-pi', 'memory.jsonl')
record(existsSync(userMemory) ? 'PASS' : 'INFO', 'user memory', existsSync(userMemory) ? userMemory : `${userMemory} (none yet)`)

const summary = failures === 0
  ? warnings === 0 ? 'All checks passed.' : `Passed with ${String(warnings)} warning${warnings === 1 ? '' : 's'}.`
  : `${String(failures)} failure${failures === 1 ? '' : 's'}, ${String(warnings)} warning${warnings === 1 ? '' : 's'}.`

if (json) {
  process.stdout.write(`${JSON.stringify({
    ok: failures === 0,
    version,
    root: ROOT,
    profile: PROFILE,
    failures,
    warnings,
    summary,
    checks,
  }, null, 2)}\n`)
} else {
  lines.push('')
  lines.push(summary)
  process.stdout.write(`${lines.join('\n')}\n`)
}
process.exit(failures === 0 ? 0 : 1)
