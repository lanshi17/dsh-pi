/**
 * `/record`: tee the terminal's output into an asciinema v2 cast file.
 *
 * oh-my-pi records the screen to a replayable file. dsh-pi does the same at
 * the byte level: every write the TUI sends to the terminal is appended as an
 * `o` event, so `asciinema play <file>` replays the session exactly as it was
 * drawn. Recording is opt-in per toggle and stops on dispose.
 *
 * @module dsh-pi/terminal/chat/recorder
 */

import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs'
import { join } from 'node:path'

/** Options for one recording. */
export interface RecorderOptions {
  /** Directory for cast files; created on start. */
  readonly dir: string
  /** Terminal width for the cast header. */
  readonly columns: number
  /** Terminal height for the cast header. */
  readonly rows: number
  /** Clock override for tests. */
  readonly now?: () => number
  /** Environment facts written into the header. */
  readonly shell?: string
  readonly term?: string
}

/** Asciinema v2 header line. */
export function castHeader(columns: number, rows: number, shell: string | undefined, term: string | undefined, timestamp: number): string {
  return `${JSON.stringify({
    version: 2,
    width: columns,
    height: rows,
    timestamp: Math.floor(timestamp / 1000),
    env: { SHELL: shell ?? '', TERM: term ?? '' },
  })}\n`
}

/** One output event line. */
export function castEvent(seconds: number, data: string): string {
  return `${JSON.stringify([seconds, 'o', data])}\n`
}

/** An open recording. */
export class ScreenRecorder {
  private fd: number | undefined
  private readonly started: number

  private constructor(
    readonly path: string,
    private readonly clock: () => number,
  ) {
    this.started = clock()
  }

  /**
   * Create the cast file and write its header.
   * @param options - directory, size and clock.
   * @returns the open recorder.
   */
  static start(options: RecorderOptions): ScreenRecorder {
    mkdirSync(options.dir, { recursive: true, mode: 0o700 })
    const stamp = new Date().toISOString().replaceAll(/[:.]/gu, '-')
    const path = join(options.dir, `${stamp}.cast`)
    const clock = options.now ?? Date.now
    const recorder = new ScreenRecorder(path, clock)
    recorder.fd = openSync(path, 'wx', 0o600)
    try {
      writeSync(recorder.fd, castHeader(options.columns, options.rows, options.shell, options.term, clock()))
    } catch (error) {
      recorder.stop()
      throw error
    }
    return recorder
  }

  /**
   * Append one chunk of terminal output.
   * @param data - bytes the TUI wrote.
   */
  write(data: string): void {
    if (this.fd === undefined) return
    const seconds = Math.max(0, (this.clock() - this.started) / 1000)
    writeSync(this.fd, castEvent(seconds, data))
  }

  /** Close the file; later writes are ignored. */
  stop(): void {
    if (this.fd === undefined) return
    closeSync(this.fd)
    this.fd = undefined
  }
}
