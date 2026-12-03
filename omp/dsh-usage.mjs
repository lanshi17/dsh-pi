/**
 * Project one DSH turn's usage onto the OMP assistant message.
 *
 * DSH bills the model, so its numbers are the only authoritative ones. OMP
 * reads the message's usage for three surfaces: the context meter anchors on
 * `contextTokens`, the footer shows the `input`/`output`/cache counters, and
 * the session totals price the turn from the same buckets. The bridge already
 * sends those buckets (summed over the turn's steps) and the newest step's
 * prompt, so this only renames them and keeps OMP's own cost object.
 */

/**
 * Build the usage object OMP records for the streamed message.
 * @param packet DSH usage from the `done` packet, already shape-checked by the transport.
 * @param cost OMP's cost object for the bridge model (all zeros without pricing).
 * @returns the usage, or undefined when DSH reported none (a command-only turn).
 */
export function turnUsage(packet, cost) {
  if (packet === undefined || packet === null) return undefined;
  return {
    input: packet.input,
    output: packet.output,
    cacheRead: packet.cacheRead,
    cacheWrite: packet.cacheWrite,
    totalTokens: packet.totalTokens,
    ...(packet.contextTokens === undefined ? {} : { contextTokens: packet.contextTokens }),
    cost,
  };
}

/**
 * Validate one usage packet delivered with a completion.
 * @param packet Claimed usage.
 * @returns true when every count is a nonnegative finite number and the
 *   optional context is a positive one.
 */
export function isTurnUsage(packet) {
  if (packet === null || typeof packet !== 'object') return false;
  const counts = [packet.input, packet.output, packet.cacheRead, packet.cacheWrite, packet.totalTokens];
  if (!counts.every(count => typeof count === 'number' && Number.isFinite(count) && count >= 0)) return false;
  return packet.contextTokens === undefined
    || (typeof packet.contextTokens === 'number' && Number.isFinite(packet.contextTokens) && packet.contextTokens > 0);
}
