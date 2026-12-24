import { isMainThread } from 'node:worker_threads'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { visibleWidth } from '@oh-my-pi/pi-natives'
import Color from 'color'
import which from 'which'

// Local to the generated bundle. DSH and its other plugins keep their globals.
export const Bun = {
  isMainThread,
  env: process.env,
  main: process.argv[1] ?? '',
  sleep,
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
    switch (format) {
      case 'hex': return color.hex()
      case 'css': return color.string()
      case '{rgb}': return { r, g, b }
      case 'ansi-16m': return `\x1b[38;2;${r};${g};${b}m`
      case 'ansi-256': return `\x1b[38;5;${color.ansi256().array()[0]}m`
      default: throw new Error(`Unsupported OMP color format: ${format}`)
    }
  },
}
