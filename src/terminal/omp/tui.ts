/**
 * TUI compatibility host for dsh-pi's component tree. Inline output goes
 * through OMP 19's FrameWriter and TerminalImages (history commits, viewports,
 * resize replays, image protocols); fullscreen/alt-screen mode keeps ownership
 * of the alternate buffer with dsh-pi's ScreenController and writes the
 * FullscreenLayout rows directly.
 */
import { createRoot } from '@oh-my-pi/pi-tui'
import { FrameWriter } from '@oh-my-pi/pi-tui/driver/output/writer'
import { TerminalImages } from '@oh-my-pi/pi-tui/driver/images/store'
import * as session from '@oh-my-pi/pi-tui/driver/session'
import type { FramePlan } from '@oh-my-pi/pi-tui/driver/contract'
import { Container } from './components.ts'
import { CURSOR_MARKER, sliceWithWidth, truncateToWidth, visibleWidth } from './primitives.ts'
import { setCompatImages } from './image-store.ts'
import type {
  Component,
  Terminal,
  TerminalFrameProvider,
  TerminalFramePlan,
  TUIStartOptions,
} from './types.ts'

interface InputResult {
  readonly consume?: boolean
  readonly data?: string
}

type InputListener = (data: string) => InputResult | undefined

interface OverlayOptions {
  readonly width?: number | `${number}%`
  readonly minWidth?: number
  readonly maxHeight?: number | `${number}%`
  readonly anchor?: string
  readonly margin?: number | { readonly top?: number; readonly bottom?: number; readonly left?: number; readonly right?: number }
}

interface OverlayEntry {
  readonly component: Component
  readonly options: OverlayOptions
  readonly previousFocus: Component | null
  bounds?: { x: number; y: number; width: number; height: number; first: number; screenY: number }
}

function percentOrNumber(value: number | `${number}%` | undefined, total: number, fallback: number): number {
  if (value === undefined) return fallback
  return typeof value === 'number' ? value : Math.floor(total * Number.parseFloat(value) / 100)
}

function forceRepaintRow(row: string): string {
  if (row.includes('\u{10EEEE}') || row.includes('\x1b_G') || row.includes('\x1bP')
    || row.includes('\x1b]1337;')) return row
  const trailing = / +$/u.exec(row)
  if (trailing !== null) return `${row.slice(0, trailing.index)}\x1b[m${trailing[0]}`
  return `${row}\x1b[m`
}

function cursorOfMarker(rows: readonly string[]): {
  readonly rows: string[]
  readonly cursor: { readonly row: number; readonly col: number } | null
} {
  const cleaned: string[] = []
  let cursor: { row: number; col: number } | null = null
  for (let row = 0; row < rows.length; row++) {
    const line = rows[row] ?? ''
    const marker = line.indexOf(CURSOR_MARKER)
    if (marker < 0) {
      cleaned.push(line)
      continue
    }
    if (cursor === null) {
      cursor = { row, col: visibleWidth(line.slice(0, marker)) }
    }
    cleaned.push(line.replaceAll(CURSOR_MARKER, ''))
  }
  return { rows: cleaned, cursor }
}

export class TUI extends Container {
  readonly terminal: Terminal
  private showHardwareCursor: boolean
  private readonly inputListeners = new Set<InputListener>()
  private frameProvider: TerminalFrameProvider | undefined
  private focusedComponent: Component | null = null
  private started = false
  private renderTimer: NodeJS.Timeout | undefined
  private imageTimer: NodeJS.Timeout | undefined
  private clearScrollbackRequested = false
  private forceRepaintRequested = false
  private lastRepaintSuffix = false
  private writer: FrameWriter | undefined
  private images: TerminalImages | undefined
  private overlayStack: OverlayEntry[] = []
  private terminalInputHandler: ((data: string) => void) | undefined

  constructor(terminal: Terminal, showHardwareCursor = false) {
    super()
    this.terminal = terminal
    this.showHardwareCursor = showHardwareCursor
  }

  get isStarted(): boolean {
    return this.started
  }

  setShowHardwareCursor(enabled: boolean): void {
    if (enabled === this.showHardwareCursor) return
    this.showHardwareCursor = enabled
    if (this.focusedComponent !== null) {
      this.focusedComponent.setUseTerminalCursor?.(enabled)
    }
    this.requestRender(true)
  }

  isShowingHardwareCursor(): boolean {
    return this.showHardwareCursor
  }

  setFocus(component: Component | null): void {
    const previous = this.focusedComponent
    if (previous !== null && previous !== component && previous.focused !== undefined) {
      previous.focused = false
    }
    this.focusedComponent = component
    if (component !== null) {
      if ('focused' in component) component.focused = true
      component.setUseTerminalCursor?.(this.showHardwareCursor)
    }
  }

