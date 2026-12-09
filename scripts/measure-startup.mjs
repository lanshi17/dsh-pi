#!/usr/bin/env node
/**
 * dsh-pi startup benchmark: launch the real interactive app repeatedly and
 * measure the time from process spawn to a readiness signal.
 *
 * The app is a TTY frontend, so every launch runs under `script(1)` with a
 * pseudo-terminal (the same technique as test/omp-integration.test.ts). The
 * default readiness signal is the OMP status row the extension writes once the
 * DSH bridge reports a ready route (`DSH: <provider>/<model>`); `--ready-preset
 * frontend` stops when OMP has mounted and the bridge is starting, and
 * `--ready-port` probes a TCP endpoint for deployments that expose one.
 *
 * The first launch of an invocation is reported separately as "cold"; the
 * measured `--runs` launches follow it and are reported as "warm". Page cache
 * cannot be dropped without root, so "cold" means "first launch in this
 * measurement process", not a machine-cold boot. See docs/perf/startup-baseline.md.
 *
 * Usage: node scripts/measure-startup.mjs [options] [-- app arguments]
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { arch, cpus, homedir, release as osRelease, totalmem } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCHEMA = 'dsh-pi/startup-benchmark@1'
const LAUNCHER = join(ROOT, 'bin', 'dsh-pi')

/** Readiness patterns that already exist in the app; no source change needed. */
const READY_PRESETS = {
  /** The OMP frontend mounted and the extension has spawned the DSH bridge. */
  frontend: String.raw`DSH: connecting\b`,
  /** The DSH bridge answered `ready` and the UI shows the selected route. */
  bridge: String.raw`DSH: (?!connecting\b|unavailable\b)\S`,
  /** The in-tree terminal's prompt is up: the app is interactive. */
  terminal: String.raw`dsh\s+>`,
}

/**
 * Which frontend the measured launch boots. `terminal` is the default `dsh-pi`
 * dispatch; `omp` prepends the deprecated subcommand so both paths stay
 * measurable side by side while the bridge exists.
 */
const TARGETS = {
  terminal: { args: [], presets: ['terminal'] },
  omp: { args: ['omp'], presets: ['frontend', 'bridge'] },
}

const USAGE = `dsh-pi startup benchmark

Usage:
  node scripts/measure-startup.mjs [options] [-- app arguments]

Options:
  --runs <n>              Warm launches to measure (default: 10)
  --timeout <ms>          Readiness timeout per launch (default: 120000)
  --launcher <path>       App entry to spawn (default: bin/dsh-pi)
  --ready <regex>         Custom readiness pattern matched against app output
  --ready-preset <name>   terminal (default), bridge or frontend; see below
  --target <name>         terminal (default) or omp; omp prepends the deprecated
                        subcommand so the bridge path stays measurable
  --ready-port <addr>     Wait for a TCP endpoint instead, e.g. 127.0.0.1:7331
  --env <KEY=VALUE>       Set an env var for the app; --env KEY unsets it
  --cwd <dir>             App working directory (default: this checkout)
  --json                  Write the machine-readable result to stdout
  --out <file>            Also write the JSON result to a file
  --baseline <file>       Compare with a previous --json result
  --max-regression <pct>  Exit 3 when the warm median regresses by more than pct
  --allow-stale-build     Measure even when lib/ is older than src/ (slower)
  --label <text>          Label stored in the JSON result
  --quiet                 Suppress the per-run progress lines
  -h, --help              This text

Readiness presets:
  terminal  "dsh >" — the in-tree terminal's prompt; the default target's signal.
  bridge    "DSH: <provider>/<model>" — the OMP extension has a live DSH session.
            Requires a configured default model route. Only valid with --target omp.
  frontend  "DSH: connecting" — OMP mounted and the DSH bridge was spawned,
            before the bridge answers. Only valid with --target omp.

Every invocation first runs one cold launch, then --runs warm launches.
The process exits non-zero on a timeout, an early exit, a spawn failure,
an unreadable baseline, or a regression above --max-regression.

POSIX only: launch measurement needs script(1), like the integration tests.`

