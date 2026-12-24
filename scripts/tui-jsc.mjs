// DSH runs on V8. OMP's optional JavaScriptCore profiler is disabled here.
export function startSamplingProfiler() {}
export function samplingProfilerStackTraces() { return { traces: [] } }
export function profile(run, _interval) {
  run()
  return []
}
