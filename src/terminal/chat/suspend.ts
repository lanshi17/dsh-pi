/**
 * Hand the terminal to a foreground child (an external editor) and take it
 * back afterwards.
 *
 * The alternate screen cannot be shared: the child needs the normal screen and
 * the terminal's own modes. The sequence mirrors the resume/new-session
 * handoffs — stop the renderer, leave the alternate screen, run the child, then
 * re-enter and force a full repaint, because the renderer kept geometry from
 * before the release while the re-entered screen is blank.
 *
 * @module dsh-pi/terminal/chat/suspend
 */

/** The terminal operations a suspend needs, injected so the order is testable. */
export interface SuspendHost {
  /** Flush pending terminal input so keystrokes do not leak into the child. */
  drain(): Promise<void>
  /** Stop the renderer and restore the terminal's cooked mode. */
  stop(): void
  /** Leave the alternate screen (no transcript replay). */
  leave(): void
  /** Re-enter the alternate screen. */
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
