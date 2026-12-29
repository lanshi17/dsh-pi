/**
 * Active OMP 19 inline-image store for the compatibility TUI. Image components
 * paint through this store so terminal image rows and protocol sequences keep
 * coming from OMP 19's TerminalImages implementation.
 */
import type { TerminalImages } from '@oh-my-pi/pi-tui/driver/images/store'

let activeStore: TerminalImages | undefined

export function setCompatImages(store: TerminalImages | undefined): void {
  activeStore = store
}

export function compatImages(): TerminalImages | undefined {
  return activeStore
}
