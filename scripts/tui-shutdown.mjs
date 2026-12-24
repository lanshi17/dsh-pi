// The DSH host owns signals and fatal errors. Install OMP's emergency TTY
// cleanup only when ProcessTerminal starts, never on a headless import.
export function register(_id, cleanup) {
  process.once('exit', cleanup)
  return () => process.off('exit', cleanup)
}

// ProcessTerminal calls this after losing its controlling terminal.
export function quit(code) {
  process.exit(code)
}

// No standalone crash reporter is installed in the host.
export function declareTerminalDead() {}
