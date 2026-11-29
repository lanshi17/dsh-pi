#!/usr/bin/env node
/**
 * dsh-pi doctor: diagnose the profile, the dsh-TUI brand patch and the
 * installed package.
 *
 * Prints one PASS/WARN/FAIL line per check and exits non-zero when a FAIL
 * makes the TUI unusable. It never writes: the brand patch is probed with
 * `--check`, and the profile is only read.
 *
 * Usage: node scripts/doctor.mjs
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DSH_HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')
const PROFILE = join(DSH_HOME, 'profiles', 'dsh-pi')
const TUI = join(PROFILE, 'node_modules', '@deepseek-harness-tui', 'dsh-tui')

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

const dsh = spawnSync('dsh', ['--version'], { encoding: 'utf8', timeout: 20_000 })
const dshVersion = dsh.status === 0 ? dsh.stdout.trim() : ''
const dshSupported = /^0\.2\./u.test(dshVersion)
if (dsh.error !== undefined || dsh.status !== 0) record('FAIL', 'dsh', 'not found on PATH; install DeepSeek Harness first')
else if (!dshSupported) record('WARN', 'dsh', `${dshVersion || 'unknown'} is outside the supported 0.2.x range`)
else record('PASS', 'dsh', dshVersion)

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
  const requiredBundles = ['@deepseek-harness-tui/dsh-tui', 'dsh-pi']
  const missingBundles = requiredBundles.filter(bundle => !bundles.includes(bundle))
  if (missingBundles.length === 0) record('PASS', 'bundles', 'dsh-tui + dsh-pi')
  else record('FAIL', 'bundles', `missing ${missingBundles.join(', ')}; run: dsh-pi setup`)

  const tuiVersion = packageVersion(TUI)
  if (tuiVersion === undefined) record('FAIL', 'dsh-tui', `not installed at ${TUI}`)
  else if (tuiVersion.startsWith('0.20.')) record('PASS', 'dsh-tui', tuiVersion)
  else record('WARN', 'dsh-tui', `${tuiVersion} is outside the supported 0.20.x range`)

  let linked = false
  try {
    const target = realpathSync(join(PROFILE, 'node_modules', 'dsh-pi'))
    linked = resolve(target) === ROOT
  } catch {
    linked = false
  }
  if (linked) record('PASS', 'plugin link', 'node_modules/dsh-pi → this checkout')
  else record('WARN', 'plugin link', `the profile resolves another copy; run: dsh plugin --profile dsh-pi add ${ROOT}`)

  const patch = spawnSync(process.execPath, [join(ROOT, 'scripts', 'patch-dsh-tui.mjs'), '--check'], {
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, DSH_HOME },
  })
  const patchText = `${patch.stdout}${patch.stderr}`.trim()
  if (/already applied/u.test(patchText)) record('PASS', 'brand patch', 'applied')
  else if (/needs/u.test(patchText)) record('WARN', 'brand patch', 'needs applying; run: node scripts/patch-dsh-tui.mjs')
  else if (patch.error !== undefined || patch.status !== 0) record('WARN', 'brand patch', patchText || 'could not be checked')
  else record('WARN', 'brand patch', patchText || 'unknown state')
}

const packageFiles = [
  'prompts/persona.md',
  'skills/pi-workflow/SKILL.md',
  'skills/semantic-compression/SKILL.md',
  'skills/system-prompts/SKILL.md',
  'skills/tool-prompt-optimization/SKILL.md',
]
const missingFiles = packageFiles.filter(file => !existsSync(join(ROOT, file)))
if (missingFiles.length === 0) record('PASS', 'package files', `${String(packageFiles.length)} prompts/skills`)
else record('WARN', 'package files', `missing ${missingFiles.join(', ')}`)

const hasDeps = existsSync(join(ROOT, 'node_modules', '@deepseek-ai', 'schemastery'))
if (hasDeps) record('PASS', 'dependencies', 'node_modules installed')
else record('FAIL', 'dependencies', 'missing node_modules; run: pnpm install')

if (existsSync(join(ROOT, 'lib', 'types', 'index.js'))) record('PASS', 'build', 'lib/types/index.js')
else record('FAIL', 'build', 'missing lib/types/index.js; run: pnpm build')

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