  getFocused(): Component | null {
    return this.focusedComponent
  }

  addInputListener(listener: InputListener, options?: { prepend?: boolean }): () => void {
    if (options?.prepend === true) {
      const entries = [listener, ...this.inputListeners]
      this.inputListeners.clear()
      for (const entry of entries) this.inputListeners.add(entry)
    } else {
      this.inputListeners.add(listener)
    }
    return () => {
      this.inputListeners.delete(listener)
    }
  }

  removeInputListener(listener: InputListener): void {
    this.inputListeners.delete(listener)
  }

  setFrameProvider(provider: TerminalFrameProvider | undefined): void {
    this.frameProvider = provider
    this.requestRender(true)
  }

  showOverlay(component: Component, options: OverlayOptions = {}): { hide(): void } {
    const entry: OverlayEntry = { component, options, previousFocus: this.focusedComponent }
    this.overlayStack.push(entry)
    this.setFocus(component)
    component.invalidate?.()
    this.requestRender(true)
    return {
      hide: () => {
        const index = this.overlayStack.indexOf(entry)
        if (index < 0) return
        this.overlayStack.splice(index, 1)
        if (this.focusedComponent === component) {
          const top = this.overlayStack[this.overlayStack.length - 1]
          this.setFocus(top?.component ?? entry.previousFocus)
        }
        this.requestRender(true)
      },
    }
  }

  private ensureImages(): TerminalImages {
    this.images ??= new TerminalImages({
      capabilities: () => session.terminalCapabilities(),
      budget: 16,
      screenRows: () => Math.max(1, this.terminal.rows),
    })
    setCompatImages(this.images)
    return this.images
  }

  start(options?: TUIStartOptions): void {
    if (this.started) return
    const images = this.ensureImages()
    this.started = true
    this.terminalInputHandler = data => this.handleTerminalInput(data)
    try {
      this.terminal.start(
        data => this.terminalInputHandler?.(data),
        () => this.handleResize(),
        () => this.handleDisconnect(),
      )
    } catch (error: unknown) {
      this.started = false
      setCompatImages(undefined)
      throw error
    }
    if (options?.clearScrollback === true) {
      this.clearScrollbackRequested = true
    }
    if (this.frameProvider !== undefined) {
      const writer = new FrameWriter({
        sink: {
          write: data => this.terminal.write(data),
          flush: async () => {},
        },
        columns: Math.max(1, this.terminal.columns),
        rows: Math.max(1, this.terminal.rows),
        synchronizedOutput: () => false,
        multiplexer: () => session.terminalCapabilities().multiplexer !== null,
        hostOwnsGrid: () => false,
        warp: () => false,
        inPlaceResize: () => true,
        resizeAvoidsAlternate: () => true,
        renewsSynchronizedOutput: () => false,
        growsBeforeResize: () => false,
        resizeScrollback: 'preserve',
        queryCursor: async () => null,
        switchScreen: () => ({ before: '', after: '' }),
        images: {
          takeSequences: (screen, rows) => images.takeSequences(screen, rows),
          enteredAlternate: () => images.enteredAlternate(),
          cleared: () => images.reset(),
        },
        canReplay: () => this.frameProvider?.beginHistoryReplay !== undefined,
        onInvalidate: (invalidation) => {
          if (invalidation === 'replay') this.frameProvider?.beginHistoryReplay?.()
          this.requestRender(true)
        },
      })
      this.writer = writer
      writer.start(null)
      if (this.clearScrollbackRequested) {
        try {
          this.terminal.write('\x1b[3J')
        } catch {
          // The terminal may already be gone.
        }
        this.clearScrollbackRequested = false
      }
    } else {
      images.enteredAlternate()
    }
    this.requestRender(true)
  }

  stop(): void {
    if (!this.started) return
    this.started = false
    this.clearRenderTimer()
    this.clearImageTimer()
    try {
      this.writer?.stop()
    } catch {
      // Teardown is best-effort.
    }
    this.writer = undefined
    this.images?.reset()
    setCompatImages(undefined)
    this.terminalInputHandler = undefined
    try {
      this.terminal.stop()
    } catch (error: unknown) {
      if (!isDetachedTerminalError(error)) throw error
    }
    try {
      this.terminal.write('\x1b[?25h')
    } catch {
      // The terminal may already be gone.
    }
  }

  private handleResize(): void {
    const columns = Math.max(1, this.terminal.columns)
    const rows = Math.max(1, this.terminal.rows)
    this.writer?.resize(columns, rows)
    this.requestRender(true)
  }

  private handleDisconnect(): void {
    if (this.started) this.stop()
  }

