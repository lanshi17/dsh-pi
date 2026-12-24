// The DSH host owns signals and fatal errors. Install OMP's emergency TTY
// cleanup only when ProcessTerminal starts, never on a headless import.
export const Reason = Object.freeze({
  PRE_EXIT: 'pre_exit',
  EXIT: 'exit',
  SIGINT: 'sigint',
  SIGTERM: 'sigterm',
  SIGHUP: 'sighup',
  UNCAUGHT_EXCEPTION: 'uncaught_exception',
  UNHANDLED_REJECTION: 'unhandled_rejection',
  MANUAL: 'manual',
})

export function markExpectedCleanupError(reason) {
  if (reason !== null && typeof reason === 'object') {
    Object.defineProperty(reason, '__ompExpectedCleanup', { value: true, configurable: true })
  }
  return reason
}

export function register(_id, cleanup) {
  const handleExit = () => {
    cleanup(Reason.EXIT)
  }
  process.once('exit', handleExit)
  return () => process.off('exit', handleExit)
}

// ProcessTerminal calls this after losing its controlling terminal.
export function quit(code) {
  process.exit(code)
}

// No standalone crash reporter is installed in the host.
export function declareTerminalDead() {}
