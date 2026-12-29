/**
 * Process terminal adapter for dsh-pi's screen/TUI layer. Raw stdin is split
 * into complete sequences by OMP 19's InputTokenizer so keybindings, mouse
 * reports and bracketed pastes reach TUI listeners one event at a time, while
 * the process output path keeps dsh-pi's scrollback-safe writes and appearance
 * reporting.
 */
import { InputTokenizer } from '@oh-my-pi/pi-tui/driver/input/tokenizer'
import { parseReply } from '@oh-my-pi/pi-tui/driver/input/replies'
import { writeTerminalSequence } from './primitives.ts'
import type { Terminal, TerminalAppearance } from './types.ts'

function isDetachedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false
  const code = error.code
  return typeof code === 'string' && ['EIO', 'EBADF', 'ENOTTY', 'EPIPE'].includes(code)
}

const BRACKETED_PASTE_START = '\x1b[200~'
const BRACKETED_PASTE_END = '\x1b[201~'
const ENABLE_BRACKETED_PASTE = '\x1b[?2004h'
const DISABLE_BRACKETED_PASTE = '\x1b[?2004l'
const ENABLE_KITTY_KEYS = '\x1b[>5u'
const DISABLE_KITTY_KEYS = '\x1b[<u'
const SHOW_CURSOR = '\x1b[?25h'
const OSC_11_QUERY = '\x1b]11;?\x07'
const OSC_COLOR_RE = /^\x1b\]11;(?:rgb:)?([0-9a-f]{2,4})\/([0-9a-f]{2,4})\/([0-9a-f]{2,4})(?:\x07|\x1b\\)$/iu

function parseAppearance(sequence: string): TerminalAppearance | undefined {
  const match = OSC_COLOR_RE.exec(sequence)
  if (match === null) return undefined
  const component = (text: string): number => {
    const normalized = text.length === 2 ? `${text}${text}` : text.length === 4 ? text.slice(0, 2) : text
    return Number.parseInt(normalized, 16)
  }
  const r = component(match[1] ?? '')
  const g = component(match[2] ?? '')
  const b = component(match[3] ?? '')
  const luminance = (r * 299 + g * 587 + b * 114) / 1000
  return luminance < 128 ? 'dark' : 'light'
}

export class ProcessTerminal implements Terminal {
  readonly output = process.stdout
  private active = false
  private wasRaw = false
  private inputHandler: ((data: string) => void) | undefined
  private resizeHandler: (() => void) | undefined
  private disconnectHandler: (() => void) | undefined
  private tokenizer: InputTokenizer | undefined
  private kittyActive = false
  private appearanceCallbacks = new Set<(appearance: TerminalAppearance) => void>()
  private appearance: TerminalAppearance | undefined
  private lastInputAt = 0
  private stdinData: ((chunk: string | Buffer) => void) | undefined
  private stdinEnd: (() => void) | undefined
  private stdinClose: (() => void) | undefined
  private stdinError: ((error: Error) => void) | undefined
  private stdoutResize: (() => void) | undefined

  get columns(): number {
    const width = process.stdout.columns
    return typeof width === 'number' && width > 0 ? width : 80
  }

  get rows(): number {
    const height = process.stdout.rows
    return typeof height === 'number' && height > 0 ? height : 24
  }

  get isActive(): boolean {
    return this.active
  }

  write(data: string): void {
    if (data === '') return
    try {
      process.stdout.write(data)
    } catch {
      if (this.active) this.disconnect()
    }
  }

