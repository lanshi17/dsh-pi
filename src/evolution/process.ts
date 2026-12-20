/**
 * Shell-free child-process execution and argv parsing for evolution commands.
 *
 * @module dsh-pi/evolution/process
 */

import { spawn } from 'node:child_process'

/** Result of one finished child process. */
export interface ProcessResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/** Options for {@link runProcess}. */
export interface RunProcessOptions {
  readonly cwd?: string
  readonly stdin?: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly env?: NodeJS.ProcessEnv
  readonly maxOutputBytes?: number
}

/** Longest stdout/stderr retained per child; default 4 MiB each. */
export const DEFAULT_MAX_OUTPUT_BYTES = 4 * 1024 * 1024

/**
 * Split a configured command string into argv without invoking a shell.
 * Supports whitespace separation, single and double quotes, and backslash escapes.
 * @param command - configured command line.
 * @returns argv tokens.
 * @throws when quotes are unterminated or the command is empty.
 */
export function parseCommandLine(command: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | undefined
  let escaped = false
  let started = false
  for (const character of command) {
    if (escaped) {
      current += character
      escaped = false
      started = true
      continue
    }
    if (character === '\\' && quote !== "'") {
      escaped = true
      started = true
      continue
    }
    if (quote !== undefined) {
      if (character === quote) quote = undefined
      else current += character
      started = true
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      started = true
      continue
    }
    if (/\s/u.test(character)) {
      if (started) {
        tokens.push(current)
        current = ''
        started = false
      }
      continue
    }
    current += character
    started = true
  }
  if (escaped) current += '\\'
  if (quote !== undefined) throw new Error(`unterminated ${quote} in command: ${command}`)
  if (started) tokens.push(current)
  if (tokens.length === 0 || tokens[0] === '') throw new Error('command must not be empty')
  return tokens
}

/**
 * Run one child process without a shell and collect bounded output.
 * @param argv - executable plus arguments; never shell-interpreted.
 * @param options - working directory, stdin, timeout, signal and output bounds.
 * @returns exit code plus stdout/stderr.
 */
export function runProcess(argv: readonly string[], options: RunProcessOptions = {}): Promise<ProcessResult> {
  const [command, ...args] = argv
  if (command === undefined || command.trim() === '') {
    return Promise.reject(new Error('command must not be empty'))
  }
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
  const timeoutMs = options.timeoutMs
  return new Promise<ProcessResult>((resolve, reject) => {
    let settled = false
    let stdout = ''
    let stderr = ''
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const finish = (action: () => void): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      action()
    }
    const kill = (): void => {
      try {
        child.kill('SIGKILL')
      } catch {
        // The process may have exited between the error and the kill.
      }
    }
    const timer = timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          kill()
          finish(() => reject(new Error(`command timed out after ${String(timeoutMs)} ms`)))
        }, timeoutMs)
    const onAbort = (): void => {
      kill()
      finish(() => reject(new Error('command aborted')))
    }
    if (options.signal !== undefined) {
      if (options.signal.aborted) {
        onAbort()
        return
      }
      options.signal.addEventListener('abort', onAbort, { once: true })
    }
    const append = (current: string, chunk: Buffer): string => {
      const next = current + chunk.toString('utf8')
      if (Buffer.byteLength(next, 'utf8') > maxOutputBytes) {
        kill()
        finish(() => reject(new Error(`command output exceeded ${String(maxOutputBytes)} bytes`)))
        return next.slice(0, maxOutputBytes)
      }
      return next
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = append(stdout, chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = append(stderr, chunk)
    })
    child.on('error', (error: Error) => {
      finish(() => reject(new Error(`could not start ${command}: ${error.message}`)))
    })
    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      finish(() => resolve({
        code: code ?? (signal === null ? 1 : 128),
        stdout,
        stderr,
      }))
    })
    child.stdin?.on('error', () => {
      // A command that closes stdin early is handled by the exit code.
    })
    if (options.stdin !== undefined) child.stdin?.end(options.stdin)
    else child.stdin?.end()
  })
}