  private clearRenderTimer(): void {
    if (this.renderTimer !== undefined) {
      clearTimeout(this.renderTimer)
      this.renderTimer = undefined
    }
  }

  private clearImageTimer(): void {
    if (this.imageTimer !== undefined) {
      clearTimeout(this.imageTimer)
      this.imageTimer = undefined
    }
  }

  requestRender(force = false, options?: { readonly clearScrollback?: boolean }): void {
    if (!this.started) return
    if (force) this.forceRepaintRequested = true
    if (options?.clearScrollback === true) this.clearScrollbackRequested = true
    if (this.renderTimer !== undefined) return
    this.renderTimer = setTimeout(() => {
      this.renderTimer = undefined
      if (!this.started) return
      try {
        this.renderFrame()
      } catch (error: unknown) {
        this.handleRenderFailure(error)
      }
    }, 0)
  }

  requestComponentRender(_component: Component): void {
    this.requestRender()
  }

  private handleRenderFailure(error: unknown): void {
    // A render failure must not take down an interactive terminal session.
    this.terminal.write(`\r\nui-tui: render error: ${error instanceof Error ? error.message : String(error)}\r\n`)
  }

  /** Render once through the active backend. Kept public for forced handoffs. */
  renderNow(options?: { readonly clearScrollback?: boolean }): void {
    if (!this.started) return
    this.forceRepaintRequested = true
    if (options?.clearScrollback === true) this.clearScrollbackRequested = true
    this.clearRenderTimer()
    try {
      this.renderFrame()
    } catch (error: unknown) {
      this.handleRenderFailure(error)
    }
  }

  private handleTerminalInput(data: string): void {
    if (!this.started || data === '') return
    let current = data
    for (const listener of this.inputListeners) {
      let result: InputResult | undefined
      try {
        result = listener(current)
      } catch (error: unknown) {
        this.handleRenderFailure(error)
        continue
      }
      if (result?.consume === true) return
      if (result?.data !== undefined) current = result.data
    }
    if (current === '') return
    try {
      this.focusedComponent?.handleInput?.(current)
    } catch (error: unknown) {
      this.handleRenderFailure(error)
    }
    this.requestRender()
  }

  private renderFrame(): void {
    if (!this.started) return
    const forced = this.forceRepaintRequested
    this.forceRepaintRequested = false
    const suffix = forced ? !this.lastRepaintSuffix : false
    this.lastRepaintSuffix = suffix
    if (this.frameProvider !== undefined && this.writer !== undefined) {
      this.renderInlineFrame(this.frameProvider, this.writer, forced, suffix)
      if (this.clearScrollbackRequested) {
        this.clearScrollbackRequested = false
      }
      return
    }
    if (this.clearScrollbackRequested) this.clearScrollbackRequested = false
    this.renderDirectFrame()
  }

  private renderInlineFrame(
    provider: TerminalFrameProvider,
    writer: FrameWriter,
    forceRepaint: boolean,
    forceSuffix: boolean,
  ): void {
    const columns = Math.max(1, this.terminal.columns)
    const rows = Math.max(1, this.terminal.rows)
    const images = this.images
    let dispose = (): void => {}
    let frame: TerminalFramePlan | undefined
    const compose = (): void => {
      frame = createRoot(rootDispose => {
        dispose = rootDispose
        return provider.renderFrame({ columns, rows })
      })
    }
    compose()
    if (images !== undefined) {
      for (let attempt = 0; attempt < 3 && images.settle(); attempt++) {
        dispose()
        compose()
      }
    }
    const plan = frame ?? { viewport: [] }
    const prepared = cursorOfMarker(plan.viewport.slice(-rows))
    const history = plan.history === undefined
      ? undefined
      : {
          ...plan.history,
          rows: plan.history.rows.map(row => row.replaceAll(CURSOR_MARKER, '')),
        }
    const cursor = this.showHardwareCursor ? prepared.cursor : null
    const forcedRows = forceRepaint && forceSuffix
      ? prepared.rows.map(forceRepaintRow)
      : prepared.rows
    const framePlan: FramePlan = {
      viewport: forcedRows,
      cursor,
      ...(history === undefined ? {} : { history }),
    }
    let writtenId: number | undefined
    try {
      writtenId = writer.present(framePlan)
    } finally {
      dispose()
    }
    if (writtenId !== undefined) provider.acknowledgeHistory(writtenId)
    if (plan.history !== undefined && writtenId === undefined) {
      // The writer deferred this frame (resize/anchor); it will be re-rendered.
      this.requestRender(true)
    }
    this.scheduleImagePoll()
  }

