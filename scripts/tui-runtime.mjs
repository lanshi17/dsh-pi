import { isMainThread } from 'node:worker_threads'
import { spawn, spawnSync as nodeSpawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { visibleWidth } from '@oh-my-pi/pi-natives'
import Color from 'color'
import which from 'which'

// Same sequence set Bun.stripANSI removes: OSC, DCS/SOS/PM/APC control
// strings, CSI and two/three-byte escapes. An unterminated string consumes
// the rest of the input, matching Bun's stripper.
const ANSI_OSC = String.raw`(?:\u001B\]|\u009D)[\s\S]*?(?:\u0007|\u001B\u005C|\u009C|$)`
const ANSI_CONTROL_STRING = String.raw`(?:\u001B[PX^_k]|[\u0090\u0098\u009E\u009F])[\s\S]*?(?:\u001B\u005C|\u009C|$)`
const ANSI_CSI = String.raw`(?:\u001B\[|\u009B)[\u0030-\u003F]*[\u0020-\u002F]*[\u0040-\u007E]`
const ANSI_ESCAPE = String.raw`\u001B(?:[\u0020-\u002F]+[\u0030-\u007E]|[\dA-PR-TZcf-oq-uy=><~|}])`
const ANSI_PATTERN = new RegExp(
  `${ANSI_OSC}|${ANSI_CONTROL_STRING}|${ANSI_CSI}|${ANSI_ESCAPE}`,
  'g',
)

function stripANSI(input) {
  if (typeof input !== 'string') throw new TypeError(`Expected a string, got ${typeof input}`)
  if (!input.includes('\u001B') && !input.includes('\u009B')) return input
  return input.replace(ANSI_PATTERN, '')
}

function sleepSync(milliseconds) {
  const duration = Math.max(0, Number(milliseconds) || 0)
  if (duration === 0) return
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, duration)
}

function spawnSync(command, options = {}) {
  const argv = Array.isArray(command) ? command : command?.cmd
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new TypeError('Bun.spawnSync expects a command array')
  }
  const [file, ...args] = argv
  const result = nodeSpawnSync(file, args, {
    env: options.env,
    stdio: [options.stdin ?? 'pipe', options.stdout ?? 'pipe', options.stderr ?? 'pipe'],
    timeout: options.timeout,
    ...(options.maxBuffer === undefined ? {} : { maxBuffer: options.maxBuffer }),
  })
  return {
    success: result.error === undefined && result.status === 0,
    exitCode: result.status ?? 1,
    signal: result.signal ?? null,
    stdout: result.stdout ?? Buffer.alloc(0),
    stderr: result.stderr ?? Buffer.alloc(0),
    error: result.error,
  }
}

function randomUUIDv7() {
  const bytes = randomBytes(16)
  const now = BigInt(Date.now())
  for (let index = 0; index < 6; index += 1) {
    bytes[index] = Number((now >> BigInt(8 * (5 - index))) & 0xffn)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

class CryptoHasher {
  #hash

  constructor(algorithm = 'sha256') {
    this.#hash = createHash(algorithm)
  }

  update(data) {
    this.#hash.update(data)
    return this
  }

  digest(encoding) {
    return encoding === undefined ? new Uint8Array(this.#hash.digest()) : this.#hash.digest(encoding)
  }
}

// The DSH host has no Bun image decoder. Reject asynchronously so callers log
// the failure and keep the text fallback instead of failing the frame.
class Image {
  constructor(bytes) {
    this.bytes = bytes
  }

  png() {
    return {
      toBase64: async () => {
        throw new Error('Bun.Image is unavailable in the DSH host')
      },
    }
  }
}

// Local to the generated bundle. DSH and its other plugins keep their globals.
export const Bun = {
  Image,
  CryptoHasher,
  isMainThread,
  env: process.env,
  main: process.argv[1] ?? '',
  sleep,
  sleepSync,
  spawnSync,
  randomUUIDv7,
  stripANSI,
  stringWidth: text => visibleWidth(text, 0),
  which: (name, options) => which.sync(name, { path: options?.PATH, nothrow: true }),
  // OMP uses the hash only as a Map key for (command, cwd, PATH).
  hash: (part, prefix = '') => `${prefix}${part.length}:${part}`,
  spawn({ cmd: [file, ...args], stdin, stdout, stderr }) {
    return spawn(file, args, { stdio: [stdin, stdout, stderr] })
  },
  color(value, format) {
    let color
    try {
      color = Color(value).rgb().round()
    } catch {
      return null
    }
    const [r, g, b] = color.array()
    const alpha = color.alpha()
    switch (format) {
      case 'hex': return color.hex()
      case 'css': return color.string()
      case 'rgb': return `rgb(${r}, ${g}, ${b})`
      case 'rgba': return `rgba(${r}, ${g}, ${b}, ${alpha})`
      case '{rgb}': return { r, g, b }
      case '{rgba}': return { r, g, b, a: alpha }
      case '[rgb]': return [r, g, b]
      case '[rgba]': return [r, g, b, Math.round(alpha * 255)]
      case 'number': return (r << 16) | (g << 8) | b
      case 'ansi-16': return `\x1b[${color.ansi16().color[0] ?? 37}m`
      case 'ansi-16m': return `\x1b[38;2;${r};${g};${b}m`
      case 'ansi-256': return `\x1b[38;5;${color.ansi256().array()[0]}m`
      default: throw new Error(`Unsupported OMP color format: ${format}`)
    }
  },
}
