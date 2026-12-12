/**
 * Hand the terminal to a foreground child (an external editor) and take it
 * back afterwards.
 *
 * The window cannot be shared: the child needs the terminal's own modes and its
 * whole screen. The sequence mirrors the resume/new-session handoffs — stop the
 * renderer, give the screen back, run the child, then take it again and force a
 * full repaint, because the renderer kept geometry from before the release while
 * the screen it comes back to is blank.
 *
 * @module dsh-pi/terminal/chat/suspend
 */

/** The terminal operations a suspend needs, injected so the order is testable. */
export interface SuspendHost {
  /** Flush pending terminal input so keystrokes do not leak into the child. */
  drain(): Promise<void>
  /** Stop the renderer and restore the terminal's cooked mode. */
  stop(): void
  /** Give the screen back (no transcript replay). */
  leave(): void
  /** Take the screen again. */
  enter(): void
  /** Restart the renderer and input handling. */
  start(): void
  /** Force the next frame to be a full repaint. */
  renderFull(): void
  /** Put keyboard focus back on the prompt editor. */
  focus(): void
  /** Whether the terminal is already disposing; restoration is then skipped. */
  isDisposed?(): boolean
}

/**
 * Run one foreground action with the TUI suspended, restoring it even when the
 * action throws.
 * @param host - terminal operations.
 * @param action - the child to run while the terminal is released.
 * @returns whatever the action returned.
 */
export async function withSuspendedUi<T>(host: SuspendHost, action: () => Promise<T> | T): Promise<T> {
  await host.drain()
  host.stop()
  host.leave()
  try {
    return await action()
  } finally {
    // Disposal already restores the screen and stops the renderer; starting a
    // disposed TUI would re-enter the alternate screen on the way out.
    if (host.isDisposed?.() !== true) {
      host.enter()
      host.start()
      host.renderFull()
      host.focus()
    }
  }
}
