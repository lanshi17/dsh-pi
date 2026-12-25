/**
 * Optional terminal-local interaction service provided by one mounted TUI.
 *
 * The concrete provider retains pi-tui, focus, and terminal lifecycle state.
 * Plugins receive only effect-owned overlay sessions.
 *
 * @module dsh-pi/terminal/extension/service
 */

import { Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {
  TuiHotkey,
  TuiOverlayRequest,
  TuiOverlaySession,
  TuiSlashCommand,
} from './types.js'

export abstract class TuiExtensionService extends Service {
  /** Exact agent driven by this terminal instance. */
  abstract readonly agent: Agent

  /**
   * Queue an interactive overlay owned by the calling plugin fiber.
   *
   * The TUI displays one overlay at a time in FIFO order. Disposing the caller
   * removes a queued overlay or closes an active one before plugin teardown
   * settles. This live presentation is neither logged nor replayed.
   *
   * @param request - component factory, layout constraints, and cancellation.
   * @returns the effect-owned overlay session.
   * @throws when the TUI has begun shutting down.
   */
  abstract openOverlay(request: TuiOverlayRequest): TuiOverlaySession

  /**
   * Register one keyboard binding in the terminal's shared hotkey table.
   *
   * The binding is owned by the calling plugin fiber and removed on dispose.
   * Registering an id that already exists replaces the earlier binding until
   * this registration is disposed.
   *
   * @param hotkey - key id, display metadata and handler.
   * @returns a disposer that removes this registration.
   */
  abstract registerHotkey(hotkey: TuiHotkey): () => void

  /**
   * Register one terminal-local slash command. Names the host command grammar
   * rejects (for example `skill:<name>`) are available through this table and
   * are dispatched before built-in slash intercepts.
   *
   * @param command - name, description and handler.
   * @returns a disposer that removes this registration.
   */
  abstract registerSlashCommand(command: TuiSlashCommand): () => void
}
