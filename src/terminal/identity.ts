/**
 * Which live agent the terminal drives.
 *
 * A launcher can pin the exact session identity (`configuredAgentIdentities`),
 * in which case the configured label IS the session id. Without a launcher the
 * agent loop derives a fresh session id from the configured label, as
 * `main-session-<uuid>`; the label stays the stable prefix.
 *
 * @module dsh-pi/terminal/identity
 */

/**
 * Test whether one live agent id is the identity the terminal was configured for.
 * @param configured - `sessionId` from the terminal row (`main` by default).
 * @param agentId - the live agent's derived session id.
 * @returns whether this agent is the terminal's target.
 */
export function matchesConfiguredIdentity(configured: string, agentId: string): boolean {
  if (agentId === configured) return true
  return agentId.startsWith(`${configured}-session-`)
}