const ANSI_PATTERNS = [
  /\u001B\][^\u0007]*(?:\u0007|\u001B\\)/gu,
  /\u001B[P^_][^\u001B]*(?:\u001B\\)/gu,
  /\u001B\[[0-9;:<=>?]*[ -/]*[@-~]/gu,
  /\u001B[0-9@-_>]/gu,
  /\u001B/gu,
]

/** Drop terminal control noise so diagnostics are readable and stable. */
function sanitize(text) {
  return stripAnsi(text)
    .replace(/\r/gu, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, '')
}

/** A usage or configuration mistake: reported with exit code 2. */
class UsageError extends Error {}

/** A launch that never reached readiness: carries the captured output. */
class LaunchError extends Error {
  constructor(message, details) {
    super(message)
    this.details = details
  }
}

function stripAnsi(text) {
  let value = text
  for (const pattern of ANSI_PATTERNS) value = value.replace(pattern, '')
  return value
}

function quote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`
}

function positiveInt(name, value) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new UsageError(`${name} needs a positive integer, got ${JSON.stringify(value)}`)
  return parsed
}

function parseArgs(argv) {
  const options = {
    runs: 10,
    timeoutMs: 120_000,
    launcher: LAUNCHER,
    cwd: ROOT,
    readyMode: 'log',
    readyPreset: undefined,
    readyPattern: undefined,
    target: 'terminal',
    readyPort: undefined,
    env: {},
    appArgs: [],
    json: false,
    out: undefined,
    baseline: undefined,
    maxRegression: undefined,
    allowStaleBuild: false,
    quiet: false,
    label: undefined,
  }
  const pending = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--') {
      options.appArgs = argv.slice(index + 1)
      break
    }
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1
    const name = equals < 0 ? arg : arg.slice(0, equals)
    const inline = equals < 0 ? undefined : arg.slice(equals + 1)
    const take = () => {
      if (inline !== undefined) return inline
      index += 1
      if (index >= argv.length) throw new UsageError(`${name} requires a value`)
      return argv[index]
    }
    switch (name) {
      case '--runs': options.runs = positiveInt(name, take()); break
      case '--timeout': options.timeoutMs = positiveInt(name, take()); break
      case '--launcher': options.launcher = resolve(take()); break
      case '--cwd': options.cwd = resolve(take()); break
      case '--ready':
        options.readyMode = 'log'
        options.readyPattern = take()
        options.readyPreset = 'custom'
        break
      case '--ready-preset': {
        const preset = take()
        if (!Object.hasOwn(READY_PRESETS, preset)) throw new UsageError(`unknown --ready-preset ${JSON.stringify(preset)}; use ${Object.keys(READY_PRESETS).join(' or ')}`)
        options.readyMode = 'log'
        options.readyPreset = preset
        options.readyPattern = READY_PRESETS[preset]
        break
      }
      case '--ready-port':
        options.readyMode = 'port'
        options.readyPort = take()
        break
      case '--env': {
        const entry = take()
        const separator = entry.indexOf('=')
        if (separator < 0) options.env[entry] = undefined
        else options.env[entry.slice(0, separator)] = entry.slice(separator + 1)
        break
      }
      case '--json': options.json = true; break
      case '--out': options.out = resolve(take()); break
      case '--baseline': options.baseline = resolve(take()); break
      case '--max-regression': {
        const value = Number(take())
        if (!Number.isFinite(value) || value < 0) throw new UsageError(`${name} needs a non-negative percentage`)
        options.maxRegression = value
        break
      }
      case '--label': options.label = take(); break
      case '--target': {
        const target = take()
        if (!Object.hasOwn(TARGETS, target)) throw new UsageError(`unknown --target ${JSON.stringify(target)}; use ${Object.keys(TARGETS).join(' or ')}`)
        options.target = target
        break
      }
      case '--allow-stale-build': options.allowStaleBuild = true; break
      case '--quiet': options.quiet = true; break
      case '-h':
      case '--help': options.help = true; break
      default:
        if (arg.startsWith('-')) throw new UsageError(`unknown option ${JSON.stringify(arg)}; see --help`)
        pending.push(arg)
    }
  }
  // Bare words are forwarded to the app; `--` remains the unambiguous form.
  options.appArgs = [...pending, ...options.appArgs]
  const target = TARGETS[options.target]
  options.appArgs = [...target.args, ...options.appArgs]
  if (options.readyMode === 'log' && options.readyPreset === undefined) {
    options.readyPreset = options.target === 'omp' ? 'bridge' : 'terminal'
    options.readyPattern = READY_PRESETS[options.readyPreset]
  }
  if (options.readyMode === 'log' && options.readyPreset !== 'custom' && !target.presets.includes(options.readyPreset)) {
    throw new UsageError(`--ready-preset ${options.readyPreset} measures the ${options.readyPreset === 'terminal' ? 'in-tree terminal' : 'OMP bridge'} path; use --target ${options.readyPreset === 'terminal' ? 'terminal' : 'omp'} or a custom --ready pattern`)
  }
  if (options.readyMode === 'log') {
    try {
      options.readyRegex = new RegExp(options.readyPattern, 'mu')
    } catch (error) {
      throw new UsageError(`invalid readiness pattern ${JSON.stringify(options.readyPattern)}: ${error.message}`)
    }
  }
  if (options.readyMode === 'port' && !/^[^:\s]+:\d+$/u.test(options.readyPort)) {
    throw new UsageError(`--ready-port needs host:port, got ${JSON.stringify(options.readyPort)}`)
  }
  if (options.maxRegression !== undefined && options.baseline === undefined) {
    throw new UsageError('--max-regression needs --baseline to compare against')
  }
  return options
}

/**
 * Build the script(1) command. `script` starts the command in its own session,
 * so the app is not in `script`'s process group; announce the shell PID that
 * `exec` turns into the app, which is that new group's leader, for cleanup.
 */
function appCommand(options) {
  const app = [quote(process.execPath), quote(options.launcher), ...options.appArgs.map(quote)].join(' ')
  return `printf 'DSH_PI_STARTUP_PID=%s\\n' $$ >&2; exec ${app}`
}

function appEnv(options) {
  const env = { ...process.env }
  // A network update check is not startup work and would dominate the numbers.
  if (env.DSH_PI_AUTO_UPDATE === undefined) env.DSH_PI_AUTO_UPDATE = '0'
  if (env.TERM === undefined) env.TERM = 'xterm-256color'
  for (const [key, value] of Object.entries(options.env)) {
    if (value === undefined) delete env[key]
    else env[key] = value
  }
  return env
}

/** macOS and util-linux spell the pseudo-terminal wrapper differently. */
function scriptInvocation(command) {
  return process.platform === 'darwin'
    ? { command: 'script', args: ['-q', '/dev/null', '/bin/sh', '-c', command] }
    : { command: 'script', args: ['-q', '-e', '-c', command, '/dev/null'] }
}

function killTree(child, appPid) {
  if (Number.isInteger(appPid) && appPid > 0) {
    // The app group holds the launcher, OMP and the DSH bridge child.
    try { process.kill(-appPid, 'SIGKILL') } catch { /* already gone */ }
  }
  if (child.exitCode === null && child.signalCode === null) {
    try { process.kill(-child.pid, 'SIGKILL') } catch {
      try { child.kill('SIGKILL') } catch { /* already gone */ }
    }
  }
}

function waitForPort(address, deadline, isCancelled, intervalMs = 25) {
  const separator = address.lastIndexOf(':')
  const host = address.slice(0, separator)
  const port = Number(address.slice(separator + 1))
  return new Promise(resolve => {
    let settled = false
    let timer
    let socket
    const finish = found => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      socket?.destroy()
      resolve(found)
    }
    const attempt = () => {
      if (settled) return
      if (isCancelled()) return finish(false)
      if (Date.now() > deadline) return finish(false)
      socket = connect({ host, port })
      socket.setTimeout(1_000)
      let retried = false
      const retry = () => {
        if (retried) return
        retried = true
        socket.destroy()
        if (!settled) timer = setTimeout(attempt, intervalMs)
      }
      socket.once('connect', () => finish(true))
      socket.once('timeout', retry)
      socket.once('error', retry)
    }
    attempt()
  })
}

/**
 * Run the app once and resolve once it reaches readiness or fails.
 *
 * @returns {Promise<{ms: number, output: string}>} elapsed monotonic ms.
 */
async function launchOnce(options, run) {
  const command = appCommand(options)
  const { command: wrapper, args } = scriptInvocation(command)
  const started = process.hrtime.bigint()
  const deadline = Date.now() + options.timeoutMs
  let output = ''
  let readyMs = null
  let failure
  let appPid
  const child = spawn(wrapper, args, {
    cwd: options.cwd,
    env: appEnv(options),
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  })

  const settleOutput = () => sanitize(output).replace(/DSH_PI_STARTUP_PID=\d+\n?/gu, '')
  const onData = (chunk) => {
    output += chunk.toString('utf8')
    if (appPid === undefined) {
      const announced = /DSH_PI_STARTUP_PID=(\d+)/u.exec(output)
      if (announced !== null) appPid = Number(announced[1])
    }
    if (readyMs !== null) return
    if (options.readyMode !== 'log') return
    const text = settleOutput()
    if (options.readyRegex.test(text)) {
      readyMs = Number(process.hrtime.bigint() - started) / 1e6
      killTree(child, appPid)
    }
  }
  child.stdout.on('data', onData)
  child.stderr.on('data', onData)

  let portStopped = false
  if (options.readyMode === 'port') {
    void waitForPort(options.readyPort, deadline, () => portStopped || readyMs !== null || failure !== undefined).then(found => {
      if (found && readyMs === null) {
        readyMs = Number(process.hrtime.bigint() - started) / 1e6
        killTree(child, appPid)
      }
    })
  }

  const timeout = setTimeout(() => {
    if (readyMs === null && failure === undefined) {
      failure = `timed out after ${String(options.timeoutMs)} ms waiting for readiness`
      killTree(child, appPid)
    }
  }, options.timeoutMs)

  const close = new Promise(resolveClose => {
    child.once('error', error => {
      failure ??= `spawn failed: ${error.message}`
      resolveClose(undefined)
    })
    child.once('close', (code, signal) => resolveClose({ code, signal }))
  })

  let fallback
  const stuck = new Promise(resolveClose => {
    fallback = setTimeout(() => resolveClose(undefined), options.timeoutMs + 5_000)
  })
  const outcome = await Promise.race([close, stuck])
  clearTimeout(timeout)
  clearTimeout(fallback)
  portStopped = true
  child.stdout.removeListener('data', onData)
  child.stderr.removeListener('data', onData)

  if (readyMs !== null) return { ms: readyMs, output: settleOutput() }

  const exit = outcome === undefined
    ? 'did not exit after SIGKILL'
    : outcome.code === null && outcome.signal
      ? `killed by ${outcome.signal}`
      : `exited with code ${String(outcome.code)}`
  throw new LaunchError(
    failure ?? `app ${exit} before readiness`,
    { run, command, readiness: readinessLabel(options), output: settleOutput(), exit },
  )
}

function readinessLabel(options) {
  return options.readyMode === 'port'
    ? `tcp ${options.readyPort}`
    : `log /${options.readyPattern}/`
}

function summarize(values) {
  const sorted = [...values].sort((left, right) => left - right)
  const n = sorted.length
  if (n === 0) return undefined
  const mean = sorted.reduce((sum, value) => sum + value, 0) / n
  const middle = Math.floor(n / 2)
  const median = n % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
  const variance = n > 1
    ? sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1)
    : 0
  return {
    n,
    runsMs: sorted,
    minMs: round(sorted[0]),
    medianMs: round(median),
    maxMs: round(sorted.at(-1)),
    meanMs: round(mean),
    stddevMs: round(Math.sqrt(variance)),
  }
}

function round(value, digits = 2) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function versionOf(executable, env = process.env) {
  const result = spawnSync(executable, ['--version'], { env, encoding: 'utf8', timeout: 20_000 })
  if (result.error !== undefined || result.status !== 0) return undefined
  return result.stdout.trim().split('\n')[0]
}

function captureEnvironment(options) {
  const env = appEnv(options)
  const packageVersion = (() => {
    for (const dir of [resolve(dirname(options.launcher), '..'), ROOT]) {
      try {
        const version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
        if (typeof version === 'string') return version
      } catch {
        // Fall through to the next candidate.
      }
    }
    return undefined
  })()
  return {
    node: process.version,
    platform: process.platform,
    arch: arch(),
    osRelease: osRelease(),
    cpu: cpus()[0]?.model?.trim(),
    cpuCount: cpus().length,
    totalMemMiB: Math.round(totalmem() / 1048576),
    dshPiVersion: packageVersion,
    dshHome: env.DSH_HOME !== undefined && env.DSH_HOME !== '' ? resolve(env.DSH_HOME) : join(homedir(), '.dsh'),
  }
}

/**
 * Fill in tool versions after the launches: spawning `dsh --version` or
 * `omp --version` would warm the files the cold launch is about to read.
 */
function probeEnvironment(options, environment) {
  const env = appEnv(options)
  environment.dsh = versionOf(env.DSH_PI_DSH || 'dsh', env)
  if (options.target === 'omp') environment.omp = versionOf(env.DSH_PI_OMP || 'omp', env)
  const git = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8', timeout: 5_000 })
  environment.gitCommit = git.status === 0 ? git.stdout.trim() : undefined
}

/** Newest mtime under a source tree, mirroring bin/dsh-pi's staleness check. */
function newestMtime(dir, depth = 0) {
  let newest = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (depth < 8) newest = Math.max(newest, newestMtime(path, depth + 1))
      continue
    }
    try {
      newest = Math.max(newest, statSync(path).mtimeMs)
    } catch {
      // A file that vanished mid-walk cannot make the build stale.
    }
  }
  return newest
}

/**
 * Fail before spending N launches on an environment that cannot measure
 * startup: a missing PTY wrapper, a missing entry, or an inline rebuild.
 */
function preflight(options) {
  if (spawnSync('sh', ['-c', 'command -v script'], { stdio: 'ignore' }).status !== 0) {
    throw new UsageError('script(1) is required to give the TUI a pseudo-terminal; install it (util-linux / BSD script)')
  }
  if (!existsSync(options.launcher)) {
    throw new UsageError(`launcher ${options.launcher} does not exist`)
  }
  const packageRoot = resolve(dirname(options.launcher), '..')
  const sources = join(packageRoot, 'src')
  const emitted = join(packageRoot, 'lib', 'types', 'index.js')
  if (!existsSync(sources)) return
  if (!existsSync(emitted)) {
    throw new UsageError(`the launcher's build is missing (${emitted}); run \`pnpm build\` first`)
  }
  if (!options.allowStaleBuild && newestMtime(sources) > statSync(emitted).mtimeMs) {
    throw new UsageError('the launcher\'s lib/ is older than src/, so every launch would rebuild first; run `pnpm build` (or pass --allow-stale-build to include that rebuild)')
  }
}

