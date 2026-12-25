/**
 * Terminal appearance tracking across startup and temporary TUI suspensions.
 * @module dsh-pi/terminal/color-scheme
 */

import { TUI, type Terminal, type TerminalAppearance, type TUIStartOptions } from '#omp-tui'

/** ProcessTerminal queries OSC 11 on start and clears its listeners on stop. */
export class ThemedTUI extends TUI {
  private readonly applyColorScheme: (scheme: TerminalAppearance) => void

  constructor(terminal: Terminal, showHardwareCursor: boolean, applyColorScheme: (scheme: TerminalAppearance) => void) {
    super(terminal, showHardwareCursor)
    this.applyColorScheme = applyColorScheme
  }

  override start(options?: TUIStartOptions): void {
    super.start(options)
    // The public hook replays an already-detected appearance, then follows Mode 2031 changes.
    this.terminal.onAppearanceChange(this.applyColorScheme)
  }
}