  private renderDirectFrame(): void {
    const columns = Math.max(1, this.terminal.columns)
    const rows = Math.max(1, this.terminal.rows)
    const images = this.images
    let dispose = (): void => {}
    let content: readonly string[] = []
    const compose = (): void => {
      content = createRoot(rootDispose => {
        dispose = rootDispose
        return this.render(columns)
      })
    }
    compose()
    if (images !== undefined) {
      for (let attempt = 0; attempt < 3 && images.settle(); attempt++) {
        dispose()
        compose()
      }
    }
    const prepared = cursorOfMarker(content)
    const fitted: string[] = []
    for (let row = 0; row < rows; row++) {
      const line = prepared.rows[row] ?? ''
      const clipped = visibleWidth(line) > columns ? truncateToWidth(line, columns, '') : line
      fitted.push(clipped)
    }
    let imagesPrefix = ''
    if (images !== undefined) {
      try {
        const sequences = images.takeSequences('alternate', fitted)
        imagesPrefix = `${sequences.uploads}${sequences.commands}`
      } catch {
        imagesPrefix = ''
      }
    }
    const cursor = this.showHardwareCursor ? prepared.cursor : null
    const cursorSequence = cursor === null
      ? '\x1b[?25l'
      : `\x1b[${cursor.row + 1};${cursor.col + 1}H\x1b[?25h`
    const body = fitted.join('\x1b[0m\r\n')
    try {
      this.terminal.write(`${imagesPrefix}\x1b[?25l\x1b[2J\x1b[H${body}\x1b[0m${cursorSequence}`)
    } finally {
      dispose()
    }
    this.scheduleImagePoll()
  }

  private scheduleImagePoll(): void {
    if (this.images?.pending() !== true || !this.started || this.imageTimer !== undefined) return
    this.imageTimer = setTimeout(() => {
      this.imageTimer = undefined
      if (this.started && this.images?.pending() === true) {
        this.requestRender(true)
      }
    }, 40)
  }

  override render(width: number): readonly string[] {
    const base = [...super.render(width)]
    if (this.overlayStack.length === 0) return base
    const top = this.overlayStack[this.overlayStack.length - 1]!
    const height = Math.max(1, this.terminal.rows ?? 24)
    while (base.length < height) base.push('')
    const frame = base.slice(-height)
    const { component, options } = top
    const margin = (side: 'top' | 'bottom' | 'left' | 'right'): number =>
      Math.max(0, typeof options.margin === 'number' ? options.margin : options.margin?.[side] ?? 0)
    const left = Math.min(width - 1, margin('left'))
    const topInset = Math.min(height - 1, margin('top'))
    const availableWidth = Math.max(1, width - left - margin('right'))
    const availableHeight = Math.max(1, height - topInset - margin('bottom'))
    const columns = Math.min(availableWidth, Math.max(1, options.minWidth ?? 0, percentOrNumber(options.width, width, 80)))
    const limit = Math.min(availableHeight, Math.max(1, percentOrNumber(options.maxHeight, height, availableHeight)))
    const content = [...component.render(columns)]
    const rows = options.anchor?.startsWith('bottom') === true ? content.slice(-limit) : content.slice(0, limit)
    const dx = availableWidth - columns
    const dy = availableHeight - rows.length
    const x = left + (options.anchor?.includes('left') === true ? 0 : options.anchor?.includes('right') === true ? dx : Math.floor(dx / 2))
    const y = topInset + (options.anchor?.startsWith('top') === true ? 0 : options.anchor?.startsWith('bottom') === true ? dy : Math.floor(dy / 2))
    top.bounds = {
      x,
      y,
      width: columns,
      height: rows.length,
      first: options.anchor?.startsWith('bottom') === true ? content.length - rows.length : 0,
      screenY: Math.max(0, height - frame.length) + y,
    }
    const reset = '\x1b[0m\x1b]8;;\x07'
    for (let index = 0; index < rows.length; index++) {
      const rowIndex = frame.length - height + y + index
      if (rowIndex < 0 || rowIndex >= frame.length) continue
      const background = frame[rowIndex] ?? ''
      const before = sliceWithWidth(background, 0, x, true)
      const body = sliceWithWidth(rows[index] ?? '', 0, columns, true)
      const after = sliceWithWidth(background, x + columns, width - x - columns, true)
      frame[rowIndex] = `${before.text}${' '.repeat(Math.max(0, x - before.width))}${reset}`
        + `${body.text}${' '.repeat(Math.max(0, columns - body.width))}${reset}${after.text}`
    }
    const start = base.length - height
    return [...base.slice(0, start), ...frame]
  }
}

function isDetachedTerminalError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false
  return typeof error.code === 'string' && ['EIO', 'EBADF', 'ENOTTY', 'EPIPE'].includes(error.code)
}