function readBaseline(file) {
  let payload
  try {
    payload = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new UsageError(`cannot read baseline ${file}: ${error.message}`)
  }
  if (payload?.schema !== SCHEMA) {
    throw new UsageError(`baseline ${file} is not a ${SCHEMA} result (got ${JSON.stringify(payload?.schema)})`)
  }
  if (typeof payload?.warm?.medianMs !== 'number') {
    throw new UsageError(`baseline ${file} has no warm.medianMs; regenerate it with --json`)
  }
  return payload
}

function delta(current, previous) {
  if (typeof current !== 'number' || typeof previous !== 'number' || previous === 0) return undefined
  return { ms: round(current - previous), pct: round(((current - previous) / previous) * 100) }
}

function compareToBaseline(result, baseline, file) {
  const rows = [
    ['cold', result.cold?.ms, baseline.cold?.ms],
    ['warm min', result.warm.minMs, baseline.warm.minMs],
    ['warm median', result.warm.medianMs, baseline.warm.medianMs],
    ['warm max', result.warm.maxMs, baseline.warm.maxMs],
  ].map(([metric, current, previous]) => ({ metric, current, previous, delta: delta(current, previous) }))
  return {
    file,
    createdAt: baseline.createdAt,
    label: baseline.label,
    metrics: Object.fromEntries(rows.map(row => [row.metric, row])),
    rows,
  }
}

