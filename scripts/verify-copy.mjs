#!/usr/bin/env node
/**
 * Prove where a dsh-pi session puts its clipboard writes, and who owns the screen.
 *
 * Two questions decide whether copying out of a terminal works:
 *   startup  does the app take the alternate buffer for its full-screen layout
 *            and report button-drag tracking without hover motion? DEC 1002/1006
 *            feeds the in-app copy-on-select drag engine; DEC 1003 (hover) would
 *            bury the input path in motion events for nothing.
 *   probe    does `/copy test` actually write an OSC 52 sequence? A terminal that
 *            accepts it then receives the marker; one that drops it does not.
 *
 * The script drives the real TUI under `script(1)` so both answers come from the
 * bytes the app wrote, not from reading its code.
 *
 * POSIX only: the probe needs script(1) and a working profile.
 *
 * Usage: node scripts/verify-copy.mjs [options]
 */

import { spawn, spawnSync } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'

/** Lazily sized output keeps a chatty repaint from pinning unbounded memory. */
const MAX_CAPTURE = 4_000_000
/** The marker `/copy test` puts on the clipboard. */
const PROBE_MARKER = 'dsh-pi-copy-test'
/** OSC 52 set sequence; the match group is the base64 payload. */
const OSC52 = /\u001b\]52;c;([A-Za-z0-9+/=]*)(?:\u0007|\u001b\\)/u
/** DEC mode 1049: the alternate buffer, restored byte-for-byte on exit. */
const ALT_SCREEN = /\u001b\[\?1049h/u
/** DEC mode 1002: button-drag tracking, the input the in-app selection reads. */
const DRAG_REPORTING = /\u001b\[\?1002h/u
/** DEC mode 1003: hover motion, which the app never requests. */
const HOVER_REPORTING = /\u001b\[\?1003h/u
/** Clear the visible screen and home the cursor — the first frame's window. */
const CLEAR_SCREEN = /\u001b\[2J\u001b\[H/u
/** The tmux DCS envelope that carries a clipboard write to the client. */
const TMUX_ENVELOPE = /\u001bPtmux;/u
/** A GNU screen DCS chunk that starts a clipboard write. */
const SCREEN_ENVELOPE = /\u001bP\u001b\]52;c;/u
/**
 * Host clipboard writers, in the order the app prefers them. A terminal that
 * ignores OSC 52 (every VTE build) only receives a copy through one of these.
 */
const HOST_WRITERS = ['termux-clipboard-set', 'pbcopy', 'clip', 'clip.exe', 'wl-copy', 'xclip', 'xsel', 'gpaste-client']

const USAGE = `dsh-pi clipboard and screen-ownership probe

Usage:
  node scripts/verify-copy.mjs [options]

Options:
  --mode <startup|probe>  startup (default) checks that the app took the
                          alternate buffer and reports button-drag tracking
                          without hover motion; probe runs /copy test and
                          requires the OSC 52 write
  --entry <command>       App to run (default: $DSH_PI_DSH or dsh)
  --args <text>           Arguments for the app (default: "--profile dsh-pi")
  --home <dir>            DSH_HOME for the launch (default: the app's own)
  --ready <regex>         Prompt pattern that ends startup (default: dsh\\\\s+>)
  --wait <ms>             Time to wait for the clipboard write (default: 8000)
  --startup <ms>          Startup budget before the probe gives up (default: 120000)
  --json                  Write the machine-readable result to stdout
  -h, --help              This text

Exit codes:
  0  startup: full-screen with button-drag mouse reporting (no hover)
     probe:   /copy test wrote its marker through OSC 52
  1  startup: inline, hover-tracking, or no mouse reporting
     probe:   no OSC 52 write or the marker is missing
  2  usage or environment problem (no script(1), startup failure)`

class UsageError extends Error {}

function quote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`
}

export function parseOptions(argv) {
  const options = {
    mode: 'startup',
    entry: process.env.DSH_PI_DSH ?? 'dsh',
    args: '--profile dsh-pi',
    home: undefined,
    ready: String.raw`dsh\s+>`,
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
      case '--wait': options.waitMs = Number(value()); break
      case '--startup': options.startupMs = Number(value()); break
      case '--json': options.json = true; break
      case '-h':
      case '--help': throw new UsageError('help')
      default: throw new UsageError(`unknown option ${JSON.stringify(argument)}`)
    }
  }
  if (options.mode !== 'startup' && options.mode !== 'probe') throw new UsageError('--mode is startup or probe')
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

/**
 * The first host clipboard writer installed here, if any. The app requires an
 * executable, so reporting a plain file would disagree with what it will run.
 * @returns the executable name, or `undefined` when the host cannot copy.
 */
function hostClipboardWriter() {
  for (const command of HOST_WRITERS) {
    for (const directory of (process.env.PATH ?? '').split(delimiter)) {
      if (directory === '') continue
      try {
        accessSync(join(directory, command), constants.X_OK)
        return command
      } catch {
        // Missing here or not executable: the next entry decides.
      }
    }
  }
  return undefined
}

/** Drop terminal controls so prompt matching survives color and repaints. */
function visible(text) {
  return text.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/gu, '')
    .replace(/\u001b\[[0-9;:<=>?]*[ -/]*[@-~]/gu, '')
    .replace(/\r/gu, '\n')
}

const sleep = ms => new Promise(resolveSleep => { setTimeout(resolveSleep, ms) })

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
  // Let the first full frame land so the startup facts cover the mounted UI.
  await sleep(1_000)
  const started = capture.length
  let match = null
  if (options.mode === 'probe') {
    child.stdin.write('/copy test\r')
    const waitDeadline = Date.now() + options.waitMs
    for (;;) {
      match = OSC52.exec(capture.slice(started))
      if (match !== null) break
      if (exited !== undefined || Date.now() > waitDeadline) break
      await sleep(100)
    }
  }
  killTree(child)
  const recent = visible(capture.slice(started))
  const payload = match?.[1] ?? ''
  const decoded = payload === '' ? '' : Buffer.from(payload, 'base64').toString('utf8')
  return {
    ready: true,
    mode: options.mode,
    emitted: match !== null,
    alternateScreen: ALT_SCREEN.test(capture),
    dragReporting: DRAG_REPORTING.test(capture),
    hoverReporting: HOVER_REPORTING.test(capture),
    cleared: CLEAR_SCREEN.test(capture),
    passthrough: TMUX_ENVELOPE.test(capture) ? 'tmux' : SCREEN_ENVELOPE.test(capture) ? 'screen' : 'none',
    hostWriter: hostClipboardWriter(),
    marker: decoded.includes(PROBE_MARKER),
    bytes: decoded === '' ? 0 : Buffer.byteLength(decoded, 'utf8'),
    detail: match === null && options.mode === 'probe' ? recent.slice(-1_500) : '',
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
  const screen = result.alternateScreen
    ? 'alternate buffer (the shell screen returns on exit)'
    : result.cleared ? 'inline, cleared once' : 'inline (no clear)'
  const mouse = result.hoverReporting
    ? 'hover-tracking (?1003h — the app never requests this)'
    : result.dragReporting
      ? 'drag-tracking (?1002h/?1006h — drags paint an in-app selection whose release copies; Shift+drag still selects natively)'
      : 'terminal-owned (no reporting, so drag-selection and the terminal’s copy shortcut work, but the in-app drag copy is off)'
  const lines = [
    `mode:        ${result.mode}`,
    `screen:      ${screen}`,
    `mouse:       ${mouse}`,
    `pass-through: ${result.passthrough === 'none' ? 'none (plain OSC 52)' : `wrapped for ${result.passthrough}`}`,
    `host writer: ${result.hostWriter ?? 'none installed — OSC 52 is the only route, and VTE terminals ignore it'}`,
  ]
  if (result.mode === 'probe') {
    lines.push(`clipboard:   ${result.emitted ? `OSC 52 emitted (${String(result.bytes)} bytes)` : 'no OSC 52 write'}`)
    if (result.emitted) lines.push(`marker:      ${result.marker ? 'present' : 'missing — /copy test changed'}`)
  }
  process.stdout.write(`${lines.join('\n')}\n`)
  if (result.detail !== '') process.stdout.write(`last output:\n${result.detail}\n`)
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
  if (!result.ready) return 2
  if (result.mode === 'probe') return result.emitted && result.marker ? 0 : 1
  return result.alternateScreen && result.dragReporting && !result.hoverReporting ? 0 : 1
}

process.exitCode = await main(process.argv.slice(2))
