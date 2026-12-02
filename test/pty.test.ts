/**
 * PTY driver: boots the real pi-tui/screen/suspend path under a pseudo-terminal
 * and drives it with keystrokes.
 * @module dsh-pi/test/pty
 */

import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const fixture = fileURLToPath(new URL('./fixtures/tui-probe.mjs', import.meta.url))

/** Whether this platform can allocate a PTY with `script`. */
function ptyAvailable(): boolean {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return false
  return spawnSync('sh', ['-c', 'command -v script'], { stdio: 'ignore' }).status === 0
}

interface PtyRun {
  readonly child: ChildProcessWithoutNullStreams
  readonly output: () => string
  waitFor(predicate: (text: string) => boolean, timeoutMs?: number): Promise<string>
  write(text: string): void
  waitExit(timeoutMs?: number): Promise<number | null>
}

function startPty(): PtyRun {
  const command = `"${process.execPath}" --import tsx "${fixture}"`
  const args = process.platform === 'darwin'
    ? ['-q', '/dev/null', '/bin/sh', '-c', command]
    : ['-q', '-e', '-c', command, '/dev/null']
  const child = spawn('script', args, { cwd: process.cwd(), env: { ...process.env, TERM: 'xterm-256color' }, stdio: ['pipe', 'pipe', 'pipe'] })
  let buffer = ''
  const append = (chunk: Buffer): void => { buffer += chunk.toString('utf8') }
  child.stdout.on('data', append)
  child.stderr.on('data', append)
  const output = (): string => buffer
  return {
    child,
    output,
    async waitFor(predicate, timeoutMs = 8_000) {
      const deadline = Date.now() + timeoutMs
      while (!predicate(buffer)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for output; captured:\n${buffer}`)
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      return buffer
    },
    write(text) {
      child.stdin.write(text)
    },
    waitExit(timeoutMs = 8_000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`did not exit; captured:\n${buffer}`)) }, timeoutMs)
        child.once('exit', code => { clearTimeout(timer); resolve(code) })
      })
    },
  }
}

test('the PTY fixture boots, suspends, restores, recolors and quits', { skip: !ptyAvailable() }, async () => {
  const pty = startPty()
  try {
    await pty.waitFor(text => text.includes('ready boot'))
    pty.write('s')
    await pty.waitFor(text => text.includes('SUSPENDED'))
    await pty.waitFor(text => text.includes('ready after-suspend'))
    pty.write('c')
    await pty.waitFor(text => text.includes('ready color') && /\x1b\[38;2;255;0;0mACCENT/u.test(text))
    pty.write('q')
    const code = await pty.waitExit()
    assert.equal(code, 0)
  } finally {
    if (pty.child.exitCode === null) pty.child.kill('SIGKILL')
  }
})