function formatMs(value) {
  return typeof value === 'number' ? value.toFixed(1) : 'n/a'
}

function formatPct(value) {
  if (typeof value !== 'number') return ''
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toFixed(1)}%`
}

function formatDelta(value) {
  if (value === undefined) return 'n/a'
  const sign = value.ms > 0 ? '+' : ''
  return `${sign}${value.ms.toFixed(1)} ms (${formatPct(value.pct)})`
}

function printReport(result, options) {
  const lines = []
  lines.push(`dsh-pi startup benchmark — ${result.environment.dshPiVersion ?? 'unknown version'}`)
  lines.push(`command:   node ${result.command.launcher}${result.command.args.length > 0 ? ` ${result.command.args.join(' ')}` : ''}`)
  lines.push(`readiness: ${readinessLabel(options)} · timeout ${String(options.timeoutMs)} ms`)
  lines.push(`env:       node ${result.environment.node} · ${result.environment.platform}/${result.environment.arch} · ${String(result.environment.cpuCount)} cores · DSH_HOME ${result.environment.dshHome}`)
  lines.push(`versions:  dsh ${result.environment.dsh ?? 'missing'} · omp ${result.environment.omp ?? 'missing'} · git ${result.environment.gitCommit ?? 'unknown'}`)
  lines.push('')
  lines.push('run   kind   elapsed')
  for (const run of result.runs) {
    lines.push(`${String(run.index).padStart(3)}   ${run.kind.padEnd(4)}   ${formatMs(run.ms)} ms`)
  }
  lines.push('')
  lines.push(`cold: ${formatMs(result.cold?.ms)} ms (first launch in this invocation)`)
  lines.push(`warm: n=${String(result.warm.n)} · min ${formatMs(result.warm.minMs)} · median ${formatMs(result.warm.medianMs)} · max ${formatMs(result.warm.maxMs)} · mean ${formatMs(result.warm.meanMs)} · stddev ${formatMs(result.warm.stddevMs)} ms`)
  if (result.baseline !== undefined) {
    lines.push('')
    lines.push(`baseline: ${result.baseline.file}${result.baseline.createdAt === undefined ? '' : ` (${result.baseline.createdAt})`}`)
    lines.push('metric        baseline      current       delta')
    for (const row of result.baseline.rows) {
      lines.push(`${row.metric.padEnd(13)} ${formatMs(row.previous).padStart(10)}  ${formatMs(row.current).padStart(11)}   ${formatDelta(row.delta)}`)
    }
    if (result.baseline.regression !== undefined) {
      lines.push(result.baseline.regression.exceeded
        ? `REGRESSION: warm median is ${formatPct(result.baseline.regression.pct)} vs baseline (limit ${String(options.maxRegression)}%)`
        : `warm median is within the ${String(options.maxRegression)}% regression limit (${formatPct(result.baseline.regression.pct)})`)
    }
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

function printProgress(result, options) {
  if (options.quiet || options.json) return
  const last = result.runs.at(-1)
  process.stderr.write(`run ${String(last.index).padStart(2)} ${last.kind.padEnd(4)} ${formatMs(last.ms)} ms\n`)
}

function failureReport(error) {
  const details = error.details
  const lines = [`FAIL: ${error.message}`]
  if (details !== undefined) {
    lines.push(`  run:       ${String(details.run)}`)
    lines.push(`  command:   ${details.command}`)
    lines.push(`  readiness: ${details.readiness}`)
    lines.push(`  process:   ${details.exit}`)
    if (/EROFS|EACCES|EPERM|read-only/iu.test(details.output)) {
      lines.push('  hint:      DSH_HOME is not writable; point it at a writable directory with a seeded profile (see docs/perf/startup-baseline.md)')
    }
    if (/DSH bridge exited/iu.test(details.output)) {
      lines.push('  hint:      the DSH child died; run `dsh --profile dsh-pi` directly to see its stderr')
    }
    if (/command not found|ENOENT/iu.test(details.output)) {
      lines.push('  hint:      `script`, `dsh` or `omp` is missing from PATH')
    }
    const tail = details.output.trimEnd().split('\n').slice(-40)
    if (tail.length > 0 && tail.some(line => line.trim() !== '')) {
      lines.push('  output (last 40 lines):')
      for (const line of tail) lines.push(`    ${line}`)
    }
  }
  process.stderr.write(`${lines.join('\n')}\n`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write(`${USAGE}\n`)
    return 0
  }
  if (!Number.isFinite(options.maxRegression)) options.maxRegression = undefined
  if (process.platform === 'win32') {
    throw new UsageError('startup measurement needs a POSIX pseudo-terminal (script); Windows is not supported')
  }
  preflight(options)
  // Resolve a bad baseline path before spending launches on the measurement.
  const baseline = options.baseline === undefined ? undefined : readBaseline(options.baseline)
  // Version probes spawn dsh/omp and would warm the very files the cold launch
  // reads, so capture machine facts now and tool versions after the launches.
  const environment = captureEnvironment(options)
  const startedAt = new Date().toISOString()
  const runs = []
  let cold
  let warm
  let failure

  try {
    const first = await launchOnce(options, 1)
    cold = { ms: round(first.ms) }
    runs.push({ index: 1, kind: 'cold', ms: round(first.ms) })
    printProgress({ runs }, options)
    for (let index = 1; index <= options.runs; index += 1) {
      const measured = await launchOnce(options, index + 1)
      runs.push({ index: index + 1, kind: 'warm', ms: round(measured.ms) })
      printProgress({ runs }, options)
    }
    warm = summarize(runs.filter(run => run.kind === 'warm').map(run => run.ms))
  } catch (error) {
    failure = error
    warm = summarize(runs.filter(run => run.kind === 'warm').map(run => run.ms))
  }
  probeEnvironment(options, environment)

  const result = {
    schema: SCHEMA,
    ok: failure === undefined,
    createdAt: startedAt,
    label: options.label,
    command: { launcher: options.launcher, args: options.appArgs, cwd: options.cwd },
    readiness: options.readyMode === 'port'
      ? { mode: 'port', address: options.readyPort, timeoutMs: options.timeoutMs }
      : { mode: 'log', preset: options.readyPreset, pattern: options.readyPattern, timeoutMs: options.timeoutMs },
    environment,
    cold,
    warm,
    runs,
  }

  if (failure !== undefined) {
    const message = failure instanceof LaunchError || failure instanceof UsageError ? failure.message : String(failure)
    result.error = message
    if (failure instanceof LaunchError) {
      result.errorRun = failure.details.run
      result.errorOutput = failure.details.output.slice(-8_000)
    }
    failureReport(failure instanceof LaunchError ? failure : new LaunchError(message))
    if (options.out !== undefined) {
      mkdirSync(dirname(options.out), { recursive: true })
      writeFileSync(options.out, `${JSON.stringify(result, null, 2)}\n`)
    }
    if (options.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return 1
  }

  let exitCode = 0
  if (baseline !== undefined) {
    const comparison = compareToBaseline(result, baseline, options.baseline)
    if (options.maxRegression !== undefined) {
      const pct = comparison.metrics['warm median'].delta?.pct ?? 0
      comparison.regression = { pct, limit: options.maxRegression, exceeded: pct > options.maxRegression }
      if (comparison.regression.exceeded) exitCode = 3
    }
    result.baseline = comparison
  }

  if (options.out !== undefined) {
    mkdirSync(dirname(options.out), { recursive: true })
    writeFileSync(options.out, `${JSON.stringify(result, null, 2)}\n`)
  }
  if (options.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  else printReport(result, options)
  return exitCode
}

main().then(
  code => { process.exitCode = code },
  error => {
    if (error instanceof UsageError) {
      process.stderr.write(`error: ${error.message}\n\n${USAGE}\n`)
      process.exitCode = 2
      return
    }
    process.stderr.write(`error: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  },
)
