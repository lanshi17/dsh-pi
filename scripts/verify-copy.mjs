#!/usr/bin/env node
/**
 * Prove whether this machine's dsh-pi emits a terminal clipboard write.
 *
 * A drag-copy bug splits in two: the app either writes an OSC 52 sequence or it
 * does not. A terminal or multiplexer that drops the write looks identical from
 * the user's side, so this script drives the real TUI under `script(1)` and
 * inspects the bytes the app sent to its pseudo-terminal.
 *
 * Two probes:
 *   drag   left-press, drag and release across the transcript, then Ctrl+C —
 *          the fullscreen selection path
 *   probe  type `/copy test` — the command path, present in every version that
 *          ships `/copy`
 *
 * The report also says whether the running build enables drag tracking
 * (`DEC ?1002h`), which is the difference between an old release and a dropped
 * clipboard write.
 *
 * POSIX only: the probe needs script(1) and a working profile.
 *
 * Usage: node scripts/verify-copy.mjs [options]
 */

import { spawn, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

/** Lazily sized output keeps a chatty repaint from pinning unbounded memory. */
const MAX_CAPTURE = 4_000_000
/** The marker `/copy test` puts on the clipboard. */
const PROBE_MARKER = 'dsh-pi-copy-test'
/** OSC 52 set sequence; the match group is the base64 payload. */
const OSC52 = /\u001b\]52;c;([A-Za-z0-9+/=]*)(?:\u0007|\u001b\\)/u
/** Mouse modes the fullscreen renderer enables when it supports drag selection. */
const DRAG_TRACKING = /\u001b\[\?1002h/u
/**
 * Fullscreen ownership, so a failure distinguishes inline mode from a bug.
 */
const ALT_SCREEN = /\u001b\[\?1049h/u
/** The tmux DCS envelope that carries a clipboard write to the client. */
const TMUX_ENVELOPE = /\u001bPtmux;/u
/** A GNU screen DCS chunk that starts a clipboard write. */
const SCREEN_ENVELOPE = /\u001bP\u001b\]52;c;/u

const USAGE = `dsh-pi clipboard write probe

Usage:
  node scripts/verify-copy.mjs [options]

Options:
  --mode <drag|probe>   drag (default) or probe
  --entry <command>     App to run (default: $DSH_PI_DSH or dsh)
  --args <text>         Arguments for the app (default: "--profile dsh-pi")
  --home <dir>          DSH_HOME for the launch (default: the app's own)
  --ready <regex>       Prompt pattern that ends startup (default: dsh\\s+>)
  --drag <y1:x1-y2:x2>  Selection endpoints, 1-based cells (default: 3:2-12:60)
  --wait <ms>           Time to wait for the clipboard write (default: 8000)
  --startup <ms>        Startup budget before the probe gives up (default: 120000)
  --json                Write the machine-readable result to stdout
  -h, --help            This text

Exit codes:
  0  the app wrote the clipboard payload
  1  the app started but did not write it
  2  usage or environment problem (no script(1), startup failure)`

class UsageError extends Error {}

function quote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`
}

function parseDrag(spec) {
  const match = /^(\d+):(\d+)-(\d+):(\d+)$/u.exec(spec)
  if (match === null) throw new UsageError(`--drag needs y1:x1-y2:x2, got ${JSON.stringify(spec)}`)
  const [y1, x1, y2, x2] = match.slice(1).map(Number)
  return { y1, x1, y2, x2 }
}

export function parseOptions(argv) {
  const options = {
    mode: 'drag',
    entry: process.env.DSH_PI_DSH ?? 'dsh',
    args: '--profile dsh-pi',
    home: undefined,
    ready: String.raw`dsh\s+>`,
    drag: { y1: 3, x1: 2, y2: 12, x2: 60 },
    waitMs: 8_000,
    startupMs: 120_000,
    json: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    const value = () => {
      const next = argv[index + 1]
      if (next === undefined) throw new UsageError(`${argument} needs a value`)
      index += 1
      return next
    }
    switch (argument) {
      case '--mode': options.mode = value(); break
      case '--entry': options.entry = value(); break
      case '--args': options.args = value(); break
      case '--home': options.home = value(); break
      case '--ready': options.ready = value(); break
      case '--drag': options.drag = parseDrag(value()); break
      case '--wait': options.waitMs = Number(value()); break
      case '--startup': options.startupMs = Number(value()); break
      case '--json': options.json = true; break
      case '-h':
      case '--help': throw new UsageError('help')
      default: throw new UsageError(`unknown option ${JSON.stringify(argument)}`)
    }
  }
  if (options.mode !== 'drag' && options.mode !== 'probe') throw new UsageError('--mode is drag or probe')
  if (!Number.isFinite(options.waitMs) || options.waitMs <= 0) throw new UsageError('--wait needs a positive number')
  if (!Number.isFinite(options.startupMs) || options.startupMs <= 0) throw new UsageError('--startup needs a positive number')
  return options
}

/** macOS and util-linux spell the pseudo-terminal wrapper differently. */
function scriptInvocation(command) {
  return process.platform === 'darwin'
    ? { command: 'script', args: ['-q', '/dev/null', '/bin/sh', '-c', command] }
    : { command: 'script', args: ['-q', '-e', '-c', command, '/dev/null'] }
}

function killTree(child) {
  for (const pid of [-child.pid, child.pid]) {
    try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ }
  }
}

/** Drop terminal controls so prompt matching survives color and repaints. */
function visible(text) {
  return text.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/gu, '')
    .replace(/\u001b\[[0-9;:<=>?]*[ -/]*[@-~]/gu, '')
    .replace(/\r/gu, '\n')
}

const sleep = ms => new Promise(resolveSleep => { setTimeout(resolveSleep, ms) })

/** One SGR mouse report: button/coordinates in cells, `M` press, `m` release. */
const mouse = (button, x, y, release = false) => `\u001b[<${String(button)};${String(x)};${String(y)}${release ? 'm' : 'M'}`

/**
 * Drive one app launch and report what reached the pseudo-terminal.
 * @param options - parsed command line.
 * @returns the probe result, never throws for an app-level failure.
 */
async function probe(options) {
  const app = [quote(options.entry), ...options.args.split(/\s+/u).filter(Boolean).map(quote)].join(' ')
  const { command, args } = scriptInvocation(`exec ${app}`)
  const env = { ...process.env, TERM: process.env.TERM ?? 'xterm-256color' }
  // A network update check is not part of the question being asked.
  if (env.DSH_PI_AUTO_UPDATE === undefined) env.DSH_PI_AUTO_UPDATE = '0'
  if (options.home !== undefined) env.DSH_HOME = resolve(options.home)
  let capture = ''
  let startupOutput = ''
  const child = spawn(command, args, { cwd: process.cwd(), env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
  const read = chunk => {
    capture = (capture + chunk.toString('utf8')).slice(-MAX_CAPTURE)
    startupOutput = visible(capture).slice(-8_000)
  }
  child.stdout.on('data', read)
  child.stderr.on('data', read)
  const closed = new Promise(resolveClose => {
    child.once('error', () => resolveClose('spawn failed'))
    child.once('close', () => resolveClose('app exited'))
  })
  let exited
  void closed.then(reason => { exited = reason })

  const readyPattern = new RegExp(options.ready, 'u')
  const startupDeadline = Date.now() + options.startupMs
  while (!readyPattern.test(visible(capture))) {
    if (exited !== undefined) {
      killTree(child)
      return { ready: false, reason: exited, emitted: false, detail: startupOutput.slice(-1_500) }
    }
    if (Date.now() > startupDeadline) {
      killTree(child)
      return { ready: false, reason: `no prompt within ${String(options.startupMs)} ms`, emitted: false, detail: startupOutput.slice(-1_500) }
    }
    await sleep(100)
  }
  // Let the first full frame land so the drag targets painted rows.
  await sleep(1_000)
  const started = capture.length
  if (options.mode === 'probe') {
    child.stdin.write('/copy test\r')
  } else {
    const { y1, x1, y2, x2 } = options.drag
    child.stdin.write(mouse(0, x1, y1) + mouse(32, Math.min(x2, x1 + 8), y1) + mouse(32, x2, y2) + mouse(0, x2, y2, true))
    await sleep(300)
    child.stdin.write('\u0003')
  }

  const waitDeadline = Date.now() + options.waitMs
  let match = null
  for (;;) {
    match = OSC52.exec(capture.slice(started))
    if (match !== null) break
    if (exited !== undefined || Date.now() > waitDeadline) break
    await sleep(100)
  }
  killTree(child)
  const recent = visible(capture.slice(started))
  const payload = match?.[1] ?? ''
  const decoded = payload === '' ? '' : Buffer.from(payload, 'base64').toString('utf8')
  return {
    ready: true,
    mode: options.mode,
    emitted: match !== null,
    dragTracking: DRAG_TRACKING.test(capture),
    alternateScreen: ALT_SCREEN.test(capture),
    passthrough: TMUX_ENVELOPE.test(capture) ? 'tmux' : SCREEN_ENVELOPE.test(capture) ? 'screen' : 'none',
    remote: Boolean(process.env.SSH_CONNECTION ?? process.env.SSH_TTY ?? process.env.SSH_CLIENT),
    notice: /Copied (?:the selection|assistant reply)|已通过 OSC 52 复制/u.test(recent),
    marker: decoded.includes(PROBE_MARKER),
    bytes: decoded === '' ? 0 : Buffer.byteLength(decoded, 'utf8'),
    preview: decoded.slice(0, 200),
    detail: match === null ? recent.slice(-1_500) : '',
  }
}

function report(options, result) {
  if (options.json) {
    process.stdout.write(`${JSON.stringify({ mode: options.mode, ...result }, null, 2)}\n`)
    return
  }
  if (!result.ready) {
    process.stdout.write(`probe: the app never reached its prompt (${result.reason})\n${result.detail}\n`)
    return
  }
  const lines = [
    `mode:     ${result.mode}`,
    `fullscreen: ${result.alternateScreen ? 'yes' : 'no'}`,
    `drag tracking (?1002h): ${result.dragTracking ? 'enabled in this build' : 'missing — this build predates drag selection'}`,
    `session:  ${result.remote ? 'SSH — terminal sequence only' : 'local — terminal sequence plus the host clipboard writer'}`,
    `pass-through: ${result.passthrough === 'none' ? 'none (plain OSC 52)' : `wrapped for ${result.passthrough}`}`,
    `clipboard write: ${result.emitted ? `emitted (${String(result.bytes)} bytes)` : 'not emitted'}`,
  ]
  if (result.emitted && options.mode === 'probe') lines.push(`marker present: ${result.marker ? 'yes' : 'no'}`)
  if (result.emitted && options.mode === 'drag') lines.push(`copy notice: ${result.notice ? 'shown' : 'missing'}`)
  if (result.preview !== '') lines.push(`payload: ${JSON.stringify(result.preview)}`)
  if (!result.emitted && result.detail !== '') lines.push(`last output:\n${result.detail}`)
  process.stdout.write(`${lines.join('\n')}\n`)
}

async function main(argv) {
  let options
  try {
    options = parseOptions(argv)
  } catch (error) {
    process.stdout.write(`${error.message === 'help' ? USAGE : `dsh-pi verify-copy: ${error.message}\n\n${USAGE}`}\n`)
    return error.message === 'help' ? 0 : 2
  }
  if (process.platform === 'win32') {
    process.stdout.write('dsh-pi verify-copy: the probe needs script(1); run it on the machine that hosts the TUI\n')
    return 2
  }
  if (spawnSync('script', ['--version'], { stdio: 'ignore' }).error !== undefined && process.platform !== 'darwin') {
    process.stdout.write('dsh-pi verify-copy: script(1) is required\n')
    return 2
  }
  const result = await probe(options)
  report(options, result)
  return result.ready && result.emitted ? 0 : result.ready ? 1 : 2
}

process.exitCode = await main(process.argv.slice(2))
