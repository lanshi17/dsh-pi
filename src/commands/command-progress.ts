type ProgressSink = (key: string, text: string) => void

// The command registry hands its caller's signal to the handler unchanged.
// Keep live progress scoped to that invocation, out of the session log.
const sinks = new WeakMap<AbortSignal, ProgressSink>()

export function observeCommandProgress(signal: AbortSignal, sink: ProgressSink): () => void {
  sinks.set(signal, sink)
  return () => { sinks.delete(signal) }
}

export function reportCommandProgress(signal: AbortSignal, key: string, text: string): void {
  if (!signal.aborted) sinks.get(signal)?.(key, text)
}
