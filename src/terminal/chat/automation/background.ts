/**
 * `/bg`: run a shell command in the background and report when it exits.
 *
 * oh-my-pi keeps long commands out of the transcript behind a job list. dsh-pi
 * has no host job service for shell commands, so this module owns a small,
 * explicit registry: each command runs detached in its own process group with
 * stdout/stderr appended to a log file under `~/.dsh-pi/bg/`, and the terminal
 * gets one notice when it exits.
 *
 * @module dsh-pi/terminal/chat/background
 */

import { spawn } from 'node:child_process'
import { closeSync, fstatSync, mkdirSync, openSync, readdirSync, readSync } from 'node:fs'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import { checkedDataPath } from '../../../shared/config/data-paths.js'

/** Upper bound on bytes read from the end of a background log during `/bg tail`. */
export const MAX_BACKGROUND_TAIL_BYTES = 256 * 1024

/** One tracked command. */
export interface BackgroundTask {
  readonly id: string
  readonly command: string
  pid: number | undefined
  readonly startedAt: number
  readonly logPath: string
  status: 'running' | 'exited'
  exitCode?: number
}

/** Options for one registry. */
export interface BackgroundOptions {
  /** Directory for logs; created on first start. */
  readonly dir: string
  /** Working directory for every command. */
  readonly cwd: string
  /** Called once when a command exits (or its process cannot be started). */
  readonly onExit: (task: BackgroundTask) => void
  /** Maximum concurrently tracked commands; defaults to 8. */
  readonly maxTasks?: number
}

/** Registry of background shell commands. */
export class BackgroundJobs {
  private readonly tasks: BackgroundTask[] = []
  private readonly children = new Map<string, ReturnType<typeof spawn>>()
  private next = 1

  constructor(private readonly options: BackgroundOptions) {}

  /** Tracked commands, newest first. */
  list(): readonly BackgroundTask[] {
    return [...this.tasks].reverse()
  }

  /**
   * Start one command.
   * @param command - shell command line.
   * @returns the tracked task.
   */
  start(command: string): BackgroundTask {
    const running = this.tasks.filter(task => task.status === 'running').length
    if (running >= (this.options.maxTasks ?? 8)) {
      throw new Error(`Too many background commands (limit ${String(this.options.maxTasks ?? 8)}); stop one first.`)
    }
    mkdirSync(this.options.dir, { recursive: true, mode: 0o700 })
    let id = ''
    let logPath = ''
    let fd = -1
    for (;;) {
      try {
        let highest = this.next - 1
        for (const name of readdirSync(this.options.dir)) {
          const match = /^bg-(\d+)\.log$/u.exec(name)
          if (match !== null) highest = Math.max(highest, Number(match[1]))
        }
        this.next = Math.max(this.next, highest + 1)
      } catch {
        // A directory race is retried through the exclusive open below.
      }
      id = `bg-${String(this.next)}`
      this.next += 1
      logPath = checkedDataPath(this.options.dir, `${id}.log`, this.options.dir)
      try {
        fd = openSync(logPath, 'wx', 0o600)
        break
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    const task: BackgroundTask = {
      id,
      command,
      pid: undefined,
      startedAt: Date.now(),
      logPath,
      status: 'running',
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn('sh', ['-c', command], {
        cwd: this.options.cwd,
        env: scrubbedParentEnv(),
        detached: true,
        stdio: ['ignore', fd, fd],
      })
    } finally {
      closeSync(fd)
    }
    this.tasks.push(task)
    task.pid = child.pid
    this.children.set(id, child)
    child.once('exit', (code) => {
      this.children.delete(id)
      task.status = 'exited'
      task.exitCode = code ?? 1
      this.options.onExit(task)
    })
    child.once('error', () => {
      this.children.delete(id)
      task.status = 'exited'
      task.exitCode = 1
      this.options.onExit(task)
    })
    child.unref()
    return task
  }

  /**
   * Terminate one running command's process group.
   * @param id - task id.
   * @returns whether a running task was signalled.
   */
  stop(id: string): boolean {
    const task = this.tasks.find(entry => entry.id === id)
    if (task === undefined || task.status !== 'running' || task.pid === undefined) return false
    try {
      process.kill(-task.pid, 'SIGTERM')
    } catch {
      try {
        process.kill(task.pid, 'SIGTERM')
      } catch {
        return false
      }
    }
    return true
  }

  /**
   * Run one tracked command again under a fresh id.
   * @param id - task id whose command is repeated.
   * @returns the new task.
   * @throws when the id is not tracked.
   */
  restart(id: string): BackgroundTask {
    const task = this.tasks.find(entry => entry.id === id)
    if (task === undefined) throw new Error(`No background command ${id}.`)
    return this.start(task.command)
  }

  /**
   * Read the tail of one command's log.
   * @param id - task id.
   * @param lines - number of trailing lines to return.
   * @returns the last lines, oldest first; empty when the log is missing.
   * @throws when the id is not tracked.
   */
  tail(id: string, lines = 20): string[] {
    const task = this.tasks.find(entry => entry.id === id)
    if (task === undefined) throw new Error(`No background command ${id}.`)
    let text = ''
    let fd: number | undefined
    try {
      fd = openSync(task.logPath, 'r')
      const size = fstatSync(fd).size
      const start = Math.max(0, size - MAX_BACKGROUND_TAIL_BYTES)
      const length = size - start
      if (length > 0) {
        const buffer = Buffer.allocUnsafe(length)
        const bytesRead = readSync(fd, buffer, 0, length, start)
        text = buffer.subarray(0, bytesRead).toString('utf8')
        // Drop a potentially split leading line when we skipped past the file start.
        if (start > 0) {
          const newline = text.indexOf('\n')
          text = newline >= 0 ? text.slice(newline + 1) : ''
        }
      }
    } catch {
      return []
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
    const all = text.split('\n')
    if (all.at(-1) === '') all.pop()
    return all.slice(Math.max(0, all.length - Math.max(1, lines)))
  }

  /** Stop tracking; children keep running because they are detached. */
  dispose(): void {
    for (const child of this.children.values()) {
      child.removeAllListeners('exit')
      child.removeAllListeners('error')
    }
    this.children.clear()
  }
}