  start(onInput: (data: string) => void, onResize: () => void, onDisconnect?: () => void): void {
    if (this.active) return
    this.active = true
    this.inputHandler = onInput
    this.resizeHandler = onResize
    this.disconnectHandler = onDisconnect
    this.lastInputAt = Date.now()
    const sink = {
      sequence: (seq: string) => {
        if (!this.active) return
        this.lastInputAt = Date.now()
        const appearance = parseAppearance(seq)
        if (appearance !== undefined) {
          this.setAppearance(appearance)
          return
        }
        const reply = parseReply(seq)
        if (reply !== null) {
          if (reply.type === 'kittyKeyboard' && !this.kittyActive) {
            this.kittyActive = true
            if (this.tokenizer !== undefined) this.tokenizer.kitty = true
            this.write(ENABLE_KITTY_KEYS)
          }
          if ((reply.type === 'decrpm' && reply.mode === 5522) || reply.type === 'other') {
            this.inputHandler?.(seq)
          }
          return
        }
        this.inputHandler?.(seq)
      },
      paste: (text: string) => {
        if (!this.active) return
        this.lastInputAt = Date.now()
        this.inputHandler?.(`${BRACKETED_PASTE_START}${text}${BRACKETED_PASTE_END}`)
      },
    }
    this.kittyActive = false
    this.tokenizer = new InputTokenizer(sink)
    try {
      this.wasRaw = process.stdin.isRaw === true
      process.stdin.setRawMode(true)
    } catch (error: unknown) {
      // Not a TTY (pipes/tests): no raw mode, still read what arrives.
      if (process.stdin.isTTY === true) {
        this.active = false
        this.tokenizer = undefined
        throw error
      }
    }
    const onData = (chunk: string | Buffer): void => {
      if (!this.active) return
      this.lastInputAt = Date.now()
      this.tokenizer?.process(typeof chunk === 'string' ? chunk : chunk.toString())
    }
    const onEnd = (): void => this.disconnect()
    const onClose = (): void => this.disconnect()
    const onError = (_error: Error): void => this.disconnect()
    this.stdinData = onData
    this.stdinEnd = onEnd
    this.stdinClose = onClose
    this.stdinError = onError
    process.stdin.on('data', onData)
    process.stdin.on('end', onEnd)
    process.stdin.on('close', onClose)
    process.stdin.on('error', onError)
    process.stdin.resume()
    this.stdoutResize = () => {
      if (this.active) this.resizeHandler?.()
    }
    process.stdout.on('resize', this.stdoutResize)
    this.write(`${ENABLE_BRACKETED_PASTE}\x1b[?u${SHOW_CURSOR}`)
    this.write(OSC_11_QUERY)
  }

  private disconnect(): void {
    if (!this.active) return
    const callback = this.disconnectHandler
    this.detachInput()
    try {
      // Keep `active` true through the callback so TUI.stop()'s terminal.stop()
      // still disables bracketed paste/Kitty keys and restores raw mode.
      callback?.()
    } finally {
      this.active = false
    }
  }

  private detachInput(): void {
    if (this.stdinData !== undefined) process.stdin.off('data', this.stdinData)
    if (this.stdinEnd !== undefined) process.stdin.off('end', this.stdinEnd)
    if (this.stdinClose !== undefined) process.stdin.off('close', this.stdinClose)
    if (this.stdinError !== undefined) process.stdin.off('error', this.stdinError)
    if (this.stdoutResize !== undefined) process.stdout.off('resize', this.stdoutResize)
    this.stdinData = undefined
    this.stdinEnd = undefined
    this.stdinClose = undefined
    this.stdinError = undefined
    this.stdoutResize = undefined
    this.inputHandler = undefined
    this.resizeHandler = undefined
    this.disconnectHandler = undefined
    this.tokenizer?.flush()
    this.tokenizer = undefined
  }

  stop(): void {
    const wasActive = this.active
    this.active = false
    if (wasActive) {
      try {
        this.write(`${DISABLE_BRACKETED_PASTE}${this.kittyActive ? DISABLE_KITTY_KEYS : ''}${SHOW_CURSOR}`)
        this.kittyActive = false
      } catch {
        // The terminal may already be gone.
      }
    }
    this.detachInput()
    try {
      process.stdin.pause()
    } catch {
      // Ignore a detached stream.
    }
    if (wasActive) {
      try {
        if (process.stdin.isTTY === true) process.stdin.setRawMode(this.wasRaw)
      } catch (error: unknown) {
        if (!isDetachedError(error)) throw error
      }
    }
  }

  async drainInput(maxMs = 1000, idleMs = 50): Promise<void> {
    if (!this.active) return
    const deadline = Date.now() + Math.max(0, maxMs)
    for (;;) {
      const now = Date.now()
      if (now >= deadline) break
      const quietFor = now - this.lastInputAt
      if (quietFor >= idleMs) break
      const { promise, resolve } = Promise.withResolvers<void>()
      setTimeout(resolve, Math.min(10, Math.max(0, deadline - now)))
      await promise
    }
    this.tokenizer?.flush()
  }

  setTitle(title: string): void {
    try {
      writeTerminalSequence(`\x1b]0;${title.replace(/[\x00-\x1f\x7f]/gu, '')}\x07`)
    } catch {
      // Best-effort.
    }
  }

  private setAppearance(appearance: TerminalAppearance): void {
    if (appearance === this.appearance) return
    this.appearance = appearance
    for (const callback of this.appearanceCallbacks) callback(appearance)
  }

  onAppearanceChange(callback: (appearance: TerminalAppearance) => void): void {
    this.appearanceCallbacks.add(callback)
    if (this.appearance !== undefined) callback(this.appearance)
  }

  refreshAppearance(): void {
    try {
      this.write(OSC_11_QUERY)
    } catch {
      // Best-effort.
    }
  }
}
